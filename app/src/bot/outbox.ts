/**
 * 对方选好、Bot 还没收下的文件。选的时候就抄一份放进 App 自己的目录，之后只认那一份：断着网关掉 App、原来的文件挪走
 * 或者改了，都照样送得到。
 */
import { Outbox } from 'lilith-native';
import { lifecycle, platform, signal } from 'nsh';
import type { AppFile } from '../../../src/host/app/contract';
import { type Bot, BotError, UNREACHABLE } from './client';
import { keepLocal } from './downloads';
import { fileName } from './file-name';

export interface Attachment {
    /** 自己起的编号，也是那一份的文件名。 */
    readonly key: string;
    readonly name: string;
    readonly mime: string;
    readonly size: number;
    /** 那一份在本机的地址。 */
    readonly src: string;
    /** 图片的尺寸；不是图片时为 null。 */
    readonly picture: { readonly width: number; readonly height: number } | null;
}

/** 本机的那一份读不出来，再送多少次都一样。 */
export class Unreadable extends Error {}

/** 再送多少次都一样的错：本机的那一份读不出来，或者 Bot 说了不收。 */
export const hopeless = (error: unknown): boolean =>
    error instanceof Unreadable ||
    (error instanceof BotError &&
        error.code !== UNREACHABLE &&
        error.status < 500 &&
        error.status !== 429);

/** 传上去了的，按编号记着：没送成再送、没做成再交时不用重传。 */
const uploaded = new Map<string, AppFile>();
/** 正在传的，按编号，各传了多少字节；隔这么久（毫秒）看一次。 */
const passing = signal<ReadonlyMap<string, number>>(new Map());
const LOOK_EVERY_MS = 500;
/** 一段 JSON 最多等这么久（毫秒）的回答，不算交给系统送的时候。 */
const ANSWER_MS = 30_000;

/** 正在传的这几个一共传了几成，从 0 到 1；还说不上来时为 null。 */
export function passedOf(files: readonly Attachment[]): number | null {
    const now = passing();
    if (!files.some(({ key }) => now.has(key))) return null;
    const passed = ({ key, size }: Attachment) => (uploaded.has(key) ? size : (now.get(key) ?? 0));
    const sum = (count: (one: Attachment) => number) =>
        files.reduce((total, one) => total + count(one), 0);
    return sum(passed) / sum(({ size }) => size);
}

/** 记下这一个传了多少；`bytes` 为 null 时是传完了、不传了。 */
function pass(key: string, bytes: number | null): void {
    // 手机上说不上来，一直是零
    if (bytes === null ? !passing().has(key) : bytes === 0) return;
    passing.update((all) => {
        const next = new Map(all);
        if (bytes === null) next.delete(key);
        else next.set(key, bytes);
        return next;
    });
}

/**
 * 传给 Bot。
 *
 * @throws {@link Unreadable} 本机的那一份读不出来。
 */
export async function upload(bot: Bot, one: Attachment, stop?: AbortSignal): Promise<AppFile> {
    const { key, name, mime, picture } = one;
    const known = uploaded.get(key);
    if (known) return known;
    stop?.throwIfAborted();
    const halt = () => Outbox.stop(key);
    stop?.addEventListener('abort', halt);
    const looking = setInterval(() => pass(key, Outbox.passed(key)), LOOK_EVERY_MS);
    try {
        const { file } = await bot.upload<{ file: AppFile }>((url, secret) =>
            Outbox.send(
                key,
                url,
                secret,
                encodeURIComponent(name),
                mime || 'application/octet-stream',
            ),
        );
        uploaded.set(key, file);
        if (picture) keepLocal(file, one.src);
        return file;
    } catch (error) {
        const { code, message } = error as Error & { code?: string };
        throw code === 'unreadable' ? new Unreadable(`读不出 ${name}：${message}`) : error;
    } finally {
        stop?.removeEventListener('abort', halt);
        clearInterval(looking);
        pass(key, null);
    }
}

/** 发给 Bot 一段 JSON，`key` 是这一次的编号。iPhone 上看不见 App 以后由系统送，一直等到有信号。 */
export async function handIn<T>(
    bot: Bot,
    key: string,
    route: string,
    body: unknown,
    stop: AbortSignal,
): Promise<T> {
    stop.throwIfAborted();
    const halt = () => Outbox.stop(key);
    stop.addEventListener('abort', halt);
    let waited = 0;
    const late = setInterval(() => {
        if (platform.os === 'ios' && lifecycle() === 'background') return;
        waited += LOOK_EVERY_MS;
        if (waited >= ANSWER_MS) halt();
    }, LOOK_EVERY_MS);
    try {
        return await bot.upload<T>((api, secret) =>
            Outbox.post(key, `${api}${route}`, secret, JSON.stringify(body)),
        );
    } finally {
        stop.removeEventListener('abort', halt);
        clearInterval(late);
    }
}

/**
 * 几个一起传。一个没传上去时，别的接着传完，下次只传剩下的；再传也没用的那种，别的也不用传了。
 *
 * @throws 第一个没传上去的原因，等都停了才抛。
 */
export async function uploadAll(
    bot: Bot,
    files: readonly Attachment[],
    stop: AbortSignal,
): Promise<readonly AppFile[]> {
    const futile = new AbortController();
    const either = AbortSignal.any([stop, futile.signal]);
    const failures: unknown[] = [];
    const sent = await Promise.all(
        files.map((one) =>
            upload(bot, one, either).catch((error: unknown) => {
                failures.push(error);
                if (hopeless(error)) futile.abort();
                return null;
            }),
        ),
    );
    if (failures.length > 0) throw failures.find(hopeless) ?? failures[0];
    return sent.filter((file) => file !== null);
}

/**
 * Bot 收下了：那几份挪进下载来的里面，看它、存它都不用再下载。
 *
 * @param saved - 收下以后的样子，次序和 `files` 一样。
 */
export function handOver(files: readonly Attachment[], saved: readonly AppFile[]): void {
    files.forEach((one, index) => {
        const file = saved[index];
        uploaded.delete(one.key);
        if (!file) return Outbox.discard([one.key]);
        void Outbox.sent(one.key, fileName(file.url)).then(
            (src) => one.picture && keepLocal(file, src),
            (error) => console.warn(`${one.name} 没挪过去：${String(error)}`),
        );
    });
}

/** 下次从头传：Bot 说不收的，也许是它没留住传上去的那份。 */
export function forgetUploads(files: readonly Attachment[]): void {
    for (const { key } of files) uploaded.delete(key);
}

/** 不送了，删掉那几份。 */
export function drop(files: readonly Attachment[]): void {
    forgetUploads(files);
    if (files.length > 0) Outbox.discard(files.map(({ key }) => key));
}

/**
 * 只留下 `files` 这几份。打开 App 时在送之前叫一次：清掉上次没来得及删的，上次交给系统还没送出去的也停下，要送的由这一次
 * 接着送。
 */
export function tidy(files: readonly Attachment[]): Promise<void> {
    return Outbox.tidy(files.map(({ key }) => key));
}

/** 重新打开 App 之后，那一份现在的地址：系统更新 App 时会给它换一个目录。已经没有了的，原样留着。 */
export const relocated = (one: Attachment): Attachment => ({
    ...one,
    src: Outbox.kept(one.key) ?? one.src,
});

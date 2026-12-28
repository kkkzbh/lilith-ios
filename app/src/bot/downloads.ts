/** 对话里的图片和语音，还有她的素材：带着密钥下载到手机上，下载过的不再下载。 */
import {
    type Accessor,
    Clipboard,
    host,
    openUrl,
    platform,
    type Signal,
    signal,
    untracked,
    type ViewRef,
} from 'nsh';
import { FileDialog, openPath } from 'nsh/desktop';
import { Files, Sheets } from 'lilith-native';
import { Share } from 'nsh-extra';
import type { AppFile } from '../../../src/host/app/contract';
import type { Bot } from './client';
import { fileName } from './file-name';

/** 没下载成的隔多久再试（毫秒），一次比一次久；都不成就等下次要看它、点了再试，或者重新连上。 */
const RETRIES_MS = [1_000, 3_000, 10_000, 30_000, 60_000];

/** 从这台设备发出的图片，直接用本机的那份，不用再下载回来；送到以后那一份会挪个地方。 */
const local = new Map<string, Signal<string>>();
const pictures = new Map<string, Accessor<string | null>>();
/** 没下载成、现在不在下的，按地址：不等了马上再试的办法，`tired` 是自己不会再试了。 */
const waiting = new Map<string, { readonly tired: boolean; readonly again: () => void }>();
/** 没下载成：`lost` 是没连上、断了；`gone` 是 Bot 那里也没有了，再试也一样。 */
export type Miss = 'lost' | 'gone';
/** 对方看到的说法。 */
export const MISSED: Readonly<Record<Miss, string>> = { lost: '下载失败', gone: '已失效' };
/** 上一次没下载成的，按地址。 */
const missed = signal<ReadonlyMap<string, Miss>>(new Map());

function miss(path: string, how: Miss | null): void {
    if ((untracked(missed).get(path) ?? null) === how) return;
    missed.update((all) => {
        const next = new Map(all);
        if (how) next.set(path, how);
        else next.delete(path);
        return next;
    });
}

/** 发出的图片传上去了，之后见到它就用本机的这份，`src` 是它现在的地址。 */
export function keepLocal(file: AppFile, src: string): void {
    const known = local.get(file.id);
    if (known) known.set(src);
    else local.set(file.id, signal(src));
}

/** 还没送到的一个：内容就在这台设备上，地址也是本机的。 */
export const isHere = ({ url }: AppFile): boolean => /^(file|data|blob):/.test(url);

/** 下载一个文件，返回在本机的地址。`size` 是它有多大，知道就给。 */
export function download(bot: Bot, path: string, size?: number): Promise<string> {
    return Files.download(bot.url(path), bot.secret, fileName(path), size);
}

/** 下载一个文本文件，返回内容。 */
export async function downloadText(bot: Bot, path: string): Promise<string> {
    return Files.read(await download(bot, path));
}

/** 一个文件的原件在本机的地址；还没送到的本来就在，别的先下载。 */
const original = async (bot: Bot, file: AppFile) =>
    isHere(file) ? file.url : download(bot, file.url, file.size);

/** 存进电脑的“下载”文件夹，像浏览器那样不用问；返回存成了哪个文件。 */
export async function saveFile(bot: Bot, file: AppFile): Promise<string> {
    if (platform.os === 'web') return byBrowser(bot, file);
    return Files.take(await original(bot, file), file.name);
}

/** 网页上交给浏览器下载。 */
async function byBrowser(bot: Bot, file: AppFile): Promise<string> {
    await host.call('file.save', { url: await original(bot, file), name: file.name });
    return file.name;
}

/** 存到对方挑的地方；不挑就算了。 */
export async function saveAs(bot: Bot, file: AppFile): Promise<void> {
    if (platform.os === 'web') return void byBrowser(bot, file);
    const place = await FileDialog.saveFile({ title: '另存为', fileName: file.name });
    if (place !== null) await Files.save(await original(bot, file), place);
}

/** 用电脑上默认的程序打开。 */
export async function openOutside(bot: Bot, file: AppFile): Promise<void> {
    if (platform.os === 'web') return void (await openUrl(await original(bot, file)));
    await openPath(await named(bot, file));
}

/** 把一张图放进剪贴板。 */
export async function copyPicture(bot: Bot, file: AppFile): Promise<void> {
    await Clipboard.writeImage(await Files.picture(await original(bot, file)));
}

/** 能不能存进系统的相册：图片和视频，在 iPhone 上。 */
export const hasAlbum = ({ mime }: AppFile): boolean =>
    platform.os === 'ios' && /^(image|video)\//.test(mime);

/** 存进系统的相册。 */
export async function saveToAlbum(bot: Bot, file: AppFile): Promise<void> {
    await Files.album(await named(bot, file), file.mime.startsWith('video/'));
}

/** 一个文件在本机的路径，叫它本来的名字；没下载过的先下载。 */
export const named = async (bot: Bot, file: AppFile): Promise<string> =>
    Files.named(await original(bot, file), file.name);

/** 正在下载的一个文件收到了几成，从 0 到 1；没在下时是 0。 */
export const receivedOf = ({ url, size }: AppFile): number =>
    size > 0 ? Math.min(1, Files.passed(fileName(url)) / size) : 0;

/**
 * iPhone 上用系统看文件的那一页打开，没下载过的先下载。
 *
 * @param from - 看起来是从哪里放大出来的。
 * @param wanted - 下载好以后还要不要看。
 */
export async function view(
    bot: Bot,
    file: AppFile,
    from: ViewRef | undefined,
    wanted: () => boolean,
): Promise<void> {
    const path = await named(bot, file);
    if (wanted()) await Sheets.view(path, from);
}

/**
 * 手机上打开系统的分享菜单，交给别的 App 或者存下来。
 *
 * @param anchor - 点的是哪里，平板上菜单从那里弹出来。
 */
export async function share(bot: Bot, file: AppFile, anchor?: ViewRef): Promise<void> {
    await Share.show({ files: [await named(bot, file)], anchor });
}

/** 下载过的一个文件在本机的地址；没下载过时为 null。 */
export function cached(path: string): string | null {
    return Files.cached(fileName(path));
}

const packedNow = signal<string | null>(null);

/** 随包带上的她的头像，她自己的还没下载好时先用它；没带时为 null。 */
export const packedPortrait = () => packedNow();

/** 把随包带上的她放好，之后见到同一版就不用下载。打开 App 时叫一次，要在用到素材之前做完。 */
export async function unpack(): Promise<void> {
    try {
        packedNow.set(await Files.unpack());
    } catch (error) {
        console.warn(`随包带上的素材没放好：${String(error)}`);
    }
}

/** 换一个 Bot 之前叫一次：下载过的都删掉，只留随包带上的。 */
export function forgetDownloads(): void {
    local.clear();
    pictures.clear();
    waiting.clear();
    missed.set(new Map());
    Files.clear();
    void unpack();
}

/** 又连上了：没下载成的再试。 */
export function downloadAgain(): void {
    for (const { again } of [...waiting.values()]) again();
}

/**
 * 一张图片（或者她的一份素材）在本机的地址，还没下载好时为 null。没下载过的马上开始下载，网络不好时自己再试几次，还不成就等
 * 下次要看它，或者重新连上。
 *
 * @param bot - 从哪里下载。
 * @param path - 约定里给的地址。
 * @param size - 它有多大，知道就给。
 */
export function picture(bot: Bot, path: string, size?: number): Accessor<string | null> {
    const known = pictures.get(path);
    if (known) {
        const late = waiting.get(path);
        if (late?.tired) late.again();
        return known;
    }
    const src = signal(cached(path));
    pictures.set(path, src);
    const attempt = async (tries: number): Promise<void> => {
        waiting.delete(path);
        try {
            src.set(await download(bot, path, size));
            miss(path, null);
        } catch (error) {
            console.warn(`下载失败：${path}，${String(error)}`);
            if (pictures.get(path) !== src) return;
            const gone = (error as { code?: unknown }).code === 'file_gone';
            miss(path, gone ? 'gone' : 'lost');
            const pause = gone ? undefined : RETRIES_MS[tries];
            const tired = pause === undefined;
            const again = () => {
                clearTimeout(timer);
                if (pictures.get(path) === src) void attempt(tired ? 0 : tries + 1);
            };
            const timer = tired ? undefined : setTimeout(again, pause);
            waiting.set(path, { tired, again });
        }
    };
    if (src() === null) void attempt(0);
    return src;
}

const previewUrl = ({ preview, url }: AppFile) => preview?.url ?? url;

/** 对话里的一张图片没下载成，还没有能看的；没有这回事时为 null。 */
export const missOf = (file: AppFile): Miss | null =>
    isHere(file) || local.has(file.id) ? null : (missed().get(previewUrl(file)) ?? null);

/** 点了再试：没下载成的那张马上再下载。 */
export function fetchAgain(file: AppFile): void {
    miss(previewUrl(file), null);
    waiting.get(previewUrl(file))?.again();
}

/** 对话里一张图片在本机的地址，见 {@link picture}。 */
export function previewOf(bot: Bot, file: AppFile): Accessor<string | null> {
    return isHere(file) ? () => file.url : (local.get(file.id) ?? picture(bot, previewUrl(file)));
}

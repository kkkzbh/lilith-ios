/** 往要发的一条里带文件：选的、粘贴的、拖进来的，收好了才算带上。 */
import { batch, computed, signal } from 'nsh';
import { MESSAGE_CHARS } from '../../../src/host/app/contract';
import { attached, draft } from '../bot/draft';
import { drop } from '../bot/outbox';
import { picking } from '../place';
import { type Coming, given, located, longWords, MOST, pick, whyNot } from './attach';

/** 选好了、还在抄的一个。 */
interface Arriving {
    readonly key: string;
    readonly name: string;
}

const arriving = signal<readonly Arriving[]>([]);
/** 抄了这么久（毫秒）还没好才写出来，多数一眨眼就好。 */
const SLOW_MS = 200;
const late = signal(false);

/** 还有没抄完的：抄完之前不能发，不然发出去的里面没有它。 */
export const awaited = () => arriving().length > 0;
/** 还在抄、要写出来的几个。 */
export const slowOnes = computed<readonly Arriving[]>(() => (late() ? arriving() : []));
const count = () => attached().length + arriving().length;
export const full = () => count() >= MOST;

/** 没选成文件、没停下来的原因。 */
export const trouble = signal<string | null>(null);

/** 拿掉一个，还在抄的也拿得掉。 */
export function takeAway(key: string): void {
    arriving.update((all) => all.filter((one) => one.key !== key));
    const gone = attached().filter((one) => one.key === key);
    attached.update((all) => all.filter((one) => one.key !== key));
    drop(gone);
}

/** 粘贴或者拖来的：给了内容的，和只给了在电脑上的地址的。 */
interface Brought {
    readonly files: readonly Parameters<typeof given>[0][];
    readonly uris: readonly string[];
    readonly mimeTypes?: readonly string[];
    readonly links?: readonly string[];
}

/** 都带上；有带不了的，说第一个为什么。拖来的网址写进要说的话里。 */
export async function bringLocal({ files, uris, mimeTypes, links = [] }: Brought): Promise<void> {
    if (links.length > 0) {
        draft.update((text) => [text.trimEnd(), ...links].filter(Boolean).join(' '));
    }
    await bring([
        ...files.map(given),
        ...uris.map((uri, index) => located(uri, mimeTypes?.[index])),
    ]);
}

/** 输入框里写的一条消息装不下时，变成文本文件带上；没带上的话原样留着，返回能不能发。 */
export async function foldWords(): Promise<boolean> {
    const words = draft().trim();
    if (words.length <= MESSAGE_CHARS) return true;
    const before = attached().length;
    await bring([longWords(words)]);
    if (attached().length === before) return false;
    draft.set('');
    return true;
}

async function bring(coming: readonly Coming[]): Promise<void> {
    const room = MOST - count();
    const taken = coming
        .slice(0, room)
        .map(({ name, take }) => ({ key: crypto.randomUUID(), name, take }));
    batch(() => {
        trouble.set(coming.length > room ? `一次最多带 ${MOST} 个文件` : null);
        arriving.update((all) => [...all, ...taken]);
    });
    const slow = setTimeout(() => late.set(true), SLOW_MS);
    // 一个一个抄
    for (const { key, take } of taken) {
        const wanted = () => arriving().some((one) => one.key === key);
        if (!wanted()) continue;
        const one = await take(key).catch((error: unknown) => {
            if (wanted()) trouble.update((before) => before ?? whyNot(error));
            return null;
        });
        if (one && !wanted()) drop([one]);
        batch(() => {
            if (one && wanted()) attached.update((all) => [...all, one]);
            arriving.update((all) => all.filter((other) => other.key !== key));
        });
    }
    clearTimeout(slow);
    if (!awaited()) late.set(false);
}

/** 让对方选，`source` 是从哪里选。 */
export async function choose(source: string): Promise<void> {
    trouble.set(null);
    picking.set(true);
    try {
        const picked = await pick(source, MOST - count()).finally(() => picking.set(false));
        await bring(picked);
    } catch (error) {
        trouble.set(whyNot(error));
    }
}

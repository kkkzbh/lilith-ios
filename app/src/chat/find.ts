/** 在已经载入的对话里找一段字：找到哪几处，正看着哪一处。 */
import { batch, computed, signal } from 'nsh';
import type { AppItem } from '../../../src/host/app/contract';
import { rows } from '../bot/chat';
import { type Marks, plainOf } from './markdown';

/** 找到的一处：在哪一条里，占画出来的字的哪一段。 */
interface Spot {
    readonly id: string;
    readonly start: number;
    readonly end: number;
}

/** 开着时是第几次按 Ctrl+F，没开时是 0。 */
const calls = signal(0);
export const finding = () => calls() > 0;
/** 又按了一次 Ctrl+F。 */
export const called = () => calls();
/** 要找的字。 */
export const sought = signal('');
/** 正看着的那一处。每挪一次都是新的对象，挪到原来那一处也算。 */
const picked = signal<Spot | null>(null);
/** 刚挪过，那一处还没露出来。 */
let unseen = false;

/** 画成文字的才找得到；卡片和图片里的不算。 */
const plain = new WeakMap<AppItem, string>();
function wordsOf(item: AppItem): string {
    if (item.card || item.kind === 'sticker') return '';
    const known = plain.get(item) ?? plainOf(item);
    plain.set(item, known);
    return known;
}

export const spots = computed<readonly Spot[]>(() => {
    const what = sought().trim();
    if (!finding() || !what) return [];
    // 不分大小写；按正则找，位置才和原来的字对得上
    const pattern = new RegExp(what.replaceAll(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'giu');
    return rows().flatMap(({ item }) =>
        [...wordsOf(item).matchAll(pattern)].map(({ index, 0: { length } }) => ({
            id: item.id,
            start: index,
            end: index + length,
        })),
    );
});

/** 正看着第几处，从最近的一处看起；没找到时是 -1。 */
export const at = computed(() => {
    const { id, start } = picked() ?? {};
    const index = spots().findIndex((spot) => spot.start === start && spot.id === id);
    return index < 0 ? spots().length - 1 : index;
});

/**
 * 刚挪到了哪一条。只在换了要找的字、按了上一处下一处时变：对话自己多了几条、换了状态时，对方可能已经翻到别处在看，不能
 * 把他拉回来。
 */
export const goal = () => picked();

/** 每一条里的几处。换到下一处时不用重分。 */
const byItem = computed(() => {
    const all = new Map<string, Spot[]>();
    for (const spot of spots()) {
        const found = all.get(spot.id);
        if (found) found.push(spot);
        else all.set(spot.id, [spot]);
    }
    return all;
});

/** 这一条里找到的；没有时为 null。 */
export function foundIn(id: string): Marks | null {
    const matches = byItem().get(id);
    if (!matches) return null;
    const looking = spots()[at()]!;
    if (looking.id !== id) return { matches, current: null };
    // 又挪到原来那一处时也要再露一次
    picked();
    return { matches, current: matches.indexOf(looking), arrived };
}

function arrived(): boolean {
    const now = unseen;
    unseen = false;
    return now;
}

function moveTo(spot: Spot | undefined): void {
    unseen = spot !== undefined;
    picked.set(spot ? { ...spot } : null);
}

/** 换到下一处，-1 是上一处，到头了从另一头接着。 */
export function look(by: 1 | -1): void {
    const count = spots().length;
    moveTo(spots()[(at() + by + count) % count]);
}

/** 换了要找的字，从最近的一处看起。 */
export function seek(text: string): void {
    batch(() => {
        sought.set(text);
        moveTo(spots().at(-1));
    });
}

export const openFind = (): void => calls.update((times) => times + 1);

export function closeFind(): void {
    batch(() => {
        calls.set(0);
        seek('');
    });
}

/** 在对话里找一段字：找到哪几处，正看着哪一处。还没载入的由 Bot 说哪几条有，看到那里时再载入。 */
import { batch, computed, signal } from 'nsh';
import type { AppItem } from '../../../src/host/app/contract';
import { findEarlier, hasEarlier, loadBackTo, rows } from '../bot/chat';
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
/** 停下打字这么久（毫秒）才去问 Bot。 */
const ASK_AFTER_MS = 250;
/** 还没载入的里面哪几条有，从晚到早；还没问到、没问成时为 null。 */
const asked = signal<readonly number[] | null>([]);
/** 正在问，或者正在往前翻到其中一条。 */
const busy = signal(false);
export const searching = () => busy();
/** 更早的里面有没有还不知道：没问成。 */
export const unasked = () => asked() === null;
const earlier = computed(() => {
    const oldest = rows()[0]?.item.seq ?? 0;
    return (asked() ?? []).filter((seq) => seq < oldest);
});
/** 第几次换要找的字、挪到别处；晚到的回答按它作废。 */
let turn = 0;
let asking: ReturnType<typeof setTimeout> | undefined;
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

/** 一共几处；没载入的一条算一处，载入以后才数得清。 */
export const total = () => earlier().length + spots().length;
/** 正看着的是其中第几处，从 1 数起。 */
export const place = () => earlier().length + at() + 1;

/** 正看着载入了的第几处，从最近的一处看起；没找到时是 -1。 */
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

/** 换到下一处，-1 是上一处。都载入了的，到头了从另一头接着。 */
export function look(by: 1 | -1): void {
    const count = spots().length;
    const next = at() + by;
    turn += 1;
    busy.set(false);
    if (unasked()) askAgain();
    if (earlier().length === 0) moveTo(spots()[(next + count) % count]);
    else if (next < 0) void goBack();
    else moveTo(spots()[Math.min(next, count - 1)]);
}

/** 换了要找的字，从最近的一处看起。 */
export function seek(text: string): void {
    clearTimeout(asking);
    turn += 1;
    batch(() => {
        sought.set(text);
        asked.set([]);
        moveTo(spots().at(-1));
        busy.set(finding() && text.trim() !== '' && hasEarlier());
    });
    if (busy()) asking = setTimeout(() => void ask(text.trim()), ASK_AFTER_MS);
}

/** 没问成的再问一次。 */
export function askAgain(): void {
    busy.set(true);
    void ask(sought().trim());
}

/** 问更早的里面哪几条有；载入了的里面一处也没有时，直接看最近的那一条。 */
async function ask(words: string): Promise<void> {
    const mine = turn;
    const seqs = await findEarlier(words).catch(() => null);
    // 期间按了上一处下一处的，要找的字没变，照样收下
    if (!finding() || sought().trim() !== words) return;
    batch(() => {
        asked.set(seqs);
        busy.set(false);
    });
    if (mine === turn && spots().length === 0 && earlier().length > 0) await goBack();
}

/** 往前翻到更早的一处。Bot 说有、画出来的字里却没有的（夹着记号），接着往前。 */
async function goBack(): Promise<void> {
    const mine = turn;
    busy.set(true);
    try {
        for (let goal = earlier()[0]; goal !== undefined; goal = earlier()[0]) {
            const arrived = await loadBackTo(goal);
            if (!arrived || mine !== turn) return;
            const seqs = new Map(rows().map(({ item }) => [item.id, item.seq]));
            const spot = spots().findLast(({ id }) => seqs.get(id)! <= goal!);
            if (spot) return moveTo(spot);
        }
    } finally {
        if (mine === turn) busy.set(false);
    }
}

export const openFind = (): void => calls.update((times) => times + 1);

export function closeFind(): void {
    batch(() => {
        calls.set(0);
        seek('');
    });
}

/** 手机上存着的对话，和收到推送之后怎么变。只有纯函数。 */
import type { AppItem, AppPage, AppReaction, AppUpdate } from '../../../src/host/app/contract';

/** 手机上存着的对话。 */
export interface Conversation {
    /** 收到哪里；还没收过时为 null。 */
    readonly cursor: string | null;
    /** 消息的 `seq` 是从哪里编起的，见约定的 `AppUpdate.origin`；还没收过时为 null。 */
    readonly origin: string | null;
    /** 按先后排，中间没有缺的。 */
    readonly items: readonly AppItem[];
    /** 更早的还有没有。 */
    readonly more: boolean;
}

export const EMPTY: Conversation = { cursor: null, origin: null, items: [], more: false };

/**
 * 收下一帧推送。
 *
 * @returns 新的对话。比存着的最早一条还早的不收，否则中间会缺一段；往前翻时自然会拿到。
 */
export function received(before: Conversation, update: AppUpdate): Conversation {
    const { cursor, origin = before.origin, reset, items = [] } = update;
    if (reset) return { cursor, origin, items, more: reset.more };
    return { ...placed(before, items), cursor, origin };
}

/** 放进新的和有变化的几条；收到哪里不变。比存着的最早一条还早的不收，理由同 {@link received}。 */
export function placed(before: Conversation, items: readonly AppItem[]): Conversation {
    if (items.length === 0) return before;
    const oldest = before.more ? (before.items[0]?.seq ?? 0) : 0;
    return { ...before, items: merged(before.items, items, oldest) };
}

/**
 * 把往前翻到的一页接在前面。
 *
 * @param changed - 翻页期间推送来的、比存着的还早的几条，它们比这一页新。
 */
export function extended(
    before: Conversation,
    page: AppPage,
    changed: readonly AppItem[],
): Conversation {
    const oldest = page.items[0]?.seq ?? 0;
    const items = merged(merged(before.items, page.items, 0, false), changed, oldest);
    return { ...before, items, more: page.more };
}

/** 只留最近的 `count` 条，存到手机上用。 */
export function recent(conversation: Conversation, count: number): Conversation {
    if (conversation.items.length <= count) return conversation;
    return { ...conversation, items: conversation.items.slice(-count), more: true };
}

/** 按编号换掉已有的，新的插到该在的位置。没变的还是原来的对象，界面不用重画。 */
function merged(
    items: readonly AppItem[],
    incoming: readonly AppItem[],
    oldest: number,
    replace = true,
): readonly AppItem[] {
    const known = new Map(items.map((item) => [item.id, item]));
    for (const item of incoming) {
        if (item.seq < oldest || (!replace && known.has(item.id))) continue;
        known.set(item.id, item);
    }
    const all = [...known.values()];
    // 多半是接在最后，本来就有序，不用排
    const ordered = all.every((item, index) => index === 0 || all[index - 1]!.seq < item.seq);
    return ordered ? all : all.sort((left, right) => left.seq - right.seq);
}

/** 自己贴上或者撤掉一个以后的表情；别人贴的不动。 */
export function reacted(
    before: readonly AppReaction[],
    emoji: string,
    on: boolean,
): readonly AppReaction[] {
    const mine = { side: 'mine', name: '我' } as const;
    const known = before.some((one) => one.emoji === emoji);
    return (known ? before : [...before, { emoji, by: [] }])
        .map((one) => {
            if (one.emoji !== emoji) return one;
            const others = one.by.filter(({ side }) => side !== 'mine');
            return { emoji, by: on ? [...others, mine] : others };
        })
        .filter(({ by }) => by.length > 0);
}

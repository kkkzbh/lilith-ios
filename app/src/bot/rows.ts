/** 把对话排成一行一行：谁和谁算一组，哪里插时间。规则和网页一样，见 Bot 的 `ChatView.vue`。 */
import type { AppItem } from '../../../src/host/app/contract';

/** 同一个人连续的消息间隔不超过这么久（毫秒）算一组。 */
const GROUP_GAP_MS = 2 * 60_000;
/** 间隔超过这么久（毫秒）插一行时间。 */
const SEPARATOR_GAP_MS = 5 * 60_000;

/** 对话里的一行。 */
export interface Row {
    readonly item: AppItem;
    /** 前面要不要插时间。 */
    readonly timed: boolean;
    /** 是不是一组的第一条。 */
    readonly first: boolean;
}

/**
 * 排好每一行。
 *
 * @param items - 按先后排的对话。
 * @param before - 上次排的结果，没有变化的行沿用原来的对象。
 */
export function rowsOf(items: readonly AppItem[], before: readonly Row[] = []): readonly Row[] {
    const known = new Map(before.map((row) => [row.item, row]));
    return items.map((item, index) => {
        const last = items[index - 1];
        const gap = last ? item.at - last.at : Infinity;
        const timed = gap > SEPARATOR_GAP_MS;
        const first = timed || last!.side !== item.side || gap > GROUP_GAP_MS;
        const row = known.get(item);
        return row?.timed === timed && row.first === first ? row : { item, timed, first };
    });
}

/** 时刻，例如 `23:57`。 */
export function clockOf(at: number): string {
    const date = new Date(at);
    return [date.getHours(), date.getMinutes()]
        .map((part) => String(part).padStart(2, '0'))
        .join(':');
}

/**
 * 时间写成什么：今天只写时刻，昨天写“昨天”，更早的写月日。
 *
 * @returns 例如 `23:57`、`昨天 23:57`、`10月28日 09:30`。
 */
export function timeLabel(at: number, now = new Date()): string {
    const date = new Date(at);
    const time = clockOf(at);
    if (date.toDateString() === now.toDateString()) return time;
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return `昨天 ${time}`;
    return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

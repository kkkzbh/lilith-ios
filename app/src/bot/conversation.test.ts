import { expect, test } from 'nsh/test';
import type { AppItem } from '../../../src/host/app/contract';
import { EMPTY, extended, placed, received, recent } from './conversation';
import { rowsOf, timeLabel } from './rows';

function item(seq: number, over: Partial<AppItem> = {}): AppItem {
    return {
        id: `i${seq}`,
        seq,
        at: seq * 1000,
        side: 'theirs',
        kind: 'text',
        text: `第 ${seq} 句`,
        files: [],
        via: null,
        state: null,
        ...over,
    };
}

const seqs = ({ items }: { items: readonly AppItem[] }) => items.map(({ seq }) => seq);

test('第一帧整个换掉，之后按编号换、按先后插', () => {
    const first = received(EMPTY, {
        cursor: 'a.1',
        reset: { more: true },
        items: [item(5), item(7)],
    });
    const next = received(first, {
        cursor: 'a.2',
        items: [item(5, { text: '改过的' }), item(6), item(8)],
    });
    expect(seqs(next)).toEqual([5, 6, 7, 8]);
    expect(next.items[0]!.text).toBe('改过的');
    expect(next.items[2]).toBe(first.items[1]);
    expect(next.cursor).toBe('a.2');
});

test('比存着的还早的不收，往前翻到时用最新的', () => {
    const first = received(EMPTY, { cursor: 'a.1', reset: { more: true }, items: [item(5)] });
    const changed = item(2, { text: '改过的' });
    expect(seqs(received(first, { cursor: 'a.2', items: [changed] }))).toEqual([5]);
    const page = { items: [item(2), item(3)], more: false };
    const whole = extended(first, page, [changed, item(1)]);
    expect(seqs(whole)).toEqual([2, 3, 5]);
    expect(whole.items[0]!.text).toBe('改过的');
    expect(whole.more).toBe(false);
});

test('做完一件事带回来的，见过的换掉，没见过的插进去，收到哪里不变', () => {
    const before = { ...EMPTY, cursor: 'a.1', items: [item(5), item(8)], more: true };
    const after = placed(before, [item(5, { text: '选好了' }), item(7), item(2)]);
    expect(seqs(after)).toEqual([5, 7, 8]);
    expect(after.items[0]!.text).toBe('选好了');
    expect(after.cursor).toBe('a.1');
});

test('只存最近的几条，更早的还能翻到', () => {
    const all = { ...EMPTY, cursor: 'a.1', items: [item(1), item(2), item(3)], more: false };
    expect(recent(all, 3)).toBe(all);
    expect(recent(all, 2)).toEqual({ ...all, items: [item(2), item(3)], more: true });
});

test('隔得久插时间，换人另起一组，没变的行不重画', () => {
    const items = [
        item(1, { at: 0 }),
        item(2, { at: 60_000 }),
        item(3, { at: 70_000, side: 'mine' }),
        item(4, { at: 600_000, side: 'mine' }),
    ];
    const rows = rowsOf(items);
    expect(rows.map(({ timed }) => timed)).toEqual([true, false, false, true]);
    expect(rows.map(({ first }) => first)).toEqual([true, false, true, true]);
    const again = rowsOf([...items, item(5, { at: 601_000, side: 'mine' })], rows);
    expect(again[3]).toBe(rows[3]);
});

test('时间按今天、昨天和更早分别写', () => {
    const now = new Date(2026, 11, 24, 12, 0);
    expect(timeLabel(new Date(2026, 11, 24, 9, 5).getTime(), now)).toBe('09:05');
    expect(timeLabel(new Date(2026, 11, 23, 23, 57).getTime(), now)).toBe('昨天 23:57');
    expect(timeLabel(new Date(2026, 9, 28, 9, 30).getTime(), now)).toBe('10月28日 09:30');
});

/** 卡片在原处换了一页之后，让整张露出来。 */
import { effect, type ListRef, signal, untracked, type ViewRef } from 'nsh';
import { rows } from '../bot/chat';
import { dockRoom } from './dock';
import { FOOT } from './flight';
import { headroom } from '../ui/top-row';

interface Turned {
    readonly id: string;
    readonly card: ViewRef;
    /** 卡片所在的那一行，上面还有和前一条隔开的空、可能有时间。 */
    readonly row: ViewRef;
}

/** 刚换了页的卡片。 */
const turnedNow = signal<Turned | null>(null);

export function turned(one: Turned): void {
    turnedNow.set(one);
}

/** 在放着对话的列表那里叫一次。 */
export function followTurns(list: () => ListRef | undefined): void {
    effect(() => {
        const one = turnedNow();
        const target = untracked(list);
        if (one && target) void untracked(() => show(target, one));
    });
}

async function show(list: ListRef, one: Turned): Promise<void> {
    const index = rows().findIndex(({ item }) => item.id === one.id);
    const room = dockRoom() + headroom();
    const [frame, card, row] = await Promise.all(
        [list, one.card, one.row].map((view) => view.measure()),
    );
    if (index < 0 || !frame || !card || !row) return;
    const start = card.pagePosition.y - frame.pagePosition.y;
    const last = frame.bounds.size.height - FOOT - card.bounds.size.height;
    // 已经露全的也滚一下，停在原处：列表停在底部时会跟着变长的内容往下走，把它的开头顶出去。一屏放不下的从头看起
    const target = Math.max(room, Math.min(start, last));
    // 滚的是整行，要对准的是里面的卡片
    const lead = card.pagePosition.y - row.pagePosition.y;
    list.scrollToIndex({ index, viewPosition: 0, viewOffset: target - lead, animated: true });
}

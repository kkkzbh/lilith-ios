/**
 * 对话开在哪里、有多大。它只开在一处：自己的窗口里，或者站在桌面上的她旁边；都没开着时，桌面上只有她。开在她旁边的规则见
 * `figure/beside.ts`。
 */
import { batch, computed, signal, type Size, windowSize } from 'nsh';
import { covered, launched, out } from './figure/desktop';
import { startOver, topPage } from './routes';

export type Place = 'window' | 'beside' | null;

/** 最近一次要它开在哪里，每次都是新的。 */
const wish = signal<{ readonly place: Place }>({ place: null });
/** 她不在桌面上，对话就在自己的窗口里；她又出去了，窗口也还开着，直到对方要它换地方。 */
const now = computed<{ readonly wish: object; readonly place: Place }>((last) => {
    const current = wish();
    if (launched() && !out()) return { wish: current, place: 'window' };
    return last?.wish === current ? last : { wish: current, place: current.place };
});
export const place = (): Place => now().place;
export const openAt = (next: Place): void => wish.set({ place: next });

/**
 * 对话画成什么样。
 *
 * - `window`：占满自己的窗口。
 * - `paper`：她旁边的一页纸。
 * - `bubbles`：没有底，只浮着气泡和输入框；要看别的页面时还是一页纸。
 */
export const look = computed<'window' | 'paper' | 'bubbles'>((last = 'window') => {
    if (place() === 'window') return 'window';
    // 收起的路上还是原来的样子
    if (place() === null) return last;
    return covered() && topPage().page === 'chat' ? 'bubbles' : 'paper';
});

/** 她旁边的一页有多大。 */
export const PAPER: Size = { width: 440, height: 640 };
/** 对话所在的这一块有多大。 */
export const room = (): Size => (look() === 'window' ? windowSize() : PAPER);

/** 正等着对方在系统的窗口里选文件。 */
export const picking = signal(false);

/** 展开时，最近这么多条依次冒出来，一条比一条晚这么久；纸翻开以后才开始（毫秒）。 */
const [RISING, STAGGER_MS, TURNED_MS] = [8, 40, 200];
/** 在这之前放上去的都算展开时就有的（毫秒）。 */
const SETTLED_MS = 600;
let openedAt = -Infinity;

/** 在她旁边展开对话，之前开着的别的页面都收了。 */
export function unfoldBeside(): void {
    if (place() === 'beside') return;
    openedAt = Date.now();
    batch(() => {
        startOver();
        openAt('beside');
    });
}

/** 从下往上数第 `behind` 条刚放上去时，要等多久再冒出来（毫秒）；不用动时为 null。 */
export function risingAfter(behind: number): number | null {
    if (look() === 'window' || behind >= RISING) return null;
    if (Date.now() - openedAt > SETTLED_MS) return null;
    return (look() === 'paper' ? TURNED_MS : 0) + behind * STAGGER_MS;
}

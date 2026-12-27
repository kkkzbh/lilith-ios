/** 一页里的内容点了以后怎么办：交给 Bot 做、就地打开，还是去别的页。 */
import { batch, cleanup } from 'nsh';
import type { AppActed } from '../../../src/host/app/contract';
import type { BlockHost } from '../blocks/blocks';
import { act } from '../bot/chat';
import { pageAt } from '../bot/screens';
import {
    closePages,
    type InlineRoute,
    openInline,
    openPages,
    openScreen,
    type ScreenRoute,
    topPage,
} from '../routes';

/** 打开这一页时叫一次。`route` 是内容所在的那一页，关掉以后正在做的事不再等。 */
export function hostOf(route: ScreenRoute | InlineRoute): BlockHost {
    const from = route.page === 'screen' ? route.address : route.from;
    const closed = new AbortController();
    cleanup(() => closed.abort());
    return {
        async act(name, values) {
            let acted: AppActed;
            try {
                // 一次选了好几张图、还没轮到的几张，关掉以后照样做完
                const waiting = closed.signal.aborted ? undefined : closed.signal;
                acted = await act(name, values, from ?? undefined, waiting);
            } catch (error) {
                // 页面已经关掉了，或者这台设备被断开、回到了扫码：没有地方说，也不用说
                if (!openPages().includes(route)) return;
                throw error;
            }
            const { screen, next } = acted;
            batch(() => {
                const here = topPage() === route;
                closeInline(route);
                if (from !== null && screen !== undefined) pageAt(from).replace(screen);
                // 做的工夫里对方已经走开了，就不再打开
                if (!next || !here) return;
                if (next.page === undefined) return openInline(next, from);
                pageAt(next.page).replace(next);
                openScreen(next.page);
            });
        },
        open: (title, blocks) => openInline({ title, blocks }, from),
        go: (page) => openScreen(page),
    };
}

/** 做成了：就地打开的几层都关掉，它们写的是做之前的样子。做的工夫里对方打开的网页和图片留着。 */
function closeInline(route: ScreenRoute | InlineRoute): void {
    const stack = openPages();
    let base = stack.indexOf(route);
    if (base < 0 || route.page !== 'inline') return;
    while (stack[base - 1]!.page === 'inline') base -= 1;
    const { from } = route;
    closePages(...stack.slice(base).filter((one) => one.page === 'inline' && one.from === from));
}

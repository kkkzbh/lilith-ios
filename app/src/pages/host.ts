/** 一页里的内容点了以后怎么办：交给 Bot 做、就地打开，还是去别的页。 */
import { batch, platform } from 'nsh';
import type { AppActed, AppBlock } from '../../../src/host/app/contract';
import type { BlockHost } from '../blocks/blocks';
import { account } from '../bot/account';
import { act } from '../bot/chat';
import { pageAt } from '../bot/screens';
import { startWriting } from '../chat/composer';
import {
    backToChat,
    closePages,
    type InlineRoute,
    openInline,
    openPages,
    openScreen,
    type ScreenRoute,
    split,
    topPage,
} from '../routes';
import { browse } from '../ui/browse';
import { attempt } from '../ui/take-out';

/** 打开这一页时叫一次。`route` 是内容所在的那一页，关掉以后正在做的事照样做完。 */
export function hostOf(route: ScreenRoute | InlineRoute): BlockHost {
    const from = route.page === 'screen' ? route.address : route.from;
    return {
        async act(name, values) {
            let acted: AppActed;
            try {
                acted = await act(name, values, from ?? undefined);
            } catch (error) {
                if (openPages().includes(route)) throw error;
                // 这台设备被断开、回到了扫码的，不用说
                if (account()) void say(titleOf(route), error as Error);
                return false;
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
                if (next.outside) browse(next.outside);
            });
            return true;
        },
        open: (title, blocks) => openInline({ title, blocks }, from),
        go(page, by) {
            if (by?.card && from !== null) spread(from, page);
            openScreen(page, false, { from: by });
        },
        talk() {
            // 两栏时对话一直露着，只收起这一页
            if (split()) closePages(route);
            else backToChat();
            if (platform.desktop) startWriting();
        },
        ...(from === null ? {} : { page: from }),
        ...(route.page === 'screen' && route.from?.row ? { row: route.from.row } : {}),
    };
}

/** 点开一张卡：整张列表还没读过时，先照这张卡上的画，它滑过去时才有东西接着。 */
function spread(from: string, page: string): void {
    const whole = pageAt(page);
    if (whole.screen()) return;
    const card = pageAt(from)
        .screen()
        ?.blocks.find((block) => block.kind === 'cell' && block.page === page);
    if (card?.kind !== 'cell') return;
    const blocks = card.blocks.map((block): AppBlock => {
        if (block.kind !== 'rows') return block;
        const rows = block.rows.map((row) => ({
            ...row,
            within: undefined,
            fold: 'shut' as const,
        }));
        return { ...block, rows };
    });
    whole.replace({ title: card.title ?? '', blocks: [{ ...card, blocks }] });
}

const titleOf = (route: ScreenRoute | InlineRoute): string =>
    route.page === 'screen' ? (pageAt(route.address).screen()?.title ?? '') : route.screen.title;

/** 没做成，页面却已经关掉了，那里没有地方说了。 */
const say = (title: string, { message }: Error) =>
    attempt(title ? `“${title}”操作失败` : '操作失败', () => Promise.reject(new Error(message)));

/** 做成了：就地打开的几层都关掉，它们写的是做之前的样子。做的工夫里对方打开的网页和图片留着。 */
function closeInline(route: ScreenRoute | InlineRoute): void {
    const stack = openPages();
    let base = stack.indexOf(route);
    if (base < 0 || route.page !== 'inline') return;
    while (stack[base - 1]!.page === 'inline') base -= 1;
    const { from } = route;
    closePages(...stack.slice(base).filter((one) => one.page === 'inline' && one.from === from));
}

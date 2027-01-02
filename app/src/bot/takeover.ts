/** 接管 Bot 的浏览器：看一个标签页的画面，把点击和打字送过去。 */
import { type Accessor, signal } from 'nsh';
import {
    type TakeoverFrame,
    TakeoverHand,
    type TakeoverPage,
} from '../../../src/host/view/takeover';
import { type Bot, BotError, reasonOf, UNREACHABLE } from './client';

/** 断了隔这么久再连（毫秒）。 */
const AGAIN_MS = 1_000;

/** 提出请求 `ask` 的任务打开着的标签页。 */
export const pagesOf = async (bot: Bot, ask: string): Promise<readonly TakeoverPage[]> =>
    (
        await bot.get<{ pages: readonly TakeoverPage[] }>(
            `/takeover/pages?ask=${encodeURIComponent(ask)}`,
        )
    ).pages;

export interface Watching {
    /** 最近的一帧和它前面的一帧；还没有时为 null。 */
    readonly frame: Accessor<{ readonly now: TakeoverFrame; readonly last: TakeoverFrame } | null>;
    /** 看不了、没送到的原因；好好的时候为 null。 */
    readonly problem: Accessor<string | null>;
    /** 指针和键盘的动作交给它。 */
    readonly hand: TakeoverHand;
    stop(): void;
}

/** 开始看一个标签页，一直到 `stop`；断了自己再连，标签页没了就停下。 */
export function watch(bot: Bot, page: string): Watching {
    const frame = signal<{ now: TakeoverFrame; last: TakeoverFrame } | null>(null);
    const problem = signal<string | null>(null);
    const over = new AbortController();
    const route = `/takeover/stream?page=${encodeURIComponent(page)}`;
    const follow = async () => {
        while (!over.signal.aborted) {
            try {
                for await (const { event, data } of bot.events(route, over.signal)) {
                    if (event === 'failed') return problem.set(data as string);
                    const now = data as TakeoverFrame;
                    frame.update((before) => ({ now, last: before?.now ?? now }));
                    problem.set(null);
                }
            } catch (error) {
                if (over.signal.aborted) return;
                problem.set(reasonOf(error));
                // 是 Bot 说不行的，再连也一样
                if (error instanceof BotError && error.code !== UNREACHABLE) return;
            }
            await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
        }
    };
    void follow();
    return {
        frame,
        problem,
        hand: new TakeoverHand((inputs) =>
            bot.post('/takeover/input', { page, inputs }).then(
                () => {},
                (error: unknown) => problem.set(reasonOf(error)),
            ),
        ),
        stop: () => over.abort(),
    };
}

/** 一帧的画面能直接显示的地址。 */
export const pictureIn = ({ data }: TakeoverFrame): string => `data:image/jpeg;base64,${data}`;

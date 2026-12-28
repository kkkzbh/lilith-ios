/**
 * 一起玩一次游戏，从认出游戏到它关掉：把看到的一段段交给 Bot，拿回她的心情和想说的话，挑空当说出来。
 *
 * 看懂画面、想说什么、记住经过都在 Bot 那边；这里只管此时此刻：画面换了没有，配音停了没有，对方是不是正要打字。感官从哪里
 * 来、话怎么说都由外面给，所以也能拿录像在命令行里试，见 `replay.mjs`。
 */
import type { AppMood, AppRemark, AppWatched } from '../../../src/host/app/contract';
import { Aside, type Offer } from './aside';

/** 连续这么多段没有送到，就告诉对方。 */
const FAILURES_TO_REPORT = 3;

/** 感官说的一件事，和 `ext/lilith-senses` 的 `Event` 一样。 */
type Sensed =
    | ({ readonly type: 'segment'; readonly index: number } & Omit<AppWatched, 'subject' | 'play'>)
    | { readonly type: 'opening'; readonly open: boolean }
    | { readonly type: 'burst' | 'scene' };

/** 看着游戏的感官。 */
export interface Eyes {
    /** 等下一件事，是一行 JSON；看完了时为 null，没能好好看完时抛出。 */
    readonly next: () => Promise<string | null>;
    /** 提一个要求，写法见 `ext/lilith-senses` 的说明。 */
    readonly ask: (order: string) => void;
}

/** 一次游戏需要的内容。 */
export interface PlayOptions {
    readonly eyes: Eyes;
    /** 哪一次，见 {@link AppWatched.play}。 */
    readonly id: string;
    readonly game: string;
    /** 把一段交给 Bot。 */
    readonly look: (seen: AppWatched) => Promise<AppRemark>;
    /** 告诉 Bot 这一次不玩了。 */
    readonly end: () => Promise<unknown>;
    /** 她是不是没在说话。 */
    readonly free: () => boolean;
    readonly onMood: (mood: AppMood) => void;
    /** 有话想说：先准备好，完成后再找空当。 */
    readonly prepare: (offer: Offer) => Promise<void>;
    /** 说出来。 */
    readonly onSay: (offer: Offer) => void;
    /** 游戏里突然一声巨响。 */
    readonly onBurst: () => void;
    /** 出了要告诉对方的问题。 */
    readonly onProblem: (problem: string) => void;
}

/** 正在进行的一次。 */
export interface Play {
    /** 对方点进或离开输入框。他多半是看到了什么才点的，先把那时的画面留着，说了才用。 */
    setTyping(on: boolean): void;
    /** 对方把话说出来了。 */
    spoke(): void;
    /** 不说了，例如正要回答对方。 */
    hush(): void;
    /** 她说完了一句别的。 */
    finished(): void;
    /** Bot 要现在的画面。 */
    show(): void;
    /** 看完、也告诉 Bot 之后完成；没能好好看完时是为什么，好好看完的是 null。 */
    readonly done: Promise<string | null>;
}

/** 开始一次。 */
export function startPlay(options: PlayOptions): Play {
    const { eyes, id, game } = options;
    const aside = new Aside(options.free, options.onSay);
    const looks = new Set<Promise<void>>();
    let typing = false;
    /** 对方说出来的话是点开输入框打的，那时的画面要一起交。 */
    let typed = false;
    /** 换了场景，或者对方说了话：在这之前看到的，不该再说。 */
    let turn = 0;
    let latest = 0;
    /** 最近想说的一句是看哪一段想到的。 */
    let thought = 0;
    let failures = 0;

    async function look(index: number, seen: AppWatched): Promise<void> {
        const mine = turn;
        try {
            const { mood, offer, problem } = await options.look(seen);
            failures = 0;
            // 后看的先想完了，前面的就不要了
            if (index < latest) return;
            latest = index;
            if (mood) options.onMood(mood);
            if (problem) options.onProblem(problem);
            if (!offer || mine !== turn) return;
            thought = index;
            // 只留最新的一句
            aside.drop();
            await options.prepare(offer);
            if (mine === turn && thought === index) aside.offer(offer);
        } catch (error) {
            failures += 1;
            console.warn(`第 ${index} 段没有送到 Bot：${String(error)}`);
            if (failures === FAILURES_TO_REPORT) options.onProblem('看到的一直送不到 Bot');
        }
    }

    const hush = () => {
        turn += 1;
        aside.drop();
    };

    async function run(): Promise<string | null> {
        let broken: string | null = null;
        try {
            for (;;) {
                const line = await eyes.next();
                if (line === null) break;
                const event = JSON.parse(line) as Sensed;
                if (event.type === 'segment') {
                    const { type: _, index, ...seen } = event;
                    const subject = { kind: 'game', name: game } as const;
                    const work = look(index, { subject, play: id, ...seen });
                    looks.add(work);
                    void work.then(() => looks.delete(work));
                } else if (event.type === 'opening') aside.setOpen(event.open);
                else if (event.type === 'burst') options.onBurst();
                else hush();
            }
        } catch (error) {
            broken = error instanceof Error ? error.message : String(error);
        }
        hush();
        await Promise.all(looks);
        try {
            await options.end();
        } catch {
            // Bot 没开、这台设备刚被断开时不要紧，它自己也会发现不看了
        }
        return broken;
    }

    return {
        setTyping(on) {
            typing = on;
            if (on) eyes.ask('keep');
        },
        spoke() {
            typed = typing;
            hush();
        },
        hush,
        finished: () => aside.attempt(),
        show() {
            eyes.ask(typed ? 'ask since' : 'ask');
            typed = false;
        },
        done: run(),
    };
}

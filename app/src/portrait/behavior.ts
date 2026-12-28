/**
 * 头像怎么回应对方：该不该开口、挑哪句话说、看向哪里、认出摸头。只有判断，不碰页面。
 */
import type { AppLine } from '../../../src/host/app/contract';

/** 她的样子跟着什么变：闲着、有事在做、在等对方回应、连接断了。 */
export type MoodName = 'idle' | 'busy' | 'asking' | 'offline';

/**
 * 她开口的场合，每一种都由一件刚发生的事引出。
 *
 * - `touch`、`rub`：被点了一下、被摸头；
 * - `greet`：对方好一阵没来，又来了；
 * - `listen`：安静了一阵，对方开始打字；
 * - `thinking`：对方的话还没回，想得有点久；
 * - `take`：接下一件事，派出了任务或定了时；
 * - `asking`：有事等对方回应；
 * - `agreed`、`declined`：对方回应了，或者没答应；
 * - `stopped`：任务被停下了；
 * - `done`、`failed`：任务做成了、没做成；
 * - `due`：对方让它到点提醒的事到点了；
 * - `fresh`：清除了上下文，重新开始；
 * - `reconnected`：断开一阵之后又连上了。
 */
export type Occasion =
    | 'touch'
    | 'rub'
    | 'greet'
    | 'listen'
    | 'thinking'
    | 'take'
    | 'asking'
    | 'agreed'
    | 'declined'
    | 'stopped'
    | 'done'
    | 'failed'
    | 'due'
    | 'fresh'
    | 'reconnected';

const MINUTE = 60_000;
/** 说完一句，至少隔这么久才说下一句（毫秒）；有要紧事时不等。 */
const BREATH_MS = 8_000;

/**
 * 一个场合怎么开口。
 *
 * - `apart`：同一个场合至少隔多久说一次（毫秒）；
 * - `cuts`：可以打断正在说的话；
 * - `alone`：对方不在旁边也说。
 */
interface Manner {
    readonly apart?: number;
    readonly cuts?: true;
    readonly alone?: true;
}

const MANNERS: Readonly<Record<Occasion, Manner>> = {
    touch: { cuts: true },
    rub: { cuts: true },
    greet: {},
    listen: {},
    thinking: { apart: 15 * MINUTE },
    take: { apart: 3 * MINUTE },
    asking: { apart: MINUTE, cuts: true },
    agreed: {},
    declined: {},
    stopped: {},
    // 几件事常常一起做完，说一次就够。
    done: { apart: MINUTE / 2, cuts: true },
    failed: { apart: MINUTE / 2, cuts: true },
    due: { cuts: true, alone: true },
    fresh: {},
    reconnected: { apart: 30 * MINUTE },
};

/** 该不该开口：对方在不在旁边、刚说过没有。 */
export class Manners {
    private readonly last = new Map<Occasion, number>();
    private spokeAt = -Infinity;

    /**
     * 有件事发生了，说不说。答应了就算说过。
     *
     * @param occasion - 场合。
     * @param now - 现在。
     * @param nearby - 对方就在旁边。
     */
    allow(occasion: Occasion, now: number, nearby: boolean): boolean {
        const { apart = 0, cuts, alone } = MANNERS[occasion];
        if (!nearby && !alone) return false;
        if (now - (this.last.get(occasion) ?? -Infinity) < apart) return false;
        if (!cuts && now - this.spokeAt < BREATH_MS) return false;
        this.last.set(occasion, now);
        this.spokeAt = now;
        return true;
    }
}

type Timed = Partial<Pick<AppLine, 'hours' | 'text'>>;

/** 挑台词：同一个场合的话说完一轮才会重复。 */
export class LineBag {
    private readonly unsaid = new Map<readonly Timed[], Timed[]>();
    private readonly random: () => number;

    /**
     * @param random - 0 到 1 之间的随机数。
     */
    constructor(random: () => number = Math.random) {
        this.random = random;
    }

    /**
     * 挑一句这个钟点能说的。
     *
     * @param lines - 可以说的话。
     * @param at - 现在。
     * @returns 挑中的；没有合适的时为 null。
     */
    pick<Some extends Timed>(lines: readonly Some[], at: Date): Some | null {
        const fitting = lines.filter(({ hours }) => !hours || within(hours, at));
        const unsaid = this.unsaid.get(lines) ?? [];
        const left = fitting.filter((line) => unsaid.includes(line));
        const choices = left.length > 0 ? left : fitting;
        const chosen = choices[Math.floor(this.random() * choices.length)] ?? null;
        this.unsaid.set(
            lines,
            choices.filter((line) => line !== chosen),
        );
        return chosen;
    }
}

/** 一个时刻在不在 `HH:MM` 到 `HH:MM` 之间，可以跨过半夜。 */
function within([from, to]: readonly [string, string], at: Date): boolean {
    const [hour, minute] = [at.getHours(), at.getMinutes()].map((part) =>
        String(part).padStart(2, '0'),
    );
    const now = `${hour}:${minute}`;
    return from <= to ? from <= now && now <= to : from <= now || now <= to;
}

/** 离头像多远（像素）时，视线差不多转到头。 */
const FAR = 420;

/**
 * 看向页面上的一处：近处转得明显，越远越接近转到头。
 *
 * @param from - 头像的中心。
 * @param to - 要看的地方。
 * @returns 左右和上下，各在 -1 到 1 之间，右和上为正。
 */
export function gazeAt(
    from: { readonly x: number; readonly y: number },
    to: { readonly x: number; readonly y: number },
): readonly [number, number] {
    const [right, up] = [to.x - from.x, from.y - to.y];
    const distance = Math.hypot(right, up);
    if (distance === 0) return [0, 0];
    const turn = Math.tanh((1.5 * distance) / FAR) / distance;
    return [right * turn, up * turn];
}

/** 来回这么多趟算摸头，每趟至少移动头像宽度的这么多。 */
const [SWINGS, SPAN] = [3, 0.12];

/** 认出摸头：不按键，在头像上来回晃。 */
export class RubGesture {
    private last: number | null = null;
    private way = 0;
    private far = 0;
    private swings = 0;

    /**
     * 指针在头像上动了一下。
     *
     * @param x - 横坐标，以头像的宽度为 1。
     * @returns 刚好来回够了时为 true，之后重新数。
     */
    move(x: number): boolean {
        const step = x - (this.last ?? x);
        this.last = x;
        if (step === 0) return false;
        if (Math.sign(step) !== this.way) {
            this.way = Math.sign(step);
            this.far = 0;
        }
        const before = this.far;
        this.far += Math.abs(step);
        if (before >= SPAN || this.far < SPAN) return false;
        this.swings += 1;
        if (this.swings < SWINGS) return false;
        this.swings = 0;
        return true;
    }

    /** 指针离开了，或者按下了键。 */
    reset(): void {
        this.last = null;
        this.way = this.far = this.swings = 0;
    }
}

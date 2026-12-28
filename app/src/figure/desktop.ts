/**
 * 桌面上的她：在不在、站在哪、多大、什么姿势。她只在一处，在桌面上时对话窗口里就没有。样子由 `lilith-native` 画，见
 * `figure/mod.rs`；站哪里怎么算见 `ground.ts`；窗口见 `window.tsx`。
 *
 * 姿势和位置每次都由现在的情况重新算出来，不一步步切换，怎么被打断都不会停在不对的样子上。
 */
import { batch, type Bounds, computed, effect, platform, signal, Storage, untracked } from 'nsh';
import { Application, displays, isAvailable } from 'nsh/desktop';
import { Desk, type DeskWindow } from 'lilith-native';
import { account, reading } from '../bot/account';
import { agent, connected } from '../bot/chat';
import { picture } from '../bot/downloads';
import { recall } from '../bot/kept';
import {
    type Box,
    fits,
    hideout,
    keepSeen,
    type Point,
    ride,
    screenAt,
    settle,
    type Standing,
    stepDown,
} from './ground';

/** `[左, 上, 宽, 高]`，相对她的脚下，以平时那么高的她为准。 */
type Area = readonly [number, number, number, number];
/** 她每种姿势占哪些地方，读好动作文件才知道。 */
export interface Shape {
    readonly height: number;
    /** 最多画到哪里。 */
    readonly reach: Area;
    readonly postures: Readonly<
        Record<
            string,
            {
                /** 平时画到哪里，偶尔飘出去的不算。 */
                readonly outline: Area;
                readonly touch: Area;
                readonly areas: Readonly<Record<string, Area>>;
            }
        >
    >;
}

/**
 * 存在电脑上的：在不在桌面上，站在哪块屏幕的哪里、哪个窗口上，多大。脚下和窗口都从那块屏幕的左上角数起：屏幕重新排过，
 * 它们也一起挪了。
 */
interface Kept {
    readonly out: boolean;
    readonly screen: string;
    readonly x: number;
    readonly y: number;
    readonly seat: Standing['seat'];
    readonly size: number;
}
const KEPT = 'figure';
const [SMALLEST, LARGEST] = [0.4, 1.8];
/** 滚轮一格变多少。 */
const WHEEL_STEP = 1.08;
/** 没放过的时候站在屏幕的右下角，离右边和下边多远。 */
const CORNER = { x: 240, y: 24 };

const outNow = signal(false);
/** 读过上次存着的了。 */
const read = signal(false);
/** 她这么久（毫秒）还没出来，就不等了，先打开对话窗口。 */
const LAUNCH_MS = 3_000;
const late = signal(false);
/** 最近一次把她放在哪，没放过时为 null；之后窗口动了、屏幕变了，站在哪由 {@link standing} 接着算。 */
const placed = signal<Standing | null>(null);
const sizeNow = signal(1);
/** 从哪个动作文件读出来的，和她占多大。 */
const shapeOf = signal<{ readonly src: string; readonly shape: Shape } | null>(null);
/** 她现在的姿势，和该换成的；拎在手里。 */
const posed = signal('stand');
const wanted = signal('stand');
const heldNow = signal(false);
/** 躲到屏幕边上时原来站多高，没躲时为 null。原来站的地方照样算着，回来时就在那里。 */
const tucked = signal<number | null>(null);
/** 她看不见时挪过几次窗口。 */
const arrivedNow = signal(0);
/** 留出放得下多大的她：改窗口大小要重新铺画面，平时只留到原大，要更大时一次留够。 */
const roomNow = signal(1);
const listing = signal<{ readonly read: () => readonly DeskWindow[] | null } | null>(null);
/** 桌面上的窗口；还不知道，或者说不上来时为 null。 */
const windows = () => listing()?.read() ?? null;

/** 窗口能放在桌面的哪里由我们定，拎着走时也知道；目前只有 Linux。 */
const ABLE = isAvailable && platform.os === 'linux';

/** 动作文件在本机的地址；这台设备上站不出来、没连着 Bot、它没给，或者还没下载好时为 null。换皮肤时，新的下载好才换。 */
const moves = computed<string | null>((last) => {
    const source = ABLE && account() ? agent()?.portrait?.desktop : null;
    return source ? (picture(connected(), source)() ?? last ?? null) : null;
});
/** 这台电脑上她站得出来。 */
export const canStepOut = () => moves() !== null;
/** 她在桌面上。 */
export const out = computed(() => outNow() && moves() !== null);
/** 在桌面上时，用哪个动作文件画她；不在时为 null。 */
export const figureSrc = () => (out() ? moves() : null);
/** 知道刚打开时该是什么样了：她要么已经在桌面上，要么不会马上出来。 */
export const launched = computed(
    () => read() && (!outNow() || out() || late() || (account() === null && !reading())),
);
export const size = () => sizeNow();
export const held = () => heldNow();
export const arrived = () => arrivedNow();

/** 她占多大；换了动作文件，新的读好之前不知道。回到窗口里时还记着，下次出来一开始就在对的地方。 */
const shapeNow = computed(() => {
    const [known, src] = [shapeOf(), figureSrc()];
    return known && (src === null || known.src === src) ? known.shape : null;
});

/** 她正做着的姿势占的地方。 */
export const spots = computed(() => {
    const [known, now] = [shapeNow(), posed()];
    return known?.postures[now] ?? null;
});

const screens = () =>
    displays().map(({ id, primary, bounds: { origin, size } }) => ({
        id,
        primary,
        ...origin,
        ...size,
    }));

const scaled = ([x, y, width, height]: Area): Box => ({
    x: x * sizeNow(),
    y: y * sizeNow(),
    width: width * sizeNow(),
    height: height * sizeNow(),
});

const plus = (at: Point, by: Point): Point => ({ x: at.x + by.x, y: at.y + by.y });
const minus = (at: Point, by: Point): Point => ({ x: at.x - by.x, y: at.y - by.y });

/** 主屏幕的右下角。 */
const corner = computed<Standing>(() => {
    const all = screens();
    const screen = all.find(({ primary }) => primary) ?? all[0];
    const at = screen && { x: screen.width - CORNER.x, y: screen.height - CORNER.y };
    return { foot: at ? plus(at, screen) : { x: 0, y: 0 }, seat: null };
});

/** 站在这里露得太少时，拉回来一点的地方。坐着的已经照坐着算，不看还没坐下时有多高。 */
function seen(foot: Point, sitting = false): Point {
    const body = (sitting ? shapeNow()?.postures.sit : spots())?.touch;
    return body ? keepSeen(foot, scaled(body), screens()) : foot;
}

/** 从放下的地方起，跟着脚下的窗口一路走到了哪。 */
const riding = computed<{ readonly from: Standing; readonly now: Standing }>((last) => {
    const [from, all] = [placed() ?? corner(), windows()];
    const before = last?.from === from ? last.now : from;
    // 还不知道有哪些窗口时，先当脚下的那个还在
    if (!before.seat || !all) return { from, now: before };
    const now = ride(before, all);
    // 坐不下、站到了屏幕下边时，那个窗口没了：就留在下边
    if (now.seat || sits(now.foot)) return { from, now };
    return { from, now: { foot: stepDown(now.foot, CORNER.y, screens()), seat: null } };
});

/** 坐在这个窗口的上沿，头不会到屏幕外面。看的总是坐着有多高，不看现在的姿势：不然坐下、站起来会来回换。 */
const sits = (foot: Point): boolean => under(foot, 'sit');

const under = (foot: Point, posture: string): boolean =>
    fits(foot, -(shapeNow()?.postures[posture]?.touch[1] ?? 0) * sizeNow(), screens());

/**
 * 她站在哪。屏幕拔掉了，或者换成了占地方不一样的姿势，露得太少时拉回来一点；坐着的窗口最大化了，先站到屏幕的下边。
 */
const standing = computed<Standing>(() => {
    const [{ now }, from] = [riding(), tucked()];
    const tall = -(shapeNow()?.postures.peek?.touch[1] ?? 0) * sizeNow();
    if (from !== null) return { foot: hideout(from, tall, screens()), seat: now.seat };
    if (heldNow()) return now;
    if (now.seat && !sits(now.foot)) {
        return { foot: stepDown(now.foot, CORNER.y, screens()), seat: null };
    }
    const foot = seen(now.foot, now.seat !== null);
    return foot === now.foot ? now : { foot, seat: now.seat };
});

/** 坐着的窗口离屏幕上边不够她站着：不能先站在那里再坐下。 */
export const cramped = computed(() => {
    const { foot, seat } = standing();
    return seat !== null && !under(foot, 'stand');
});

/** 她脚下在桌面的哪里，和她平时画到哪里；还不知道时为 null。 */
export const standsAt = (): Point => standing().foot;
export const outline = (): Box | null => {
    const now = spots();
    return now && scaled(now.outline);
};
/** 她在哪块屏幕上。 */
export const herScreen = computed<Box | null>(() => {
    const body = spots()?.touch;
    if (!body) return null;
    const { x, y, width, height } = scaled(body);
    return screenAt(screens(), plus(standing().foot, { x: x + width / 2, y: y + height / 2 }));
});
/** 桌面上的这一点也在那块屏幕上。 */
export function onHerScreen(at: Point): boolean {
    const [screen, all] = [herScreen(), screens()];
    if (!screen) return false;
    const other = screenAt(all, at);
    return other !== null && other.x === screen.x && other.y === screen.y;
}
/** 那块屏幕上正全屏放着东西。 */
export const covered = computed(() => {
    const screen = out() ? herScreen() : null;
    if (!screen) return false;
    const [x, y] = [screen.x + screen.width / 2, screen.y + screen.height / 2];
    const there = windows()?.filter(
        (one) => x >= one.x && x < one.x + one.width && y >= one.y && y < one.y + one.height,
    );
    return there?.at(-1)?.full ?? false;
});

/** 知道她占多大了，画得出来。 */
export const sized = computed(() => shapeNow() !== null);
/** 她坐在一个窗口上沿。 */
export const seated = computed(() => standing().seat !== null);
/** 她会不会这种姿势。 */
export const can = (posture: string): boolean => posture in (shapeNow()?.postures ?? {});
/** 换成这种姿势，由 `life.ts` 定。 */
export const pose = (posture: string): void => wanted.set(posture);
/** 她该是什么姿势。 */
export const posture = () => wanted();

/** 窗口里她的头上留多高，她说的话在那里。 */
export const HEADROOM = 230;
/** 窗口里她的脚下在哪。 */
export const feet = computed<Point>(() => {
    const [left, top] = shapeNow()?.reach ?? [0, 0];
    return { x: Math.round(-left * roomNow()), y: Math.round(-top * roomNow()) + HEADROOM };
});
/** 她的窗口在桌面的哪里；还不知道她占多大时为 null。 */
export const place = computed<Box | null>(() => {
    const reach = shapeNow()?.reach;
    if (!reach) return null;
    const [{ foot }, { x, y }] = [standing(), feet()];
    const [, , width, height] = reach.map((side) => Math.ceil(side * roomNow()));
    return {
        x: Math.round(foot.x) - x,
        y: Math.round(foot.y) - y,
        width: width!,
        height: height! + HEADROOM,
    };
});
/** 她所在的屏幕在她的窗口里从哪里到哪里；还不知道时为 null。 */
export const around = computed<Box | null>(() => {
    const [now, screen] = [place(), herScreen()];
    return now && screen && { ...screen, ...minus(screen, now) };
});

/** 从打开 App 起一直跟着走。 */
export function startFigure(): void {
    if (!ABLE) return read.set(true);
    setTimeout(() => late.set(true), LAUNCH_MS);
    void recall<Kept>(KEPT, (kept) => {
        if (kept) {
            if (!(kept.size >= SMALLEST && kept.size <= LARGEST)) throw new Error('大小不对');
            batch(() => {
                const all = untracked(screens);
                const screen =
                    all.find(({ id }) => id === kept.screen) ??
                    all.find(({ primary }) => primary) ??
                    all[0];
                if (screen) {
                    const { seat } = kept;
                    placed.set({
                        foot: plus(kept, screen),
                        seat: seat && { ...seat, ...plus(seat, screen) },
                    });
                }
                sizeNow.set(kept.size);
                outNow.set(kept.out);
            });
        }
        read.set(true);
        // 被脚下的窗口带着走了，停下来一会儿也记住
        let later: ReturnType<typeof setTimeout> | undefined;
        effect(() => {
            const { from, now } = riding();
            clearTimeout(later);
            if (now !== from) later = setTimeout(save, 1_000);
        });
    });
    void Desk.windows().then((read) => listing.set({ read }));
    effect(() => {
        const on = out();
        // 她在桌面上时，关掉对话窗口不算退出
        Application.setQuitMode(on ? 'explicit' : 'lastWindowClosed');
        void Desk.follow(on);
    });
    Application.on('quit', () => Desk.follow(false));
}

/** 从对话窗口站到桌面上；或者回到窗口里。 */
export function stepOut(): void {
    outNow.set(true);
    save();
}
export function stepIn(): void {
    batch(() => {
        outNow.set(false);
        tucked.set(null);
    });
    save();
}

/** 读好了动作文件 `src`，知道她占多大。 */
export function known(src: string, shape: Shape): void {
    batch(() => {
        roomNow.set(sizeNow() > 1 ? LARGEST : 1);
        // 一画出来就是该有的姿势，换皮肤之前躲着的还躲着
        posed.set(wanted() in shape.postures ? wanted() : 'stand');
        tucked.set(wanted() === 'peek' ? standing().foot.y : null);
        shapeOf.set({ src, shape });
    });
}

/** 换成了这种姿势。 */
export const took = (posture: string) => posed.set(posture);

/** 换姿势换到一半，她看不见了：要躲就挪到屏幕边上，躲过的回到原来的地方。 */
export function moveUnseen(next: string): void {
    // 刚看不见就被拎起来了
    if (heldNow()) return;
    batch(() => {
        tucked.set(next === 'peek' ? standing().foot.y : null);
        arrivedNow.update((times) => times + 1);
    });
}

/** 拎起来了。 */
export function lift(): void {
    const { foot } = standing();
    batch(() => {
        heldNow.set(true);
        tucked.set(null);
        placed.set({ foot, seat: null });
    });
}

/** 放下了，她的窗口停在 `bounds`。 */
export function drop({ origin }: Bounds): void {
    batch(() => {
        heldNow.set(false);
        const foot = { x: origin.x + feet().x, y: origin.y + feet().y };
        const now = settle(foot, windows() ?? []);
        placed.set(now.seat && sits(now.foot) ? now : { foot: seen(foot), seat: null });
    });
    save();
}

/** 拎着的时候她的窗口没了，不会再有放下这一下。 */
export const letGo = () => heldNow.set(false);

/** 滚轮往上转了几格，往下是负的：变大或者变小一点，脚下不动。拎着的时候窗口跟着手走，先不变。 */
export function grow(notches: number): void {
    if (heldNow()) return;
    const next = sizeNow() * WHEEL_STEP ** notches;
    batch(() => {
        sizeNow.set(Math.min(LARGEST, Math.max(SMALLEST, next)));
        if (sizeNow() > roomNow()) roomNow.set(LARGEST);
    });
    save();
}

function save(): void {
    untracked(() => {
        const { foot, seat } = riding().now;
        const screen = screenAt(screens(), foot);
        const from = screen ?? { x: 0, y: 0 };
        const kept: Kept = {
            out: outNow(),
            screen: screen?.id ?? '',
            ...minus(foot, from),
            seat: seat && { ...seat, ...minus(seat, from) },
            size: sizeNow(),
        };
        void Storage.setItem(KEPT, JSON.stringify(kept));
    });
}

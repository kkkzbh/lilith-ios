/**
 * 宽窗口里右边那一栏：多宽，展开到了几成。
 *
 * 展开和收起由系统那边的一个数值推动，栏的位置、内容的浓淡、头像飞到哪里都从它算出来，不经过这里的代码，所以每一帧都
 * 有；中途再点一次，从当时的位置和速度折返。
 */
import {
    batch,
    computed,
    createAnimatedValue,
    effect,
    reduceMotion,
    signal,
    Storage,
    untracked,
    type ViewRef,
    windowSize,
} from 'nsh';
import { out as onDesktop } from '../figure/desktop';
import { sidePages, slidOut, split, unfolded } from '../routes';
import { onceDrawn } from '../ui/drawn';
import { UNFOLD, UNFOLD_MS } from '../ui/motion';

const [DEFAULT, NARROWEST] = [420, 340];
/** 再宽也给对话留这么多。 */
const CHAT_LEAST = 400;
const STORED = 'side-width';

/** 从 0 到 1，展开到了几成。 */
export const out = createAnimatedValue(0);

const wanted = signal(DEFAULT);
const between = (width: number) =>
    Math.max(NARROWEST, Math.min(Math.round(width), windowSize().width - CHAT_LEAST));
/** 右边那一栏多宽。 */
export const sideWidth = computed(() => between(wanted()));
/** 动起来了：对话给它让位。比 {@link unfolded} 晚，要等这一栏画好。 */
const making = signal(untracked(unfolded));
/** 对话右边让出多宽；一开始动就让到位，路上由动画补。 */
export const roomForSide = () => (making() ? sideWidth() : 0);

/** 改宽度，超出范围时取最接近的。 */
export function resize(width: number): void {
    wanted.set(untracked(() => between(width)));
}
export const resetWidth = (): void => resize(DEFAULT);
/** 改完了，记住。 */
export const keepWidth = (): void => void Storage.setItem(STORED, String(untracked(wanted)));

interface Point {
    readonly x: number;
    readonly y: number;
}

const flyingNow = signal(false);
/** 头像正在对话顶上和首页之间飞；两头的都先不显示。她在桌面上时没有东西可飞。 */
export const flying = () => flyingNow() && !onDesktop();
/** 首页上的她正中在哪里，头像飞到那里。 */
export const seat = { x: createAnimatedValue(0), y: createAnimatedValue(0) };
/** 同一处，离右边算起，窗口变宽变窄时不变；首页没开着时为 null。 */
const seated = signal<Point | null>(null);
export const seatedAt = (): Point | null => {
    const at = seated();
    return at && { x: windowSize().width - at.x, y: at.y };
};
let her: ViewRef | null = null;
const homeShown = () => {
    const top = sidePages().at(-1);
    return top?.page === 'screen' && top.home;
};

/** 首页上的她摆好了，或者挪了位置。 */
export async function sit(view: ViewRef | null): Promise<void> {
    her = view;
    if (!view) return seated.set(null);
    const at = await view.measure();
    if (!at || her !== view) return;
    const { width, height } = at.bounds.size;
    const [x, y] = [at.pagePosition.x + width / 2, at.pagePosition.y + height / 2];
    // 飞的路上首页的内容才读到，她往上挪了：转过去，不跳
    const moved = flyingNow() && seated() !== null;
    for (const [value, to] of [
        [seat.x, x],
        [seat.y, y],
    ] as const) {
        if (moved) void value.spring(to, UNFOLD);
        else value.set(to);
    }
    seated.set({ x: windowSize().width - x, y });
}

/**
 * 跟着开着的页展开和收起。在画两栏的部件里叫一次。
 *
 * @param make - 让对话这一块滑到新的宽度，和展开同一条曲线。
 */
export function followSide(make: (motion: typeof UNFOLD) => void): void {
    void Storage.getItem(STORED).then((stored) => {
        if (stored) wanted.set(Number(stored) || DEFAULT);
    });
    let two = untracked(split);
    effect(() => {
        const [now, open] = [split(), unfolded()];
        const arranged = now !== two;
        two = now;
        return untracked(() => {
            const land = () =>
                batch(() => {
                    flyingNow.set(false);
                    if (!open) slidOut();
                });
            // 换成两栏时本来就开着，不用再展开一次
            if (arranged || reduceMotion()) {
                making.set(open);
                out.set(open ? 1 : 0);
                return land();
            }
            if (open) {
                // 第一次打开时，建好这一栏要不少工夫；画出来了再动，路上才不会停住、又一下跳过去
                let timer: ReturnType<typeof setTimeout> | undefined;
                const cancel = onceDrawn(() => {
                    make(UNFOLD);
                    batch(() => {
                        making.set(true);
                        flyingNow.set(homeShown());
                    });
                    void out.spring(1, UNFOLD);
                    timer = setTimeout(land, UNFOLD_MS);
                });
                return () => {
                    cancel();
                    clearTimeout(timer);
                };
            }
            make(UNFOLD);
            making.set(false);
            void out.spring(0, UNFOLD);
            if (!flyingNow() && homeShown()) {
                // 首页上的她已经滚出去了，就不必再飞回来
                void sit(her).then(() => flyingNow.set(!unfolded() && (seated()?.y ?? 0) > 0));
            }
            const timer = setTimeout(land, UNFOLD_MS);
            return () => clearTimeout(timer);
        });
    });
}

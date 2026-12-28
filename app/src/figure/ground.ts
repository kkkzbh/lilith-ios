/**
 * 她站在桌面的哪里：能站到窗口的上沿，窗口动了跟着走，怎么拖都不会找不回来。只算位置，不碰窗口。位置都用逻辑像素，
 * 全部屏幕共用一套坐标，右和下为正。
 */
export interface Point {
    readonly x: number;
    readonly y: number;
}
export interface Box extends Point {
    readonly width: number;
    readonly height: number;
}
/** 桌面上的一个窗口。 */
export interface Window extends Box {
    readonly id: string;
}
/** 站在哪个窗口上，它上次在哪。 */
export type Seat = Window;
/** 站的地方：脚下的那一点，和站在哪个窗口上；没站在窗口上时 `seat` 为 null。 */
export interface Standing {
    readonly foot: Point;
    readonly seat: Seat | null;
}

/** 至少露出这么多，免得拖出屏幕后找不回来。 */
const KEEP_VISIBLE = 100;
/** 放下时脚离窗口上沿这么近就算站在上面，离窗口两角至少这么远。 */
export const REACH = 28;
const INSET = 30;

const clamp = (value: number, from: number, to: number) => Math.max(from, Math.min(value, to));
const right = ({ x, width }: Box) => x + width;
const bottom = ({ y, height }: Box) => y + height;

/** 离一个点最近的屏幕，点就在里面时是它；没有屏幕时为 null。 */
export function screenAt<Screen extends Box>(screens: readonly Screen[], at: Point): Screen | null {
    let [nearest, least]: [Screen | null, number] = [null, Infinity];
    for (const screen of screens) {
        const away =
            Math.abs(at.x - clamp(at.x, screen.x, right(screen) - 1)) +
            Math.abs(at.y - clamp(at.y, screen.y, bottom(screen) - 1));
        if (away < least) [nearest, least] = [screen, away];
    }
    return nearest;
}

/** 脚下是哪个窗口的上沿，差不超过 `reach`；被上面的窗口挡住了那里就不算。`windows` 从下往上。 */
export function edgeUnder<One extends Window>(
    foot: Point,
    windows: readonly One[],
    reach: number,
): One | null {
    for (const window of [...windows].reverse()) {
        const inside = foot.x >= window.x + INSET && foot.x <= right(window) - INSET;
        if (inside && Math.abs(foot.y - window.y) <= reach) return window;
        const over =
            foot.x >= window.x &&
            foot.x < right(window) &&
            foot.y >= window.y - reach &&
            foot.y < bottom(window);
        if (over) return null;
    }
    return null;
}

/** 在这里放下：正好在一个窗口的上沿就站上去。 */
export function settle(foot: Point, windows: readonly Window[], reach = REACH): Standing {
    const seat = edgeUnder(foot, windows, reach);
    return { foot: seat ? { x: foot.x, y: seat.y } : foot, seat };
}

/** 窗口变了：站着的那个动了就跟着走，没了或者被盖住就算下来了，留在原处。 */
export function ride({ foot, seat }: Standing, windows: readonly Window[]): Standing {
    const now = windows.find(({ id }) => id === seat?.id);
    if (!seat || !now) return { foot, seat: null };
    const resized = now.width !== seat.width || now.height !== seat.height;
    const x = foot.x + (resized ? 0 : now.x - seat.x);
    const from = now.x + INSET;
    const moved = {
        x: clamp(x, from, Math.max(from, right(now) - INSET)),
        y: foot.y + now.y - seat.y,
    };
    return settle(moved, windows, 1);
}

/**
 * 她快要离开所有屏幕时拉回来一点：左右至少露出一截，上下总看得到头。`body` 是她占的地方，相对脚下。
 */
export function keepSeen(foot: Point, body: Box, screens: readonly Box[]): Point {
    const now = { ...body, x: foot.x + body.x, y: foot.y + body.y };
    // 站在两块屏幕中间时，各块上露出来的头加在一起算
    const shown = screens
        .map((one) => ({
            wide: Math.min(right(now), right(one)) - Math.max(now.x, one.x),
            tall: Math.min(now.y + KEEP_VISIBLE, bottom(one)) - Math.max(now.y, one.y),
        }))
        .filter(({ wide, tall }) => wide > 0 && tall > 0);
    const [wide, tall] = [
        shown.reduce((sum, one) => sum + one.wide, 0),
        shown.reduce((sum, one) => sum + one.tall, 0),
    ];
    if (wide >= KEEP_VISIBLE && tall >= KEEP_VISIBLE) return foot;
    const middle = { x: now.x + now.width / 2, y: now.y + now.height / 2 };
    const screen = screenAt(screens, middle);
    if (!screen) return foot;
    const aside =
        Math.max(0, screen.x + KEEP_VISIBLE - right(now)) +
        Math.min(0, right(screen) - KEEP_VISIBLE - now.x);
    const top = clamp(now.y, screen.y, bottom(screen) - KEEP_VISIBLE);
    return { x: foot.x + aside, y: foot.y + top - now.y };
}

/** 坐在这里，头还在屏幕里；`tall` 是坐着时头顶离坐的地方多高。没有屏幕时算坐得下。 */
export function fits(foot: Point, tall: number, screens: readonly Box[]): boolean {
    const top = { x: foot.x, y: foot.y - tall };
    const screen = screenAt(screens, top);
    return screen === null || top.y >= screen.y;
}

/** 坐的窗口顶到了屏幕上边，坐不下，先站到那块屏幕的下边，离边上 `up`；窗口挪回来她还坐在那里。 */
export function stepDown({ x, y }: Point, up: number, screens: readonly Box[]): Point {
    const screen = screenAt(screens, { x, y });
    return screen ? { x, y: bottom(screen) - up } : { x, y };
}

/** 在她的左边还是右边。 */
export type Side = 'left' | 'right';

/** 垫到她的轮廓里面多少：她的头发和手搭在上面。 */
const TUCK = 24;

/**
 * 挨着她放的一块东西放在哪：下边和她的脚齐平，一边垫在她身后，不出屏幕。原来那边还放得下就不换边，拖着她走才不会来回跳。
 *
 * @param foot - 她的脚下。
 * @param around - 她画到哪里，相对脚下。
 * @param size - 那块东西多大。
 * @param last - 原来在哪一边。
 */
export function nextTo(
    foot: Point,
    around: Box,
    size: { readonly width: number; readonly height: number },
    screen: Box,
    last: Side,
): Point & { readonly side: Side } {
    const left = foot.x + around.x + TUCK - size.width;
    const at = foot.x + right(around) - TUCK;
    const [fitsLeft, fitsRight] = [left >= screen.x, at + size.width <= right(screen)];
    const middle = foot.x + around.x + around.width / 2;
    const side =
        fitsLeft !== fitsRight
            ? fitsLeft
                ? 'left'
                : 'right'
            : fitsLeft
              ? last
              : middle > screen.x + screen.width / 2
                ? 'left'
                : 'right';
    const within = (value: number, start: number, end: number) =>
        Math.max(start, Math.min(value, end));
    return {
        side,
        x: Math.round(within(side === 'left' ? left : at, screen.x, right(screen) - size.width)),
        y: Math.round(within(foot.y - size.height, screen.y, bottom(screen) - size.height)),
    };
}

/** 躲在哪里：最左边的屏幕边上，只露出半边；`y` 是她原来站多高，`tall` 是她有多高。 */
export function hideout(y: number, tall: number, screens: readonly Box[]): Point {
    if (screens.length === 0) return { x: 0, y };
    const x = Math.min(...screens.map((screen) => screen.x));
    const screen = screenAt(screens, { x, y })!;
    return { x, y: clamp(y, screen.y + tall, bottom(screen) - 1) };
}

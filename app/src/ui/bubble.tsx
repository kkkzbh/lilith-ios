/**
 * 圆的框：说的话，和能点的回答。一圈线，右下角一道硬边的影子，画法和网页的 `.framed` 一样。
 *
 * 由两层纯色圆角叠成，不用阴影也不裁切：一屏有十来条，翻的时候要能直接画。里面那层往左上挪开一点，露出来
 * 的就是影子；它右上和左下的圆角小一些，影子才是从拐弯处慢慢变宽的。
 */
import { type JSX, View, type ViewRef } from 'nsh';

/**
 * 哪种颜色：对方的归 App，她的跟着皮肤走。`blank` 是还没写字的输入框，`waiting` 是它正等着写；`plain` 是平常的
 * 按钮，`primary` 是最要紧的那个，`danger` 是做了就回不来的。`taking` 是输入框上面正拖着文件，松手就带上。
 */
export type Tone =
    | 'mine'
    | 'theirs'
    | 'blank'
    | 'waiting'
    | 'taking'
    | 'plain'
    | 'primary'
    | 'danger';

const OUTSIDE: Record<Tone, string> = {
    mine: 'border-mine-line bg-mine-shade',
    theirs: 'border-theirs-line bg-theirs-shade',
    blank: 'border-mine-line bg-shade',
    waiting: 'border-primary bg-shade',
    taking: 'border-primary bg-mine-shade',
    plain: 'border-line bg-shade',
    primary: 'border-line bg-primary-strong',
    danger: 'border-destructive bg-destructive/22',
};
const INSIDE: Record<Tone, string> = {
    mine: 'bg-mine',
    theirs: 'bg-theirs',
    blank: 'bg-blank',
    waiting: 'bg-blank',
    taking: 'bg-mine',
    plain: 'bg-card',
    primary: 'bg-primary',
    danger: 'bg-card',
};
export const LINE = 1.5;
/** 对话里最外面的框都这么圆：说的话、图片、文件、卡片；套在它们里面的是 10。 */
const RADIUS = 16;
/** 只有一圈线、没有影子的框，图片、文件和卡片用。 */
export const FRAME = { borderWidth: LINE, borderRadius: RADIUS };
/** 这种框里铺到边的东西有多圆。 */
export const FILLING = RADIUS - LINE;

/** 两层框的颜色和圆角。 */
export function shapeOf(tone: Tone, shade: number, radius = RADIUS) {
    return {
        outside: OUTSIDE[tone],
        inside: INSIDE[tone],
        outer: { borderWidth: LINE, borderRadius: radius },
        inner: {
            marginRight: shade,
            marginBottom: shade,
            borderTopLeftRadius: radius - LINE,
            borderTopRightRadius: radius - LINE - shade,
            borderBottomLeftRadius: radius - LINE - shade,
            borderBottomRightRadius: radius,
        },
    };
}

export function Bubble(props: {
    ref?: (view: ViewRef) => void;
    tone: Tone;
    /** 影子露出多宽：说的话是 3，小选项是 1.5。 */
    shade?: number;
    /** 四角多圆，默认 16。 */
    radius?: number;
    /** 四周留多少。 */
    class?: string;
    /** 里面的东西会铺到边上，要跟着圆角裁掉。 */
    filled?: boolean;
    /** 占着位置、不显示。 */
    hidden?: boolean;
    onSize?: (size: { width: number; height: number }) => void;
    children?: JSX.Element;
}) {
    const shape = () => shapeOf(props.tone, props.shade ?? 3, props.radius);
    return (
        <View
            ref={(view: ViewRef) => props.ref?.(view)}
            // 里面的字再长也不超出外面给的宽度：到边就折行，一长串不断的字符也从中间断开
            class={`max-w-full ${shape().outside}`}
            onLayout={({ bounds }) => props.onSize?.(bounds.size)}
            style={{ ...shape().outer, opacity: props.hidden ? 0 : 1 }}
        >
            <View
                class={`${shape().inside} ${props.class ?? 'pt-[8.5px] pr-[12.5px] pb-[7.5px] pl-[15.5px]'}`}
                style={{ ...shape().inner, overflow: props.filled ? 'hidden' : 'visible' }}
            >
                {props.children}
            </View>
        </View>
    );
}

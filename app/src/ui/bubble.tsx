/**
 * 圆的框：说的话，和打字的地方。一圈线，右下角一道硬边的影子。
 *
 * 由纯色圆角叠成，不用阴影也不裁切：一屏有十来条，翻的时候要能直接画。最下面是影子的颜色；底色从左上角铺
 * 起，右边和下边让开一点，露出来的就是影子；它右上和左下的圆角小一些，影子才是从拐弯处慢慢变宽的。线最后画，
 * 盖住底色的边：底色要是叠在线上，拐弯处抗锯齿的边会吃掉一部分线，线只有一个像素宽时细得看得出来。
 */
import { type JSX, pixelRatio, View, type ViewRef } from 'nsh';

/**
 * 哪种颜色：对方的归 App，她的跟着皮肤走。`blank` 是还没写字的输入框，`waiting` 是它正等着写；`plain` 是列表外面
 * 的框。`taking` 是输入框上面正拖着文件，松手就带上。
 */
export type Tone = 'mine' | 'theirs' | 'blank' | 'waiting' | 'taking' | 'plain';

/** 线，和露在底色外面的影子。 */
const OUTSIDE: Record<Tone, { line: string; shade: string }> = {
    mine: { line: 'border-mine-line', shade: 'bg-mine-shade' },
    theirs: { line: 'border-theirs-line', shade: 'bg-theirs-shade' },
    blank: { line: 'border-mine-line', shade: 'bg-shade' },
    waiting: { line: 'border-primary', shade: 'bg-shade' },
    taking: { line: 'border-primary', shade: 'bg-mine-shade' },
    plain: { line: 'border-line', shade: 'bg-shade' },
};
const INSIDE: Record<Tone, string> = {
    mine: 'bg-mine',
    theirs: 'bg-theirs',
    blank: 'bg-blank',
    waiting: 'bg-blank',
    taking: 'bg-mine',
    plain: 'bg-card',
};
export const LINE = 1.5;
/** 对话里最外面的框都这么圆：说的话、图片、文件、卡片；套在它们里面的是 10。 */
const RADIUS = 16;
/** 只有一圈线、没有影子的框，文件和卡片用。 */
export const FRAME = { borderWidth: LINE, borderRadius: RADIUS };

/** 线在这块屏幕上实际多宽：和边框一样往下取整到像素，至少一个。让开线的地方要按它算，才和线对得齐。 */
export function drawnLine(): number {
    const ratio = pixelRatio();
    return Math.max(1, Math.floor(LINE * ratio + 1e-3)) / ratio;
}
/** 这种框里铺到边的东西有多圆。 */
export const filling = () => RADIUS - drawnLine();

/** 框的那一圈线，放在框里所有东西的后面，画在最上面。框自己不要再有边框。 */
export function Edge(props: { class: string; radius?: number; testID?: string }) {
    return (
        <View
            testID={props.testID}
            class={`absolute inset-0 ${props.class}`}
            style={{
                borderWidth: LINE,
                borderRadius: props.radius ?? RADIUS,
                pointerEvents: 'none',
            }}
        />
    );
}

/** 每一层的颜色和圆角。里面的东西离框的外边和有边框时一样远。 */
export function shapeOf(tone: Tone, shade: number, radius = RADIUS) {
    const line = drawnLine();
    return {
        line: OUTSIDE[tone].line,
        outside: OUTSIDE[tone].shade,
        inside: `border-transparent ${INSIDE[tone]}`,
        outer: { borderRadius: radius },
        inner: {
            // 左边和上边铺到线的下面，字让开线；右边和下边让开线和影子
            borderLeftWidth: line,
            borderTopWidth: line,
            marginRight: shade + line,
            marginBottom: shade + line,
            borderTopLeftRadius: radius,
            borderTopRightRadius: radius - shade,
            borderBottomLeftRadius: radius - shade,
            borderBottomRightRadius: radius,
        },
    };
}

export function Bubble(props: {
    ref?: (view: ViewRef) => void;
    tone: Tone;
    /** 影子露出多宽，说的话是 3。 */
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
    /** 底色那一层的名字后面加 `-inside`，线加 `-line`。 */
    testID?: string;
    /** 放在框外面、紧挨着它的，自己用绝对位置；鼠标指着框或者它，都算 `group/bubble` 被指着。 */
    beside?: JSX.Element;
    children?: JSX.Element;
}) {
    const shape = () => shapeOf(props.tone, props.shade ?? 3, props.radius);
    return (
        <View
            ref={(view: ViewRef) => props.ref?.(view)}
            testID={props.testID}
            // 里面的字再长也不超出外面给的宽度：到边就折行，一长串不断的字符也从中间断开
            class={`group/bubble max-w-full ${shape().outside}`}
            onLayout={({ bounds }) => props.onSize?.(bounds.size)}
            style={{ ...shape().outer, opacity: props.hidden ? 0 : 1 }}
        >
            <View
                testID={props.testID && `${props.testID}-inside`}
                class={`${shape().inside} ${props.class ?? 'pt-[8.5px] pr-[12.5px] pb-[7.5px] pl-[15.5px]'}`}
                style={{ ...shape().inner, overflow: props.filled ? 'hidden' : 'visible' }}
            >
                {props.children}
            </View>
            <Edge
                class={shape().line}
                radius={props.radius}
                testID={props.testID && `${props.testID}-line`}
            />
            {props.beside}
        </View>
    );
}

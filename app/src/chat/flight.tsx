/**
 * 刚发出的气泡从输入框移到对话里：一开始就是输入框的位置和大小，字也在原处，边移动边收成气泡，颜色
 * 也从输入框的慢慢换成气泡的。
 *
 * 对话里真正的气泡先占好位置、不显示，到了才换成它。刚发出的一条总在对话最底下，所以这一层贴着对话的底边：她探头、
 * 对话让出一条时一起移动，路上不用改去处，也不用等列表滚完。
 */
import {
    batch,
    computed,
    createMotion,
    effect,
    reduceMotion,
    signal,
    Text,
    untracked,
    View,
    type ViewRef,
} from 'nsh';
import { drawnLine, Edge, shapeOf, type Tone } from '../ui/bubble';
import { SETTLE, SETTLE_MS, SHED } from '../ui/motion';

interface Box {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}

/** 从哪里出发：输入框，和里面第一行字的左上角。横着从 {@link COLUMN} 的左边算起，竖着从对话发出以后的底边算起。 */
export interface Takeoff {
    /** 输入框那时是哪种颜色。 */
    readonly tone: Tone;
    readonly box: Box;
    readonly text: { readonly left: number; readonly top: number };
}

interface Flight {
    readonly id: string;
    readonly text: string;
    readonly from: Takeoff;
}

/** 说的话和输入框排在居中的一栏里，宽的窗口上两边空着；宽度和网页一样。 */
export const COLUMN_WIDTH = 728;
export const COLUMN = `w-full max-w-[${COLUMN_WIDTH}px] self-center`;
/** 这一栏离边上至少多远，对话最底下留多少，和对话页里写的一样。 */
export const [SIDE, FOOT] = [16, 28];
/** 气泡里的字离它的左边和上边多远，右边留多少，见 {@link Bubble}。 */
const INSET = { left: 15.5, top: 8.5, right: 12.5 };
const SHADE = 3;

const flights = signal<readonly Flight[]>([]);
/** 真正的气泡排好以后多大。 */
const sizes = signal<ReadonlyMap<string, { width: number; height: number }>>(new Map());

/** 这一条还在路上：对话里的先不显示。 */
export function isFlying(id: string): boolean {
    return flights().some((flight) => flight.id === id);
}

/** 从输入框出发。要和发送放在同一次更新里。 */
export function takeOff(id: string, text: string, from: Takeoff): void {
    if (!untracked(reduceMotion)) flights.update((all) => [...all, { id, text, from }]);
}

/** 对话里真正的气泡排好了。 */
export function landingReady(id: string, size: { width: number; height: number }): void {
    if (untracked(() => isFlying(id))) sizes.update((all) => new Map(all).set(id, size));
}

/** 和对话放在同一个框里，盖在对话上面。 */
export function Flights() {
    return (
        <View
            class="absolute right-0 bottom-0 left-0 h-0"
            style={{ paddingHorizontal: SIDE, pointerEvents: 'none' }}
        >
            <View class={COLUMN}>
                <Each of={flights()} key={({ id }) => id}>
                    {(flight) => <Flying flight={flight()} />}
                </Each>
            </View>
        </View>
    );
}

function Flying(props: { flight: Flight }) {
    const { id, text, from } = untracked(() => props.flight);
    let shell: ViewRef | undefined;
    const to = computed((): Box | null => {
        const size = sizes().get(id);
        if (!size) return null;
        // 输入框和这一栏一样宽
        const left = from.box.width - size.width;
        return { left, top: -FOOT - size.height, ...size };
    });
    // 知道停在哪里就出发
    effect(() => {
        if (to()) shell?.animateLayout(SETTLE);
    });
    effect(() => {
        const timer = setTimeout(
            () =>
                batch(() => {
                    flights.update((all) => all.filter((flight) => flight.id !== id));
                    sizes.update((all) => new Map([...all].filter(([key]) => key !== id)));
                }),
            SETTLE_MS,
        );
        return () => clearTimeout(timer);
    });
    const shape = shapeOf('mine', SHADE);
    const before = shapeOf(from.tone, SHADE);
    const shed = createMotion({ enter: SHED });
    const line = drawnLine();
    const words = () =>
        to()
            ? { left: line + INSET.left, top: line + INSET.top }
            : { left: from.text.left - from.box.left, top: from.text.top - from.box.top };
    // 一开始就按气泡的宽度折行，路上不重排
    const width = () => {
        const landed = to();
        const box = landed ?? from.box;
        return Math.ceil(box.width - line * 2 - SHADE - INSET.left - INSET.right) + 1;
    };
    return (
        <View
            ref={shell}
            accessibilityElementsHidden
            class={`absolute overflow-hidden ${shape.outside}`}
            style={{ ...shape.outer, ...(to() ?? from.box), pointerEvents: 'none' }}
        >
            <View class={`flex-1 ${shape.inside}`} style={shape.inner} />
            <Edge class={shape.line} />
            {/* 输入框的颜色盖在气泡的上面，渐渐隐去 */}
            <View
                class={`absolute inset-0 ${before.outside}`}
                style={{ ...before.outer, ...shed.style }}
            >
                <View class={`flex-1 ${before.inside}`} style={before.inner} />
                <Edge class={before.line} />
            </View>
            <Text
                class="absolute text-[15px] leading-[22px] text-mine-foreground select-none"
                style={{ ...words(), width: width() }}
            >
                {text}
            </Text>
        </View>
    );
}

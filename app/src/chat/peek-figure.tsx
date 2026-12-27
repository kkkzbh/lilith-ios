/**
 * 从输入框后面探出头来的她，旁边写着正在做什么；皮肤没带她时，换成一个星芒。贴着输入框的上沿，画在它上面：
 * 手搭在边上。
 *
 * 动作的数值照网页的 `PeekFigure.vue`。都交给系统播放，逐帧的图也只是换一换位置，不占界面的线程。
 */
import {
    computed,
    createMotion,
    Easing,
    effect,
    Image,
    type Motion,
    type MotionSpec,
    Text,
    untracked,
    View,
} from 'nsh';
import type { AppPeek } from '../../../src/host/app/contract';
import { agent } from '../bot/chat';
import { Icon } from '../ui/icon';
import { BREATHE, FADE, SHIMMER } from '../ui/motion';
import { listing } from './commands';
import type { Peek, Stage } from './peek';

/** 头顶上面留出跳起来的余地。 */
const JUMP = 10;
/** 每一格四周裁掉这么多：图缩放时，旁边一格的边会渗进来。 */
const EDGE = 1;
/** 换动作时先低一下头，抬起来已经是新的样子。 */
const NOD = { duration: 260, dip: 9, turn: 0.4 };
/** 手搭在边上，露出来的部分占手高的多少。 */
const PAW_BELOW = 0.42;

/** 一个动作：从现在的样子到这里。 */
const to = (channels: Partial<Record<'translateY' | 'scale', number>>, timing: object) =>
    ({
        keyframes: [{ ...channels, offset: 1 }],
        ...timing,
    }) as MotionSpec;

/** 身体在每一步升到哪里。 */
function standing({ shown, ears }: AppPeek): Record<Stage, MotionSpec> {
    return {
        gone: to({ translateY: shown }, { duration: 240, easing: [0.55, 0, 0.9, 0.5] }),
        ears: to({ translateY: shown - ears }, { duration: 240, easing: [0.2, 0.9, 0.3, 1.2] }),
        up: to({ translateY: 0 }, { duration: 440, easing: [0.3, 1.45, 0.5, 1] }),
        bye: to({ translateY: -5 }, { duration: 200, easing: [0.2, 0.9, 0.3, 1.6] }),
    };
}

/** 站着时轻轻起伏。 */
const BOB: MotionSpec = {
    keyframes: { translateY: [0, 3, 0] },
    delay: 500,
    duration: 2_800,
    easing: 'easeInOut',
    iterations: Infinity,
};
const DIP: MotionSpec = {
    keyframes: [
        { translateY: 0, easing: 'easeIn' },
        { translateY: NOD.dip, offset: NOD.turn, easing: 'easeOut' },
        { translateY: 0 },
    ],
    duration: NOD.duration,
};
/** 手：扒住、松开、使劲一撑、挥一挥。 */
const GRIP: MotionSpec = to(
    { scale: 1, translateY: 0 },
    { duration: 220, easing: [0.3, 1.6, 0.5, 1] },
);
const DROP: MotionSpec = to(
    { scale: 0, translateY: 5 },
    { duration: 120, delay: 140, easing: 'easeIn' },
);
const PUSH: MotionSpec = {
    keyframes: [
        { scaleX: 1, scaleY: 1 },
        { scaleX: 1.16, scaleY: 0.78, offset: 0.35 },
        { scaleX: 1, scaleY: 1 },
    ],
    duration: 360,
    easing: 'easeOut',
};
const WAVE: MotionSpec = {
    keyframes: [
        { translateX: 0, translateY: 0, rotate: 0 },
        { translateX: 3, translateY: -13, rotate: 16, offset: 0.25 },
        { translateX: 2, translateY: -14, rotate: -14, offset: 0.45 },
        { translateX: 3, translateY: -13, rotate: 16, offset: 0.65 },
        { translateX: 0, translateY: 0, rotate: 0, offset: 0.85 },
        { translateX: 0, translateY: 0, rotate: 0 },
    ],
    duration: 520,
    easing: 'easeInOut',
};

/** 逐帧播放：每一格停一会儿，直接换下一格，中间不滑动。 */
function cellsOf({ columns, size }: AppPeek, play: readonly number[]): MotionSpec['keyframes'] {
    const [width, height] = size;
    return [...play, play.at(-1)!].map((cell, index) => ({
        translateX: -(cell % columns) * width,
        translateY: -Math.floor(cell / columns) * height,
        offset: index / play.length,
    }));
}

/** 两只手有一阵不扒着边。 */
function slipping([from, till]: readonly [number, number], count: number, height: number) {
    const slip = 2 / count;
    const [holding, free] = [
        { opacity: 1, translateY: 0 },
        { opacity: 0, translateY: height * 0.7 },
    ];
    return [
        holding,
        { ...holding, offset: from / count },
        { ...free, offset: from / count + slip },
        { ...free, offset: till / count },
        { ...holding, offset: till / count + slip },
        holding,
    ];
}

export function PeekFigure(props: { peek: Peek }) {
    return (
        <View
            class="absolute right-3 bottom-full left-3 flex-row items-end gap-[6px]"
            // 命令列表正好开在她这一条上，开着时她先隐去
            style={{ pointerEvents: 'none', opacity: listing() ? 0 : 1 }}
        >
            <If when={props.peek.figure()} else={<Star peek={props.peek} />}>
                {(figure) => <Her peek={props.peek} figure={untracked(figure)} />}
            </If>
            <Line peek={props.peek} />
        </View>
    );
}

function Her(props: { peek: Peek; figure: AppPeek }) {
    // 露面的时候不会换
    const { stage, act } = props.peek;
    const { figure } = props;
    const { size, shown, columns, rows, sheet, paw, acts } = figure;
    const [width, height] = size;
    const steps = standing(figure);
    const body = createMotion({ initial: { translateY: shown } });
    const [bob, nod, cells] = [createMotion(), createMotion(), createMotion()];
    const slips = paw.at.map(() => createMotion());

    effect(() => {
        const next = stage();
        untracked(() => {
            void body.play(steps[next]);
            if (next === 'up') void bob.play(BOB);
        });
    });
    const here = computed(() => stage() !== 'gone');
    let began = false;
    effect(() => {
        const next = act();
        // 低头和缩回去的时候，停在旧动作的这一帧
        if (!here()) return cells.stop();
        const { ms, play, letGo } = acts[next];
        const begin = () => {
            const timing = {
                duration: ms * play.length,
                iterations: next === 'bye' ? 1 : Infinity,
            };
            void cells.play({
                keyframes: cellsOf(figure, play),
                easing: Easing.steps(1),
                ...timing,
            });
            for (const slip of slips) {
                if (!letGo) slip.reset();
                else {
                    const keyframes = slipping(letGo, play.length, paw.size[1]);
                    void slip.play({ keyframes, easing: 'linear', ...timing });
                }
            }
        };
        // 告别和刚出来时身体本来就在动，不再低头
        const nods = began && next !== 'bye' && untracked(stage) === 'up';
        began = true;
        if (!nods) return begin();
        cells.stop();
        void nod.play(DIP);
        const timer = setTimeout(begin, NOD.duration * NOD.turn);
        return () => clearTimeout(timer);
    });

    return (
        <>
            {/* 缩下去的部分在这里裁掉 */}
            <View
                accessibilityElementsHidden
                class="shrink-0 overflow-hidden"
                style={{ width, height: shown + JUMP, paddingTop: JUMP }}
            >
                <View style={body.style}>
                    <View style={nod.style}>
                        <View
                            class="overflow-hidden"
                            style={{ margin: EDGE, height: height - EDGE * 2, ...bob.style }}
                        >
                            <View style={{ margin: -EDGE, ...cells.style }}>
                                <Image
                                    testID="peek"
                                    src={sheet}
                                    accessible={false}
                                    fadeDuration={0}
                                    style={{ width: width * columns, height: height * rows }}
                                />
                            </View>
                        </View>
                    </View>
                </View>
            </View>
            {paw.at.map((left, index) => (
                <Paw
                    stage={stage}
                    image={paw.image}
                    size={paw.size}
                    left={left}
                    order={index}
                    waves={index === paw.at.length - 1}
                    slip={slips[index]!}
                />
            ))}
        </>
    );
}

function Paw(props: {
    stage: Peek['stage'];
    image: string;
    size: AppPeek['paw']['size'];
    left: number;
    /** 第几只手，一只接一只地搭上来。 */
    order: number;
    /** 告别时是不是挥这只手。 */
    waves: boolean;
    slip: Motion;
}) {
    const [width, height] = props.size;
    const grip = createMotion({ initial: { scale: 0, translateY: 5 } });
    const move = createMotion();
    const here = computed(() => props.stage() !== 'gone');
    effect(() => {
        void grip.play(here() ? { ...GRIP, delay: 100 + props.order * 70 } : DROP);
    });
    effect(() => {
        const stage = props.stage();
        if (stage === 'up') void move.play(PUSH);
        if (stage === 'bye' && props.waves) void move.play(WAVE);
    });
    return (
        <View
            accessibilityElementsHidden
            class="absolute"
            style={{ left: props.left, bottom: -height * PAW_BELOW, width, height }}
        >
            <View style={{ flex: 1, transformOrigin: '50% 80%', ...grip.style }}>
                <View style={{ flex: 1, transformOrigin: '50% 80%', ...move.style }}>
                    <View style={{ flex: 1, ...props.slip.style }}>
                        <Image
                            src={props.image}
                            accessible={false}
                            fadeDuration={0}
                            style={{ width, height }}
                        />
                    </View>
                </View>
            </View>
        </View>
    );
}

/** 皮肤没带她。 */
function Star(props: { peek: Peek }) {
    const breathe = createMotion({ enter: BREATHE });
    // 皮肤带了她、只是图还没下载好时，这里先空着
    const lone = () => agent()?.peek === null;
    return (
        <View
            class="mx-1 mb-[6px] shrink-0"
            style={{
                opacity: props.peek.stage() === 'gone' || !lone() ? 0 : 1,
                transitionProperty: 'opacity',
                transitionDuration: 200,
            }}
        >
            <View style={breathe.style}>
                <Icon name="spark" size={22} class="tint-primary" />
            </View>
        </View>
    );
}

/** 正在做的事，一句话，一道光慢慢扫过去。 */
function Line(props: { peek: Peek }) {
    const show = createMotion({ initial: { opacity: 0 } });
    const change = createMotion();
    const shimmer = createMotion({ enter: SHIMMER });
    effect(() => {
        const up = props.peek.stage() === 'up';
        void show.play({
            keyframes: up
                ? {
                      opacity: [0, { offset: 0.67, value: 1 }, 1],
                      translateX: [-8, 0],
                  }
                : { opacity: [{ offset: 1, value: 0 }] },
            duration: up ? 300 : 120,
            delay: up ? 120 : 0,
            easing: [0.2, 0, 0, 1],
        });
    });
    effect(() => {
        if (props.peek.said()) void change.play(FADE);
    });
    return (
        <View class="mb-[9px] shrink" style={show.style}>
            <View class="overflow-hidden" style={change.style}>
                <Text
                    accessibilityLiveRegion="polite"
                    class="text-[14px] leading-[21px] text-foreground"
                    style={{ numberOfLines: 1 }}
                >
                    {props.peek.said()}
                </Text>
                {/* 蒙一层底色让字变淡，中间留一道缝，移过去就是光 */}
                <View
                    class="absolute inset-y-0 left-[-560px] w-[1000px] bg-linear-to-r from-background/45 from-44% via-background/0 via-50% to-background/45 to-56%"
                    style={shimmer.style}
                />
            </View>
        </View>
    );
}

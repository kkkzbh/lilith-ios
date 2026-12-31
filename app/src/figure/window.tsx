/** 桌面上的她的窗口：透明，盖在别的窗口上面，只有她身上接收鼠标，其余的地方点下去落到下面的程序。 */
import { cleanup, effect, gpuView, type Point, signal, untracked, View } from 'nsh';
import { currentWindow, Window } from 'nsh/desktop';
import { RubGesture } from '../portrait/behavior';
import { agent } from '../bot/chat';
import { NOTCH, turned } from '../ui/wheel';
import { bringLocal, trouble } from '../chat/bring';
import { FigureBubble } from './bubble';
import {
    arrived,
    cramped,
    feet,
    figureSrc,
    grow,
    HEADROOM,
    held,
    known,
    letGo,
    moveUnseen,
    place,
    posture,
    type Shape,
    size,
    sized,
    spots,
    stepIn,
    took,
} from './desktop';
import { act, dropped, lifted, mood, music, near, reading, refuse, touched, trinkets } from './her';
import { talk } from './beside';
import { openMenu } from './menu';
import { stay, typing, wander } from './hover';
import { moving, pausing, sounding } from './speaker';
import { Whisper } from './whisper';

/** 属性和事件的意思见 `figure/mod.rs`。 */
const Desktop = gpuView<
    {
        src: string;
        foot: readonly [number, number] | null;
        size: number;
        posture: string;
        arrived: number;
        held: boolean;
        cramped: boolean;
        rubbing: boolean;
        poked: number;
        noticed: number;
        trinkets: readonly string[];
        mood: string;
        music: boolean;
        said: {
            readonly id: number;
            readonly length: number;
            readonly face?: string;
            readonly act?: string;
        } | null;
        sounding: boolean;
        pausing: boolean;
        act: { readonly name: string } | null;
    },
    {
        ready: Shape;
        posed: { posture: string };
        hidden: { posture: string };
        failed: { message: string };
    }
>('lilith/desktop', {
    props: [
        'src',
        'foot',
        'size',
        'posture',
        'arrived',
        'held',
        'cramped',
        'rubbing',
        'poked',
        'noticed',
        'trinkets',
        'mood',
        'music',
        'said',
        'sounding',
        'pausing',
        'act',
    ],
    events: ['ready', 'posed', 'hidden', 'failed'],
});

/** 手停下这么久算不摸了；鼠标停在她身上这么久，她会看一眼；两次碰她至少隔这么久才有新的反应（毫秒）。 */
const [RUB_GAP_MS, NOTICE_MS, TOUCH_GAP_MS] = [2_000, 600, 700];
/** 过了这么久还画不出来，多半是没有显卡可用（毫秒）。 */
const GIVE_UP_MS = 10_000;
/** 窗口刚开时的大小，读好动作文件马上换成她要的。 */
const FIRST = { width: 640, height: 720 };

/**
 * 她的窗口，只在她站在桌面上时才有。
 *
 * `onWindow`：对方要打开对话窗口，或者她回去了：窗口可能关着。
 */
export function FigureWindow(props: { onWindow: () => void }) {
    return (
        <If when={figureSrc()}>
            {(src) => (
                <Window
                    id="figure"
                    kind="overlay"
                    title={agent()?.name ?? ''}
                    level="aboveDock"
                    movable
                    onMovingChange={({ moving, bounds }) => (moving ? lifted() : dropped(bounds))}
                    focusable={typing()}
                    pointerEvents="box-none"
                    defaultSize={FIRST}
                    defaultPosition={untracked(place) ?? undefined}
                >
                    {() => <Her src={src()} onWindow={props.onWindow} />}
                </Window>
            )}
        </If>
    );
}

function Her(props: { src: string; onWindow: () => void }) {
    const window = currentWindow();
    cleanup(letGo);
    effect(() => {
        const next = place();
        if (!next || untracked(held)) return;
        const { x, y, width, height } = next;
        window.setBounds({ origin: { x, y }, size: { width, height } });
    });
    const goBack = () => {
        stepIn();
        props.onWindow();
    };
    const fail = (why: string) => {
        console.warn(`桌面上的她画不出来：${why}`);
        goBack();
    };
    effect(() => {
        if (sized()) return;
        const waiting = setTimeout(() => fail('加载超时'), GIVE_UP_MS);
        return () => clearTimeout(waiting);
    });
    const placed = () => (place() ? ([feet().x, feet().y - HEADROOM] as const) : null);
    const touch = useTouch();
    const said = () => {
        const now = moving();
        return now && { id: now.id, length: now.text?.length ?? 0, face: now.face, act: now.act };
    };
    return (
        <View class="flex-1" style={{ pointerEvents: 'box-none' }}>
            <Desktop
                testID="desktop-figure"
                src={props.src}
                foot={placed()}
                size={size()}
                posture={posture()}
                arrived={arrived()}
                held={held()}
                cramped={cramped()}
                rubbing={touch.rubbing()}
                poked={touch.poked()}
                noticed={touch.noticed()}
                trinkets={trinkets()}
                mood={mood()}
                music={music()}
                said={said()}
                sounding={sounding()}
                pausing={pausing()}
                act={act()}
                onReady={(shape) => {
                    known(props.src, shape);
                }}
                onPosed={({ posture }) => took(posture)}
                onHidden={({ posture }) => moveUnseen(posture)}
                onFailed={({ message }) => fail(message)}
                class="absolute inset-x-0 bottom-0"
                style={{ top: HEADROOM, pointerEvents: 'none' }}
            />
            <If when={spots()}>
                {(now) => (
                    <View
                        testID="her"
                        accessibilityLabel={agent()?.name ?? ''}
                        class="absolute cursor-grab"
                        style={placedAt(now().touch)}
                        desktop={{ windowDrag: true }}
                        onPress={({ position }) => touch.press(areaAt(now(), position))}
                        onMouseEnter={() => {
                            stay();
                            touch.enter();
                        }}
                        onMouseLeave={() => {
                            wander();
                            touch.leave();
                        }}
                        // 拖到她身上的文件，和说的话一起发
                        onFileDrop={(dropped) => void bringLocal(dropped).then(complain)}
                        onMouseMove={({ position, pressedButton }) => {
                            near();
                            const [left, , width] = now().areas.head ?? now().touch;
                            const on = areaAt(now(), position) !== 'body' && pressedButton === null;
                            const x = now().touch[0] + position.x / size();
                            touch.stroke(on ? (x - left) / width : null);
                        }}
                        onWheel={(event) => grow(-turned(event) / NOTCH)}
                        onContextMenu={({ pagePosition }) =>
                            openMenu(pagePosition, {
                                onWindow: props.onWindow,
                                onBack: goBack,
                            })
                        }
                    />
                )}
            </If>
            <FigureBubble quiet={reading()} onOpen={talk} />
            <Whisper />
        </View>
    );
}

/** 拖到她身上的没都带上，由她说为什么；对话的输入框不在眼前。 */
function complain(): void {
    const why = trouble();
    if (why === null) return;
    trouble.set(null);
    refuse(why);
}

/** 鼠标在她身上的哪一处，`at` 从她身上接收鼠标的那块的左上角算起；都不在时算 `body`。 */
function areaAt({ touch, areas }: NonNullable<ReturnType<typeof spots>>, at: Point): string {
    const [x, y] = [touch[0] + at.x / size(), touch[1] + at.y / size()];
    const on = ([left, top, width, height]: readonly [number, number, number, number]) =>
        x >= left && x <= left + width && y >= top && y <= top + height;
    return Object.keys(areas).find((name) => on(areas[name]!)) ?? 'body';
}

/** 相对她脚下的一块地方，在窗口里的位置。 */
function placedAt([left, top, width, height]: readonly [number, number, number, number]) {
    return {
        left: feet().x + left * size(),
        top: feet().y + top * size(),
        width: width * size(),
        height: height * size(),
    };
}

/** 碰她的几种方式：点一下、来回摸头、鼠标停在身上。 */
function useTouch() {
    const [rubbing, poked, noticed] = [signal(false), signal(0), signal(0)];
    const stroke = new RubGesture();
    let touchedAt = 0;
    let resting: ReturnType<typeof setTimeout> | undefined;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    cleanup(() => {
        clearTimeout(resting);
        clearTimeout(leaving);
    });
    return {
        rubbing: () => rubbing(),
        poked: () => poked(),
        noticed: () => noticed(),
        /** 点了一下，`area` 是哪一处。 */
        press: (area: string) => {
            if (Date.now() - touchedAt < TOUCH_GAP_MS) return;
            touchedAt = Date.now();
            poked.update((times) => times + 1);
            touched(area);
        },
        enter: () => {
            resting = setTimeout(() => noticed.update((times) => times + 1), NOTICE_MS);
        },
        leave: () => {
            clearTimeout(resting);
            stroke.reset();
        },
        /** 手在头上横着的哪里，以头的宽度为 1；不在头上时为 null。 */
        stroke: (across: number | null) => {
            if (across === null) return stroke.reset();
            if (!stroke.move(across)) return;
            if (!rubbing()) touched('rub');
            rubbing.set(true);
            clearTimeout(leaving);
            leaving = setTimeout(() => rubbing.set(false), RUB_GAP_MS);
        },
    };
}

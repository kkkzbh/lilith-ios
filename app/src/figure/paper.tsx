/**
 * 她旁边展开的对话。平时是一页纸，以靠她那边为书脊翻开，下面还压着一页；屏幕上正全屏放着东西时没有纸，只有气泡浮着。窗口
 * 四周留着空白，给翻页的动作和影子用。
 */
import { onceDrawn } from '../ui/drawn';
import {
    cleanup,
    computed,
    createAnimatedValue,
    effect,
    type JSX,
    reduceMotion,
    signal,
    untracked,
    View,
} from 'nsh';
import { currentWindow, Window, type WindowLevel } from 'nsh/desktop';
import { agent } from '../bot/chat';
import { ChatPage } from '../pages/chat-page';
import { Shell } from '../pages/shell';
import { look, picking, place } from '../place';
import { FOLD, GLIDE_MS, LEAN, OPEN } from '../ui/motion';
import { attentive, BESIDE, hovering, spread } from './beside';
import { covered, held } from './desktop';
import type { Point } from './ground';

/** 四周留多宽。 */
const MARGIN = 48;
/** 纸的上边斜多少。 */
const SLOPE = 14;

/** 垫在她后面，她的头发和手搭在纸上；全屏的程序盖得住那一层，那时和她同一层。选文件时退到后面不挡它。 */
const level = (): WindowLevel => (picking() ? 'desktopIcon' : covered() ? 'aboveDock' : 'floating');

export function BesideWindow() {
    const open = computed(() => place() === 'beside' && !held() && spread() !== null);
    /** 收完了的是哪一次展开。 */
    const folded = signal<object | null>(null);
    /** 这一次展开，到收起的动作播完为止。搬到自己的窗口里时马上让出来。 */
    const unfolding = computed<object | null>((last = null) => {
        if (open()) return last ?? {};
        return place() === 'window' || last === folded() ? null : last;
    });
    return (
        <If when={unfolding() !== null}>
            <Window
                id={BESIDE}
                kind="overlay"
                title={agent()?.name ?? ''}
                level={level()}
                focusable={attentive()}
                pointerEvents="box-none"
                defaultSize={sizeOf()}
                defaultPosition={untracked(corner)}
            >
                {() => <Page open={open()} onFolded={() => folded.set(untracked(unfolding))} />}
            </Window>
        </If>
    );
}

const sizeOf = () => {
    const { width, height } = untracked(spread)!;
    return { width: width + MARGIN * 2, height: height + MARGIN * 2 };
};
const corner = (): Point => {
    const { x, y } = spread()!;
    return { x: x - MARGIN, y: y - MARGIN };
};

function Page(props: { open: boolean; onFolded: () => void }) {
    const window = currentWindow();
    followHer((origin) => window.setBounds({ origin }));
    const out = createAnimatedValue(0);
    const lean = createAnimatedValue(0);
    cleanup(() => hovering.set(false));
    effect(() => {
        const open = props.open;
        if (open && !untracked(covered)) window.focus();
        const swift = untracked(reduceMotion) ? { duration: 0 } : {};
        let current = true;
        void lean.timing(open ? 1 : 0, { ...(open ? LEAN : FOLD), ...swift });
        void out.timing(open ? 1 : 0, { ...(open ? OPEN : FOLD), ...swift }).then(() => {
            if (!open)
                // 等合上以后那空着的一帧也画出去了再关窗：系统关窗时会把最后画的一帧留着淡出
                onceDrawn(() => current && props.onFolded());
        });
        return () => (current = false);
    });
    const left = () => spread()?.side !== 'right';
    const spine = () => (left() ? '100% 50%' : '0% 50%');
    const angle = (degrees: number) => [`${left() ? degrees : -degrees}deg`, '0deg'];
    return (
        <View
            class="absolute"
            style={{ top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN }}
            onMouseEnter={() => hovering.set(true)}
            onMouseLeave={() => hovering.set(false)}
        >
            <If
                when={look() === 'bubbles'}
                else={
                    <View
                        class="flex-1"
                        style={{
                            transformOrigin: spine(),
                            transform: [
                                { perspective: 2_400 },
                                {
                                    rotateY: out.interpolate({
                                        inputRange: [0, 1],
                                        outputRange: angle(90),
                                    }),
                                },
                            ],
                            // 正侧着时是一条线
                            opacity: out.interpolate({
                                inputRange: [0, 0.02],
                                outputRange: [0, 1],
                            }),
                        }}
                    >
                        <View
                            class="absolute border-2 border-line bg-card"
                            style={{
                                top: 10,
                                bottom: -8,
                                ...(left() ? { left: 7, right: -9 } : { left: -9, right: 7 }),
                                transformOrigin: '50% 50%',
                                rotate: lean.interpolate({
                                    inputRange: [0, 1],
                                    outputRange: ['0deg', left() ? '1.1deg' : '-1.1deg'],
                                }),
                            }}
                        />
                        <Sheet slope={left() ? SLOPE : -SLOPE}>
                            <Shell />
                        </Sheet>
                    </View>
                }
            >
                <View
                    class="flex-1"
                    style={{
                        opacity: out,
                        translate: [
                            0,
                            out.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }),
                        ],
                        pointerEvents: 'box-none',
                    }}
                >
                    <ChatPage />
                </View>
            </If>
        </View>
    );
}

/** 一页纸：一圈线，里面的内容跟着斜边裁掉。`slope` 是上边左端往下多少，负的是右端。 */
function Sheet(props: { slope: number; children: JSX.Element }) {
    const clip = () => {
        const [left, right] = [Math.max(0, props.slope), Math.max(0, -props.slope)];
        return { clipPath: `polygon(0px ${left}px, 100% ${right}px, 100% 100%, 0px 100%)` };
    };
    return (
        <>
            <View class="absolute inset-0 bg-line" style={clip()} />
            <View class="absolute inset-[2px] bg-background" style={clip()}>
                {props.children}
            </View>
        </>
    );
}

/** 她换了姿势、脚下的窗口动了，对话跟着滑过去。 */
function followHer(move: (to: Point) => void): void {
    let at = untracked(corner);
    effect(() => {
        if (!spread()) return;
        const to = corner();
        const from = at;
        if (to.x === from.x && to.y === from.y) return;
        if (reduceMotion()) return move((at = to));
        const began = performance.now();
        let frame = 0;
        const step = () => {
            const part = Math.min(1, (performance.now() - began) / GLIDE_MS);
            const eased = 1 - (1 - part) ** 3;
            at = {
                x: Math.round(from.x + (to.x - from.x) * eased),
                y: Math.round(from.y + (to.y - from.y) * eased),
            };
            move(at);
            if (part < 1) frame = requestAnimationFrame(step);
        };
        step();
        return () => cancelAnimationFrame(frame);
    });
}

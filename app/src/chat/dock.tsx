/** 她的头像，浮在对话上面；她在桌面上时换成写着名字的一小条。外圈看得出有没有事在做，角上的点是在等对方，断了就没有颜色。点了打开任务、记忆和设置。 */
import { cleanup, createMotion, keyboardFrame, signal, Text, View, type ViewRef } from 'nsh';
import { agent, link, now } from '../bot/chat';
import { spread } from '../figure/beside';
import { out as onDesktop } from '../figure/desktop';
import { approach, figure, mood, watch } from '../portrait/live';
import { Spoken } from '../portrait/spoken';
import { flying, out, seatedAt } from '../pages/side';
import { look } from '../place';
import { openScreen, unfolded } from '../routes';
import { Progress } from '../blocks/progress';
import { grown, herShown, strip, stripShown } from '../pages/presence';
import { Bubble } from '../ui/bubble';
import { IconButton } from '../ui/button';
import { Cap } from '../ui/cap';
import { DragStrip, headroom } from '../ui/top-row';
import { hint } from '../ui/hint';
import { ORBIT } from '../ui/motion';
import { faceImage, plain, Portrait } from '../ui/portrait';
import { Press } from '../ui/press';

const SIZE = 80;
/** 头像离屏幕上边多远，下面渐渐隐去的一段到哪里，她随口说的话从哪里开始。 */
const [TOP, FADED, SPOKEN_TOP] = [14, 112, 112];
/** 头像的正中离屏幕上边多远，不算状态栏；画的她有多大。 */
export const [DOCK_MIDDLE, DOCK_FACE] = [TOP + SIZE / 2, SIZE - 8];
/** 第一条消息从这里开始，在头像下面；她旁边的一页上没有头像，只有一条标题；没有底时，往上越来越淡。 */
export const dockRoom = () => ({ window: 116, paper: BAR + 22, bubbles: 164 })[look()];
/** 一页纸的标题有多高，再往下多远渐渐露出来。 */
const [BAR, FADE] = [42, 20];
/** 标题跟着纸的上边斜。 */
const SKEW = 1.82;

/** 她现在怎么样，一句话，和网页的头像上说的一样。 */
const note = (): string => {
    const state = mood();
    if (state === 'offline') return '连接断开，正在重连';
    if (state === 'asking') return '在等待回应';
    if (link() === 'connecting') return '正在连接';
    const [task, ...others] = now().tasks;
    if (others.length > 0) return `正在做 ${others.length + 1} 件事`;
    if (task) return `正在做「${task.title}」`;
    return state === 'busy' ? '正在回你' : '在线';
};

/** 对话这一块在窗口里的位置和大小；窗口宽的时候它只占一边。 */
const frame = signal({ x: 0, y: 0, width: 0, height: 0 });

/** 对话的大小变了，记下它现在在哪里。 */
export async function placed(page: ViewRef): Promise<void> {
    const at = await page.measure();
    if (at) frame.set({ ...at.pagePosition, ...at.bounds.size });
}

/** 她看向窗口里的一处；`typing` 是对方在那里打字。 */
export function glanceAt(x: number, y: number, typing = false): void {
    const page = frame();
    const docked = { x: page.x + page.width / 2, y: page.y + DOCK_MIDDLE + headroom() };
    // 首页展开在旁边时，她在那里
    const eyes = (unfolded() && seatedAt()) || docked;
    watch(eyes, { x, y }, typing);
}

/** 对方在打字，她看向输入框。 */
export function glanceAtWriting(): void {
    const { x, y, width, height } = frame();
    glanceAt(x + width / 3, y + height - keyboardFrame().height - 34, true);
}

/** 头像的图等这么久还没来，就先画空的圈（毫秒）。 */
const EMPTY_MS = 1_500;
const loaded = signal(false);
/** 对话顶上的她画出来了；没有图可画的不用等。 */
export const dockDrawn = () => faceImage() === null || loaded() || onDesktop();

/** 对话的顶上：她的头像；在她旁边的一页上是一条标题。 */
export function Dock() {
    return (
        <If when={look() === 'window'} else={<If when={look() === 'paper'}>{() => <Top />}</If>}>
            <Portraited />
        </If>
    );
}

/** 一页纸顶上的标题，和打开任务、设置的按钮。 */
function Top() {
    const state = () => mood();
    const tasks = () => now().tasks.length;
    const slant = () => (spread()?.side === 'right' ? SKEW : -SKEW);
    return (
        <>
            <View
                class="absolute top-0 right-0 left-0 bg-background"
                style={{ height: BAR, pointerEvents: 'none' }}
            />
            <View
                class="absolute right-0 left-0 bg-linear-to-b from-background to-background/0"
                style={{ top: BAR, height: FADE, pointerEvents: 'none' }}
            />
            <View
                class="absolute left-0"
                style={{
                    top: spread()?.side === 'right' ? 0 : 12,
                    transformOrigin: '0% 0%',
                    transform: [{ skewY: `${slant()}deg` }],
                }}
            >
                <Cap>主对话</Cap>
            </View>
            <View class="absolute top-2 right-2 flex-row items-center">
                <If when={tasks() > 0}>
                    <View>
                        <IconButton
                            icon="check"
                            label={`正在做 ${tasks()} 件事`}
                            onPress={() => openScreen(agent()!.home, true)}
                        />
                        <View
                            class="absolute top-0 right-0 h-[15px] min-w-[15px] items-center rounded-full bg-primary px-1"
                            style={{ pointerEvents: 'none' }}
                        >
                            <Text
                                allowFontScaling={false}
                                class="text-[10px] leading-[15px] text-primary-foreground tabular-nums"
                            >
                                {tasks()}
                            </Text>
                        </View>
                    </View>
                </If>
                <View>
                    <IconButton
                        icon="menu"
                        label={`${agent()?.name ?? 'Lilith'}，${note()}`}
                        disabled={!agent()}
                        onPress={() => openScreen(agent()!.home, true)}
                    />
                    <If when={state() === 'asking' || state() === 'offline'}>
                        <Waiting state={state()} class="top-1 right-1 h-[13px] w-[13px]" />
                    </If>
                </View>
            </View>
        </>
    );
}

const DOTS = { asking: 'bg-warning', offline: 'bg-muted-foreground' } as const;

/** 角上的一点：在等对方，或者断开了。 */
function Waiting(props: { state: string; class: string }) {
    return (
        <View
            class={`absolute rounded-full border-2 border-background ${props.class} ${
                DOTS[props.state as keyof typeof DOTS]
            }`}
            style={{ pointerEvents: 'none' }}
        />
    );
}

function Portraited() {
    cleanup(() => loaded.set(false));
    // 先建好再用：写在属性里的话，说的一变提示就重建，正停着看的那句会消失
    const says = hint(note);
    return (
        <>
            {/* 对话滚到头像下面时渐渐隐去 */}
            <View
                class="absolute top-0 right-0 left-0 bg-linear-to-b from-background from-30% to-background/0"
                style={{ height: FADED + headroom(), pointerEvents: 'none' }}
            />
            <If when={herShown()}>
                <Round says={says} />
            </If>
            <If when={stripShown()}>
                <Strip says={says} />
            </If>
            {/* 放在她后面：她的画布比看得见的高，会接走顶上那一段的按下 */}
            <DragStrip />
            <View
                class="absolute right-4 left-4"
                style={{ top: SPOKEN_TOP + headroom(), pointerEvents: 'box-none' }}
            >
                <If when={!unfolded()}>
                    <Spoken />
                </If>
            </View>
        </>
    );
}

/** 点了展开侧栏的两种样子，读屏念的一样。 */
const spoken = () =>
    [agent()?.name ?? 'Lilith', mood() === 'idle' ? '' : note(), '打开任务和设置']
        .filter(Boolean)
        .join('，');
const unfoldSide = () => openScreen(agent()!.home, true);

/** 圆框里的她。 */
function Round(props: { says: ReturnType<typeof hint> }) {
    // 图还在路上时不先摆一个空圈；一直没来，圈还是要有，点它才打得开侧栏
    const late = signal(false);
    const timer = setTimeout(() => late.set(true), EMPTY_MS);
    cleanup(() => clearTimeout(timer));
    const shown = () => plain() || loaded() || late();
    // 右边一栏展开着，她就在里面，这里什么都不留
    const fade = out.interpolate({ inputRange: [0, 0.3], outputRange: [1, 0] });
    return (
        <View
            class="absolute self-center"
            style={{
                top: TOP + headroom(),
                width: SIZE,
                height: SIZE,
                scale: grown,
                opacity: flying() || !shown() ? 0 : fade,
                pointerEvents: unfolded() || onDesktop() ? 'none' : 'auto',
            }}
        >
            <Press
                accessibilityLabel={spoken()}
                tooltip={props.says}
                disabled={!agent()}
                onMouseEnter={approach}
                onPress={unfoldSide}
                class="group flex-1 rounded-full transition-transform duration-150 active:scale-[0.96]"
            >
                <If when={mood() !== 'busy'}>
                    <Ring spread={2.5} class="bg-line opacity-0 group-hover:opacity-100" />
                </If>
                <Ring spread={1.5} class={mood() === 'busy' ? 'bg-input' : 'bg-line'} />
                <Ring spread={0} class="bg-card" />
                <If when={mood() === 'busy'}>
                    <Orbit />
                </If>
                <View class="absolute top-1 left-1">
                    <Portrait size={DOCK_FACE} moves={figure()} onDrawn={() => loaded.set(true)} />
                </View>
                <If when={mood() === 'asking' || mood() === 'offline'}>
                    <Waiting state={mood()} class="right-1 bottom-1 h-[15px] w-[15px]" />
                </If>
            </Press>
        </View>
    );
}

/** 她在桌面上时的一小条，只写名字；前面看得出在做事、在等对方、断开了。 */
function Strip(props: { says: ReturnType<typeof hint> }) {
    const state = () => mood();
    return (
        <View
            class="absolute self-center"
            style={{
                top: TOP + headroom(),
                opacity: strip.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }),
                scale: strip.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }),
                pointerEvents: unfolded() || !onDesktop() ? 'none' : 'auto',
            }}
        >
            <Press
                accessibilityLabel={spoken()}
                tooltip={props.says}
                disabled={!agent()}
                onPress={unfoldSide}
                class="transition-transform duration-150 active:scale-[0.96]"
            >
                <Bubble tone="plain" class="h-10 flex-row items-center gap-2 px-5 py-0">
                    <If when={state() === 'busy'}>
                        <Progress at="running" />
                    </If>
                    <If when={state() === 'asking' || state() === 'offline'}>
                        <View
                            class={`h-[10px] w-[10px] rounded-full ${DOTS[state() as keyof typeof DOTS]}`}
                        />
                    </If>
                    <Text
                        class="text-[16px] leading-[24px] font-bold text-foreground"
                        style={{ letterSpacing: 1, numberOfLines: 1 }}
                    >
                        {agent()?.name ?? 'Lilith'}
                    </Text>
                </Bubble>
            </Press>
        </View>
    );
}

/** 比头像的底大出 `spread` 的一个圆。 */
function Ring(props: { spread: number; class: string }) {
    return (
        <View
            class={`absolute rounded-full ${props.class}`}
            style={{
                top: -props.spread,
                right: -props.spread,
                bottom: -props.spread,
                left: -props.spread,
            }}
        />
    );
}

/** 沿着外圈转的一段光。 */
function Orbit() {
    const turn = createMotion({ enter: ORBIT });
    return (
        <>
            <View class="absolute -inset-[2px]" style={turn.style}>
                <View class="flex-1 rounded-full bg-conic from-primary/0 from-25% to-primary" />
            </View>
            <Ring spread={-1.5} class="bg-card" />
        </>
    );
}

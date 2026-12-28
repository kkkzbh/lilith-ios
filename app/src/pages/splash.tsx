/**
 * 首页最上面的一格：大的会动的她，背后是集中线，名字在右下角。够高时她在正中，说的话在头顶；不够高时她靠左，话在
 * 右边。点一下、来回摸都有回应。样子照网页的 `OverviewPage.vue`。
 */
import { cleanup, signal, Text, untracked, View, type ViewRef } from 'nsh';
import { RubGesture } from '../../../src/host/web/client/src/portrait/behavior';
import { agent, link, now } from '../bot/chat';
import { canStepOut, out, stepIn, stepOut } from '../figure/desktop';
import {
    approach,
    homeFigure,
    mood,
    muted,
    rub,
    toggleMuted,
    touch,
    watch,
} from '../portrait/live';
import { Spoken } from '../portrait/spoken';
import { IconButton } from '../ui/button';
import { FocusLines } from '../ui/focus-lines';
import { Portrait } from '../ui/portrait';
import { Press } from '../ui/press';
import { Slant } from '../ui/slant';
import { flying, seatedAt, sit } from './side';
import { Unreached } from './unreached';

export const SIZE = 128;
/** 占满下面的内容剩下的高度，最矮和最高多少。 */
const [SHORTEST, TALLEST] = [300, 480];
/** 她在桌面上，这里只留着一圈时，最矮多少：她旁边那页纸正好放得下整个首页。 */
const VACANT = 230;
/** 她比正中低一点，给头顶的话留地方。 */
const LOWER = 22;
/** 从多高起算够高。 */
const ROOMY = 380;
/** 她的正中离这一格的正中多远。 */
const spot = (height: number) => (height >= ROOMY ? { x: 0, y: LOWER } : { x: -68, y: -8 });
/** 这一格多高。记着上次的，再打开时一开始就摆对。 */
const height = signal(TALLEST);
const roomy = () => height() >= ROOMY;
/** 这一格的下边右端往上斜多少，下面的内容接着它。 */
export const SLOPE = 34;

/** 首页上的她看向对方碰的、鼠标指着的地方。 */
export function glance(x: number, y: number): void {
    const eyes = seatedAt();
    if (eyes) watch(eyes, { x, y });
}

export function Splash() {
    let her!: ViewRef;
    const stroke = new RubGesture();
    cleanup(() => void sit(null));
    return (
        <View
            class="group"
            style={{
                flexGrow: 1,
                minHeight: out() ? VACANT : SHORTEST,
                maxHeight: TALLEST,
            }}
            // 她看着对方碰的地方；这一格会跟着页面滚，每次碰下来时重新量她在哪里
            onTouchStartCapture={({ pageX, pageY }) => {
                void sit(her).then(() => glance(pageX, pageY));
            }}
            onTouchMoveCapture={({ pageX, pageY }) => glance(pageX, pageY)}
            onLayout={({ bounds }) => {
                height.set(bounds.size.height);
                void sit(her);
            }}
        >
            <Slant slopes={{ bottom: SLOPE }} />
            <FocusLines
                spread={1.4}
                cut={SLOPE}
                at={(wide, tall) => {
                    const { x, y } = spot(tall);
                    return [wide / 2 + x, tall / 2 + y] as const;
                }}
            />
            <View
                ref={(view: ViewRef) => {
                    her = view;
                }}
                class="absolute top-1/2 left-1/2"
                style={{
                    marginTop: spot(height()).y - SIZE / 2,
                    marginLeft: spot(height()).x - SIZE / 2,
                    width: SIZE,
                    height: SIZE,
                    opacity: flying() ? 0 : 1,
                }}
                onLayout={() => void sit(her)}
                onTouchMove={({ pageX }) => {
                    if (stroke.move(pageX / SIZE)) rub();
                }}
                onTouchEnd={() => stroke.reset()}
                onTouchCancel={() => stroke.reset()}
                onMouseEnter={approach}
                // 按着键拖动算手指碰着，由上面数
                onMouseMove={({ pagePosition, pressedButton }) => {
                    if (pressedButton === null && stroke.move(pagePosition.x / SIZE)) rub();
                }}
                onMouseLeave={() => stroke.reset()}
            >
                <Her />
            </View>
            <If
                when={roomy()}
                else={
                    <View
                        class="absolute top-1/2 right-3 left-1/2"
                        style={{ marginTop: -92, marginLeft: 16, pointerEvents: 'none' }}
                    >
                        <Spoken place="right" />
                    </View>
                }
            >
                <View
                    class="absolute inset-x-5 top-5 bottom-1/2 justify-end"
                    style={{ marginBottom: SIZE / 2 - LOWER + 36, pointerEvents: 'none' }}
                >
                    <Spoken place="above" />
                </View>
            </If>
            {/* 用鼠标时平时不显示，指到这一格里才出现 */}
            <View
                class="absolute top-1/2 left-1/2 flex-row transition-opacity duration-150 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-within:opacity-100"
                style={
                    roomy()
                        ? { marginTop: LOWER + 36, marginLeft: 80 }
                        : { marginTop: 28, marginLeft: 12 }
                }
            >
                <If when={homeFigure()}>
                    <IconButton
                        icon={muted() ? 'muted' : 'sound'}
                        label={muted() ? '打开声音' : '静音'}
                        onPress={toggleMuted}
                    />
                </If>
                <If when={canStepOut() && !out()}>
                    <IconButton icon="outward" label="到桌面上" onPress={stepOut} />
                </If>
            </View>
            <Name />
        </View>
    );
}

/** 右下角写着名字，旁边是她现在的样子；连不上时写着连的是哪里，点了能改。 */
function Name() {
    const state = () => {
        if (mood() === 'asking') return '在等待回应';
        // 在做的任务下面的格子里写着
        if (now().tasks.length > 0) return '';
        // 还没连上时不说在线，一般一眨眼就好
        if (link() !== 'online') return '';
        return now().doing === null ? '在线' : '正在回你';
    };
    return (
        <View class="absolute right-[2px] max-w-full flex-row" style={{ bottom: SLOPE + 16 }}>
            <If
                when={mood() === 'offline'}
                else={
                    <If when={state()}>
                        {(words) => (
                            <View class={BESIDE}>
                                <Text class="line-clamp-1 min-w-0 shrink text-[12px] text-secondary-foreground">
                                    {words()}
                                </Text>
                            </View>
                        )}
                    </If>
                }
            >
                <Unreached class={BESIDE} />
            </If>
            <View class="bg-line px-[14px] pt-1 pb-[5px]">
                <Text
                    role="header"
                    class="text-[15px] font-bold text-card"
                    style={{ letterSpacing: 2 }}
                >
                    {agent()?.name ?? ''}
                </Text>
            </View>
        </View>
    );
}

const BESIDE = 'min-w-0 shrink justify-center border-2 border-line bg-card px-[9px]';

/** 圆框里的她；她在桌面上时点一下叫回来。 */
function Her() {
    return (
        <If
            when={!out()}
            else={
                <Press
                    accessibilityLabel="叫她回来"
                    onPress={stepIn}
                    class="flex-1 items-center justify-center rounded-full"
                >
                    <Ring />
                    <Text class="text-[15px] font-bold text-foreground">叫她回来</Text>
                </Press>
            }
        >
            <Portrayed />
        </If>
    );
}

function Portrayed() {
    return (
        <Press
            accessibilityLabel={agent()?.name ?? 'Lilith'}
            disabled={homeFigure() === null}
            onPress={touch}
            class="flex-1 rounded-full"
        >
            <Ring />
            <Portrait size={SIZE} moves={homeFigure()} />
        </Press>
    );
}

/** 她外面的一圈，和对话上面那个小头像同样的外圈，按大小放大；飞过去时两边正好对上。 */
export function Ring() {
    return (
        <>
            <Disc spread={8.5} class="bg-line" />
            <Disc spread={7} class="bg-card" />
        </>
    );
}

/** 比她大出 `spread` 的一个圆。 */
function Disc(props: { spread: number; class: string }) {
    const { spread } = untracked(() => ({ spread: props.spread }));
    return (
        <View
            class={`absolute rounded-full ${props.class}`}
            style={{ top: -spread, right: -spread, bottom: -spread, left: -spread }}
        />
    );
}

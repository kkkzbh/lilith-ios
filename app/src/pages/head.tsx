/**
 * 首页最上面：她在左边，名字、主模型和随口的一句在右边。点一下、来回摸都有回应。对话顶上的小头像飞过来，落在这里。
 */
import { cleanup, createMotion, type JSX, Text, untracked, View, type ViewRef } from 'nsh';
import { agent, link, now } from '../bot/chat';
import { canStepOut, out, stepIn, stepOut } from '../figure/desktop';
import { RubGesture } from '../portrait/behavior';
import {
    approach,
    caption,
    homeFigure,
    mood,
    muted,
    rub,
    toggleMuted,
    touch,
    watch,
} from '../portrait/live';
import { Bubble } from '../ui/bubble';
import { IconButton } from '../ui/button';
import { Option } from '../ui/option';
import { SPOKEN } from '../ui/motion';
import { Portrait } from '../ui/portrait';
import { Press } from '../ui/press';
import { grown, herShown, shifted } from './presence';
import { flying, seatedAt, sit } from './side';
import { Unreached } from './unreached';

export const SIZE = 74;
/** 她去了桌面，名字往左挪多远，正好到头像原来的左边。 */
const ASIDE = 98;

/** 首页上的她看向对方碰的、鼠标指着的地方。 */
export function glance(x: number, y: number): void {
    const eyes = seatedAt();
    if (eyes) watch(eyes, { x, y });
}

/** `model` 是选主模型的那个按钮，`quota` 是它下面写的额度。 */
export function Head(props: { model: JSX.Element; quota: JSX.Element }) {
    let her!: ViewRef;
    const stroke = new RubGesture();
    const aside = shifted.interpolate({ inputRange: [0, 1], outputRange: [0, -ASIDE] });
    const leaves = () => canStepOut() && !out();
    const acts = () => homeFigure() !== null || leaves();
    cleanup(() => void sit(null));
    return (
        <View
            class="group min-h-[82px] flex-row gap-[21px] pl-[9px]"
            // 她看着对方碰的地方；这里会跟着页面滚，每次碰下来时重新量她在哪里
            onTouchStartCapture={({ pageX, pageY }) => {
                void sit(her).then(() => glance(pageX, pageY));
            }}
            onTouchMoveCapture={({ pageX, pageY }) => glance(pageX, pageY)}
            onLayout={() => void sit(her)}
        >
            <View
                ref={(view: ViewRef) => {
                    her = view;
                }}
                style={{ width: SIZE, height: SIZE, opacity: flying() ? 0 : 1 }}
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
                <If when={herShown()}>
                    <View class="flex-1" style={{ scale: grown }}>
                        <Her />
                    </View>
                </If>
            </View>
            {/* 从头像的左边算起：挪过去的名字和按钮还在里面，越出去就点不到了。空着的地方让头像照常点得到 */}
            <View
                class="min-w-0 flex-1 gap-[10px]"
                style={{ marginLeft: -ASIDE, pointerEvents: 'box-none' }}
            >
                <View
                    class="h-7 flex-row items-center gap-3"
                    style={{ paddingLeft: ASIDE, pointerEvents: 'box-none' }}
                >
                    <Text
                        role="header"
                        class="shrink-0 text-[18px] leading-[26px] font-bold text-foreground"
                        style={{ letterSpacing: 1, translate: [aside, 0] }}
                    >
                        {agent()?.name ?? ''}
                    </Text>
                    <View class="min-w-0 flex-1 items-end">{props.model}</View>
                </View>
                <View
                    class="flex-row items-start gap-1"
                    style={{ paddingLeft: ASIDE, pointerEvents: 'box-none' }}
                >
                    <View class="min-w-0 flex-1" style={{ translate: [aside, 0] }}>
                        <If when={!out()} else={<CallBack />}>
                            <Saying />
                        </If>
                    </View>
                    {/* 用鼠标时，指到这里额度让给几个按钮 */}
                    <View
                        class={`transition-opacity duration-150 ${acts() ? 'pointer-fine:group-hover:opacity-0' : ''}`}
                    >
                        {props.quota}
                    </View>
                    {/* 用鼠标时平时不显示，指到这里才出现 */}
                    <View class="flex-row pointer-fine:absolute pointer-fine:top-0 pointer-fine:right-0 transition-opacity duration-150 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-within:opacity-100">
                        <If when={homeFigure()}>
                            <IconButton
                                icon={muted() ? 'muted' : 'sound'}
                                label={muted() ? '打开声音' : '静音'}
                                onPress={toggleMuted}
                            />
                        </If>
                        <If when={leaves()}>
                            <IconButton icon="outward" label="到桌面上" onPress={stepOut} />
                        </If>
                    </View>
                </View>
            </View>
        </View>
    );
}

/** 她随口说的一句；没在说时写着她现在怎么样，连不上时写着连的是哪里，点了能改。 */
function Saying() {
    const state = () => {
        if (mood() === 'asking') return '在等待回应';
        // 还没连上时不说在线，一般一眨眼就好
        if (link() !== 'online') return '';
        return now().doing === null ? '在线' : '正在回你';
    };
    return (
        <If
            when={mood() === 'offline'}
            else={
                <If
                    when={caption()}
                    else={
                        <Text class="text-[13px] leading-[20px] text-secondary-foreground">
                            {state()}
                        </Text>
                    }
                >
                    {(text) => <Line text={text()} />}
                </If>
            }
        >
            <Unreached class="self-start" />
        </If>
    );
}

function Line(props: { text: string }) {
    const motion = createMotion({ enter: SPOKEN });
    return (
        <View class="max-w-full self-start" style={{ transformOrigin: '0% 0%', ...motion.style }}>
            <Bubble tone="theirs">
                <Text class="text-[14px] leading-[21px] text-theirs-foreground">{props.text}</Text>
            </Bubble>
        </View>
    );
}

/** 她在桌面上：叫她回来；连不上时旁边还写着连的是哪里。 */
function CallBack() {
    return (
        <View class="flex-row items-center gap-3">
            <Option flat label="叫她回来" onPress={stepIn} />
            <If when={mood() === 'offline'}>
                <Unreached class="min-w-0 shrink" />
            </If>
        </View>
    );
}

/** 圆框里的她。 */
function Her() {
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
            <Disc spread={5.3} class="bg-line" />
            <Disc spread={3.8} class="bg-card" />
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

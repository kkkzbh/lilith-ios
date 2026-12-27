/** 她随口说出声的一句，画成漫画里的对白框，一条尾巴指着她；样子照网页的 `SpokenBubble.vue`。 */
import { createMotion, Image, type ImageAsset, Text, View, type ViewStyle } from 'nsh';
import { Bubble, LINE } from '../ui/bubble';
import { hint } from '../ui/hint';
import { Icon } from '../ui/icon';
import tail from '../ui/icons/tail.svg';
import tailInk from '../ui/icons/tail-ink.svg';
import { SPOKEN } from '../ui/motion';
import { Press } from '../ui/press';
import { caption, muted, toggleMuted } from './live';

const TAIL = 24;

/** 在头像的哪一边：在下面时盖着对话，声音开关也在框里。 */
type Place = 'below' | 'above' | 'right';

/** 尾巴指着头像。根部伸进框里一截，盖住框的线；线接在框的线上。 */
const ROOT = LINE / 2 - 16.75;
const TAILS: Record<Place, ViewStyle> = {
    below: { alignSelf: 'center', top: ROOT },
    above: { alignSelf: 'center', bottom: ROOT, rotate: '180deg' },
    right: { left: ROOT, top: '50%', marginTop: -TAIL / 2, rotate: '-90deg' },
};
/** 从头像那边放大出来。朝下时尾巴尖还在框下面 16 点；只从 0.9 倍放大，差不到 2 点，看不出来。 */
const ORIGIN: Record<Place, string> = { below: '50% -16px', above: '50% 100%', right: '0% 50%' };

export function Spoken(props: { place?: Place }) {
    return (
        <If when={caption()}>{(text) => <Line text={text()} place={props.place ?? 'below'} />}</If>
    );
}

function Line(props: { text: string; place: Place }) {
    const motion = createMotion({ enter: SPOKEN });
    const below = () => props.place === 'below';
    return (
        <View
            class={`max-w-full ${props.place === 'right' ? 'self-start' : 'self-center'}`}
            style={{ transformOrigin: ORIGIN[props.place], ...motion.style }}
        >
            {/* 周围的对话隐去一圈，免得两层的字和框挤在一起 */}
            <If when={below()}>
                <View class="absolute inset-0 rounded-[22px] shadow-[0_0_10px_12px_var(--background)]" />
            </If>
            <Bubble
                tone="theirs"
                radius={22}
                class={`pt-[8.5px] pb-[7.5px] ${below() ? 'pr-[33.5px] pl-[36.5px]' : 'px-[16.5px]'}`}
            >
                <Text class="text-center text-[14px] leading-[21px] text-theirs-foreground">
                    {props.text}
                </Text>
            </Bubble>
            <View
                class="absolute"
                style={{
                    ...TAILS[props.place],
                    width: TAIL,
                    height: TAIL,
                    pointerEvents: 'none',
                }}
            >
                <Tail src={tail} class="tint-theirs" />
                <Tail src={tailInk} class="tint-theirs-line" />
            </View>
            <If when={below()}>
                <View class="absolute inset-y-0 right-[10px] justify-center">
                    <Press
                        accessibilityLabel={muted() ? '打开声音' : '静音'}
                        tooltip={hint(() => (muted() ? '打开声音' : '静音'))}
                        onPress={toggleMuted}
                        hitSlop={12}
                        class="h-6 w-6 items-center justify-center active:opacity-60"
                    >
                        <Icon
                            name={muted() ? 'muted' : 'sound'}
                            size={15}
                            class="tint-muted-foreground"
                        />
                    </Press>
                </View>
            </If>
        </View>
    );
}

function Tail(props: { src: ImageAsset; class: string }) {
    return (
        <Image
            src={props.src}
            accessible={false}
            class={`absolute inset-0 ${props.class}`}
            style={{ width: TAIL, height: TAIL }}
        />
    );
}

/** 她随口说出声的一句，画成漫画里的对白框，一条尾巴指着她。 */
import { createMotion, Image, type ImageAsset, Text, View } from 'nsh';
import { Bubble, LINE } from '../ui/bubble';
import { hint } from '../ui/hint';
import { Icon } from '../ui/icon';
import tail from '../ui/icons/tail.svg';
import tailInk from '../ui/icons/tail-ink.svg';
import { SPOKEN } from '../ui/motion';
import { Press } from '../ui/press';
import { caption, muted, toggleMuted } from './live';

const TAIL = 24;

/** 尾巴指着头像。根部伸进框里一截，盖住框的线；线接在框的线上。 */
const ROOT = LINE / 2 - 16.75;

/** 写在头像下面，盖着对话，声音开关也在框里。 */
export function Spoken() {
    return <If when={caption()}>{(text) => <Line text={text()} />}</If>;
}

function Line(props: { text: string }) {
    const motion = createMotion({ enter: SPOKEN });
    return (
        <View
            class="max-w-full self-center"
            // 从头像那边放大出来：尾巴尖还在框上面 16 点；只从 0.9 倍放大，差不到 2 点，看不出来
            style={{ transformOrigin: '50% -16px', ...motion.style }}
        >
            {/* 周围的对话隐去一圈，免得两层的字和框挤在一起 */}
            <View class="absolute inset-0 rounded-[22px] shadow-[0_0_10px_12px_var(--background)]" />
            <Bubble tone="theirs" radius={22} class="pt-[8.5px] pr-[33.5px] pb-[7.5px] pl-[36.5px]">
                <Text class="text-center text-[14px] leading-[21px] text-theirs-foreground">
                    {props.text}
                </Text>
            </Bubble>
            <View
                class="absolute"
                style={{
                    alignSelf: 'center',
                    top: ROOT,
                    width: TAIL,
                    height: TAIL,
                    pointerEvents: 'none',
                }}
            >
                <Tail src={tail} class="tint-theirs" />
                <Tail src={tailInk} class="tint-theirs-line" />
            </View>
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

/**
 * 站在桌面上的她头上的气泡：字一个个出来，一条尾巴指着她。点一下展开对话看前后都说了什么；有话等对方选时，选项排在下面，
 * 看着游戏插的话能说好还是烦。
 * 她靠着屏幕边时气泡往里挪，尾巴还指着她；头顶到屏幕上边放不下时，放到头的旁边。
 */
import {
    cleanup,
    computed,
    createMotion,
    effect,
    Image,
    type ImageAsset,
    linkedSignal,
    Scroll,
    type ScrollRef,
    signal,
    Text,
    View,
} from 'nsh';
import { Bubble, LINE } from '../ui/bubble';
import tail from '../ui/icons/tail.svg';
import tailInk from '../ui/icons/tail-ink.svg';
import { SPOKEN } from '../ui/motion';
import { Option } from '../ui/option';
import { Press } from '../ui/press';
import { roomy } from '../ui/roomy';
import { place } from '../place';
import { spread } from './beside';
import { around, feet, place as frame, size, spots } from './desktop';
import { answer } from './her';
import { mark } from './playing';
import { lookingAt, type Telling, telling } from './speaker';

/** 最宽多宽，字最多占多高，离她多远，离屏幕边多远。 */
const [WIDEST, TALLEST, ABOVE, EDGE] = [400, 158, 18, 8];
const TAIL = 24;
/** 一行字多高，字以外的框、一排选项各占多高：气泡要多高得先算好，字出到一半不能换地方。 */
const [ROW, FRAME, OPTIONS] = [26, 24, 48];
const LETTER = 17;
/** 尾巴的根部伸进框里一截，盖住框的线；离框的两头至少这么远，不压着圆角。 */
const [ROOT, CORNER] = [LINE / 2 - 16.75, 18];

/** `onOpen` 是点了她说的话；`quiet` 时对话里看得到的不出气泡，对方正看着那里。 */
export function FigureBubble(props: { quiet: boolean; onOpen: () => void }) {
    const shown = () => {
        const now = telling();
        const { from, toPage } = now?.speech ?? {};
        const there = from === 'bot' || from === 'aside' || toPage;
        return props.quiet && there ? null : now;
    };
    return <If when={shown()}>{(now) => <Told now={now()} onOpen={props.onOpen} />}</If>;
}

function Told(props: { now: Telling; onOpen: () => void }) {
    const motion = createMotion({ enter: SPOKEN });
    const wide = signal(0);
    // 在鼠标底下收起时，没有离开这一下
    cleanup(() => lookingAt.set(false));
    /** 头在窗口里从哪里到哪里，和头顶。 */
    const head = () => {
        const [left, top, width] = spots()?.touch ?? [0, 0, 0];
        const [from, , wide] = spots()?.areas.head ?? [left, 0, width];
        const start = feet().x + from * size();
        return { start, end: start + wide * size(), top: feet().y + top * size() };
    };
    /** 气泡的下边，在头顶上面时。 */
    const above = () => head().top - ABOVE;
    /** 屏幕以内，也不盖住她旁边展开的对话。 */
    const open = () => {
        const { x: from, width } = around() ?? { x: 0, width: Infinity };
        const page = place() === 'beside' ? spread() : null;
        const left = page ? page.x - frame()!.x : 0;
        const [start, end] = [
            page?.side === 'left' ? left + page.width : 0,
            page?.side === 'right' ? left : 2 * feet().x,
        ];
        return [Math.max(start, from) + EDGE, Math.min(end, from + width) - EDGE] as const;
    };
    /** 气泡离屏幕的上边至少这么远。 */
    const ceiling = () => (around()?.y ?? 0) + EDGE;
    /** 头顶上放不下时放在头的哪一边，宽的那一边；放得下时为 null。 */
    const aside = computed<'left' | 'right' | null>(() => {
        const { text = '', choices, offer } = props.now.speech;
        const letters = (Math.min(WIDEST, open()[1] - open()[0]) - 2 * FRAME) / roomy(LETTER);
        const words = Math.min(TALLEST, Math.ceil([...text].length / letters) * roomy(ROW));
        const under = choices?.length || offer !== undefined ? roomy(OPTIONS) : 0;
        if (above() - ceiling() >= words + FRAME + under) return null;
        return head().start - open()[0] > open()[1] - head().end ? 'left' : 'right';
    });
    const room = () => {
        const [start, end] = open();
        if (aside() === 'left') return [start, Math.min(end, head().start - EDGE)] as const;
        if (aside() === 'right') return [Math.max(start, head().end + EDGE), end] as const;
        return [start, end] as const;
    };
    const widest = () => Math.min(WIDEST, room()[1] - room()[0]);
    const left = () => {
        const [from, to] = room();
        return Math.round(Math.max(from, Math.min(middle() - wide() / 2, to - wide())));
    };
    const middle = () => (head().start + head().end) / 2;
    const tailAt = () => {
        const at = middle() - left() - TAIL / 2;
        return Math.max(CORNER, Math.min(at, wide() - TAIL - CORNER));
    };
    const speech = () => props.now.speech;
    const openable = () => speech().from !== 'skin';
    // 字还在一个个往外出时，说的还是同一句
    const which = computed(() => speech().id);
    /** 看着游戏插的话，对方觉得好还是烦。 */
    const marked = linkedSignal<'good' | 'bad' | null>(() => {
        which();
        return null;
    });
    const judge = (as: 'good' | 'bad') => {
        marked.set(as);
        mark(speech().offer!, as);
    };
    let words: ScrollRef | undefined;
    effect(() => {
        if (props.now.letters > 0) words?.scrollToEnd({ animated: false });
    });
    return (
        <View
            class="absolute"
            style={{
                left: 0,
                ...(aside()
                    ? { top: Math.round(Math.max(ceiling(), head().top)) }
                    : { bottom: (frame()?.height ?? 0) - Math.round(above()) }),
                translate: [left(), 0],
                maxWidth: widest(),
                // 量出多宽之前不知道往哪里挪
                opacity: wide() > 0 ? 1 : 0,
                pointerEvents: 'box-none',
            }}
            onLayout={({ bounds }) => wide.set(bounds.size.width)}
        >
            <View
                style={{
                    transformOrigin: aside()
                        ? `${aside() === 'left' ? 100 : 0}% 24px`
                        : `${tailAt() + TAIL / 2}px 100%`,
                    ...motion.style,
                }}
            >
                <Press
                    testID="told"
                    accessibilityLabel={speech().text ?? ''}
                    onPress={() => openable() && props.onOpen()}
                    onMouseEnter={() => lookingAt.set(true)}
                    onMouseLeave={() => lookingAt.set(false)}
                    class={openable() ? '' : 'cursor-default'}
                >
                    <Bubble
                        tone="theirs"
                        radius={22}
                        shade={4.5}
                        class={
                            speech().from === 'notice'
                                ? 'px-[14.5px] pt-[5.5px] pb-1'
                                : 'px-[18.5px] pt-[9.5px] pb-2'
                        }
                    >
                        <Scroll ref={words} style={{ maxHeight: TALLEST }} scrollbar={false}>
                            <Text
                                class={
                                    speech().from === 'notice'
                                        ? 'text-[14px] leading-[21px] text-muted-foreground'
                                        : 'text-[17px] leading-[26px] text-theirs-foreground'
                                }
                            >
                                {[...(speech().text ?? '')].slice(0, props.now.letters).join('')}
                            </Text>
                        </Scroll>
                        <If when={speech().choices?.length}>
                            <View class="mt-2 flex-row flex-wrap gap-2">
                                <Each of={speech().choices!}>
                                    {(choice, index) => (
                                        <Option
                                            label={choice().text}
                                            onPress={() => answer(speech().id, index())}
                                        />
                                    )}
                                </Each>
                            </View>
                        </If>
                        <If when={speech().offer !== undefined && lookingAt()}>
                            <View class="mt-2 flex-row justify-end gap-2">
                                <Option
                                    label="好"
                                    on={marked() === 'good'}
                                    onPress={() => judge('good')}
                                />
                                <Option
                                    label="烦"
                                    on={marked() === 'bad'}
                                    onPress={() => judge('bad')}
                                />
                            </View>
                        </If>
                    </Bubble>
                </Press>
                <If when={aside() === null}>
                    <View
                        class="absolute"
                        style={{
                            left: tailAt(),
                            bottom: ROOT,
                            width: TAIL,
                            height: TAIL,
                            rotate: '180deg',
                            pointerEvents: 'none',
                        }}
                    >
                        <Tail src={tail} class="tint-theirs" />
                        <Tail src={tailInk} class="tint-theirs-line" />
                    </View>
                </If>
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

/** 只给人看的几种块：页头、字、代码、图片。除了说的话都是东西，方的，只有线。 */
import { Image, List, signal, Text, View } from 'nsh';
import type { AppStamp } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { picture } from '../bot/downloads';
import { Attachments } from '../chat/attachments';
import { Markdown } from '../chat/markdown';
import { Brand } from '../ui/brand';
import { Bubble } from '../ui/bubble';
import { Clamped } from '../ui/clamped';
import { copy, justCopied } from '../ui/copied';
import { Option } from '../ui/option';
import { Press } from '../ui/press';
import { FiguresButton } from './figures';
import type { PartProps, Place } from './place';
import { EDGES, WORDS } from './tones';

/** 标题超过这么多字就写小一点：活动的标题是对方的原话，可能有好几行。 */
const LONG = 28;

export function Head(props: PartProps<'head'>) {
    // 在一行下面展开着时，那一行已经写着是什么事
    if (props.at.unfolded) {
        return <Fact>{props.block().facts.join(' · ')}</Fact>;
    }
    return (
        <Bubble tone="plain" class="pb-4">
            <View class="flex-row items-start justify-between">
                <View selectable class="shrink">
                    <Text
                        role="header"
                        class={`pt-[18px] pr-3 pb-1 pl-[18px] text-foreground ${
                            props.block().title.length > LONG
                                ? 'text-[16px] leading-[23px] font-bold'
                                : 'text-[20px] leading-[27px] font-extrabold'
                        }`}
                    >
                        {props.block().title}
                    </Text>
                </View>
                <If when={props.block().stamp}>
                    {(stamp) => <Stamp stamp={stamp()} class="mt-5 mr-[18px]" large />}
                </If>
            </View>
            <View class="flex-row flex-wrap gap-x-3 px-[18px]">
                <Each of={props.block().figures?.beside ?? props.block().facts} key="index">
                    {(fact) => <Fact>{fact()}</Fact>}
                </Each>
                <If when={props.block().id}>{(id) => <CopyId id={id()} />}</If>
                <If when={props.block().figures}>
                    {(figures) => <FiguresButton items={figures().items} size="small" />}
                </If>
            </View>
        </Bubble>
    );
}

function Fact(props: { children: string }) {
    return (
        <Text
            class="text-[12px] leading-[20px] text-muted-foreground"
            style={{ fontVariant: ['tabular-nums'] }}
        >
            {props.children}
        </Text>
    );
}

/** 编号只写前八位，点了复制整串：贴给开发者就能找到这条记录。 */
function CopyId(props: { id: string }) {
    return (
        <Press
            accessibilityLabel={`复制编号 ${props.id}`}
            onPress={() => void copy(props.id)}
            hitSlop={8}
        >
            <Text class="font-mono text-[12px] leading-[20px] text-muted-foreground hover:text-foreground">
                {justCopied(props.id) ? '已复制' : props.id.slice(0, 8)}
            </Text>
        </Press>
    );
}

/** 盖在角上的章，写最后怎么样了。 */
export function Stamp(props: { stamp: AppStamp; class: string; large?: boolean }) {
    const tone = () => props.stamp.tone ?? 'muted';
    return (
        <View
            class={`border-2 bg-card px-[9px] py-px ${EDGES[tone()]} ${props.class}`}
            style={{ transform: [{ rotate: '-7deg' }] }}
        >
            <Text
                class={`font-extrabold ${props.large ? 'text-[15px] leading-[21px]' : 'text-[13px] leading-[18px]'} ${WORDS[tone()]}`}
                style={{ letterSpacing: 1.3, numberOfLines: 1 }}
            >
                {props.stamp.text}
            </Text>
        </View>
    );
}

/** 平常的字用什么颜色。 */
const plain = ({ where }: Place) =>
    where === 'ask' ? 'text-theirs-foreground' : 'text-card-foreground';

export function Words(props: PartProps<'text'>) {
    const { at } = props;
    const color = () => {
        const { tone } = props.block();
        return tone ? WORDS[tone] : plain(at);
    };
    /** 字多大，一行多高。 */
    const size = (): readonly [string, number] => {
        if (props.block().big) return ['text-[22px] font-extrabold', 29];
        // 小字写次要的，展开的一行里和那一行的字一样大
        if (props.block().tone === 'muted') return ['text-[13px]', 20];
        return at.unfolded ? ['text-[14px]', 22] : ['text-[15px]', 23];
    };
    return (
        <View class="flex-row items-start gap-[7px]">
            <If when={props.block().mark}>
                {(mark) => (
                    <View class="justify-center" style={{ height: size()[1] }}>
                        <Brand mark={mark()} size={16} />
                    </View>
                )}
            </If>
            <If
                when={props.block().figures}
                else={
                    <View selectable={at.where === 'page'} class="min-w-0 flex-1 gap-[7px]">
                        <Each of={props.block().texts ?? [props.block().text]} key="index">
                            {(text) => (
                                <Lines
                                    text={text()}
                                    fold={props.block().fold}
                                    class={`${size()[0]} ${color()}`}
                                    line={size()[1]}
                                />
                            )}
                        </Each>
                    </View>
                }
            >
                {(figures) => (
                    <View class="min-w-0 flex-1 flex-row flex-wrap gap-x-3">
                        <View selectable={at.where === 'page'} class="shrink">
                            <Text
                                class={`${size()[0]} ${color()}`}
                                style={{ lineHeight: size()[1], fontVariant: ['tabular-nums'] }}
                            >
                                {figures().beside.join(' · ')}
                            </Text>
                        </View>
                        <FiguresButton items={figures().items} size="small" />
                    </View>
                )}
            </If>
        </View>
    );
}

/** 比这么多字还长的一段分成几截，只画露出来的：模型读到的、命令写出来的能有几十万字，一次排完界面会停住。 */
const HUGE = 12_000;
const PIECE = 3_000;

/** 一段字，一行高 `line`；`fold` 时太长的先只露开头。 */
function Lines(props: { text: string; fold: true | undefined; class: string; line: number }) {
    return (
        <If
            when={props.fold}
            else={
                <If
                    when={props.text.length > HUGE}
                    else={
                        <Text class={props.class} style={{ lineHeight: props.line }}>
                            {props.text}
                        </Text>
                    }
                >
                    <List
                        viewport="parent"
                        each={piecesOf(props.text)}
                        keyExtractor={(_, index) => String(index)}
                        estimatedItemSize={props.line * 60}
                    >
                        {(piece) => (
                            <Text class={props.class} style={{ lineHeight: props.line }}>
                                {piece()}
                            </Text>
                        )}
                    </List>
                </If>
            }
        >
            <Clamped text={props.text} class={props.class} line={props.line} />
        </If>
    );
}

/** 在换行的地方切开，接起来一个字不差，换行由分开的两截自己换；一行太长的照字数切。 */
function piecesOf(text: string): readonly string[] {
    const pieces: string[] = [];
    for (let from = 0; from < text.length; ) {
        if (text.length - from <= PIECE) {
            pieces.push(text.slice(from));
            break;
        }
        const end = text.lastIndexOf('\n', from + PIECE);
        if (end > from) {
            pieces.push(text.slice(from, end));
            from = end + 1;
        } else {
            // 表情由两个字符拼成，不从中间切开
            const cut = from + PIECE + (/[\uDC00-\uDFFF]/.test(text[from + PIECE]!) ? 1 : 0);
            pieces.push(text.slice(from, cut));
            from = cut;
        }
    }
    return pieces;
}

export function Prose(props: PartProps<'markdown'>) {
    const { at } = props;
    return (
        <Markdown
            text={props.block().text}
            class={plain(at)}
            selectable={at.where === 'page'}
            textOnly
        />
    );
}

/** 谁说的一句话，和对话里一样用气泡。 */
export function Said(props: PartProps<'say'>) {
    const mine = () => props.block().side === 'mine';
    const color = () => {
        const { tone } = props.block();
        if (tone) return WORDS[tone];
        return mine() ? 'text-mine-foreground' : 'text-theirs-foreground';
    };
    return (
        <View class={`max-w-[92%] ${mine() ? 'self-end' : 'self-start'}`}>
            <Bubble tone={mine() ? 'mine' : 'theirs'}>
                <View selectable>
                    <Lines
                        text={props.block().text}
                        fold={props.block().fold}
                        class={`text-[15px] ${color()}`}
                        line={23}
                    />
                </View>
            </Bubble>
        </View>
    );
}

export function Code(props: PartProps<'code'>) {
    return (
        <View class="gap-1 rounded-[10px] border-[1.5px] border-input bg-card py-[9px] pr-[10px] pl-[13px]">
            <View class="flex-row items-center gap-3">
                <View selectable class="flex-1">
                    <Lines
                        text={props.block().text}
                        fold={props.block().fold}
                        class={`font-mono text-foreground ${
                            props.block().copy ? 'text-[15px] font-bold' : 'text-[12.5px]'
                        }`}
                        line={props.block().copy ? 21 : 19}
                    />
                </View>
                <If when={props.block().copy}>
                    <Option
                        flat={props.at.where === 'page'}
                        label={justCopied(props.block().text) ? '已复制' : '复制'}
                        onPress={() => void copy(props.block().text)}
                    />
                </If>
            </View>
            <If when={props.block().note}>
                {(note) => (
                    <Text class="text-[12px] leading-[18px] text-secondary-foreground">
                        {note()}
                    </Text>
                )}
            </If>
        </View>
    );
}

export function Files(props: PartProps<'files'>) {
    return (
        <View class="items-start gap-[6px]">
            <Attachments files={props.block().files} />
        </View>
    );
}

/** 一张画好的图，例如二维码。 */
export function Drawing(props: PartProps<'picture'>) {
    const src = () => {
        const { url } = props.block();
        return url.startsWith('data:') ? url : picture(connected(), url)();
    };
    /** 打不开的那一张。 */
    const broken = signal<string | null>(null);
    return (
        <View class="max-w-full self-center">
            <Image
                testID="picture"
                src={src() ?? undefined}
                accessible={false}
                onError={() => broken.set(src())}
                class="max-w-full bg-card"
                style={{
                    width: props.block().width,
                    aspectRatio: props.block().width / props.block().height,
                    objectFit: 'contain',
                }}
            />
            <If when={src() !== null && broken() === src()}>
                <View class="absolute inset-0 items-center justify-center">
                    <Text class={`text-[13px] leading-[19px] ${WORDS.muted}`}>图片打不开</Text>
                </View>
            </If>
        </View>
    );
}

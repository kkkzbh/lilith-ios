/**
 * 对话里的一行。列表翻动时一行会换成另一条消息，所以内容都在用到的地方现读，和某一条有关的状态按编号存在
 * 外面，不存在行里。
 */
import {
    Clipboard,
    computed,
    createMotion,
    effect,
    Image,
    type JSX,
    platform,
    Text,
    untracked,
    View,
    type ViewRef,
} from 'nsh';
import { look, risingAfter, room } from '../place';
import type { AppItem } from '../../../src/host/app/contract';
import {
    connected,
    discard,
    failureOf,
    isBehind,
    isSending,
    progressOf,
    resend,
    rows,
    setbackOf,
    takeArrival,
} from '../bot/chat';
import { previewOf } from '../bot/downloads';
import { today } from '../bot/clock';
import { clockOf, type Row, timeLabel } from '../bot/rows';
import { toggleVoice, voiceOf } from '../bot/voice';
import { roomForSide } from '../pages/side';
import { openScreen } from '../routes';
import { type Action, Actions } from '../ui/actions';
import { Bubble } from '../ui/bubble';
import { copy, justCopied } from '../ui/copied';
import { HOVER } from '../ui/hover';
import { Icon } from '../ui/icon';
import { FADE, GROW, rise } from '../ui/motion';
import { Press } from '../ui/press';
import { Attachments } from './attachments';
import { Card, Choice } from './card';
import { FileActions } from './file-actions';
import { foundIn } from './find';
import { COLUMN, COLUMN_WIDTH, isFlying, landingReady } from './flight';
import { FromQQ } from './from-qq';
import { isMarked, Markdown } from './markdown';
import { selectIn } from './select-text';
import { Written } from './written';

type Of = { item: () => AppItem };

/** 这一行画成什么。不认识的种类当文字，有卡片的当卡片，见约定。 */
function shapeOf({ side, kind, card }: AppItem) {
    if (card) return 'card';
    if (kind === 'voice' || kind === 'sticker' || kind === 'choice') return kind;
    return side === 'middle' ? 'middle' : 'text';
}

/**
 * 靠着说话的人那一边，对面空出一截，和网页一样：自己的在窄的窗口里多占一点；代码、表格窄了看不清，少空一点。卡片占满
 * 整行，最宽多少是定的，换页时宽度不变。
 */
function gapOf({ side, text, card }: AppItem): string | null {
    if (card) return null;
    if (side === 'mine') return room().width < NARROW ? 'w-[8%]' : 'w-[15%]';
    return /```|^\s*\|/m.test(text) ? 'w-[10%]' : 'w-[20%]';
}
/** 比这窄的窗口按手机排，和网页一样。 */
const NARROW = 768;

function widestOf({ side, card }: AppItem): string {
    if (!card) return side === 'mine' ? 'max-w-[600px]' : '';
    if (card.html) return 'flex-1';
    return card.kind === 'ask' ? 'flex-1 max-w-[420px]' : 'flex-1 max-w-[600px]';
}

export function Message(props: { row: () => Row }) {
    const item = () => props.row().item;
    const id = computed(() => item().id);
    const shape = computed(() => shapeOf(item()));
    const mine = () => item().side === 'mine';
    const wait = untracked(() => risingAfter(rows().length - 1 - rows().indexOf(props.row())));
    const motion = createMotion(wait === null ? {} : { enter: rise(wait) });
    /** 正跟着纸一起冒出来，别打断它。 */
    let rising = wait !== null;
    effect(() => {
        const shown = id();
        untracked(() => {
            if (takeArrival(shown) && !isFlying(shown)) {
                void motion.play(item().side === 'theirs' ? GROW : FADE);
            } else if (rising) rising = false;
            else motion.reset();
        });
    });
    let row: ViewRef | undefined;
    return (
        <View ref={row} class={COLUMN} style={{ paddingTop: props.row().first ? 24 : 12 }}>
            <If when={props.row().timed}>
                <Text
                    class={`mb-6 self-center text-[12px] leading-[18px] text-muted-foreground select-none ${
                        look() === 'bubbles' ? 'rounded-full bg-card px-[10px] py-[2px]' : ''
                    }`}
                >
                    {timeLabel(item().at, today())}
                </Text>
            </If>
            {shape() === 'middle' ? (
                <View style={motion.style}>
                    <Middle item={item} />
                </View>
            ) : (
                <View class={mine() ? 'flex-row-reverse' : 'flex-row'}>
                    <View
                        class={`min-w-0 shrink gap-1 ${mine() ? 'items-end' : 'items-start'} ${widestOf(item())}`}
                        style={{
                            transformOrigin: mine() ? '100% 100%' : '0% 100%',
                            ...motion.style,
                        }}
                    >
                        <View class={item().card ? 'w-full' : 'max-w-full'}>
                            {shape() === 'text' ? (
                                <Words item={item} />
                            ) : shape() === 'voice' ? (
                                <Voice item={item} />
                            ) : shape() === 'sticker' ? (
                                <Sticker item={item} />
                            ) : shape() === 'choice' ? (
                                <Choice item={item} />
                            ) : (
                                <Card item={item} row={() => row} />
                            )}
                            {/* 文字和选项自己放：它们不止一个框 */}
                            <If when={shape() !== 'text' && shape() !== 'choice'}>
                                <FromQQ item={item} />
                            </If>
                        </View>
                        <Caption item={item} />
                    </View>
                    {/* 复制图标伸到这一截里，它不接鼠标，图标才点得到 */}
                    <If when={gapOf(item())}>
                        {(gap) => (
                            <View class={`shrink-0 ${gap()}`} style={{ pointerEvents: 'none' }} />
                        )}
                    </If>
                </View>
            )}
        </View>
    );
}

/** 居中的一行：到点的提醒是一句旁白，墨色的底；系统提示是红的。 */
function Middle(props: Of) {
    const reminder = () => props.item().kind === 'reminder';
    return (
        <Press
            disabled={!props.item().page}
            onPress={() => openScreen(props.item().page!)}
            class={`max-w-full self-center active:opacity-80 ${
                reminder()
                    ? `rounded-[13px] bg-line px-[14px] py-1 ${props.item().page ? 'hover:bg-line/86' : ''}`
                    : 'rounded-[13px] border-[1.5px] border-destructive/60 bg-destructive/9 px-[11.5px] py-[2.5px]'
            }`}
        >
            <Written
                id={props.item().id}
                text={props.item().text}
                class={`text-center text-[12px] leading-[18px] ${
                    reminder() ? 'font-semibold text-card' : 'text-destructive'
                }`}
            />
        </Press>
    );
}

/**
 * 自己的消息下面的一行小字：没读到、没送到。没送到的写明为什么，旁边就能撤掉，正在传文件的、在等它的也能；停下不送了的还能重发。
 * 没什么可说的时候不占地方。
 */
function Caption(props: Of) {
    const id = () => props.item().id;
    const failure = () => failureOf(id());
    const setback = () => setbackOf(id());
    // 只有文字的一眨眼就送到了；带着文件的、排在它后面的可能要等很久
    const lasting = () => isSending(id()) && (props.item().files.length > 0 || isBehind(id()));
    const passed = () => {
        const part = progressOf(id());
        return part === null ? '发送中' : `发送中 ${Math.floor(part * 100)}%`;
    };
    const words = () => {
        const { side, state, at } = props.item();
        if (failure()) return `发送失败：${failure()}`;
        if (side !== 'mine' || isFlying(id())) return '';
        if (setback()) return `尚未送达：${setback()}`;
        if (isSending(id())) return isBehind(id()) ? '等前面的文件传完' : passed();
        const states = { unread: '未读', running: '执行中', failed: '失败', undelivered: '' };
        return state && states[state] ? `${states[state]} · ${clockOf(at)}` : '';
    };
    return (
        <If when={words()}>
            {(text) => (
                <View class="max-w-full flex-row flex-wrap items-center justify-end gap-x-1 px-1">
                    <Text
                        class={`text-[12px] leading-[18px] select-none ${failure() ? 'text-destructive' : 'text-muted-foreground'}`}
                    >
                        {text()}
                    </Text>
                    <If when={failure()}>
                        <Step label="重发" onPress={() => resend(id())} />
                    </If>
                    <If when={failure() || setback() || lasting()}>
                        <Step label="不发了" onPress={() => discard(id())} />
                    </If>
                </View>
            )}
        </If>
    );
}

/** 小字旁边能点的几个字。 */
function Step(props: { label: string; onPress: () => void }) {
    return (
        <Press
            onPress={props.onPress}
            hitSlop={8}
            class={`rounded-[4px] px-1 active:opacity-70 ${HOVER}`}
        >
            <Text class="text-[12px] leading-[18px] font-semibold text-primary-strong">
                {props.label}
            </Text>
        </Press>
    );
}

/** 图标连着它四周能点的地方多宽，正好是一行字的气泡里除去上下的高。 */
const MARK = 34;
/** 自己的消息靠着这一栏的右边，外面还放得下图标、又不挨着滚动条。 */
const roomOutside = computed(
    () => room().width - (look() === 'window' ? roomForSide() : 0) >= COLUMN_WIDTH + 2 * (MARK + 8),
);

/**
 * 鼠标指着气泡时，它右边的复制图标，和最后一行字一样高；右边放不下时在左边。一直放着、只是看不见，指着时由系统那边
 * 显示，不经过这里的代码。手机上没有鼠标，不建，复制在按住弹出的菜单里。
 */
function CopyMark(props: Of) {
    if (!platform.desktop) return null;
    const done = () => justCopied(props.item().id);
    const onLeft = () => props.item().side === 'mine' && !roomOutside();
    return (
        <If when={props.item().text}>
            {/* 和气泡一样高，鼠标从哪一行挪过来都不会中途离开 */}
            <View
                class={`absolute top-0 bottom-0 justify-end pb-[5px] ${onLeft() ? 'right-full' : 'left-full'}`}
            >
                <Press
                    inset
                    accessibilityLabel={done() ? '已复制' : '复制整条'}
                    onPress={() => void copy(props.item().text, props.item().id)}
                    class={`group items-center justify-center opacity-0 transition-opacity duration-150 group-hover/bubble:opacity-100 focus-visible:opacity-100 ${
                        // 没有底、直接浮在桌面上时，和时间一样垫一块
                        look() === 'bubbles' ? 'rounded-full bg-card' : 'rounded-[10px]'
                    }`}
                    style={{ width: MARK, height: MARK }}
                >
                    <Icon
                        name={done() ? 'check' : 'copy'}
                        size={16}
                        class="tint-muted-foreground group-hover:tint-foreground"
                    />
                </Press>
            </View>
        </If>
    );
}

/** 按住、点右键整条消息能做的事。 */
function MessageActions(props: Of & { children: () => JSX.Element }) {
    const actions = (): Action[] => {
        const { id, text } = props.item();
        return [
            ...(failureOf(id) !== null
                ? [{ label: '重发', icon: 'again' as const, run: () => resend(id) }]
                : []),
            // 电脑上直接用鼠标选，整条复制用气泡旁边的图标
            ...(text && !platform.desktop
                ? [
                      {
                          label: '复制',
                          icon: 'copy' as const,
                          run: () => void Clipboard.writeText(text),
                      },
                      {
                          label: '选取文字',
                          icon: 'select' as const,
                          run: () => selectIn(props.item()),
                      },
                  ]
                : []),
            ...(isSending(id)
                ? [
                      {
                          label: '不发了',
                          icon: 'trash' as const,
                          destructive: true,
                          run: () => discard(id),
                      },
                  ]
                : []),
        ];
    };
    return <Actions actions={actions()}>{props.children}</Actions>;
}

/** 文字和附件。按住文字弹的是对这句话能做的，附件各有各的，所以只包着文字，按住时浮起来的也只有它。 */
function Words(props: Of) {
    const mine = () => props.item().side === 'mine';
    const marked = computed(() => isMarked(props.item()));
    const look = () =>
        props.item().command
            ? 'font-mono text-[13px] leading-[22px] text-mine-foreground'
            : mine()
              ? 'text-[15px] leading-[22px] text-mine-foreground'
              : 'text-[15px] leading-[23px] text-theirs-foreground';
    return (
        <View class={`max-w-full gap-[6px] ${mine() ? 'items-end' : 'items-start'}`}>
            <Attachments
                files={props.item().files}
                end={mine()}
                mark={() => (
                    <If when={!props.item().text}>
                        <FromQQ item={props.item} />
                    </If>
                )}
            />
            <If when={props.item().text}>
                {(text) => (
                    // 手机上菜单自己有一层，不给它定个宽，一长串不断的字符会把它撑出去
                    <View class="max-w-full">
                        <MessageActions item={props.item}>
                            {() => (
                                <Bubble
                                    tone={mine() ? 'mine' : 'theirs'}
                                    hidden={isFlying(props.item().id)}
                                    onSize={(size) => landingReady(props.item().id, size)}
                                    beside={<CopyMark item={props.item} />}
                                    class={`pt-[8.5px] pr-[12.5px] pb-[7.5px] pl-[15.5px] ${
                                        props.item().state === 'unread' ? 'opacity-55' : ''
                                    }`}
                                >
                                    <If
                                        when={marked()}
                                        else={
                                            <Written
                                                id={props.item().id}
                                                text={text()}
                                                class={look()}
                                                // 她说的多，不每句都念名字
                                                by={mine() ? '我' : undefined}
                                            />
                                        }
                                    >
                                        <Markdown text={text()} marks={foundIn(props.item().id)} />
                                    </If>
                                </Bubble>
                            )}
                        </MessageActions>
                        <FromQQ item={props.item} />
                    </View>
                )}
            </If>
        </View>
    );
}

/** 语音：点了才放，说的话写在旁边。 */
function Voice(props: Of) {
    const on = () => voiceOf(props.item().id) !== null;
    return (
        <MessageActions item={props.item}>
            {() => (
                <Bubble tone="theirs" beside={<CopyMark item={props.item} />}>
                    <Press
                        accessibilityLabel={`${on() ? '停下' : '播放'}语音：${props.item().text}`}
                        onPress={() => void toggleVoice(props.item())}
                        class="flex-row items-center gap-[10px] rounded-[15px] active:opacity-70"
                    >
                        <View
                            class={`h-[30px] w-[30px] items-center justify-center rounded-full bg-theirs-line ${
                                voiceOf(props.item().id) === 'coming' ? 'animate-pulse' : ''
                            }`}
                        >
                            <Icon name={on() ? 'pause' : 'play'} size={15} class="tint-theirs" />
                        </View>
                        <View class="shrink">
                            <Written
                                id={props.item().id}
                                text={props.item().text}
                                class="text-[15px] leading-[23px] text-theirs-foreground"
                            />
                        </View>
                    </Press>
                </Bubble>
            )}
        </MessageActions>
    );
}

function Sticker(props: Of) {
    const file = () => props.item().files[0];
    const face = () => (
        <Image
            src={(file() && previewOf(connected(), file()!)()) ?? undefined}
            accessibilityLabel={props.item().text || '表情'}
            style={{ width: 140, height: 140, objectFit: 'contain' }}
        />
    );
    return <FileActions file={file}>{face}</FileActions>;
}

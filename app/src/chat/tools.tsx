/**
 * 鼠标指着一条消息时，它旁边的一小条：贴表情、回复、复制，下面写着时间。手机上没有鼠标，不建，能做的在按住弹出的菜单里。
 *
 * 只有指着的那一条才建：一屏有十来条，都先放着会拖慢翻动。对话翻动时鼠标底下的消息一直在换，停一下才算指着。
 */
import {
    batch,
    createMotion,
    effect,
    keymap,
    platform,
    signal,
    Text,
    untracked,
    View,
    type ViewRef,
} from 'nsh';
import { Toolbar } from 'nsh/base';
import type { AppItem, AppReaction } from '../../../src/host/app/contract';
import { isSending, react } from '../bot/chat';
import { reasonOf } from '../bot/client';
import { today } from '../bot/clock';
import { timeLabel } from '../bot/rows';
import { roomForSide } from '../pages/side';
import { look, room } from '../place';
import { copy, justCopied } from '../ui/copied';
import { hint } from '../ui/hint';
import { Icon, type IconName } from '../ui/icon';
import { APPEAR, SPREAD } from '../ui/motion';
import { Press } from '../ui/press';
import { trouble } from './bring';
import { startWriting } from './composer';
import { replyTo } from './reply';

/** 一个按钮多大，框里面留的空，离消息多远，离窗口的边至少多远。 */
const [WIDE, HIGH, PAD, AWAY, EDGE] = [34, 32, 2, 8, 6];
/** 能贴的几个。 */
const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🎉'];
/** 停这么久（毫秒）才出来，离开这么久才收起。 */
const [SHOW_MS, HIDE_MS] = [40, 120];
/** 一排几个按钮连框多宽。 */
const widthOf = (count: number) => count * WIDE + PAD * 2 + 2;

/** 消息没有底、直接浮在桌面上时，字和图标要自己垫一块。 */
const bare = () => look() === 'bubbles';

/** 指着的、用键盘走到的、正在挑表情的各是哪一条。 */
const pointed = signal<string | null>(null);
const reached = signal<string | null>(null);
const choosing = signal<string | null>(null);
/** 消息外面这一边还有多宽。 */
const space = signal(Infinity);
let soon: ReturnType<typeof setTimeout> | undefined;

/** 还没送到的只能复制。 */
const canMark = ({ id }: AppItem) => !isSending(id);
const countOf = (item: AppItem) => (canMark(item) ? 2 : 0) + (item.text ? 1 : 0);
/** 这一条旁边现在有没有。 */
export const shown = (item: AppItem) =>
    (pointed() === item.id || reached() === item.id) && countOf(item) > 0;

/** 对话这一页多宽，不算右边打开的那一栏。 */
const pageWidth = () => room().width - (look() === 'window' ? roomForSide() : 0);

/** 一条消息外面那一边还有多宽：她的在右边，自己的在左边。`row` 是它那一行，居中排在对话里。 */
async function spaceBeside(box: ViewRef, row: ViewRef, mine: boolean): Promise<number> {
    const [one, line] = await Promise.all([box.measure(), row.measure()]);
    if (!one || !line) return Infinity;
    const page = pageWidth();
    const margin = (page - line.bounds.size.width) / 2;
    const before = margin + one.pagePosition.x - line.pagePosition.x;
    return (mine ? before : page - before - one.bounds.size.width) - EDGE;
}

function leave(): void {
    batch(() => {
        pointed.set(null);
        choosing.set(null);
    });
}

/** 放在消息外面那一层上的：鼠标和键盘来了、走了。手机上没有。 */
export function pointing(
    item: () => AppItem,
    parts: () => readonly [box: ViewRef | undefined, row: ViewRef | undefined],
) {
    if (!platform.desktop) return {};
    const show = async (by: typeof pointed) => {
        const one = untracked(item);
        const [box, row] = parts();
        if (!box || !row || countOf(one) === 0) return;
        const beside = await spaceBeside(box, row, one.side === 'mine');
        batch(() => {
            space.set(beside);
            if (untracked(choosing) !== one.id) choosing.set(null);
            by.set(one.id);
        });
    };
    return {
        onMouseEnter: () => {
            clearTimeout(soon);
            soon = setTimeout(() => void show(pointed), SHOW_MS);
        },
        onMouseLeave: () => {
            clearTimeout(soon);
            soon = setTimeout(leave, HIDE_MS);
        },
        // 鼠标点的不算走到，不然鼠标走了它还留着
        onFocusIn: () => {
            if (untracked(pointed) !== untracked(item).id) void show(reached);
        },
        onFocusOut: () => {
            reached.set(null);
            if (untracked(pointed) === null) choosing.set(null);
        },
    };
}

/** 放在消息里面的最后，自己在外面占位置。 */
export function Tools(props: { item: () => AppItem }) {
    if (!platform.desktop) return null;
    return (
        <If when={shown(props.item())}>
            <Strip item={props.item} />
        </If>
    );
}

/**
 * 底边和气泡对齐、往上伸，时间才不会压到下一条。外面放不下时（窄的窗口里，长的一条；或者展开成一排表情），往气泡里挪不够的那一截，
 * 这时不写时间，免得和气泡里的字叠在一起。
 */
function Strip(props: { item: () => AppItem }) {
    const item = () => props.item();
    const mine = () => item().side === 'mine';
    const picking = () => choosing() === item().id && canMark(item());
    const over = () =>
        Math.max(0, AWAY + widthOf(picking() ? EMOJIS.length : countOf(item())) - space());
    const motion = createMotion({ enter: APPEAR });
    let frame: ViewRef | undefined;
    const pick = (on: boolean) => {
        frame?.animateLayout(SPREAD);
        choosing.set(on ? item().id : null);
    };
    return (
        // 和气泡一样高，鼠标从哪一行挪过来都不会中途离开
        <View
            class={`absolute top-0 bottom-0 z-10 justify-end ${mine() ? 'right-full items-end' : 'left-full items-start'}`}
            style={{
                // 隔开的那一截也算在里面，鼠标慢慢挪过来不会断
                [mine() ? 'paddingRight' : 'paddingLeft']: Math.max(0, AWAY - over()),
                [mine() ? 'marginRight' : 'marginLeft']: Math.min(0, AWAY - over()),
                ...motion.style,
            }}
        >
            <Toolbar
                ref={frame}
                testID="tools"
                accessibilityLabel="对这条消息"
                class={`overflow-hidden ${FRAMED}`}
                style={{ padding: PAD }}
            >
                <If
                    when={picking()}
                    else={
                        <>
                            <If when={canMark(item())}>
                                <Tool icon="react" label="贴表情" onPress={() => pick(true)} />
                                <Tool
                                    icon="reply"
                                    label="回复"
                                    onPress={() => {
                                        replyTo(item());
                                        startWriting();
                                    }}
                                />
                            </If>
                            <If when={item().text}>
                                <Tool
                                    icon={justCopied(item().id) ? 'check' : 'copy'}
                                    label={justCopied(item().id) ? '已复制' : '复制'}
                                    onPress={() => void copy(item().text, item().id)}
                                />
                            </If>
                        </>
                    }
                >
                    <Faces
                        item={props.item}
                        focus={reached() === item().id}
                        onDone={() => pick(false)}
                    />
                </If>
            </Toolbar>
            <If when={over() === 0}>
                <Text
                    class={`mt-[3px] text-[12px] leading-[16px] text-muted-foreground select-none ${bare() ? 'rounded-full bg-card px-2' : 'px-1'}`}
                    style={{ numberOfLines: 1, fontVariant: ['tabular-nums'] }}
                >
                    {timeLabel(item().at, today())}
                </Text>
            </If>
        </View>
    );
}

const FRAMED = 'flex-row items-center rounded-[13px] border border-border bg-popover';
const BUTTON =
    'group cursor-pointer items-center justify-center rounded-[10px] active:opacity-70 hover:bg-muted';

function Tool(props: { icon: IconName; label: string; onPress: () => void }) {
    return (
        <Press
            inset
            accessibilityLabel={props.label}
            tooltip={hint(() => props.label)}
            onPress={props.onPress}
            class={BUTTON}
            style={{ width: WIDE, height: HIGH }}
        >
            <Icon
                name={props.icon}
                size={17}
                class="tint-muted-foreground group-hover:tint-foreground"
            />
        </Press>
    );
}

/** 自己贴着没有。 */
const has = ({ reactions }: AppItem, emoji: string) =>
    reactions?.some((one) => one.emoji === emoji && one.by.some(({ side }) => side === 'mine')) ??
    false;

/** 一排表情，点一个贴上，贴着的再点是撤掉。 */
function Faces(props: { item: () => AppItem; focus: boolean; onDone: () => void }) {
    let first: ViewRef | undefined;
    // 用键盘打开的，接着用键盘挑
    effect(() => {
        if (untracked(() => props.focus)) first?.focus();
    });
    effect(() => {
        keymap.bind({ escape: () => props.onDone() }, { when: 'always' });
    });
    const on = (emoji: string) => has(props.item(), emoji);
    return (
        <Each of={EMOJIS} key={(emoji) => emoji}>
            {(emoji) => (
                <Press
                    ref={(view: ViewRef) => {
                        if (untracked(emoji) === EMOJIS[0]) first = view;
                    }}
                    inset
                    accessibilityLabel={`${on(emoji()) ? '撤掉' : '贴上'} ${emoji()}`}
                    onPress={() => {
                        mark(props.item(), emoji());
                        props.onDone();
                    }}
                    class={`${BUTTON} ${on(emoji()) ? 'bg-accent' : ''}`}
                    style={{ width: WIDE, height: HIGH }}
                >
                    <Text class="text-[19px] leading-[26px] select-none">{emoji()}</Text>
                </Press>
            )}
        </Each>
    );
}

/** 放上去的每一行，多出一行表情时让下面的慢慢让开。 */
const lines = new Map<string, () => ViewRef | undefined>();
/** 一条消息在哪一行里；这一行换成别的消息、拿掉时不再记着。 */
export function lineOf(id: string, row: () => ViewRef | undefined): () => void {
    lines.set(id, row);
    return () => {
        if (lines.get(id) === row) lines.delete(id);
    };
}

/** 贴上，贴着的撤掉。 */
function mark(item: AppItem, emoji: string): void {
    const on = !has(item, emoji);
    lines.get(item.id)?.()?.animateLayout(SPREAD);
    react(item.id, emoji, on).catch((error: unknown) =>
        trouble.set(`表情没有${on ? '贴上' : '撤掉'}：${reasonOf(error)}`),
    );
}

/** 气泡下面一行，贴着的表情，后面还能再贴。没贴的没有这一行；手机上只看，碰到了不会撤。 */
export function Reactions(props: { item: () => AppItem }) {
    return (
        <If when={props.item().reactions?.length}>
            <View
                testID="reactions"
                class="mt-[2px] max-w-full flex-row flex-wrap items-center gap-[5px] px-[2px]"
            >
                <Each of={props.item().reactions ?? []} key={({ emoji }) => emoji}>
                    {(one) => (
                        <Label
                            of={one()}
                            mine={has(props.item(), one().emoji)}
                            onPress={() => mark(props.item(), one().emoji)}
                        />
                    )}
                </Each>
                <If when={platform.desktop}>
                    <More item={props.item} />
                </If>
            </View>
        </If>
    );
}

/** 几个人贴的同一种合成一个，写着几个人，指着看得到是谁；自己没贴的，点了是跟着贴。QQ 特有的写名字，只能看。 */
function Label(props: { of: AppReaction; mine: boolean; onPress: () => void }) {
    const motion = createMotion({ enter: APPEAR });
    const own = () => /^\[.+\]$/.test(props.of.emoji);
    const who = () =>
        props.of.by.map(({ side, name }) => (side === 'mine' ? '我' : name)).join('、');
    const still = () => !platform.desktop || (own() && !props.mine);
    return (
        <View style={motion.style}>
            <Press
                disabled={still()}
                accessibilityLabel={`${still() ? '贴着' : props.mine ? '撤掉' : '跟着贴'} ${props.of.emoji}`}
                tooltip={hint(who)}
                onPress={props.onPress}
                class={`h-[26px] flex-row items-center justify-center gap-[5px] rounded-[13px] px-[10px] active:opacity-70 bg-accent ${still() ? '' : 'cursor-pointer hover:opacity-85'}`}
            >
                <Text
                    class={`leading-[20px] text-foreground select-none ${own() ? 'text-[12px]' : '-mt-[2px] text-[15px]'}`}
                >
                    {own() ? props.of.emoji.slice(1, -1) : props.of.emoji}
                </Text>
                <If when={props.of.by.length > 1}>
                    <Text class="text-[12px] leading-[20px] text-muted-foreground select-none">
                        {String(props.of.by.length)}
                    </Text>
                </If>
            </Press>
        </View>
    );
}

/** 再贴一个：点开在原地盖上一排，不推开别的。右边放不下时往左挪。 */
function More(props: { item: () => AppItem }) {
    const open = signal(false);
    /** 往左挪多少。 */
    const back = signal(0);
    const byKey = signal(false);
    let box: ViewRef | undefined;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const mine = () => props.item().side === 'mine';
    const show = async () => {
        const [spot, page] = [await box?.measure(), pageWidth()];
        const row = await lines.get(props.item().id)?.()?.measure();
        if (spot && row) {
            const left =
                (page - row.bounds.size.width) / 2 + spot.pagePosition.x - row.pagePosition.x;
            back.set(Math.max(0, left + widthOf(EMOJIS.length) + EDGE - page));
        }
        open.set(true);
    };
    return (
        <View
            ref={box}
            onMouseEnter={() => clearTimeout(leaving)}
            onMouseLeave={() => {
                clearTimeout(leaving);
                leaving = setTimeout(() => open.set(false), HIDE_MS);
            }}
            onFocusIn={() => byKey.set(true)}
            onPressDown={() => byKey.set(false)}
        >
            <Press
                inset
                accessibilityLabel="再贴一个表情"
                tooltip={hint(() => '贴表情')}
                onPress={() => void show()}
                class={`${BUTTON} h-[26px] w-[28px] ${bare() ? 'bg-card' : ''}`}
            >
                <Icon
                    name="react"
                    size={16}
                    class="tint-muted-foreground group-hover:tint-foreground"
                />
            </Press>
            <If when={open()}>
                <View
                    class={`absolute -bottom-[10px] z-10 ${FRAMED}`}
                    style={{ padding: PAD, ...(mine() ? { right: 0 } : { left: -back() }) }}
                >
                    <Faces item={props.item} focus={byKey()} onDone={() => open.set(false)} />
                </View>
            </If>
        </View>
    );
}

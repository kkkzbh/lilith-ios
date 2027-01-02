/**
 * 对方打字的地方。写没写字、带没带文件、她在不在忙都是同一个颜色，发出去的路上才换成气泡的，见 `flight.tsx`。
 *
 * 只写一行时文字和按钮排成一行，写不下或带了图片就摊开：文字占满整行，按钮落到底下一行。按钮都是绝对定位，
 * 摊开时文字框还是原来那个，打字不会断。
 */
import {
    batch,
    computed,
    createMotion,
    effect,
    fontScale,
    Image,
    type InputRef,
    keymap,
    platform,
    signal,
    Text,
    untracked,
    View,
    type ViewRef,
} from 'nsh';
import { Input } from 'nsh/base';
import { place, room as roomSize } from '../place';
import type { CommandChoice } from './command-list';
import { agent, boot, link, now, send, stop } from '../bot/chat';
import { reasonOf } from '../bot/client';
import { attached, draft, quoting } from '../bot/draft';
import { foldBeside, spoken, write } from '../figure/beside';
import { listen, takeSaid } from '../portrait/live';
import { fold } from '../routes';
import { Bubble, LINE, type Tone } from '../ui/bubble';
import { feel } from '../ui/feel';
import { IconButton, IconMenu } from '../ui/button';
import { Icon } from '../ui/icon';
import { InkIcon } from '../ui/ink-icon';
import { REFILL } from '../ui/motion';
import { Press } from '../ui/press';
import { SOURCES } from './attach';
import { awaited, bringLocal, choose, foldWords, full, slowOnes, takeAway, trouble } from './bring';
import { chosen, CommandList, dismiss, learnCommands, listing, step, typedOut } from './commands';
import { glanceAtWriting } from './dock';
import { iconOf } from './files';
import { finding } from './find';
import { takeOff } from './flight';
import { Quoting } from './reply';

/** 按钮的边长。 */
const BUTTON = 34;
/** 一行字的高度，系统的字调大时跟着高。 */
const leading = () => Math.round(22 * fontScale());
/** 只有一行时写字的地方多高，和按钮一样高，字大了才更高。 */
const oneRow = () => Math.max(BUTTON, leading() + 12);
/** 排成一行时，两边给按钮留多宽；加号往外挪一点，图形才对得齐。 */
const [BEFORE, AFTER, OUTDENT] = [31, 40, 9];
/** 摊开时文字上下留多少，和按钮隔多远。 */
const [SPREAD_PAD, SPREAD_GAP] = [2, 6];
/** 只有一行时整个框多高：上下留的空、影子和两条边线。 */
const oneLine = () => oneRow() + 7.5 + 8.5 + 3 + LINE * 2;
/** 最高占屏幕的多少，再长就在里面滚。 */
const TALLEST = 0.4;

const focused = signal(false);

/** 文件正拖在对话上面，松手就带上。 */
export const dragging = signal(false);
/** 输入法里还没上屏的字。 */
const composing = signal('');
/** Linux 和 Windows 上，还没上屏的字不算在写的字里。 */
const APART = platform.os === 'linux' || platform.os === 'windows';
/** 看得到的全部的字，连同还没上屏的。 */
const written = () => (APART ? draft() + composing() : draft());

/** 写了字，或者带了文件，还在抄的也算。 */
const begun = () => written().trim() !== '' || attached().length > 0 || awaited();
const ready = () => begun() && !awaited();

let field: InputRef | undefined;
/** 光标放进输入框。 */
export const startWriting = () => field?.focus();

/** 停下正在回的，没停成时写明为什么。 */
async function halt(): Promise<void> {
    trouble.set(null);
    try {
        await stop();
    } catch (error) {
        trouble.set(`停止失败：${reasonOf(error)}`);
    }
}

/**
 * - `room`：对话给探头的她让出了多高，输入框上面空着这么多。
 * - `onTurn`：对话往回、往后翻一屏。
 */
export function Composer(props: { room: number; onTurn: (by: 1 | -1) => void }) {
    let shell: ViewRef | undefined;
    const refill = createMotion();
    let leaving = false;
    /** 点了发送时还有字没上屏，等它上屏了再发。 */
    let due = false;
    const tone = (): Tone => {
        if (dragging()) return 'taking';
        return focused() ? 'waiting' : 'blank';
    };
    /** 发出去：写着字的输入框从现在的位置变成气泡移走，原处换成一个空的。 */
    const submit = async () => {
        if (!ready() || leaving) return;
        if (APART && composing()) {
            due = true;
            return field?.commitComposition();
        }
        leaving = true;
        if (!(await foldWords())) return void (leaving = false);
        const [box, words] = await Promise.all([shell?.measure(), field?.measure()]).finally(
            () => (leaving = false),
        );
        const said = draft().trim();
        const pad = spread() ? SPREAD_PAD : (oneRow() - leading()) / 2;
        // 气泡里多一块回复的是哪一条，和输入框对不上，直接出现
        const plain = quoting() === null;
        batch(() => {
            const id = send(takeSaid());
            if (plain && said && box && words) {
                // 发出以后只剩一行，对话的底边在它上面
                const { x, y } = box.pagePosition;
                const { width, height } = box.bounds.size;
                const floor = y + height - oneLine() - props.room;
                takeOff(id, said, {
                    tone: tone(),
                    box: { left: 0, top: y - floor, width, height },
                    text: {
                        left: words.pagePosition.x - x,
                        top: words.pagePosition.y + pad - floor,
                    },
                });
            }
            trouble.set(null);
        });
        // 别的系统上，没上屏的字已经算在里面发出去了，不留在框里
        if (composing()) field?.commitComposition();
        void refill.play(REFILL);
        feel.sent();
        spoken();
    };
    // 断开过再连上时也问，Bot 可能更新了
    effect(() => {
        if (focused() && link() === 'online' && boot()) void untracked(learnCommands);
    });
    /** 把一条命令写进输入框；要填的后面留一个空格接着打。 */
    const complete = ({ command, incomplete }: CommandChoice) =>
        draft.set(incomplete ? `${command} ` : command);
    /** 选了一条命令：不用再填什么就直接发出。 */
    const chooseCommand = (choice: CommandChoice) => {
        complete(choice);
        if (!choice.incomplete) void submit();
    };
    // 光标在这里时按 Esc 能做的事，规则和网页一样：正在回话就停下，不管写没写东西；不然收起右边一栏。光标一直留着
    effect(() => {
        if (!platform.desktop || !focused() || composing() || listing() || finding()) return;
        const escape = () => {
            if (quoting()) quoting.set(null);
            else if (now().doing !== null) void halt();
            else if (place() === 'beside' && draft() === '') foldBeside();
            else fold();
        };
        keymap.bind({ escape }, { when: 'always' });
    });
    // 列表开着时用键盘挑，规则和网页一样；正在组字时这几个键归输入法
    effect(() => {
        if (!platform.desktop || !listing() || !focused() || composing()) return;
        const always = { when: 'always' } as const;
        keymap.bind({ up: () => step(-1), down: () => step(1) }, { ...always, repeat: true });
        keymap.bind(
            {
                tab: () => complete(chosen()!),
                enter: () => void (typedOut() ? submit() : chooseCommand(chosen()!)),
                escape: dismiss,
            },
            always,
        );
    });
    /** 正在回话、又没写什么时，发送的位置是停下。 */
    const stoppable = () => now().doing !== null && !begun();
    /** 整行多宽、文字排成一行多宽、现在一共多高。 */
    const [room, natural, tall] = [signal(0), signal(0), signal(untracked(leading))];
    // 放不放得下总是按排成一行时的宽度算：摊开后的一行更宽，照它算会来回变
    const carrying = () => attached().length > 0 || slowOnes().length > 0;
    const spread = computed(
        () =>
            carrying() ||
            draft().includes('\n') ||
            (written() !== '' && natural() > room() - BEFORE - AFTER),
    );
    const wanted = () =>
        spread() ? Math.max(leading(), Math.ceil(tall())) + SPREAD_PAD * 2 : oneRow();
    const height = () => Math.min(wanted(), Math.round(roomSize().height * TALLEST));
    /** 只有一行时，两边的按钮和字对齐：字调大时这一行比按钮高。 */
    const level = () => (spread() ? 0 : (oneRow() - BUTTON) / 2);
    // 光标在这里也能翻对话；写了很长、框里自己有得翻时归它
    effect(() => {
        if (!platform.desktop || !focused() || wanted() > height()) return;
        const turn = (by: 1 | -1) => () => props.onTurn(by);
        keymap.bind({ pageup: turn(-1), pagedown: turn(1) }, { when: 'always', repeat: true });
    });
    return (
        // 点这里的按钮时光标留在输入框，接着打字就有；手机上本来就不会丢
        <View focusable={platform.desktop ? false : undefined}>
            <CommandList onChoose={chooseCommand} />
            <Bubble
                ref={(view) => (shell = view)}
                testID="composer"
                tone={tone()}
                class={`pr-[8.5px] pb-[8.5px] pl-[15.5px] ${spread() ? 'pt-[10.5px]' : 'pt-[7.5px]'}`}
            >
                <If when={quoting()}>{(one) => <Quoting of={one()} />}</If>
                <If when={carrying()}>
                    <View class="flex-row flex-wrap gap-2 pb-2">
                        <Each of={attached()} key={({ key }) => key}>
                            {(one) => (
                                <Chosen
                                    file={one()}
                                    picture={one().picture ? one().src : null}
                                    onRemove={() => takeAway(one().key)}
                                />
                            )}
                        </Each>
                        <Each of={slowOnes()} key={({ key }) => key}>
                            {(one) => (
                                <Chosen
                                    file={{ name: one().name, mime: '' }}
                                    picture={null}
                                    coming
                                    onRemove={() => takeAway(one().key)}
                                />
                            )}
                        </Each>
                    </View>
                </If>
                <View
                    onLayout={({ bounds }) => room.set(bounds.size.width)}
                    style={{ paddingBottom: spread() ? SPREAD_GAP + BUTTON : 0 }}
                >
                    <Measure text={written()} onWidth={natural.set} />
                    <Input
                        ref={(view: InputRef) => (field = view)}
                        multiline
                        value={draft()}
                        onChange={({ value }) => {
                            draft.set(value);
                            listen();
                            glanceAtWriting();
                        }}
                        onCompositionChange={({ composing: active, text }) => {
                            composing.set(active ? text : '');
                            if (active || !due) return;
                            due = false;
                            void submit();
                        }}
                        onContentSizeChange={({ size }) => tall.set(size.height)}
                        onTouchStart={write}
                        onFocus={() => focused.set(true)}
                        // 图片和文件不会放进文字里，粘贴来的当附件带上；复制的文件还带着一行路径，不要写进去
                        pasteBehavior={platform.desktop ? 'report' : 'insert'}
                        onPaste={(pasted) => {
                            if (pasted.files.length + pasted.uris.length > 0) {
                                void bringLocal(pasted);
                            }
                            if (platform.desktop && pasted.uris.length === 0) {
                                field?.insertText(pasted.text);
                            }
                        }}
                        onBlur={() => focused.set(false)}
                        // 手机上换行，电脑上回车就发
                        submitBehavior={platform.desktop ? 'submit' : 'newline'}
                        onSubmit={() => void submit()}
                        accessibilityLabel="消息"
                        placeholder={`和${agent()?.name ?? 'Lilith'}说…`}
                        class="text-[15px] leading-[22px] text-foreground placeholder:text-muted-foreground"
                        style={{
                            ...refill.style,
                            height: height(),
                            marginLeft: spread() ? 0 : BEFORE,
                            marginRight: spread() ? 0 : AFTER,
                            paddingVertical: spread() ? SPREAD_PAD : (oneRow() - leading()) / 2,
                        }}
                    />
                    {/* 两个按钮之间的空白也是写字的地方；读屏幕时不用念它 */}
                    <If when={spread()}>
                        <View
                            accessibilityElementsHidden
                            class="absolute bottom-0"
                            style={{ left: BUTTON, right: BUTTON, height: BUTTON + SPREAD_GAP }}
                            onPress={() => field?.focus()}
                        />
                    </If>
                    <View
                        class="absolute"
                        style={{ left: spread() ? -11 : -OUTDENT, bottom: level() }}
                    >
                        {SOURCES.length > 0 ? (
                            <IconMenu
                                icon="plus"
                                label="添加图片或文件"
                                items={SOURCES}
                                disabled={full()}
                                onSelect={(source) => void choose(source)}
                            />
                        ) : (
                            <IconButton
                                icon="plus"
                                label="添加图片或文件"
                                disabled={full()}
                                onPress={() => void choose('files')}
                            />
                        )}
                    </View>
                    <View class="absolute right-0" style={{ bottom: level() }}>
                        <If
                            when={stoppable()}
                            else={
                                <IconButton
                                    solid
                                    icon="arrowUp"
                                    label="发送"
                                    disabled={!ready()}
                                    onPress={() => void submit()}
                                />
                            }
                        >
                            <IconButton
                                solid
                                icon="stop"
                                label="停下"
                                onPress={() => void halt()}
                            />
                        </If>
                    </View>
                </View>
            </Bubble>
            <If when={trouble()}>
                {(why) => (
                    <Text class="pt-2 text-center text-[13px] leading-[19px] text-destructive">
                        {why()}
                    </Text>
                )}
            </If>
        </View>
    );
}

/** 看不见的一行字，量出全部排成一行有多宽；太长的一定放不下，不用量完，末尾切成半个的表情去掉。 */
function Measure(props: { text: string; onWidth: (width: number) => void }) {
    return (
        <View
            accessibilityElementsHidden
            class="absolute top-0 left-0 h-0 w-[4000px] items-start overflow-hidden opacity-0"
            style={{ pointerEvents: 'none' }}
        >
            <Text
                class="text-[15px] leading-[22px]"
                style={{ numberOfLines: 1 }}
                onLayout={({ bounds }) => props.onWidth(bounds.size.width)}
            >
                {props.text.slice(0, 200).replace(/[\ud800-\udbff]$/, '')}
            </Text>
        </View>
    );
}

/** 选好的一个文件，图片画成小图，别的写名字，还在抄的一闪一闪；角上能拿掉。 */
function Chosen(props: {
    file: { readonly name: string; readonly mime: string };
    /** 是图片时画哪一张。 */
    picture: string | null;
    coming?: boolean;
    onRemove: () => void;
}) {
    return (
        <View class="max-w-full">
            <If
                when={props.picture}
                else={
                    <View
                        class={`h-16 max-w-[190px] flex-row items-center gap-2 rounded-[10px] border-[1.5px] border-mine-line bg-card pr-3 pl-2 ${props.coming ? 'animate-pulse' : ''}`}
                    >
                        <InkIcon name={iconOf(props.file)} size={24} />
                        <Text
                            class="shrink text-[13px] leading-[18px] text-foreground"
                            style={{ numberOfLines: 2 }}
                        >
                            {props.file.name}
                        </Text>
                    </View>
                }
            >
                {(src) => (
                    <Image
                        src={src()}
                        accessibilityLabel={props.file.name}
                        class="h-16 w-16 rounded-[10px] border-[1.5px] border-mine-line"
                        style={{ objectFit: 'cover' }}
                    />
                )}
            </If>
            <Press
                accessibilityLabel="拿掉"
                onPress={props.onRemove}
                hitSlop={10}
                class="absolute -top-1 -right-1 h-6 w-6 items-center justify-center rounded-full bg-foreground active:opacity-70"
            >
                <Icon name="close" size={14} class="tint-background" />
            </Press>
        </View>
    );
}

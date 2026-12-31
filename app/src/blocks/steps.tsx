/** 能做的几种块：按钮和开关、填好再交，挑一个的在 `pick.tsx`。同一串内容里一次只做一件，做着的时候别的都淡下去、点不了。 */
import { cleanup, Image, keyboardFrame, platform, signal, Text, untracked, View } from 'nsh';
import { Input } from 'nsh/base';
import { write } from '../figure/beside';
import { room as roomSize } from '../place';
import type { AppButton, AppInput } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { BotError } from '../bot/client';
import { type Attachment, drop, upload } from '../bot/outbox';
import { actOf, carryOver, finish, leave, leftIn } from '../bot/unfinished';
import { type Coming, pick, SOURCES, whyNot } from '../chat/attach';
import { openScanner, openTakeover } from '../routes';
import { sure } from '../ui/ask';
import { browse } from '../ui/browse';
import { BrandOption, Option, OptionFace, pressable, QuietOption } from '../ui/option';
import { MenuButton, Press } from '../ui/press';
import { roomy } from '../ui/roomy';
import { slot } from './desk';
import { Outer } from './outer';
import { FIELD } from './field';
import { faded, type PartProps, type Place, shining } from './place';
import { Room } from './room';

export function Buttons(props: PartProps<'buttons'>) {
    const { at } = props;
    const press = async (button: AppButton) => {
        if (button.open) return at.desk.host.open(button.label, button.open);
        if (button.chat) return at.desk.host.talk?.();
        const { act, label } = button;
        if (act !== undefined && (await sure(button))) {
            if (await at.desk.run(at.path, label, act, () => [])) at.close?.();
        }
    };
    return (
        <View class="flex-row flex-wrap items-center gap-2">
            <Each of={props.block().buttons} key={({ label }) => label}>
                {(button) => {
                    const states = () => ({
                        working: shining(at, button().label),
                        dim: faded(at, button().label),
                        disabled: at.desk.busy(),
                    });
                    return (
                        <If
                            when={button().tone === 'quiet'}
                            else={
                                <If
                                    when={button().tone === 'brand'}
                                    else={
                                        <Option
                                            flat={at.where === 'page'}
                                            label={button().label}
                                            note={button().note}
                                            role={button().on === undefined ? 'button' : 'switch'}
                                            tone={toneOf(button())}
                                            box={button().on !== undefined}
                                            on={button().on}
                                            after={button().open ? 'chevron' : undefined}
                                            working={states().working}
                                            dim={states().dim}
                                            disabled={states().disabled}
                                            onPress={() => void press(button())}
                                        />
                                    }
                                >
                                    <BrandOption
                                        label={button().label}
                                        mark={button().mark}
                                        working={states().working}
                                        dim={states().dim}
                                        disabled={states().disabled}
                                        onPress={() => void press(button())}
                                    />
                                </If>
                            }
                        >
                            <QuietOption
                                label={button().label}
                                working={states().working}
                                dim={states().dim}
                                disabled={states().disabled}
                                onPress={() => void press(button())}
                            />
                        </If>
                    );
                }}
            </Each>
        </View>
    );
}

const toneOf = ({ tone }: AppButton) =>
    tone === 'main' ? 'primary' : tone === 'danger' ? 'danger' : 'plain';

const SUBMIT = '\n提交';
/** 短的几项，面板里名字写在框里、排成一行。 */
const SHORT: readonly AppInput['kind'][] = ['text', 'number'];
/** 填了不留的几种。 */
const SECRET: readonly AppInput['kind'][] = ['password', 'code'];

export function Form(props: PartProps<'form'>) {
    return (
        <If when={props.block().fields[0]?.several} else={<Filled {...props} />}>
            <Several {...props} />
        </If>
    );
}

/** 填好几项再交。 */
function Filled(props: PartProps<'form'>) {
    const { at } = props;
    const { desk, path } = at;
    untracked(() => {
        const form = props.block();
        if (!form.unsaved) return;
        for (const { label, value = '' } of form.fields) carryOver(form, label, value);
    });
    /** 刚填的，上次填到一半的，原来写着的。 */
    const wordsOf = ({ kind, label, value = '' }: AppInput) =>
        desk.words()[slot(path, label)] ??
        (SECRET.includes(kind) ? null : leftIn(props.block(), label, value)) ??
        value;
    const fill = ({ kind, label, value = '' }: AppInput, words: string) => {
        desk.words.update((all) => ({ ...all, [slot(path, label)]: words }));
        if (!SECRET.includes(kind)) leave(props.block(), label, value, words);
    };
    const pictureOf = ({ label }: AppInput) => desk.pictures()[slot(path, label)];
    const filled = () =>
        props
            .block()
            .fields.every(
                (field) => field.optional || pictureOf(field) || wordsOf(field).trim() !== '',
            );
    const valueOf = async (field: AppInput) => {
        const chosen = pictureOf(field);
        if (chosen) return sendPicture(chosen);
        const words = wordsOf(field);
        // 密码和大段的字原样交，别的去掉两头多打的空白
        return field.kind === 'password' || field.kind === 'long' ? words : words.trim();
    };
    const submit = async () => {
        if (!filled()) return;
        const form = props.block();
        const act = actOf(form);
        if (await desk.run(path, SUBMIT, act, () => Promise.all(form.fields.map(valueOf)))) {
            desk.forget(path);
            finish(act);
            at.close?.();
            outer?.done();
        }
    };
    const outer = Outer();
    if (outer) {
        const { hold } = outer;
        hold({
            label: untracked(() => props.block().label),
            ready: () => filled() && !desk.busy(),
            working: () => shining(at, SUBMIT),
            submit: () => void submit(),
        });
        cleanup(() => hold(null));
    }
    const inline = () =>
        at.where === 'panel' &&
        props.block().fields.every(({ kind, value }) => SHORT.includes(kind) && !value);
    return (
        <View class={inline() ? 'flex-row flex-wrap items-center gap-2' : 'gap-[10px]'}>
            <Each of={props.block().fields} key={({ kind, label }) => `${kind} ${label}`}>
                {(field, index) => {
                    // 名字里带着种类，一行从头到尾都是同一种
                    const { kind } = untracked(field);
                    return (
                        <View class={inline() ? '' : 'gap-1'}>
                            {/* 只改一样时，标题已经说了改的是什么 */}
                            <If when={!inline() && !(outer && props.block().fields.length === 1)}>
                                <View class="flex-row items-baseline gap-2">
                                    <Text class="text-[13px] leading-[20px] text-secondary-foreground">
                                        {field().label}
                                    </Text>
                                    <If when={field().note}>
                                        {(note) => (
                                            <Text class="text-[11px] leading-[20px] text-muted-foreground">
                                                {note()}
                                            </Text>
                                        )}
                                    </If>
                                </View>
                            </If>
                            {kind === 'picture' ? (
                                <PictureField field={field()} at={at} />
                            ) : (
                                <View class="flex-row items-center gap-2">
                                    <View class={inline() ? '' : 'min-w-0 flex-1'}>
                                        <Field
                                            field={field()}
                                            at={at}
                                            inline={inline()}
                                            // 选好了添加哪一种，接着就是填
                                            eager={at.close !== undefined && index() === 0}
                                            value={wordsOf(field())}
                                            onFill={(words) => fill(field(), words)}
                                            onSubmit={() => void submit()}
                                        />
                                    </View>
                                    <If when={field().scan && !platform.desktop}>
                                        <Option
                                            flat={at.where === 'page'}
                                            label="扫描"
                                            dim={desk.busy()}
                                            disabled={desk.busy()}
                                            onPress={() =>
                                                openScanner((words) => {
                                                    fill(field(), words);
                                                    void submit();
                                                })
                                            }
                                        />
                                    </If>
                                </View>
                            )}
                        </View>
                    );
                }}
            </Each>
            <If when={!outer}>
                <View class="flex-row gap-2">
                    <Option
                        flat={at.where === 'page'}
                        label={props.block().label}
                        tone="primary"
                        working={shining(at, SUBMIT)}
                        dim={!filled() || faded(at, SUBMIT)}
                        disabled={!filled() || desk.busy()}
                        onPress={() => void submit()}
                    />
                    <If when={at.close}>
                        {(close) => (
                            <Option
                                flat={at.where === 'page'}
                                label="取消"
                                dim={desk.busy()}
                                disabled={desk.busy()}
                                onPress={() => close()()}
                            />
                        )}
                    </If>
                </View>
            </If>
        </View>
    );
}

/** 每种内容用什么键盘，系统能帮忙填什么。 */
const KEYS = {
    text: {},
    long: {},
    password: {},
    number: { keyboardType: 'number-pad' },
    phone: { keyboardType: 'phone-pad', autoComplete: 'tel' },
    code: { keyboardType: 'numbers-and-punctuation', autoComplete: 'one-time-code' },
} as const;
/** 大段的字最少占多高，最多占窗口的多少。 */
const [LONG_LEAST, LONG_MOST] = [96, 0.5];
/** 键盘出来时，系统在正在填的框上下一共留这么多空。 */
const CLEAR = 24;
/** 占满一栏时，框上面的名字、下面的按钮和四周的空一共多高：按钮一直露着。 */
const BESIDE = 118;

function Field(props: {
    field: AppInput;
    at: Place;
    inline: boolean;
    /** 一出现就能打字；有屏幕键盘的不这样，免得一下盖住半页。 */
    eager: boolean;
    value: string;
    onFill: (words: string) => void;
    onSubmit: () => void;
}) {
    const { desk, where } = props.at;
    const kind = () => props.field.kind;
    const long = () => kind() === 'long';
    const tall = signal(0);
    const room = Room();
    /**
     * 不高过键盘上面露出来的一段，不然打在最后一行的字会被键盘盖住。电脑上没有键盘挡着，占满这一栏；再高的话，滚轮停在
     * 框上时翻不动整页：框里的字自己会滚，系统的输入框滚到头也不交给外面。
     */
    const most = () => {
        const half = roomSize().height * LONG_MOST;
        if (room() <= 0) return half;
        if (platform.desktop) return room() - BESIDE;
        return Math.min(half, room() - keyboardFrame().height - CLEAR);
    };
    const height = () => (long() ? Math.max(LONG_LEAST, Math.min(tall() + 22, most())) : roomy(40));
    /**
     * 密码框里有字时消失，iPhone 就问要不要存成这个 App 的密码；填的是别处的，不该存。交上去的一刻框里先空着，没交成再
     * 写回来。
     */
    const shown = () =>
        kind() === 'password' && platform.os === 'ios' && desk.busy() ? '' : props.value;
    return (
        <Input
            accessibilityLabel={props.field.label}
            onTouchStart={write}
            autoFocus={platform.desktop && untracked(() => props.eager)}
            value={shown()}
            onChange={({ value }) =>
                props.onFill(kind() === 'number' ? value.replaceAll(/\D/g, '') : value)
            }
            placeholder={props.field.hint ?? (props.inline ? props.field.label : undefined)}
            masked={kind() === 'password'}
            multiline={long()}
            readonly={desk.busy()}
            autoCapitalize="none"
            autoCorrect={long()}
            // 任务要的密码可以让系统从钥匙串里填
            autoComplete={kind() === 'password' && where === 'ask' ? 'current-password' : 'off'}
            {...KEYS[kind() === 'picture' ? 'text' : (kind() as keyof typeof KEYS)]}
            returnKeyType={long() ? 'default' : 'done'}
            onSubmit={props.onSubmit}
            onContentSizeChange={({ size }) => tall.set(size.height)}
            class={`${FIELD} ${props.inline ? 'w-[132px]' : ''} ${desk.busy() ? 'opacity-45' : ''}`}
            style={{ height: height(), paddingVertical: long() ? 9 : 0 }}
        />
    );
}

const FROM_PHONE = SOURCES.filter(({ id }) => id !== 'files');

/** 从手机里选一张图，提交时才传。 */
function PictureField(props: { field: AppInput; at: Place }) {
    const { desk, path } = props.at;
    const flat = props.at.where === 'page';
    const key = () => slot(path, props.field.label);
    const chosen = () => desk.pictures()[key()] ?? null;
    const choose = async (source: string) => {
        try {
            const [coming] = await pick(source, 1);
            const one = await coming?.take(crypto.randomUUID());
            if (!one) return;
            if (one.picture) desk.pictures.update((all) => ({ ...all, [key()]: one }));
            else desk.complain(path, '这个文件不是图片');
        } catch (error) {
            desk.complain(path, whyNot(error));
        }
    };
    const face = () => (
        <If when={chosen()} else={<OptionFace flat={flat} label="选一张" />}>
            {(one) => (
                <Image
                    src={one().src}
                    accessible={false}
                    class="rounded-[10px] border-[1.5px] border-line bg-muted"
                    style={{ width: 120, height: 120, objectFit: 'contain' }}
                />
            )}
        </If>
    );
    return (
        <View class="flex-row">
            {FROM_PHONE.length > 0 ? (
                <MenuButton
                    accessibilityLabel={props.field.label}
                    disabled={desk.busy()}
                    items={[...FROM_PHONE]}
                    onSelect={({ id }) => void choose(id)}
                    class={pressable(flat)}
                >
                    {face()}
                </MenuButton>
            ) : (
                <Press
                    accessibilityLabel={props.field.label}
                    disabled={desk.busy()}
                    onPress={() => void choose('files')}
                    class={pressable(flat)}
                >
                    {face()}
                </Press>
            )}
        </View>
    );
}

/** 一次最多选这么多张。 */
const AT_ONCE = 50;

/** 一次选好几张图，选好就一张一张交，没做成的各写各的原因；和网页导入表情包一样。 */
function Several(props: PartProps<'form'>) {
    const { at } = props;
    const { desk, path } = at;
    const flat = at.where === 'page';
    /** 还剩几张；0 是没有在交。 */
    const left = signal(0);
    /** 交一张，返回没做成的原因。抄的那一份交完就不用留了。 */
    const hand = async (coming: Coming, act: string): Promise<string | null> => {
        let one: Attachment;
        try {
            one = await coming.take(crypto.randomUUID());
        } catch (error) {
            return whyNot(error);
        }
        try {
            if (!one.picture) return `${one.name}：这个文件不是图片`;
            if (await desk.run(path, SUBMIT, act, async () => [await sendPicture(one)]))
                return null;
            return `${one.name}：${desk.failure(path) ?? '操作失败'}`;
        } finally {
            drop([one]);
        }
    };
    const choose = async (source: string) => {
        const { act } = props.block();
        const failed: string[] = [];
        try {
            const chosen = await pick(source, AT_ONCE);
            left.set(chosen.length);
            for (const coming of chosen) {
                const why = await hand(coming, act);
                if (why) failed.push(why);
                left.update((count) => count - 1);
            }
        } catch (error) {
            failed.push(whyNot(error));
        }
        left.set(0);
        if (failed.length > 0) desk.complain(path, failed.join('\n'));
    };
    const face = () => (
        <OptionFace
            flat={flat}
            label={left() > 0 ? `还剩 ${left()} 张` : props.block().label}
            tone="primary"
            disabled={left() > 0}
        />
    );
    return (
        <View class="flex-row">
            {FROM_PHONE.length > 0 ? (
                <MenuButton
                    accessibilityLabel={props.block().label}
                    disabled={left() > 0 || desk.busy()}
                    items={[...FROM_PHONE]}
                    onSelect={({ id }) => void choose(id)}
                    class={pressable(flat)}
                >
                    {face()}
                </MenuButton>
            ) : (
                <Press
                    accessibilityLabel={props.block().label}
                    disabled={left() > 0 || desk.busy()}
                    onPress={() => void choose('files')}
                    class={pressable(flat)}
                >
                    {face()}
                </Press>
            )}
        </View>
    );
}

async function sendPicture(one: Attachment): Promise<string> {
    try {
        return (await upload(connected(), one)).id;
    } catch (error) {
        throw error instanceof BotError ? error : new Error('图片上传失败');
    }
}

/** 用浏览器打开的网页。 */
export function Outward(props: PartProps<'link'>) {
    return (
        <View class="flex-row">
            <Option
                flat={props.at.where === 'page'}
                label={props.block().label}
                after="outward"
                onPress={() => browse(props.block().url)}
            />
        </View>
    );
}

/** 打开接管窗口。 */
export function Takeover(props: PartProps<'takeover'>) {
    return (
        <View class="flex-row">
            <Option
                flat={props.at.where === 'page'}
                label={props.block().label}
                tone="primary"
                after="chevron"
                onPress={() => {
                    const { ask, act } = props.block();
                    openTakeover(ask, act, props.at.desk.host);
                }}
            />
        </View>
    );
}

/**
 * 就地改的几项，没有保存按钮：失焦或者回车时，有改动才交；Esc 还原；没改成时原来的还在。
 *
 * 正在改什么、交得怎么样记在 {@link Desk} 旁边，不跟着部件走：改到一半把这一行收起来，照样交得上去，再展开还看得到结果。
 */
import {
    cleanup,
    effect,
    inputModality,
    type JSX,
    signal,
    type Signal,
    Text,
    untracked,
    View,
    type ViewRef,
} from 'nsh';
import { Collapsible, Input } from 'nsh/base';
import type { AppEdit } from '../../../src/host/app/contract';
import { BotError } from '../bot/client';
import { write } from '../figure/beside';
import { browse } from '../ui/browse';
import { Bubble } from '../ui/bubble';
import { feel } from '../ui/feel';
import { hint } from '../ui/hint';
import { HOVER } from '../ui/hover';
import { Icon, type IconName } from '../ui/icon';
import { REVEAL } from '../ui/motion';
import { Press } from '../ui/press';
import { Spinner } from '../ui/quota';
import { roomy } from '../ui/roomy';
import { touched } from '../ui/touched';
import type { Desk } from './desk';
import type { PartProps } from './place';

/** 改好以后的勾留多久（毫秒）。 */
const DONE_MS = 2_000;
/** 改好了，最多等这么久看新的内容（毫秒）。 */
const SHOWN_MS = 3_000;
/** 点了一下删除，这么久没有再点就变回去（毫秒）。 */
const ARMED_MS = 6_000;
const DOTS = '••••••••';

/** 一项改到哪里了。 */
type Stage =
    /** 正在填；`act` 是开始填的时候的，照着哪一版改的写在里面。 */
    | { readonly at: 'filling'; readonly words: string; readonly act: string }
    /** 交上去了；`saved` 是做成了，在等新的内容。 */
    | { readonly at: 'saving'; readonly words: string; readonly act: string; readonly saved?: true }
    | { readonly at: 'done' }
    | { readonly at: 'failed'; readonly why: string; readonly invalid: boolean };

const shelves = new WeakMap<Desk, Signal<Readonly<Record<string, Stage>>>>();
function shelfOf(desk: Desk) {
    const known = shelves.get(desk);
    if (known) return known;
    const shelf = signal<Readonly<Record<string, Stage>>>({});
    shelves.set(desk, shelf);
    return shelf;
}

/** 一项现在到哪里了，和怎么往下走。`what` 分开同一项上的几件事。 */
function stageOf(desk: Desk, path: string, what: string) {
    const shelf = shelfOf(desk);
    const key = `${path}\n${what}`;
    const now = (): Stage | null => shelf()[key] ?? null;
    const put = (stage: Stage | null) =>
        shelf.update((all) => {
            const { [key]: _old, ...others } = all;
            return stage ? { ...others, [key]: stage } : others;
        });
    /** 过一会儿还是这一步，就往下走。 */
    const later = (stage: Stage, next: Stage | null, ms: number) =>
        setTimeout(() => {
            if (untracked(now) === stage) put(next);
        }, ms);
    const done = () => {
        const stage: Stage = { at: 'done' };
        put(stage);
        later(stage, null, DONE_MS);
    };
    return {
        now,
        fill: (words: string, act: string) => put({ at: 'filling', words, act }),
        drop: () => put(null),
        done,
        /** 交上去。 */
        async save(act: string, values: readonly string[], words = ''): Promise<void> {
            put({ at: 'saving', words, act });
            try {
                if (!(await desk.host.act(act, values))) return put(null);
                const saved: Stage = { at: 'saving', words, act, saved: true };
                put(saved);
                feel.done();
                setTimeout(() => {
                    if (untracked(now) === saved) done();
                }, SHOWN_MS);
            } catch (error) {
                const invalid = error instanceof BotError && error.code === 'invalid_key';
                put({ at: 'failed', why: (error as Error).message, invalid });
                feel.failed();
            }
        },
    };
}
type Stages = ReturnType<typeof stageOf>;

/** 做成以后，`act` 里的版本变了，就是看到新的内容了。 */
function settle(stages: Stages, act: () => string | undefined): void {
    effect(() => {
        const stage = stages.now();
        if (stage?.at === 'saving' && stage.saved && act() !== stage.act) untracked(stages.done);
    });
}

export function Edits(props: PartProps<'edits'>) {
    const lines = () => (
        <View>
            <Each of={props.block().fields} key={({ label }) => label}>
                {(field) => <Line field={field()} desk={props.at.desk} path={props.at.path} />}
            </Each>
        </View>
    );
    return untracked(() => props.at.depth === 0) ? (
        <Bubble tone="plain" class="px-[18px] py-[6px]" filled>
            {lines()}
        </Bubble>
    ) : (
        lines()
    );
}

interface Own {
    field: AppEdit;
    desk: Desk;
    path: string;
}

function Line(props: Own) {
    const { desk, path } = untracked(() => ({ desk: props.desk, path: props.path }));
    const { label, secret } = untracked(() => props.field);
    const own = stageOf(desk, path, label);
    const format = stageOf(desk, path, `${label} 格式`);
    const removing = stageOf(desk, path, `${label} 删除`);
    settle(own, () => props.field.act);
    settle(format, () => props.field.format?.act);
    const choosing = signal(false);
    /** 右边写不下的原因，写在下面一行。 */
    const why = () =>
        [...(secret ? [] : [own]), format, removing]
            .map((stages) => stages.now())
            .find((stage) => stage?.at === 'failed');
    return (
        <View>
            <View class="min-h-10 flex-row items-center gap-2">
                <Text
                    class="text-[13px] leading-[20px] text-secondary-foreground"
                    style={{ width: roomy(44) }}
                >
                    {props.field.label}
                </Text>
                <View class="min-w-0 flex-1 flex-row items-center gap-2">
                    {secret ? (
                        <Secret field={props.field} stages={own} />
                    ) : (
                        <Words field={props.field} stages={own} />
                    )}
                </View>
                <View class="-mr-[9px] flex-row items-center gap-[2px]">
                    <If when={props.field.undo}>
                        {(undo) => (
                            <Small
                                icon="undo"
                                label="撤销"
                                disabled={own.now()?.at === 'saving'}
                                onPress={() => void own.save(undo(), [])}
                            />
                        )}
                    </If>
                    <If when={own.now()?.at === 'filling' && secret}>
                        <View class="h-8 w-8 items-center justify-center">
                            <Icon name="enter" size={15} class="tint-secondary-foreground" />
                        </View>
                    </If>
                    <If when={!(secret && own.now()?.at === 'filling')}>
                        <Each of={props.field.links ?? []} key={({ url }) => url}>
                            {(link) => <Link link={link()} />}
                        </Each>
                        <If when={props.field.remove}>
                            {(remove) => <Remove remove={remove()} stages={removing} />}
                        </If>
                    </If>
                    <If when={props.field.format}>
                        {(one) => (
                            <FormatButton
                                format={one()}
                                stages={format}
                                open={choosing()}
                                onPress={() => choosing.set(!choosing())}
                            />
                        )}
                    </If>
                </View>
            </View>
            <If when={props.field.format}>
                {(one) => (
                    <Collapsible
                        reveal
                        revealSpring={REVEAL}
                        open={choosing()}
                        content={
                            <Formats
                                format={one()}
                                onPick={(value) => {
                                    choosing.set(false);
                                    if (value !== one().picked)
                                        void format.save(one().act, [value], value);
                                }}
                            />
                        }
                    />
                )}
            </If>
            <If when={why()}>
                {(stage) => (
                    <View style={{ paddingLeft: roomy(44) + 8 }} class="pb-[6px]">
                        <Why stage={stage()} />
                    </View>
                )}
            </If>
        </View>
    );
}

/** 没改成的原因；只有服务说了密钥不对，才画钥匙。 */
function Why(props: { stage: Stage; own?: string }) {
    const failed = () => (props.stage.at === 'failed' ? props.stage : null);
    return (
        <If when={failed()}>
            {(stage) => (
                <View role="alert" class="min-w-0 shrink flex-row items-center gap-1">
                    <Icon
                        name={stage().invalid ? 'key' : 'alert'}
                        size={14}
                        class={stage().invalid ? 'tint-destructive' : 'tint-warning'}
                    />
                    <Text
                        class={`shrink text-[13px] leading-[20px] ${stage().invalid ? 'text-destructive' : 'text-warning'}`}
                    >
                        {stage().invalid && props.own ? props.own : stage().why}
                    </Text>
                </View>
            )}
        </If>
    );
}

const FIELD =
    'rounded-[10px] border-[1.5px] px-[9px] text-[14px] leading-[20px] text-foreground placeholder:text-secondary-foreground';

/** 平时看着就是一段字，点了就能改。 */
function Words(props: { field: AppEdit; stages: Stages }) {
    const { stages } = untracked(() => ({ stages: props.stages }));
    const original = () => props.field.text ?? '';
    const shown = () => {
        const stage = stages.now();
        return stage?.at === 'filling' || stage?.at === 'saving' ? stage.words : original();
    };
    let composing = false;
    const commit = () => {
        const stage = untracked(stages.now);
        if (stage?.at !== 'filling') return;
        const words = stage.words.trim();
        if (words === '' || words === untracked(original)) return stages.drop();
        void stages.save(stage.act, [words], words);
    };
    cleanup(commit);
    return (
        <If
            when={props.field.act}
            else={
                <Text
                    class="min-w-0 shrink text-[14px] leading-[20px] text-foreground"
                    style={{ numberOfLines: 1 }}
                >
                    {original()}
                </Text>
            }
        >
            {(act) => (
                <>
                    <Input
                        accessibilityLabel={props.field.label}
                        value={shown()}
                        readonly={stages.now()?.at === 'saving'}
                        onTouchStart={write}
                        onChange={({ value }) => {
                            const stage = untracked(stages.now);
                            stages.fill(value, stage?.at === 'filling' ? stage.act : act());
                        }}
                        onCompositionChange={(now) => (composing = now.composing)}
                        onKeyPress={({ key }) => {
                            if (key === 'Escape' && !composing) stages.drop();
                        }}
                        onSubmit={() => {
                            if (!composing) commit();
                        }}
                        onBlur={commit}
                        autoCapitalize="none"
                        autoCorrect={false}
                        autoComplete="off"
                        returnKeyType="done"
                        class={`-ml-[10.5px] min-w-0 flex-1 border-transparent bg-transparent focus:border-primary-strong focus:bg-card ${HOVER} ${FIELD}`}
                        style={{ height: roomy(34), paddingVertical: 0 }}
                    />
                    <Mark stages={stages} />
                </>
            )}
        </If>
    );
}

/** 正在交、交好了。 */
function Mark(props: { stages: Stages }) {
    const at = () => props.stages.now()?.at;
    return (
        <>
            <If when={at() === 'saving'}>
                <View role="image" accessibilityLabel="验证中">
                    <Spinner size={14} />
                </View>
            </If>
            <If when={at() === 'done'}>
                <View role="image" accessibilityLabel="已保存">
                    <Icon name="check" size={15} class="tint-primary-strong" />
                </View>
            </If>
        </>
    );
}

/** 密钥：平时是圆点和末四位，点了变成空的输入框；空着离开就是不改。 */
function Secret(props: { field: AppEdit; stages: Stages }) {
    const { stages } = untracked(() => ({ stages: props.stages }));
    const at = () => stages.now()?.at;
    let composing = false;
    /** 用键盘填的，填完焦点回到原处。 */
    let byKey = false;
    const commit = () => {
        const stage = untracked(stages.now);
        if (stage?.at !== 'filling') return;
        const words = stage.words.trim();
        if (words === '') return stages.drop();
        // 填的不留在手上，只交上去
        void stages.save(stage.act, [words]);
    };
    cleanup(commit);
    const secret = () => props.field.secret!;
    const back = (view: ViewRef) => {
        if (!byKey) return;
        byKey = false;
        if (untracked(inputModality) === 'keyboard') void view.measure().then(() => view.focus());
    };
    return (
        <If
            when={at() === 'filling'}
            else={
                <If
                    when={at() === 'saving'}
                    else={
                        <>
                            <Press
                                ref={back}
                                accessibilityLabel={
                                    secret().filled
                                        ? `更换密钥${secret().tail ? `，末四位 ${secret().tail}` : ''}`
                                        : '填写密钥'
                                }
                                tooltip={hint(() => (secret().filled ? '更换密钥' : '填写密钥'))}
                                onPress={() => stages.fill('', props.field.act!)}
                                class={`group -ml-[10.5px] flex-row items-center gap-2 rounded-[10px] px-[10.5px] ${HOVER}`}
                                style={{ height: roomy(34) }}
                            >
                                <If
                                    when={secret().filled}
                                    else={
                                        <Text class="text-[14px] leading-[20px] text-secondary-foreground">
                                            未设置
                                        </Text>
                                    }
                                >
                                    <Dots />
                                    <If when={secret().tail}>
                                        {(tail) => (
                                            <Text
                                                class="text-[14px] leading-[20px] text-foreground"
                                                style={{ fontVariant: ['tabular-nums'] }}
                                            >
                                                {tail()}
                                            </Text>
                                        )}
                                    </If>
                                </If>
                                <If
                                    when={props.field.undo || at() === 'done'}
                                    else={
                                        <If when={at() !== 'failed'}>
                                            <View class="opacity-55 group-hover:opacity-100">
                                                <Icon
                                                    name="pen"
                                                    size={14}
                                                    class="tint-secondary-foreground"
                                                />
                                            </View>
                                        </If>
                                    }
                                >
                                    <View role="image" accessibilityLabel="已更换">
                                        <Icon name="check" size={15} class="tint-primary-strong" />
                                    </View>
                                </If>
                            </Press>
                            <If when={stages.now()}>
                                {(stage) => <Why stage={stage()} own="新密钥无效" />}
                            </If>
                        </>
                    }
                >
                    <View class="flex-row items-center gap-2" style={{ height: roomy(34) }}>
                        <Dots />
                        <Mark stages={stages} />
                    </View>
                </If>
            }
        >
            <Input
                accessibilityLabel="新密钥"
                placeholder="新密钥"
                masked
                autoFocus
                value={filledIn(stages.now())}
                onTouchStart={write}
                onChange={({ value }) => {
                    const stage = untracked(stages.now);
                    if (stage?.at === 'filling') stages.fill(value, stage.act);
                }}
                onCompositionChange={(now) => (composing = now.composing)}
                onKeyPress={({ key }) => {
                    if (key === 'Enter') byKey = true;
                    if (key !== 'Escape' || composing) return;
                    byKey = true;
                    stages.drop();
                }}
                onSubmit={() => {
                    if (!composing) commit();
                }}
                onBlur={commit}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                returnKeyType="done"
                class={`-ml-[10.5px] min-w-0 flex-1 border-primary-strong bg-card ${FIELD}`}
                style={{ height: roomy(34), paddingVertical: 0 }}
            />
        </If>
    );
}

const filledIn = (stage: Stage | null) => (stage?.at === 'filling' ? stage.words : '');

function Dots() {
    return (
        <Text
            accessibilityElementsHidden
            class="text-[14px] leading-[20px] text-foreground"
            style={{ letterSpacing: 1 }}
        >
            {DOTS}
        </Text>
    );
}

/** 右端的小图标。 */
function Small(props: {
    icon: IconName;
    label: string;
    link?: boolean;
    disabled?: boolean;
    onPress: () => void;
}) {
    return (
        <Press
            role={props.link ? 'link' : 'button'}
            accessibilityLabel={props.label}
            tooltip={hint(() => props.label)}
            disabled={props.disabled}
            onPress={props.onPress}
            hitSlop={6}
            class={`h-8 w-8 items-center justify-center rounded-[10px] active:bg-line/10 disabled:opacity-40 ${HOVER}`}
        >
            <Icon name={props.icon} size={16} class="tint-secondary-foreground" />
        </Press>
    );
}

function Link(props: { link: NonNullable<AppEdit['links']>[number] }) {
    const open = () => browse(props.link.url);
    return (
        <If
            when={props.link.icon === 'bill'}
            else={
                <Press
                    role="link"
                    onPress={open}
                    class={`h-8 flex-row items-center gap-1 rounded-[10px] px-2 active:bg-line/10 ${HOVER}`}
                >
                    <Text class="text-[13px] leading-[20px] font-semibold text-foreground">
                        {props.link.label}
                    </Text>
                    <Icon name="outward" size={13} class="tint-secondary-foreground" />
                </Press>
            }
        >
            <Small link icon="wallet" label={props.link.label} onPress={open} />
        </If>
    );
}

/** 点一下变成字，再点才做；失焦、点了别处、放着不管都变回来。 */
function Remove(props: { remove: NonNullable<AppEdit['remove']>; stages: Stages }) {
    /** 点过一下的，窗口里碰下来的次数超过它就不算了；没点过为 null。 */
    const until = signal<number | null>(null);
    const armed = () => touched() <= (until() ?? -1);
    effect(() => {
        if (!armed()) return;
        const timer = setTimeout(() => until.set(null), ARMED_MS);
        return () => clearTimeout(timer);
    });
    const saving = () => props.stages.now()?.at === 'saving';
    return (
        <If
            when={armed() || saving()}
            else={
                <Small
                    icon={props.remove.icon}
                    label={props.remove.label}
                    onPress={() => {
                        props.stages.drop();
                        until.set(untracked(touched));
                    }}
                />
            }
        >
            <View onTouchStart={() => until.set(untracked(touched) + 1)}>
                <Press
                    ref={(view: ViewRef) => void view.measure().then(() => view.focus())}
                    accessibilityLabel={props.remove.label}
                    disabled={saving()}
                    onFocusOut={() => until.set(null)}
                    onPress={() => {
                        until.set(null);
                        void props.stages.save(props.remove.act, []);
                    }}
                    class={`h-8 justify-center rounded-[10px] px-[10px] active:bg-line/10 disabled:opacity-40 ${HOVER}`}
                >
                    <Text class="text-[13px] leading-[20px] font-semibold text-destructive">
                        {props.remove.word}
                    </Text>
                </Press>
            </View>
        </If>
    );
}

type Format = NonNullable<AppEdit['format']>;

function FormatButton(props: {
    format: Format;
    stages: Stages;
    open: boolean;
    onPress: () => void;
}) {
    const stage = () => props.stages.now();
    /** 正在换成的先写上。 */
    const picked = () => {
        const now = stage();
        const value = now?.at === 'saving' ? now.words : props.format.picked;
        return props.format.options.find((one) => one.value === value)?.label ?? value;
    };
    return (
        <>
            <Mark stages={props.stages} />
            <Press
                accessibilityLabel={`${props.format.label}，${picked()}`}
                accessibilityState={{ expanded: props.open }}
                tooltip={hint(() => props.format.label)}
                disabled={stage()?.at === 'saving'}
                onPress={props.onPress}
                class={`h-8 flex-row items-center gap-1 rounded-[10px] px-[9px] active:bg-line/10 ${HOVER}`}
            >
                <Text class="text-[13px] leading-[20px] text-secondary-foreground">{picked()}</Text>
                <View
                    class="transition-transform duration-200"
                    style={{ transform: [{ rotate: props.open ? '270deg' : '90deg' }] }}
                >
                    <Icon name="chevron" size={13} class="tint-secondary-foreground" />
                </View>
            </Press>
        </>
    );
}

function Formats(props: { format: Format; onPick: (value: string) => void }): JSX.Element {
    return (
        <View
            role="radiogroup"
            accessibilityLabel={props.format.label}
            class="flex-row flex-wrap gap-[6px] pt-[2px] pb-2"
            style={{ paddingLeft: roomy(44) - 1 }}
        >
            <Each of={props.format.options} key={({ value }) => value}>
                {(option) => (
                    <Press
                        role="radio"
                        accessibilityLabel={option().label}
                        accessibilityState={{ checked: option().value === props.format.picked }}
                        onPress={() => props.onPick(option().value)}
                        class={`h-8 justify-center rounded-[10px] px-[11px] active:bg-muted ${
                            option().value === props.format.picked ? 'bg-accent' : HOVER
                        }`}
                    >
                        <Text class="text-[13px] leading-[20px] font-semibold text-foreground">
                            {option().label}
                        </Text>
                    </Press>
                )}
            </Each>
        </View>
    );
}

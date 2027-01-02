/**
 * 名字旁边的主模型：点开先列最近用过的几个，点一项就换。别的用途在同一张菜单里往下展开，一次一处；全部模型也在菜单里检索。
 * 一个能用的都没有时，点了去添加连接。
 */
import {
    batch,
    computed,
    createMotion,
    type JSX,
    Scroll,
    signal,
    Text,
    untracked,
    View,
    type ViewRef,
    windowSize,
} from 'nsh';
import { Collapsible, Popover } from 'nsh/base';
import type {
    AppMark,
    AppModels,
    AppModelUse,
    AppOption,
    AppPick,
} from '../../../src/host/app/contract';
import { type BlockHost, deskOf } from '../blocks/desk';
import { Failure } from '../blocks/failure';
import { MeterRow } from '../blocks/meters';
import { picking, Whole } from '../blocks/pick';
import { Brand } from '../ui/brand';
import { browse } from '../ui/browse';
import { IconButton } from '../ui/button';
import { HOVER } from '../ui/hover';
import { Icon } from '../ui/icon';
import { ENLARGE, REVEAL, TICK } from '../ui/motion';
import { Press } from '../ui/press';
import { Battery, Count, QuotaLine, QuotaState } from '../ui/quota';
import { Refresh } from './refresh';

/** 菜单多宽。 */
const WIDTH = 290;
/** 离窗口的边至少留多少。 */
const MARGIN = 8;
/** 检索全部模型时列表最多占窗口高的几成；高度先定下来，才只画看得见的那几行。 */
const SHARE = 0.6;
/** 检索时列表上面的标题和输入框有多高。 */
const ABOVE = 112;
/** 先列出来的几个，加上不单独选的那一项，最多这么多。 */
const SHORT = 5;

/** 一处用途正在做的事按这个名字存。 */
const blockOf = ({ act }: AppModelUse) => act;

/** `opener` 收到从别处打开这张菜单的办法。 */
export function ModelMenu(props: {
    block: AppModels;
    host: BlockHost;
    opener: (open: () => void) => void;
}) {
    const desk = deskOf(props.host);
    const open = signal(false);
    /** 菜单的上边在窗口里的哪里，和系统说下面还有多高。 */
    const placed = signal<{ readonly top: number; readonly room: number } | null>(null);
    /** 菜单最多多高。电脑上菜单是单独的小窗口，系统说的是到屏幕底边；这里只到自己窗口的底边。 */
    const most = () => {
        const at = placed();
        return at ? Math.min(at.room, windowSize().height - at.top - MARGIN) : undefined;
    };
    /** 展开着别的用途，和其中的哪一处。 */
    const [others, unfolded] = [signal(false), signal<string | null>(null)];
    /** 正在为哪一处检索全部模型。 */
    const finding = signal<string | null>(null);
    /** 各处列着的几个，打开或者展开的时候定下来：换了以后不当场重排，免得点错。 */
    const orders = signal<Readonly<Record<string, readonly string[]>>>({});
    let sheet: ViewRef | undefined;

    const main = () => props.block.uses[0]!;
    const rest = () => props.block.uses.slice(1);
    const none = () => props.block.options.length === 0 && props.block.typed.length === 0;
    const byValue = computed(
        () => new Map(props.block.options.map((option) => [option.value, option])),
    );
    const optionOf = (use: AppModelUse, value: string): AppOption | undefined =>
        value === '' && use.none !== undefined ? { value, label: use.none } : byValue().get(value);
    const markOf = (option: AppOption | undefined) => props.block.marks[option?.mark ?? ''];
    /** 正在换成的先写上。 */
    const nowOf = (use: AppModelUse) => {
        const next = desk.busy()
            ? [...use.short, ...byValue().keys(), ''].find((value) =>
                  desk.working(blockOf(use), value),
              )
            : undefined;
        const value = next ?? use.picked;
        return { value, option: optionOf(use, value) };
    };
    const labelOf = (use: AppModelUse) => nowOf(use).option?.label ?? use.label;
    const label = () => (none() && !main().label ? props.block.add.label : labelOf(main()));

    /** 正在用的在最前；可以不单独选的，没单独选时那一项在最前，不然在最后。 */
    const orderOf = ({ short, none: free, picked }: AppModelUse) => {
        if (free === undefined) return short;
        return picked === '' ? ['', ...short] : [...short, ''];
    };
    const settle = (use: AppModelUse) =>
        orders.update((all) => ({ ...all, [use.act]: orderOf(use) }));
    /** 开着的时候才读到的连接，它的模型接在后面。 */
    const listed = (use: AppModelUse) => {
        const settled = orders()[use.act] ?? [];
        const now = orderOf(use);
        const room = SHORT + (use.none === undefined ? 0 : 1);
        return [...settled, ...now.filter((value) => !settled.includes(value))]
            .slice(0, Math.max(room, settled.length))
            .flatMap((value) => optionOf(use, value) ?? []);
    };
    /** 只有名字分不出是哪一个时，才写上是哪个连接的。 */
    const twins = (options: readonly AppOption[], option: AppOption) =>
        options.filter((other) => other.label === option.label).length > 1;

    const start = () => {
        batch(() => {
            others.set(false);
            unfolded.set(null);
            finding.set(null);
            orders.set({});
            settle(main());
            open.set(true);
        });
    };
    const leave = (page: string) => {
        open.set(false);
        props.host.go(page);
    };
    const press = () => (none() ? leave(props.block.add.page) : start());
    untracked(() => props.opener)(press);
    /** 换成全部模型，或者退回来；菜单的大小跟着变过去。 */
    const find = (act: string | null) => {
        sheet?.animateLayout(ENLARGE);
        finding.set(act);
    };
    const toggle = (use: AppModelUse) => {
        const opening = unfolded() !== use.act;
        batch(() => {
            if (opening) settle(use);
            unfolded.set(opening ? use.act : null);
        });
    };
    /** 选好了：主模型的菜单就收了，别的用途收回那一行。 */
    const done = (use: AppModelUse) => {
        if (use.act === main().act) open.set(false);
        else unfolded.set(null);
    };
    const choose = (use: AppModelUse, value: string) => {
        done(use);
        if (value !== use.picked) void desk.run(blockOf(use), value, use.act, () => [value]);
    };
    const sought = () => props.block.uses.find(({ act }) => act === finding());
    const listTall = () =>
        Math.max(120, Math.min(most() ?? Infinity, windowSize().height * SHARE + ABOVE) - ABOVE);

    const Choices = (own: { use: AppModelUse; inset: boolean }) => (
        <View role="radiogroup" accessibilityLabel={own.use.name}>
            <Each of={listed(own.use)} key={({ value }) => value}>
                {(option) => (
                    <Choice
                        option={option()}
                        group={twins(listed(own.use), option())}
                        mark={markOf(option())}
                        on={own.use.picked === option().value}
                        inset={own.inset}
                        disabled={desk.busy()}
                        onPress={() => choose(own.use, option().value)}
                    />
                )}
            </Each>
            <Line
                label="全部模型"
                spoken={own.inset ? `${own.use.name}，全部模型` : '全部模型'}
                inset={own.inset}
                onPress={() => find(own.use.act)}
            />
            <If when={own.use.effort}>
                {(effort) => (
                    <Efforts
                        name={own.use.name}
                        effort={effort()}
                        now={
                            effort().options.find((one) => desk.working(blockOf(own.use), one)) ??
                            effort().picked
                        }
                        inset={own.inset}
                        disabled={desk.busy()}
                        onPick={(value) =>
                            void desk.run(blockOf(own.use), value, effort().act, () => [value])
                        }
                    />
                )}
            </If>
        </View>
    );
    return (
        <View class="max-w-full items-end">
            <Popover
                open={open()}
                onOpenChange={(event) => {
                    if (event.open) press();
                    else open.set(false);
                }}
                closeOnEscape={finding() === null}
                onCancel={() => {
                    if (finding() !== null) find(null);
                }}
                placement="bottom"
                align="end"
                offset={4}
                margin={MARGIN}
                onPosition={({ bounds, available }) =>
                    placed.set({ top: bounds.origin.y, room: available.height })
                }
                popupClass="transition-all duration-[300ms] ease-[cubic-bezier(0.2,0.9,0.3,1.2)]"
                popupStyle={{ width: WIDTH, maxHeight: most(), transformOrigin: '85% 0%' }}
                popupStartingClass="opacity-0 scale-[0.6]"
                popupEndingClass="opacity-0 scale-[0.6]"
                trigger={
                    <Press
                        accessibilityLabel={`${main().name}，${label()}`}
                        disabled={desk.busy()}
                        class={`min-h-9 max-w-full flex-row items-center gap-2 rounded-[12px] pr-2 pl-[10px] hover:bg-card active:bg-card ${desk.busy() ? 'opacity-60' : ''}`}
                    >
                        <If when={markOf(nowOf(main()).option)}>
                            {(mark) => <Brand mark={mark()} size={18} />}
                        </If>
                        <Text
                            class="min-w-0 shrink text-[14px] leading-[21px] font-semibold text-foreground"
                            style={{ numberOfLines: 1 }}
                        >
                            {label() || '选择模型'}
                        </Text>
                        <Turning on={open()} from={90} to={270} />
                    </Press>
                }
            >
                <View
                    ref={(view: ViewRef) => {
                        sheet = view;
                    }}
                    class="shrink overflow-hidden rounded-[16px] border-[1.5px] border-line bg-card shadow-lg"
                >
                    <If
                        when={sought()}
                        else={
                            <Scroll class="shrink">
                                <Choices use={main()} inset={false} />
                                <If when={props.block.plan}>
                                    {(plan) => (
                                        <View class="flex-row items-center gap-2 border-t border-border px-[14px] py-2">
                                            <Text class="flex-1 text-[13px] leading-[19px] text-secondary-foreground">
                                                {plan().text}
                                            </Text>
                                            <Press
                                                role="link"
                                                accessibilityLabel={plan().label}
                                                onPress={() => browse(plan().url)}
                                            >
                                                <Text class="text-[13px] leading-[19px] font-semibold text-foreground">
                                                    {plan().label}
                                                </Text>
                                            </Press>
                                        </View>
                                    )}
                                </If>
                                <If when={props.block.plan ? undefined : props.block.quota}>
                                    {(quota) => <Detail quota={quota()} host={props.host} />}
                                </If>
                                <If when={props.block.quotas}>
                                    {(all) => (
                                        <Line
                                            label={all().label}
                                            spoken={all().label}
                                            inset={false}
                                            onPress={() => leave(all().page)}
                                        />
                                    )}
                                </If>
                                <Collapsible
                                    reveal
                                    revealSpring={REVEAL}
                                    open={others()}
                                    content={
                                        <Each of={rest()} key={({ act }) => act}>
                                            {(use) => (
                                                <Use
                                                    use={use()}
                                                    now={labelOf(use())}
                                                    open={unfolded() === use().act}
                                                    onPress={() => toggle(untracked(use))}
                                                >
                                                    <Choices use={use()} inset />
                                                </Use>
                                            )}
                                        </Each>
                                    }
                                >
                                    <Press
                                        inset
                                        accessibilityState={{ expanded: others() }}
                                        onPress={() =>
                                            batch(() => {
                                                others.set(!others());
                                                unfolded.set(null);
                                            })
                                        }
                                        class={`min-h-[42px] flex-row items-center border-t border-border px-[14px] active:bg-muted ${HOVER}`}
                                    >
                                        <Text class="flex-1 text-[14px] leading-[21px] text-secondary-foreground">
                                            其他用途的模型
                                        </Text>
                                        <Turning on={others()} from={0} to={90} />
                                    </Press>
                                </Collapsible>
                                <Each of={rest()} key={({ act }) => act}>
                                    {(use) => (
                                        <Failure
                                            desk={desk}
                                            block={blockOf(use())}
                                            class="px-[14px] pb-2"
                                        />
                                    )}
                                </Each>
                            </Scroll>
                        }
                    >
                        {(use) => (
                            <Finder
                                block={props.block}
                                use={use()}
                                host={props.host}
                                height={listTall()}
                                onBack={() => find(null)}
                                onPicked={() => {
                                    const { act } = use();
                                    if (act !== main().act) find(null);
                                    done(use());
                                }}
                            />
                        )}
                    </If>
                </View>
            </Popover>
            <Failure desk={desk} block={blockOf(main())} class="text-right" />
            <If when={main().problem}>
                {(why) => (
                    <Text class="text-right text-[13px] leading-[19px] text-destructive">
                        {why()}
                    </Text>
                )}
            </If>
        </View>
    );
}

/** 主模型那个连接还剩多少：余额一行，套餐的几个窗口各一行，查不到的写这个月的用量。 */
function Detail(props: { quota: NonNullable<AppModels['quota']>; host: BlockHost }) {
    const now = () => props.quota.now;
    const again = () => (
        <If when={props.quota.refresh}>
            {(refresh) => <Refresh refresh={refresh()} host={props.host} />}
        </If>
    );
    return (
        <View class="border-t border-border">
            <If when={now().kind === 'balance'}>
                <View class="min-h-[42px] flex-row items-center gap-2 px-[14px]">
                    <View role="image" accessibilityLabel="余额">
                        <Icon name="wallet" size={18} />
                    </View>
                    <View class="flex-1" />
                    <QuotaLine quota={{ ...now(), busy: undefined }} />
                    {again()}
                </View>
            </If>
            <If when={now().kind === 'plan'}>
                <View class="px-[14px] pt-1 pb-2">
                    <View class="h-9 flex-row items-center gap-2">
                        <If when={now().left !== undefined}>
                            <Battery
                                left={now().left ?? 0}
                                ink={now().low ? 'warning' : 'foreground'}
                            />
                        </If>
                        <QuotaState quota={now()} timed />
                        <View class="flex-1" />
                        {again()}
                    </View>
                    <Each of={props.quota.meters ?? []} key={({ label }) => label}>
                        {(meter) => <MeterRow meter={meter()} />}
                    </Each>
                </View>
            </If>
            <If when={now().used}>
                {(used) => (
                    <View class="min-h-[42px] flex-row items-center gap-2 px-[14px]">
                        <Text class="flex-1 text-[14px] leading-[21px] text-foreground">本月</Text>
                        <Count icon="arrowUp" label="读" text={used().read} />
                        <Count icon="arrowDown" label="写" text={used().wrote} />
                        <If when={props.quota.bill}>
                            {(bill) => (
                                <View class="-mr-2">
                                    <IconButton
                                        icon="outward"
                                        label={bill().label}
                                        onPress={() => browse(bill().url)}
                                    />
                                </View>
                            )}
                        </If>
                    </View>
                )}
            </If>
        </View>
    );
}

/** 一处用途：写着现在用的，点了在下面展开能换的。 */
function Use(props: {
    use: AppModelUse;
    now: string;
    open: boolean;
    onPress: () => void;
    children: JSX.Element;
}) {
    return (
        <Collapsible reveal revealSpring={REVEAL} open={props.open} content={props.children}>
            <Press
                inset
                accessibilityLabel={`${props.use.name}，${props.now}`}
                accessibilityState={{ expanded: props.open }}
                onPress={props.onPress}
                class={`min-h-[42px] flex-row items-center gap-2 px-[14px] active:bg-muted ${HOVER}`}
            >
                <Text class="text-[14px] leading-[21px] font-semibold text-foreground">
                    {props.use.name}
                </Text>
                <Text
                    class={`min-w-0 flex-1 text-right text-[13px] leading-[20px] ${
                        props.use.problem ? 'text-destructive' : 'text-secondary-foreground'
                    }`}
                    style={{ numberOfLines: 1 }}
                >
                    {props.now}
                </Text>
                <Turning on={props.open} from={0} to={90} />
            </Press>
        </Collapsible>
    );
}

/** 在菜单里检索全部模型。 */
function Finder(props: {
    block: AppModels;
    use: AppModelUse;
    host: BlockHost;
    height: number;
    onBack: () => void;
    onPicked: () => void;
}) {
    const block = (): AppPick => ({
        kind: 'pick',
        label: props.use.name,
        act: props.use.act,
        style: 'list',
        options:
            props.use.none === undefined
                ? props.block.options
                : [{ value: '', label: props.use.none }, ...props.block.options],
        picked: props.use.picked === '' && props.use.none === undefined ? [] : [props.use.picked],
        marks: props.block.marks,
        typed: props.block.typed,
    });
    const path = untracked(() => blockOf(props.use));
    const picks = picking(block, { desk: deskOf(props.host), where: 'page', depth: 0, path });
    const press = (value: string) => {
        picks.press(value);
        props.onPicked();
    };
    return (
        <View>
            <View class="h-[52px] flex-row items-center gap-1 px-2">
                <IconButton icon="back" label="返回" onPress={props.onBack} />
                <Text
                    role="header"
                    class="flex-1 text-[14px] leading-[21px] font-semibold text-foreground"
                >
                    {props.use.none === undefined ? '全部模型' : `${props.use.name}的模型`}
                </Text>
            </View>
            <Whole picks={{ ...picks, press }} height={props.height} />
        </View>
    );
}

/** 思考挡位：一行里几档并排，点一档就换。 */
function Efforts(props: {
    name: string;
    effort: NonNullable<AppModelUse['effort']>;
    now: string;
    inset: boolean;
    disabled: boolean;
    onPick: (value: string) => void;
}) {
    return (
        <View
            class={`h-[42px] flex-row items-center pr-2 ${
                props.inset ? 'pl-[54px]' : 'border-t border-border pl-[14px]'
            }`}
        >
            <Text class="flex-1 text-[14px] leading-[21px] text-secondary-foreground">思考</Text>
            <View
                role="radiogroup"
                accessibilityLabel={`${props.name}，思考`}
                class="flex-row items-center"
            >
                <Each of={props.effort.options} key={(value) => value}>
                    {(value) => (
                        <Press
                            role="radio"
                            accessibilityLabel={`思考 ${value()}`}
                            accessibilityState={{ checked: props.now === value() }}
                            disabled={props.disabled}
                            onPress={() => {
                                if (props.now !== value()) props.onPick(value());
                            }}
                            class={`h-7 justify-center rounded-[8px] px-[9px] active:bg-muted ${
                                props.now === value() ? 'bg-accent' : HOVER
                            }`}
                        >
                            <Text
                                class={`text-[13px] leading-[19px] ${
                                    props.now === value()
                                        ? 'font-semibold text-foreground'
                                        : 'text-secondary-foreground'
                                }`}
                            >
                                {value()}
                            </Text>
                        </Press>
                    )}
                </Each>
            </View>
        </View>
    );
}

/** 去下一层的一行。 */
function Line(props: { label: string; spoken: string; inset: boolean; onPress: () => void }) {
    return (
        <Press
            inset
            accessibilityLabel={props.spoken}
            onPress={props.onPress}
            class={`h-[42px] flex-row items-center pr-[14px] active:bg-muted ${HOVER} ${
                props.inset ? 'pl-[54px]' : 'border-t border-border pl-[14px]'
            }`}
        >
            <Text class="flex-1 text-[14px] leading-[21px] text-secondary-foreground">
                {props.label}
            </Text>
            <Icon name="chevron" size={14} class="tint-secondary-foreground" />
        </Press>
    );
}

/** 跟着展开转过去的箭头。 */
function Turning(props: { on: boolean; from: number; to: number }) {
    return (
        <View
            class="transition-transform duration-200"
            style={{ transform: [{ rotate: `${props.on ? props.to : props.from}deg` }] }}
        >
            <Icon name="chevron" size={14} class="tint-secondary-foreground" />
        </View>
    );
}

function Choice(props: {
    option: AppOption;
    /** 写上是哪个连接的。 */
    group: boolean;
    mark: AppMark | undefined;
    on: boolean;
    inset: boolean;
    disabled: boolean;
    onPress: () => void;
}) {
    return (
        <Press
            inset
            role="radio"
            accessibilityLabel={[props.option.label, props.option.group].filter(Boolean).join('，')}
            accessibilityState={{ checked: props.on }}
            disabled={props.disabled}
            onPress={props.onPress}
            class={`h-[42px] flex-row items-center gap-[10px] pr-[14px] active:bg-muted ${HOVER} ${
                props.inset ? 'pl-[26px]' : 'pl-[14px]'
            }`}
        >
            <View class="w-[18px] items-center">
                <If when={props.mark}>{(mark) => <Brand mark={mark()} size={18} />}</If>
            </View>
            <View class="min-w-0 flex-1">
                <Text
                    class="text-[14px] leading-[20px] font-semibold text-foreground"
                    style={{ numberOfLines: 1 }}
                >
                    {props.option.label}
                </Text>
                <If when={props.group && props.option.group}>
                    {(group) => (
                        <Text
                            class="text-[12px] leading-[16px] text-secondary-foreground"
                            style={{ numberOfLines: 1 }}
                        >
                            {group()}
                        </Text>
                    )}
                </If>
            </View>
            <If when={props.on}>
                <Tick />
            </If>
        </Press>
    );
}

/** 选中了的勾，换过去时画上。 */
export function Tick() {
    const drawn = createMotion({ enter: TICK });
    return (
        <View style={drawn.style}>
            <Icon name="check" size={16} class="tint-primary-strong" />
        </View>
    );
}

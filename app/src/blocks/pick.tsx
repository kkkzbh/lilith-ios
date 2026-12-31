/**
 * 挑一个，或者挑几个再确定。怎么排由 Bot 给，见约定的 {@link AppPick}；太长的列表带检索框，一页里有好几份时原处只写
 * 现在是哪个，点了另开一页。
 */
import {
    computed,
    effect,
    keymap,
    linkedSignal,
    List,
    type ListRef,
    platform,
    signal,
    Text,
    untracked,
    View,
} from 'nsh';
import { Input } from 'nsh/base';
import type { AppBlock, AppOption, AppPick } from '../../../src/host/app/contract';
import { write } from '../figure/beside';
import { Bubble } from '../ui/bubble';
import { feel } from '../ui/feel';
import { Option, OptionFace, OptionLine, pressable } from '../ui/option';
import { MenuButton } from '../ui/press';
import { roomy } from '../ui/roomy';
import { Failure } from './failure';
import { FIELD } from './field';
import { faded, type PartProps, type Place, shining } from './place';

/** 列表超过这么多项就算太长。 */
const MANY = 20;

/** `folded` 只写着现在是哪个，点了另开一页；`whole` 全部摊开，带检索框。 */
type Layout = 'menu' | 'chips' | 'bubbles' | 'list' | 'folded' | 'whole';

/** 能挑好几个的收不进菜单；不认识的排法当列表画。 */
function layoutOf({ style, multiple, options, typed }: AppPick, alone: boolean): Layout {
    if (style === 'chips' || style === 'bubbles' || (style === 'menu' && !multiple)) return style;
    // 分了组的要在几处里一起找，不管几项都给检索框
    const plain = options.length <= MANY && !typed && !options.some(({ group }) => group);
    if (plain) return 'list';
    return alone ? 'whole' : 'folded';
}

/** 一串里有几份太长的列表，格子里的也算。 */
export function longLists(blocks: readonly AppBlock[]): number {
    const count = (block: AppBlock) => {
        if (block.kind === 'cell') return longLists(block.blocks);
        return block.kind === 'pick' && layoutOf(block, true) === 'whole' ? 1 : 0;
    };
    return blocks.reduce((sum, block) => sum + count(block), 0);
}

/** 摊开的列表很长，没挑成的原因由它自己写在顶上。 */
export const isWhole = (block: AppBlock, at: Place) =>
    block.kind === 'pick' && layoutOf(block, at.alone?.() ?? false) === 'whole';

/** 一个选项现在的样子。 */
interface Look {
    readonly on: boolean;
    readonly dim: boolean;
    readonly working: boolean;
    readonly disabled: boolean;
}
const SAME = {
    equals: (a: Look, b: Look) =>
        a.on === b.on && a.dim === b.dim && a.working === b.working && a.disabled === b.disabled,
};

/** 确定按钮的名字，和选项的值分得开。 */
const SURE = '\n确定';

/** 挑到哪里了、点了怎么办，几种排法共用。 */
export function picking(block: () => AppPick, at: Place) {
    const { desk, path } = at;
    const picked = () => desk.ticks()[path] ?? block().picked;
    const locked = () => block().locked === true;
    const send = async (which: string, values: () => readonly string[]) => {
        if (await desk.run(path, which, block().act, values)) desk.forget(path);
    };
    const press = (value: string) => {
        const { multiple, options } = block();
        if (multiple) {
            const before = picked();
            const after = options
                .map((option) => option.value)
                .filter((one) => before.includes(one) !== (one === value));
            desk.ticks.update((all) => ({ ...all, [path]: after }));
            feel.chosen();
        } else if (!block().picked.includes(value)) {
            void send(value, () => [value]);
        }
    };
    /** 按内容比较：别的选项变了，这一个不用重画。 */
    const lookOf = (option: () => AppOption) =>
        computed<Look>(() => {
            const { value } = option();
            const on = picked().includes(value);
            return {
                on,
                dim: faded(at, value) || (locked() && !on),
                working: shining(at, value),
                disabled: locked() || desk.busy(),
            };
        }, SAME);
    return { block, at, picked, locked, send, press, lookOf };
}
type Picking = ReturnType<typeof picking>;

export function Pick(props: PartProps<'pick'>) {
    const { at } = props;
    const picks = picking(() => props.block(), at);
    const layout = computed(() => layoutOf(props.block(), at.alone?.() ?? false));
    const single = () => !props.block().multiple && !['menu', 'folded'].includes(layout());
    return (
        <View
            role={single() ? 'radiogroup' : 'group'}
            accessibilityLabel={props.block().label}
            class={`items-start ${at.where === 'ask' ? 'gap-[6px]' : 'gap-2'}`}
        >
            <If when={layout() === 'menu'}>
                <Choices picks={picks} />
            </If>
            <If when={layout() === 'chips' || layout() === 'bubbles'}>
                <View
                    class={
                        layout() === 'chips'
                            ? 'flex-row flex-wrap items-center gap-2'
                            : // 宽度跟着最长的一项，几项一样宽
                              'max-w-full gap-[6px]'
                    }
                >
                    <Each of={props.block().options} key={({ value }) => value}>
                        {(option) => <Chip option={option} picks={picks} />}
                    </Each>
                    <Confirm picks={picks} />
                </View>
            </If>
            <If when={layout() === 'list'}>
                <View class="self-stretch">
                    <Bubble tone="plain" class="p-0" filled>
                        <Each of={props.block().options} key={({ value }) => value}>
                            {(option, index) => (
                                <Line option={option} first={index() === 0} picks={picks} />
                            )}
                        </Each>
                    </Bubble>
                </View>
                <Confirm picks={picks} end={at.where === 'ask'} />
            </If>
            <If when={layout() === 'folded'}>
                <Folded picks={picks} />
            </If>
            <If when={layout() === 'whole'}>
                <Whole picks={picks} />
            </If>
        </View>
    );
}

function Chip(props: { option: () => AppOption; picks: Picking }) {
    const { block, at, lookOf, press } = props.picks;
    const look = lookOf(props.option);
    return (
        <Option
            flat={at.where === 'page'}
            label={props.option().label}
            role={block().multiple ? 'checkbox' : 'radio'}
            box={block().multiple}
            on={look().on}
            dim={look().dim}
            working={look().working}
            disabled={look().disabled}
            onPress={() => press(props.option().value)}
        />
    );
}

/** 一整页的列表会把翻走的行换成别的选项，所以都在用到的地方现读。 */
function Line(props: {
    option: () => AppOption;
    first: boolean;
    /** 用键盘挑到了这一行。 */
    held?: boolean;
    picks: Picking;
}) {
    const { block, lookOf, press } = props.picks;
    const look = lookOf(props.option);
    return (
        <OptionLine
            label={props.option().label}
            note={props.option().note}
            mark={block().marks?.[props.option().mark ?? '']}
            first={props.first}
            held={props.held}
            square={block().multiple}
            on={look().on}
            dim={look().dim}
            working={look().working}
            disabled={look().disabled}
            onPress={() => press(props.option().value)}
        />
    );
}

/** 挑几个的才有，`end` 时靠右。勾着的和原来的一样时，没什么可确定的。 */
function Confirm(props: { picks: Picking; end?: boolean }) {
    const { block, at, picked, locked, send } = props.picks;
    const same = () => {
        const before = block().picked;
        return picked().length === before.length && picked().every((one) => before.includes(one));
    };
    const label = () => {
        if (locked()) return '已提交';
        return picked().length > 0 ? `确定（${picked().length}）` : '确定';
    };
    return (
        <If when={block().multiple}>
            <View class={props.end ? 'self-end' : ''}>
                <Option
                    flat={at.where === 'page'}
                    label={label()}
                    tone="primary"
                    working={shining(at, SURE)}
                    dim={locked() || same() || faded(at, SURE)}
                    disabled={locked() || same() || at.desk.busy()}
                    onPress={() => void send(SURE, picked)}
                />
            </View>
        </If>
    );
}

const chosen = ({ options, picked }: AppPick) =>
    options.find(({ value }) => picked.includes(value));

/** 平时只写着现在是哪个，点了用系统的菜单列出来。 */
function Choices(props: { picks: Picking }) {
    const { block, at, locked, press } = props.picks;
    const { desk, path } = at;
    const current = () => chosen(block());
    const off = () => locked() || desk.busy();
    /** 正在换成的那一个。 */
    const next = () => block().options.find(({ value }) => desk.working(path, value));
    return (
        <View class="max-w-full flex-row items-center gap-3">
            <If when={current()}>
                <Text class="text-[13px] leading-[20px] text-secondary-foreground">
                    {block().label}
                </Text>
            </If>
            <MenuButton
                accessibilityLabel={[block().label, (next() ?? current())?.label]
                    .filter(Boolean)
                    .join('，')}
                disabled={off()}
                items={block().options.map(({ value, label, note }) => ({
                    id: value,
                    label,
                    subtitle: note ?? null,
                    ...(current() ? { checked: value === current()!.value } : {}),
                }))}
                onSelect={({ id }) => press(id)}
                class={`shrink ${pressable(at.where === 'page')} ${off() && !next() ? 'opacity-38' : ''}`}
            >
                <OptionFace
                    flat={at.where === 'page'}
                    label={(next() ?? current())?.label ?? block().label}
                    after="unfold"
                    working={next() !== undefined && shining(at, next()!.value)}
                />
            </MenuButton>
        </View>
    );
}

/** 一页里有好几份太长的列表时，原处只写着现在是哪个，点开另一页再挑。 */
function Folded(props: { picks: Picking }) {
    const { block, at, locked } = props.picks;
    const now = () => {
        const { multiple, picked } = block();
        if (!multiple) return chosen(block())?.label ?? '选一个';
        return picked.length > 0 ? `选了 ${picked.length} 个` : '选几个';
    };
    return (
        <Option
            flat={at.where === 'page'}
            label={now()}
            spoken={`${block().label}，${now()}`}
            after="chevron"
            dim={locked() || at.desk.busy()}
            disabled={locked() || at.desk.busy()}
            onPress={() => at.desk.host.open(block().label, [block()])}
        />
    );
}

/** 摊开的列表里的一行：一组的名字，或者一个选项、它是第几个、是不是这一组的头一个。 */
type Entry =
    | { readonly name: string; readonly above: string }
    | { readonly option: AppOption; readonly at: number; readonly leads: boolean };

/** 分好组的几行，同一组的挨着放。 */
function entriesOf(options: readonly AppOption[]): readonly Entry[] {
    return options.flatMap((option, at): Entry[] => {
        const { group, value } = option;
        const same = group === undefined || group === options[at - 1]?.group;
        return [...(same ? [] : [{ name: group, above: value }]), { option, at, leads: !same }];
    });
}

/**
 * 全部摊开：输入的每个词都出现在组名、名字或者说明里的才留下；列不出来的几组，写什么就用什么。电脑上用键盘也能
 * 挑：上下键移动、回车选中。和网页选模型一样。
 */
export function Whole(props: {
    picks: Picking;
    /** 在菜单里：自己滚，列表这么高，外面不再套框。 */
    height?: number;
}) {
    const { block, at, press } = props.picks;
    const words = signal('');
    const found = computed(() => {
        const typed = words().trim();
        const terms = typed.toLowerCase().split(/\s+/).filter(Boolean);
        const { options, typed: open = [] } = block();
        return [
            ...options.filter(({ group = '', label, note = '' }) => {
                const text = `${group} ${label} ${note}`.toLowerCase();
                return terms.every((term) => text.includes(term));
            }),
            ...(typed === '' ? [] : open).map(({ group, value }) => ({
                value: `${value}\n${typed}`,
                label: `使用 ${typed}`,
                group,
            })),
        ];
    });
    const entries = computed(() => entriesOf(found()));
    let list!: ListRef;
    const [focused, composing] = [signal(false), signal(false)];
    /** 用键盘挑到了第几项：一开始是现在用的那个，打了字就从头挑。手机上用手指点，不标。 */
    const held = linkedSignal(() => {
        if (!platform.desktop) return -1;
        if (words() !== '') return 0;
        const { options, picked } = untracked(block);
        return Math.max(
            0,
            options.findIndex(({ value }) => picked.includes(value)),
        );
    });
    const move = (by: number) => {
        const { length } = found();
        if (length === 0) return;
        held.set((held() + by + length) % length);
        const index = entries().findIndex((entry) => 'at' in entry && entry.at === held());
        list.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    };
    // 正在组字时这两个键归输入法
    effect(() => {
        if (!platform.desktop || !focused() || composing()) return;
        keymap.bind({ up: () => move(-1), down: () => move(1) }, { when: 'always', repeat: true });
    });
    const choose = () => {
        const option = found()[held()];
        if (option && !at.desk.busy()) press(option.value);
    };
    /** 整页上跟着页面滚，菜单里自己滚；都只画露出来的几行。 */
    const lines = () => (
        <List
            ref={(view: ListRef) => {
                list = view;
            }}
            {...(props.height === undefined
                ? { viewport: 'parent' as const }
                : { style: { height: props.height } })}
            each={entries()}
            keyExtractor={(entry) => ('option' in entry ? entry.option.value : `\n${entry.above}`)}
            estimatedItemSize={42}
        >
            {(entry, index) => (
                <EntryLine
                    entry={entry()}
                    first={index() === 0}
                    held={held()}
                    picks={props.picks}
                />
            )}
        </List>
    );
    return (
        <View class="gap-3 self-stretch">
            <View
                class={`flex-row items-center gap-2 ${props.height === undefined ? '' : 'px-[10px]'}`}
            >
                <Input
                    accessibilityLabel="检索"
                    placeholder="检索"
                    value={words()}
                    onChange={({ value }) => words.set(value)}
                    onTouchStart={write}
                    autoFocus={platform.desktop}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    returnKeyType="search"
                    submitBehavior={platform.desktop ? 'submit' : 'blurAndSubmit'}
                    onSubmit={choose}
                    onFocus={() => focused.set(true)}
                    onBlur={() => focused.set(false)}
                    onCompositionChange={(now) => composing.set(now.composing)}
                    class={`min-w-0 flex-1 ${FIELD}`}
                    style={{ height: roomy(40), paddingVertical: 0 }}
                />
                <Confirm picks={props.picks} />
            </View>
            <Failure desk={at.desk} block={at.path} />
            <If
                when={found().length > 0}
                else={
                    <Text class="text-center text-[13px] leading-[19px] text-muted-foreground">
                        没有匹配的
                    </Text>
                }
            >
                <If
                    when={props.height !== undefined}
                    else={
                        <Bubble tone="plain" class="p-0" filled>
                            {lines()}
                        </Bubble>
                    }
                >
                    <View class="border-t border-border">{lines()}</View>
                </If>
            </If>
        </View>
    );
}

function EntryLine(props: { entry: Entry; first: boolean; held: number; picks: Picking }) {
    const option = () => ('option' in props.entry ? props.entry : null);
    return (
        <If
            when={option()}
            else={
                <Text
                    role="header"
                    class={`border-border px-[14px] pt-[10px] pb-1 text-[12px] leading-[18px] text-muted-foreground ${
                        props.first ? '' : 'border-t'
                    }`}
                >
                    {'name' in props.entry ? props.entry.name : ''}
                </Text>
            }
        >
            {(one) => (
                <Line
                    option={() => one().option}
                    first={props.first || one().leads}
                    held={one().at === props.held}
                    picks={props.picks}
                />
            )}
        </If>
    );
}

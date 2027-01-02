/** 一行一件，像时刻表。点了去它那一页，或者就在这一行下面展开。能检索的在上面给一个框，小图的画法见 `grid.tsx`。 */
import {
    cleanup,
    computed,
    effect,
    Image,
    type JSX,
    List,
    linkedSignal,
    signal,
    Text,
    untracked,
    View,
} from 'nsh';
import { Collapsible, Input } from 'nsh/base';
import type { AppBlock, AppRow } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { picture } from '../bot/downloads';
import { pageAt } from '../bot/screens';
import { write } from '../figure/beside';
import { Brand } from '../ui/brand';
import { Bubble } from '../ui/bubble';
import { Glyph } from '../ui/glyph';
import { Icon } from '../ui/icon';
import { InkIcon } from '../ui/ink-icon';
import { inkNamed } from '../ui/ink-icons';
import { REVEAL, REVEAL_MS } from '../ui/motion';
import { roomy } from '../ui/roomy';
import { Failure } from './failure';
import { FIELD } from './field';
import { Figures } from './figures';
import { Avatar, Grid } from './grid';
import type { PartProps, Place } from './place';
import { Near, Progress } from './progress';
import { Seen } from './seen';
import { QuotaLine } from '../ui/quota';
import { noteOf, Nothing, spotOf, Tap } from './tap';
import { GROUNDS, WORDS } from './tones';

/** 怎么画展开的那一串，由 `blocks.tsx` 给。 */
type Draw = (props: { blocks: () => readonly AppBlock[]; at: Place }) => JSX.Element;

/** 比这么多行还长时，跟着整页滚，只画露出来的几行。 */
const MANY = 30;

/** 不在格子里时自己带一圈线。 */
export function Rows(props: PartProps<'rows'> & { draw: Draw }) {
    const { depth, flat } = props.at;
    const framed = depth === 0 || flat === true;
    /** 一串惦记的事，上下多留一点。 */
    const strung = () => props.block().rows.some(({ when }) => when !== undefined);
    const words = signal('');
    const rows = steady(() => props.block().rows);
    /** 输入的每个词都出现在名字或者小字里的才留下。 */
    const found = computed(() => {
        const { search } = props.block();
        const terms = search ? words().trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
        if (terms.length === 0) return rows();
        return rows().filter(({ title, line = '' }) => {
            const text = `${title} ${line}`.toLowerCase();
            return terms.every((term) => text.includes(term));
        });
    });
    /** 小图离上面多远：检索框自己留了，格子的标题下面近一些。 */
    const gridTop = () => (props.block().search ? '' : framed ? 'pt-[14px]' : 'pt-[10px]');
    const line = (row: () => AppRow, index: () => number) => (
        <Row
            block={props.block()}
            row={row()}
            index={index()}
            count={found().length}
            lined={index() > 0 || (!framed && props.below())}
            at={props.at}
            draw={props.draw}
        />
    );
    const all = () => (
        <View class={strung() ? 'py-[3px]' : ''}>
            <If when={props.block().search}>
                {(asked) => (
                    <Input
                        accessibilityLabel={asked()}
                        placeholder={asked()}
                        value={words()}
                        onChange={({ value }) => words.set(value)}
                        onTouchStart={write}
                        autoCapitalize="none"
                        autoCorrect={false}
                        autoComplete="off"
                        returnKeyType="search"
                        class={`mx-[14px] mt-[10px] mb-3 ${FIELD}`}
                        style={{ height: roomy(36), paddingVertical: 0 }}
                    />
                )}
            </If>
            <If when={found().length === 0 && props.block().rows.length > 0}>
                <Nothing />
            </If>
            <If
                when={props.block().grid}
                else={
                    <If
                        when={found().length > MANY}
                        else={
                            <Each of={found()} key={({ id }) => id}>
                                {line}
                            </Each>
                        }
                    >
                        <List
                            viewport="parent"
                            each={found()}
                            keyExtractor={({ id }) => id}
                            estimatedItemSize={52}
                        >
                            {line}
                        </List>
                    </If>
                }
            >
                <View class={`pb-[14px] ${gridTop()}`}>
                    <Grid rows={found()} at={props.at} />
                </View>
            </If>
        </View>
    );
    if (!framed) return all();
    return depth === 0 && !flat ? (
        <Bubble tone="plain" class="p-0" filled>
            {all()}
        </Bubble>
    ) : (
        <View class="overflow-hidden rounded-[12px] border-[1.5px] border-input bg-card">
            {all()}
        </View>
    );
}

/** 能挑的几行，开着的工夫里各留在原处：挑完就按新的重排，改错了要再去找它。 */
function steady(rows: () => readonly AppRow[]): () => readonly AppRow[] {
    let order: readonly string[] = [];
    return computed(() => {
        const now = rows();
        if (!now.some(({ menu }) => menu)) return now;
        const places = new Map<string, number>();
        for (const id of [...order, ...now.map((row) => row.id)]) {
            if (!places.has(id)) places.set(id, places.size);
        }
        order = [...places.keys()];
        return [...now].sort((a, b) => places.get(a.id)! - places.get(b.id)!);
    });
}

function Row(props: {
    /** 所在的那一串。 */
    block: Extract<AppBlock, { readonly kind: 'rows' }>;
    row: AppRow;
    index: number;
    count: number;
    lined: boolean;
    at: Place;
    draw: Draw;
}) {
    const { desk } = untracked(() => props.at);
    const spot = () => spotOf(props.at, props.row);
    const folds = () => props.row.page !== undefined && props.row.fold !== undefined;
    /** 展开着没有；做着的、从别处点的就是它的，一开始就展开。 */
    const open = () => {
        const { fold, id } = props.row;
        if (!folds()) return false;
        const turned = desk.turned()[spot()];
        if (turned && turned.from === fold) return turned.open;
        return fold === 'open' || desk.host.row === id;
    };
    /** 展开或者收起；同时只展开一行的，别的都收起来。 */
    const turn = (open: boolean) => {
        const { rows, single } = props.block;
        const turned = open && single ? rows : [props.row];
        desk.turned.update((all) => ({
            ...all,
            ...Object.fromEntries(
                turned.map((row) => [
                    spotOf(props.at, row),
                    { from: row.fold, open: open && row.id === props.row.id },
                ]),
            ),
        }));
    };
    const press = () => {
        const { page, within, act, id } = props.row;
        if (within !== undefined) return desk.host.go(within, { card: true, row: id });
        if (page === undefined) return void desk.run(spot(), id, act!, () => []);
        if (!folds()) return desk.host.go(page);
        turn(!open());
    };
    /** 点不开的没有别处能看全，就都写出来；几条合成的，展开以后下面有每一条。0 是不限。 */
    const lines = () => (props.row.page && (!open() || props.row.count) ? 1 : 0);
    const look = (): Look => {
        const { progress, when } = props.row;
        if (progress !== undefined) return 'progress';
        return when !== undefined ? 'near' : 'plain';
    };
    /** 展开的内容和这一行连成一片，用来添加的那一行除外。 */
    const plainly = () => props.block.single === true && !props.row.adds;
    return (
        <Unfolding
            page={open() ? props.row.page! : null}
            at={props.at}
            row={props.row}
            inset={plainly() ? SINGLE_INSET : INSETS[look()]}
            plain={plainly()}
            draw={props.draw}
            onClose={() => turn(false)}
        >
            <Tap
                row={props.row}
                at={props.at}
                expanded={folds() ? open() : undefined}
                onPress={press}
                class={`${props.lined && look() !== 'near' ? 'border-t border-border' : ''} ${
                    look() === 'plain'
                        ? 'min-h-[48px] flex-row items-stretch'
                        : 'flex-row gap-[10px] pr-4 pl-[14px]'
                }`}
            >
                {() => (
                    <>
                        <If when={look() === 'progress'}>
                            <Working row={props.row} open={open()} />
                        </If>
                        <If when={look() === 'near'}>
                            <Near
                                near={props.row.near ?? 0}
                                first={props.index === 0}
                                last={props.index === props.count - 1}
                            />
                            <Text
                                class={`py-[10px] text-[13px] leading-[20px] font-semibold ${wordsOf(props.row)}`}
                                style={{ width: roomy(46), numberOfLines: 1 }}
                            >
                                {props.row.when!}
                            </Text>
                            <Text
                                class={`min-w-0 flex-1 py-[10px] text-[14px] leading-[20px] ${wordsOf(props.row)}`}
                            >
                                {props.row.title}
                            </Text>
                        </If>
                        <If when={look() === 'plain'}>
                            <Plain
                                row={props.row}
                                at={props.at}
                                open={open()}
                                lines={lines()}
                                heavy={props.block.single === true}
                            />
                        </If>
                    </>
                )}
            </Tap>
            <Failure desk={desk} block={spot()} class="px-[14px] pb-2" />
        </Unfolding>
    );
}

/** 三种行：任务做到哪里、惦记的事离得多近，和别的。 */
type Look = 'progress' | 'near' | 'plain';
/** 展开的内容左边让出多少，和这一行的字对齐；平常的行自己留空。 */
const INSETS: Readonly<Record<Look, number>> = { progress: 38, near: 94, plain: 0 };
/** 同时只展开一行的，和图标后面的字对齐。 */
const SINGLE_INSET = 48;

const wordsOf = ({ tone }: AppRow) =>
    tone === 'muted' ? 'text-secondary-foreground' : 'text-foreground';
/** 行尾的小字。 */
const noteTone = ({ tone }: AppRow) =>
    tone && tone !== 'muted' ? WORDS[tone] : 'text-secondary-foreground';

/** 一个任务：做完的淡下去，等着的和在做的写得重一些，在做的下面写着正在做哪一步。 */
function Working(props: { row: AppRow; open: boolean }) {
    const done = () => props.row.progress === 'done';
    return (
        <>
            <View class={done() ? 'py-[9px]' : 'py-[11px]'}>
                <Progress at={props.row.progress!} />
            </View>
            <View class={`min-w-0 flex-1 ${done() ? 'py-[9px]' : 'py-[11px]'}`}>
                <View class="flex-row items-start gap-3">
                    <Text
                        class={`min-w-0 flex-1 text-[14px] leading-[21px] ${
                            done() ? 'text-secondary-foreground' : 'font-semibold text-foreground'
                        }`}
                    >
                        {props.row.title}
                    </Text>
                    <If when={props.row.note}>
                        {(note) => (
                            <Text
                                class={`text-[13px] leading-[21px] ${done() ? '' : 'font-semibold'} ${noteTone(props.row)}`}
                            >
                                {note()}
                            </Text>
                        )}
                    </If>
                </View>
                {/* 展开以后下面写着同一句 */}
                <If when={props.open ? undefined : props.row.line}>
                    {(line) => (
                        <Text
                            class="text-[13px] leading-[19px] text-primary-strong"
                            style={{ numberOfLines: 1 }}
                        >
                            {line()}
                        </Text>
                    )}
                </If>
            </View>
        </>
    );
}

/** 几条各占一行时，上下各空多少、一行多高：只有一行时和别的行一样高，图标和行尾的字对着第一行。 */
const [TEXTS_PAD, TEXTS_LINE] = [14, 20];

/** 平常的一行：时刻、图标或者图片，标题和下面的小字，行尾的几个字。 */
function Plain(props: {
    row: AppRow;
    at: Place;
    open: boolean;
    lines: number;
    /** 名字写得重一些。 */
    heavy: boolean;
}) {
    const adds = () => addsOne(props.row);
    /** 对着第一行的那几样有多高；不是几条各占一行的，在整行里居中。 */
    const first = () =>
        props.row.texts ? { height: TEXTS_PAD * 2 + roomy(TEXTS_LINE) } : undefined;
    return (
        <>
            <If when={props.row.time}>
                {(time) => (
                    <View
                        class="justify-center border-r border-border bg-muted"
                        style={{ width: roomy(64) }}
                    >
                        <If when={props.row.tone && GROUNDS[props.row.tone]}>
                            {(ground) => <View class={`absolute inset-0 ${ground()}`} />}
                        </If>
                        <Text
                            class="text-center text-[13px] leading-[17px] font-semibold text-foreground"
                            style={{ fontVariant: ['tabular-nums'] }}
                        >
                            {time()}
                        </Text>
                        <If when={props.row.day}>
                            {(day) => (
                                <Text class="text-center text-[11px] leading-[17px] font-medium text-secondary-foreground">
                                    {day()}
                                </Text>
                            )}
                        </If>
                    </View>
                )}
            </If>
            <If when={adds()} else={<Sign row={props.row} style={first()} />}>
                <View class="w-10 items-end justify-center pr-1">
                    <Icon name="plus" size={18} class="tint-primary-strong" />
                </View>
            </If>
            <View
                class={`min-w-0 flex-1 justify-center py-2 pr-3 ${
                    signed(props.row) || adds()
                        ? 'pl-2'
                        : props.row.time || props.row.picture
                          ? 'pl-3'
                          : 'pl-4'
                }`}
                style={props.row.texts ? { paddingVertical: TEXTS_PAD } : undefined}
            >
                <If
                    when={props.row.texts}
                    else={
                        <Text
                            class={`${titleOf(props.row)} ${props.heavy ? 'font-semibold' : ''} ${adds() ? 'text-primary-strong' : wordsOf(props.row)}`}
                            style={{ numberOfLines: props.lines }}
                        >
                            {props.row.title}
                        </Text>
                    }
                >
                    {(texts) => (
                        <View class="gap-[7px]">
                            <Each of={texts()} key="index">
                                {(text) => (
                                    <Text
                                        class={`text-[14px] leading-[20px] ${wordsOf(props.row)}`}
                                    >
                                        {text()}
                                    </Text>
                                )}
                            </Each>
                        </View>
                    )}
                </If>
                <If when={props.row.figures}>
                    {(figures) => (
                        <View class="flex-row flex-wrap gap-x-[10px]">
                            <Text
                                class="text-[13px] leading-[20px] text-secondary-foreground"
                                style={{ fontVariant: ['tabular-nums'] }}
                            >
                                {figures().beside.join(' · ')}
                            </Text>
                            <Figures items={figures().items} size="small" />
                        </View>
                    )}
                </If>
                <If when={props.row.figures ? undefined : props.row.line}>
                    {(words) => (
                        <Text
                            class={`text-[13px] leading-[19px] ${
                                props.row.tone === 'danger'
                                    ? WORDS.danger
                                    : 'text-secondary-foreground'
                            }`}
                            style={{ numberOfLines: props.lines }}
                        >
                            {words()}
                        </Text>
                    )}
                </If>
            </View>
            <View
                class={`flex-row items-center gap-2 pr-[14px] ${props.row.quota ? 'shrink-0' : 'max-w-[45%]'}`}
                style={first()}
            >
                <If when={props.row.quota}>
                    {(quota) => <QuotaLine quota={quota()} class="pr-1" />}
                </If>
                <If when={props.row.count}>
                    {(count) => (
                        // 暗色里和鼠标指着的那一行同色，所以用半透明的，叠在哪种底上都看得出
                        <View class="shrink-0 rounded-[10px] bg-muted px-[7px] dark:bg-mine-line/7">
                            <Text
                                class="text-[13px] leading-[20px] font-semibold text-foreground"
                                style={{ numberOfLines: 1, fontVariant: ['tabular-nums'] }}
                            >
                                {count()}
                            </Text>
                        </View>
                    )}
                </If>
                <If when={noteOf(props.row, props.at)}>
                    {(note) => (
                        <Text
                            class={`shrink text-[13px] leading-[20px] ${noteTone(props.row)}`}
                            style={{ numberOfLines: 1, fontVariant: ['tabular-nums'] }}
                        >
                            {note()}
                        </Text>
                    )}
                </If>
                <If when={props.row.page}>
                    <View
                        class="transition-transform duration-200"
                        style={{ transform: [{ rotate: props.open ? '90deg' : '0deg' }] }}
                    >
                        <Icon name="chevron" size={14} class="tint-secondary-foreground" />
                    </View>
                </If>
                <If when={props.row.menu && !props.row.page}>
                    <Icon name="unfold" size={14} class="tint-secondary-foreground" />
                </If>
            </View>
        </>
    );
}

/** 用来添加一项的，前面画加号。 */
const addsOne = ({ act, adds }: AppRow) => act !== undefined || adds === true;

/** 点了去别处的写得重一些，和只是列着的分开。 */
const titleOf = (row: AppRow) => {
    const { code, page, fold, time } = row;
    if (code) return 'font-mono text-[13px] leading-[20px]';
    const leads = addsOne(row) || (page !== undefined && fold === undefined && !time);
    return `text-[14px] leading-[20px] ${leads ? 'font-semibold' : ''}`;
};

const signed = ({ icon, mark }: AppRow) => icon !== undefined || mark !== undefined;

/** 排在前面的图标、品牌标志或者图片。 */
function Sign(props: { row: AppRow; style?: { readonly height: number } }) {
    return (
        <>
            <If when={signed(props.row)}>
                <View class="w-10 items-end justify-center pr-1" style={props.style}>
                    <If
                        when={props.row.mark}
                        else={
                            <If
                                when={inkNamed(props.row.icon)}
                                else={<Glyph name={props.row.icon ?? ''} size={20} />}
                            >
                                {(name) => <InkIcon name={name()} size={24} />}
                            </If>
                        }
                    >
                        {(mark) => <Brand mark={mark()} size={20} />}
                    </If>
                </View>
            </If>
            <If when={props.row.picture && props.row.round}>
                <View class="justify-center py-[6px] pl-[14px]">
                    <Avatar row={props.row} size={34} />
                </View>
            </If>
            <If when={props.row.round ? null : props.row.picture}>
                {(address) => (
                    <View class="justify-center py-[6px] pl-[14px]">
                        <Image
                            src={picture(connected(), address())() ?? undefined}
                            accessible={false}
                            class="rounded-[8px] border-[1.5px] border-input bg-muted"
                            style={{ width: 44, height: 44, objectFit: 'contain' }}
                        />
                    </View>
                )}
            </If>
        </>
    );
}

/**
 * 一行，和展开在它下面的那一页。读到了才展开，高度一次到位；收起时等合上了再拿掉。
 */
function Unfolding(props: {
    /** 展开着的是哪一页；收着时为 null。 */
    page: string | null;
    row: AppRow;
    at: Place;
    inset: number;
    /** 不另垫一层底色。 */
    plain: boolean;
    draw: Draw;
    onClose: () => void;
    children: JSX.Element;
}) {
    /** 里面画着哪一页，合上的路上还在。 */
    /** 合上了；换了一页就重新算。 */
    const gone = linkedSignal(() => props.page === undefined);
    const kept = computed<string | null>((last) => props.page ?? (gone() ? null : (last ?? null)));
    const ready = signal(false);
    effect(() => {
        if (props.page !== null) return;
        const timer = setTimeout(() => gone.set(true), REVEAL_MS);
        return () => clearTimeout(timer);
    });
    return (
        <Collapsible
            reveal
            revealSpring={REVEAL}
            open={props.page !== null && props.page === kept() && ready()}
            content={
                <Each of={kept() === null ? [] : [kept()!]} key={(page) => page}>
                    {(page) => (
                        <Unfolded
                            page={untracked(page)}
                            row={props.row.id}
                            adds={props.row.adds === true}
                            at={props.at}
                            inset={props.inset}
                            plain={props.plain}
                            draw={props.draw}
                            onClose={props.onClose}
                            onReady={(now) => ready.set(now)}
                        />
                    )}
                </Each>
            }
        >
            {props.children}
        </Collapsible>
    );
}

/** 展开着的那一页，开着的时候跟着变。`inset` 不为 0 时四边都由这里留空。 */
function Unfolded(props: {
    page: string;
    row: string;
    /** 用来添加一项的：里面做成了就合上，填到一半的不留。 */
    adds: boolean;
    at: Place;
    inset: number;
    plain: boolean;
    draw: Draw;
    onClose: () => void;
    onReady: (ready: boolean) => void;
}) {
    const {
        page: address,
        row,
        adds,
        at,
        inset,
        draw: Draw,
        onClose,
    } = untracked(() => ({
        ...props,
    }));
    const page = pageAt(address);
    const seen = Seen();
    page.open();
    effect(() => {
        if (seen()) return untracked(() => page.watch());
    });
    cleanup(() => {
        page.close();
        props.onReady(false);
        if (adds) at.desk.abandon(inner.path);
    });
    const blocks = computed(() => page.blocks());
    effect(() => {
        if (blocks().length > 0 || page.problem()) untracked(() => props.onReady(true));
    });
    const inner: Place = {
        ...at,
        depth: at.depth + 1,
        path: `${at.path}/${row}`,
        unfolded: true,
        flat: inset > 0 ? true : undefined,
        close: adds ? onClose : undefined,
    };
    return (
        <View
            class={
                inset > 0
                    ? untracked(() => props.plain)
                        ? 'pr-[18px] pb-[10px]'
                        : 'bg-muted pt-[10px] pr-4 pb-[14px]'
                    : adds
                      ? ''
                      : 'border-t border-border'
            }
            style={{ paddingLeft: inset }}
        >
            <If when={page.problem()}>
                {(problem) => (
                    <Text
                        class={`text-[13px] leading-[19px] text-secondary-foreground ${inset > 0 ? '' : 'px-[14px] py-3'}`}
                    >
                        {problem()}
                    </Text>
                )}
            </If>
            <Draw blocks={blocks} at={inner} />
        </View>
    );
}

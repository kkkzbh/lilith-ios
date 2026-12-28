/** 一行一件，像时刻表。点了去它那一页，或者就在这一行下面展开。能检索的在上面给一个框，小图的画法见 `grid.tsx`。 */
import {
    cleanup,
    computed,
    effect,
    Image,
    type JSX,
    List,
    signal,
    Text,
    untracked,
    View,
} from 'nsh';
import { Input } from 'nsh/base';
import type { AppBlock, AppRow } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { picture } from '../bot/downloads';
import { pageAt } from '../bot/screens';
import { write } from '../figure/beside';
import { Brand } from '../ui/brand';
import { Glyph } from '../ui/glyph';
import { Icon } from '../ui/icon';
import { roomy } from '../ui/roomy';
import { Failure } from './failure';
import { FIELD } from './field';
import { Avatar, Grid } from './grid';
import { type PartProps, type Place, roundedIn } from './place';
import { Seen } from './seen';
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
    const frame = depth === 0 ? 'border-2 border-line' : 'border-[1.5px] border-input';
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
            row={row()}
            lined={index() > 0 || (!framed && props.below())}
            at={props.at}
            draw={props.draw}
        />
    );
    return (
        <View class={framed ? `bg-card ${frame} ${roundedIn(props.at)}` : ''}>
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

function Row(props: { row: AppRow; lined: boolean; at: Place; draw: Draw }) {
    const nested = props.at.depth > 1;
    const { desk } = untracked(() => props.at);
    const spot = () => spotOf(props.at, props.row);
    /** 展开着没有；做着的一开始就展开，做完收起来。 */
    const open = () => {
        const { fold } = props.row;
        const turned = desk.turned()[spot()];
        return turned && turned.from === fold ? turned.open : fold === 'open';
    };
    const folds = () => props.row.page !== undefined && props.row.fold !== undefined;
    /** 点不开的没有别处能看全，就都写出来；0 是不限。 */
    const lines = () => (props.row.page && !open() ? 1 : 0);
    const line = () => (nested ? 'border-input' : 'border-line');
    const tone = () => props.row.tone;
    const press = () => {
        const { fold: from, page } = props.row;
        if (!folds()) return desk.host.go(page!);
        const to = { from, open: !open() };
        desk.turned.update((all) => ({ ...all, [spot()]: to }));
    };
    return (
        <>
            <Tap
                row={props.row}
                at={props.at}
                expanded={folds() ? open() : undefined}
                onPress={press}
                class={`min-h-[44px] flex-row items-stretch ${props.lined ? `border-t ${line()}` : ''}`}
            >
                {() => (
                    <>
                        <If when={props.row.time}>
                            {(time) => (
                                <View
                                    class={`justify-center border-r bg-muted ${line()}`}
                                    style={{ width: roomy(64) }}
                                >
                                    <If when={tone() && GROUNDS[tone()!]}>
                                        {(ground) => (
                                            <View class={`absolute inset-0 ${ground()}`} />
                                        )}
                                    </If>
                                    <Text
                                        class="text-center text-[13px] leading-[17px] font-semibold text-foreground"
                                        style={{ fontVariant: ['tabular-nums'] }}
                                    >
                                        {time()}
                                    </Text>
                                    <If when={props.row.day}>
                                        {(day) => (
                                            <Text class="text-center text-[11px] leading-[17px] font-medium text-muted-foreground">
                                                {day()}
                                            </Text>
                                        )}
                                    </If>
                                </View>
                            )}
                        </If>
                        <Sign row={props.row} />
                        <View
                            class={`min-w-0 flex-1 justify-center pr-3 ${props.row.large ? 'py-[14px]' : 'py-[7px]'} ${
                                signed(props.row)
                                    ? 'pl-2'
                                    : props.row.time || props.row.picture
                                      ? 'pl-3'
                                      : 'pl-[14px]'
                            }`}
                        >
                            <Text
                                class={`${titleOf(props.row)} ${
                                    tone() === 'muted' ? 'text-muted-foreground' : 'text-foreground'
                                }`}
                                style={{ numberOfLines: lines() }}
                            >
                                {props.row.title}
                            </Text>
                            <If when={props.row.line}>
                                {(words) => (
                                    <Text
                                        class={`${props.row.large ? 'mt-[2px] text-[13px] leading-[19px]' : 'text-[12px] leading-[17px]'} ${
                                            tone() === 'danger' ? WORDS.danger : WORDS.muted
                                        }`}
                                        style={{ numberOfLines: lines() }}
                                    >
                                        {words()}
                                    </Text>
                                )}
                            </If>
                        </View>
                        <View class="max-w-[45%] flex-row items-center gap-1 pr-[14px]">
                            <If when={noteOf(props.row, props.at)}>
                                {(note) => (
                                    <Text
                                        class={`shrink text-[12px] leading-[18px] ${WORDS[tone() ?? 'muted']}`}
                                        style={{ numberOfLines: 1, fontVariant: ['tabular-nums'] }}
                                    >
                                        {note()}
                                    </Text>
                                )}
                            </If>
                            <If when={props.row.page && !props.row.large}>
                                <View
                                    class="transition-transform duration-150"
                                    style={{ transform: [{ rotate: open() ? '90deg' : '0deg' }] }}
                                >
                                    <Icon name="chevron" size={14} class="tint-muted-foreground" />
                                </View>
                            </If>
                            <If when={props.row.menu && !props.row.page}>
                                <Icon name="unfold" size={14} class="tint-muted-foreground" />
                            </If>
                        </View>
                    </>
                )}
            </Tap>
            <Failure desk={desk} block={spot()} class="px-[14px] pb-2" />
            {/* 行会挪给别的一件用，展开着的跟着它是哪一页走 */}
            <Each of={folds() && open() ? [props.row] : NONE} key={({ page }) => page!}>
                {(row) => <Unfolded row={row()} at={props.at} draw={props.draw} />}
            </Each>
        </>
    );
}

const NONE: readonly AppRow[] = [];

const titleOf = ({ code, large }: AppRow) => {
    if (large) return 'text-[17px] leading-[24px] font-bold';
    return code ? 'font-mono text-[13px] leading-[20px]' : 'text-[14px] leading-[20px]';
};

const signed = ({ icon, mark }: AppRow) => icon !== undefined || mark !== undefined;

/** 排在前面的图标、品牌标志或者图片。 */
function Sign(props: { row: AppRow }) {
    return (
        <>
            <If when={signed(props.row)}>
                <View class="w-10 items-end justify-center pr-1">
                    <If
                        when={props.row.mark}
                        else={<Glyph name={props.row.icon ?? ''} size={20} />}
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
                            class="border-[1.5px] border-input bg-muted"
                            style={{ width: 44, height: 44, objectFit: 'contain' }}
                        />
                    </View>
                )}
            </If>
        </>
    );
}

/** 展开在一行下面的那一页，开着的时候跟着变。 */
function Unfolded(props: { row: AppRow; at: Place; draw: Draw }) {
    const {
        row,
        at,
        draw: Draw,
    } = untracked(() => ({
        row: props.row,
        at: props.at,
        draw: props.draw,
    }));
    const page = pageAt(row.page!);
    const seen = Seen();
    page.open();
    effect(() => {
        if (seen()) return untracked(() => page.watch());
    });
    cleanup(() => page.close());
    const blocks = computed(() => page.blocks());
    const inner: Place = {
        ...at,
        depth: at.depth + 1,
        path: `${at.path}/${row.id}`,
        unfolded: true,
        flat: undefined,
    };
    return (
        <View class={`border-t ${at.depth > 1 ? 'border-input' : 'border-line'}`}>
            <If when={page.problem()}>
                {(problem) => (
                    <Text class="px-[14px] py-3 text-[13px] leading-[19px] text-muted-foreground">
                        {problem()}
                    </Text>
                )}
            </If>
            <Draw blocks={blocks} at={inner} />
        </View>
    );
}

/** 并排的几格，点了进去。邻边斜着，后一格往左挪进前一格让出来的地方，中间的空白才是一条。 */
import { fontScale, Image, type JSX, Text, View } from 'nsh';
import type { AppBlock, AppTile, AppTileItem } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { picture } from '../bot/downloads';
import { INK_DRAWINGS, type InkIconName } from '../../../src/host/web/client/src/ink-icons';
import { Cap } from '../ui/cap';
import { InkIcon } from '../ui/ink-icon';
import { Press } from '../ui/press';
import { Slant, type Slopes } from '../ui/slant';
import type { PartProps } from './place';
import { FILLS, WORDS } from './tones';

/** 两格之间空多宽。 */
const GAP = 8;

type Style = NonNullable<Extract<AppBlock, { readonly kind: 'tiles' }>['style']> | 'tall';

/** 一排几格、斜着的边往里收多少、一格至少多高、图标多大。 */
interface Shape {
    readonly abreast: number;
    readonly cut: number;
    readonly least: number;
    readonly icon: number;
}
const SHAPES: Readonly<Record<Style, Shape>> = {
    tall: { abreast: 3, cut: 22, least: 122, icon: 52 },
    low: { abreast: 2, cut: 16, least: 108, icon: 44 },
    plain: { abreast: 2, cut: 16, least: 62, icon: 0 },
};
/** 首页上能点进去的几格更高，三格一排的窄一些、图标也小一些。 */
const ENTRY = { two: { least: 150 }, three: { least: 136, icon: 44 } } as const;

export function Tiles(props: PartProps<'tiles'>) {
    const style = (): Style => {
        const { style: named = 'tall' } = props.block();
        return named in SHAPES ? named : 'tall';
    };
    const strips = () => {
        const { tiles } = props.block();
        const { abreast } = SHAPES[style()];
        const count = Math.ceil(tiles.length / abreast);
        return Array.from({ length: count }, (_, at) =>
            tiles.slice(at * abreast, (at + 1) * abreast),
        );
    };
    return (
        <View class="gap-2">
            <Each of={strips()} key="index">
                {(strip, at) => (
                    <View class="flex-row">
                        <Each of={strip()} key={({ title }) => title}>
                            {(tile, index) => (
                                <Tile
                                    tile={tile()}
                                    style={style()}
                                    index={index()}
                                    count={strip().length}
                                    // 矮的只有第一排斜着，下面几排是直的
                                    straight={style() === 'low' && at() > 0}
                                    under={at() === 0 ? props.under() : 0}
                                    go={props.at.desk.host.go}
                                />
                            )}
                        </Each>
                    </View>
                )}
            </Each>
        </View>
    );
}

interface TileProps {
    tile: AppTile;
    style: Style;
    /** 这一排的第几格，一共几格。 */
    index: number;
    count: number;
    straight: boolean;
    under: number;
    go: (page: string) => void;
}

function Tile(props: TileProps) {
    const shape = (): Shape => {
        const plain = SHAPES[props.style];
        if (props.style !== 'tall' || !props.tile.page) return plain;
        return { ...plain, ...(props.count === plain.abreast ? ENTRY.three : ENTRY.two) };
    };
    const cut = () => (props.straight ? 0 : shape().cut);
    const right = () => {
        if (props.index === props.count - 1) return 0;
        return props.index === 0 && props.count === 3 ? cut() : -cut();
    };
    const left = () => {
        if (props.index === 0) return 0;
        return props.index === 1 && props.count === 3 ? -cut() : cut();
    };
    /** 一排合起来接上面那条斜线，每格斜一段，后一格从前一格斜到的地方接着往上。 */
    const top = () => props.under / props.count;
    const slopes = (): Slopes => ({ left: left(), right: right(), top: top() });
    /** 没有放图标的地方：列着好几行，或者字调得很大，图标旁边的字会伸到它上面。 */
    const crowded = () => {
        const { items, big } = props.tile;
        return Boolean(items?.length) || (big !== undefined && fontScale() > 1.3);
    };
    return (
        <View
            class="flex-1 basis-0"
            style={{
                // 七个小方格、一天的刻度要宽一些才排得下
                flexGrow: props.tile.marks || props.tile.hours ? 1.25 : 1,
                marginLeft: props.index === 0 ? 0 : GAP - cut(),
                marginTop: top() * (props.count - 1 - props.index),
                minHeight: shape().least,
            }}
        >
            <Slant
                slopes={slopes()}
                label={spokenOf(props.tile)}
                onPress={props.tile.page ? () => props.go(props.tile.page) : undefined}
            />
            <View
                class="flex-1"
                style={{
                    paddingRight: Math.max(0, -right()),
                    paddingTop: top(),
                    pointerEvents: 'box-none',
                }}
            >
                {props.style === 'plain' ? (
                    <Brief tile={props.tile} pad={left() > 0 ? cut() + 10 : 16} />
                ) : (
                    <Full
                        tile={props.tile}
                        low={props.style === 'low'}
                        slanted={Math.max(0, left())}
                        go={props.go}
                    />
                )}
            </View>
            <If when={crowded() ? null : iconOf(props.tile)}>
                {(name) => (
                    <View
                        class="absolute"
                        style={{
                            bottom: props.style === 'low' ? 12 : 14,
                            right: (props.style === 'low' ? 12 : 14) + Math.max(0, -right()),
                            pointerEvents: 'none',
                        }}
                    >
                        <InkIcon name={name()} size={shape().icon} />
                    </View>
                )}
            </If>
        </View>
    );
}

const iconOf = ({ icon }: AppTile) => (icon in INK_DRAWINGS ? (icon as InkIconName) : null);

/** 读屏念的：标题，再是格子里写着的；单独点得开的由它们自己念。 */
function spokenOf({ title, big, lines, note, items, about, marks = [] }: AppTile): string {
    const days = marks.flatMap(({ label, on }) => (on ? [label] : [])).join('、');
    return [title, ...(items?.length || about ? [] : [big, ...lines]), days, note]
        .filter(Boolean)
        .join('，');
}

/** 只给人看的，念的写在整格上，点它就是点整格。 */
function Quiet(props: { class?: string; left?: number; children?: JSX.Element }) {
    return (
        <View
            accessibilityElementsHidden
            class={props.class}
            style={{ paddingLeft: props.left ?? 0, pointerEvents: 'none' }}
        >
            {props.children}
        </View>
    );
}

/** 只有字的一格：上面一行小字是它管什么，下面是现在怎么样。 */
function Brief(props: { tile: AppTile; pad: number }) {
    return (
        <Quiet class="pt-3 pr-[6px] pb-[14px]" left={props.pad}>
            <Text class="text-[12px] leading-[18px] text-muted-foreground">{props.tile.title}</Text>
            <Text
                class={`text-[14px] leading-[19px] font-semibold ${toneOf(props.tile)}`}
                style={{ numberOfLines: 2 }}
            >
                {props.tile.lines.join('，')}
            </Text>
        </Quiet>
    );
}

const toneOf = ({ tone }: AppTile) => (tone ? WORDS[tone] : 'text-foreground');

function Full(props: {
    tile: AppTile;
    low: boolean;
    /** 左边上端往里收了多少；收了的一侧已经空出一段，字离斜边近一些。 */
    slanted: number;
    go: (page: string) => void;
}) {
    const pad = () => (props.slanted > 0 ? props.slanted + 4 : 14);
    const facts = () => (
        <>
            <If when={props.tile.big}>
                {(big) => (
                    <Text
                        class="text-[34px] leading-[38px] font-extrabold text-foreground"
                        // 系统的字调大时放不下，就写小一些，几点总看得全
                        adjustsFontSizeToFit
                        minimumFontScale={0.4}
                        style={{ numberOfLines: 1, fontVariant: ['tabular-nums'] }}
                    >
                        {big()}
                    </Text>
                )}
            </If>
            <Each of={props.tile.lines} key="index">
                {(line) => (
                    <Text
                        class={`${
                            props.low
                                ? 'text-[13px] leading-[19px] font-medium'
                                : 'text-[15px] leading-[22px] font-semibold group-hover:underline'
                        } ${toneOf(props.tile)}`}
                        // 小格窄，系统的字调大时一行写不下几个字
                        style={{ numberOfLines: props.low && fontScale() > 1 ? 2 : 1 }}
                    >
                        {line()}
                    </Text>
                )}
            </Each>
        </>
    );
    const told = () => props.tile.big !== undefined || props.tile.lines.length > 0;
    const listed = () => (props.tile.items?.length ? props.tile.items : null);
    return (
        <>
            <Quiet left={props.slanted}>
                <Cap>{props.tile.title}</Cap>
            </Quiet>
            <If
                when={listed()}
                else={
                    <If
                        when={props.tile.about}
                        else={
                            <If when={told()}>
                                <Quiet class="mt-[10px] pr-[14px]" left={pad()}>
                                    {facts()}
                                </Quiet>
                            </If>
                        }
                    >
                        {(page) => (
                            <Press
                                accessibilityLabel={[props.tile.big, ...props.tile.lines]
                                    .filter(Boolean)
                                    .join('，')}
                                onPress={() => props.go(page())}
                                class="group mt-[10px] max-w-full self-start pr-[14px] active:opacity-60"
                                style={{ paddingLeft: pad() }}
                            >
                                {facts()}
                            </Press>
                        )}
                    </If>
                }
            >
                {(items) => (
                    <View
                        class="mt-2 pr-3"
                        style={{ paddingLeft: pad(), pointerEvents: 'box-none' }}
                    >
                        <Each of={items()} key={({ page }) => page}>
                            {(item) => <Line item={item()} go={props.go} />}
                        </Each>
                    </View>
                )}
            </If>
            <If when={props.tile.pictures?.length ? props.tile.pictures : null}>
                {(pictures) => <Peek pictures={pictures()} left={pad()} />}
            </If>
            <If when={props.tile.marks}>{(marks) => <Days marks={marks()} left={pad()} />}</If>
            <If when={props.tile.hours}>{(hours) => <Hours hours={hours()} left={pad()} />}</If>
            <If when={props.tile.note}>
                {(note) => (
                    <Quiet
                        class={
                            props.low
                                ? 'mt-auto pr-[62px] pb-[11px]'
                                : `pr-3 ${told() ? '' : 'mt-2'}`
                        }
                        // 写在最底下的，左边的斜边已经收回去了
                        left={props.low ? 14 : pad()}
                    >
                        <Text
                            class="text-[12px] leading-[18px] text-muted-foreground"
                            style={{ numberOfLines: 1, fontVariant: ['tabular-nums'] }}
                        >
                            {note()}
                        </Text>
                    </Quiet>
                )}
            </If>
        </>
    );
}

/** 单独点得开的一行，前面的小方块是它的结果。 */
function Line(props: { item: AppTileItem; go: (page: string) => void }) {
    return (
        <Press
            accessibilityLabel={[props.item.title, props.item.note].filter(Boolean).join('，')}
            onPress={() => props.go(props.item.page)}
            class="group flex-row items-center gap-[6px] active:opacity-60"
        >
            <View
                class={`h-[10px] w-[10px] border-[1.5px] border-line ${FILLS[props.item.tone ?? 'muted']}`}
            />
            <Text
                class="min-w-0 shrink text-[13px] leading-[30px] text-foreground group-hover:underline"
                style={{ numberOfLines: 1 }}
            >
                {props.item.title}
            </Text>
        </Press>
    );
}

/** 露出来的几张小图。 */
function Peek(props: { pictures: readonly string[]; left: number }) {
    return (
        <Quiet class="mt-2 flex-row gap-[5px]" left={props.left}>
            <Each of={props.pictures}>
                {(address) => (
                    <Image
                        src={picture(connected(), address())() ?? undefined}
                        accessible={false}
                        class="border-[1.5px] border-line bg-card"
                        style={{ width: 28, height: 28, objectFit: 'cover' }}
                    />
                )}
            </Each>
        </Quiet>
    );
}

const percent = (part: number): `${number}%` => `${part * 100}%`;
/** 一段再短也画这么宽，看得见。 */
const SPAN_LEAST = 0.05;

/** 一天画成一条：哪一段里会到点，涂上颜色；每次到点一条短线。 */
function Hours(props: { hours: NonNullable<AppTile['hours']>; left: number }) {
    return (
        <Quiet class="mt-2 mb-1 pr-[14px]" left={props.left}>
            <View class="h-[17px] overflow-hidden border-[1.5px] border-input bg-muted">
                <View
                    class="absolute inset-y-0 bg-primary/14 dark:bg-primary/18"
                    style={{
                        left: percent(props.hours.from),
                        width: percent(Math.max(SPAN_LEAST, props.hours.to - props.hours.from)),
                    }}
                />
                <Each of={props.hours.ticks} key="index">
                    {(at) => (
                        <View
                            class="absolute top-[3px] h-2 w-[3px] bg-primary"
                            style={{ left: percent(at()), marginLeft: -1 }}
                        />
                    )}
                </Each>
            </View>
        </Quiet>
    );
}

/** 一排小方格，例如每周的哪几天。 */
function Days(props: { marks: NonNullable<AppTile['marks']>; left: number }) {
    return (
        <Quiet class="mt-2 flex-row flex-wrap gap-[3px] pr-[10px]" left={props.left}>
            <Each of={props.marks} key={({ label }) => label}>
                {(mark) => (
                    <View
                        class={`h-6 w-[23px] items-center justify-center ${
                            mark().on ? 'border-[1.5px] border-mine-line bg-mine' : ''
                        }`}
                    >
                        <Text
                            class={`text-[12px] leading-[18px] ${
                                mark().on
                                    ? 'font-bold text-mine-foreground'
                                    : 'text-muted-foreground'
                            }`}
                        >
                            {mark().label}
                        </Text>
                    </View>
                )}
            </Each>
        </Quiet>
    );
}

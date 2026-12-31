/** 并排的几格，和设置的分类那样一行一个的。 */
import { type JSX, Text, View } from 'nsh';
import type { AppTile } from '../../../src/host/app/contract';
import { Bubble } from '../ui/bubble';
import { Icon } from '../ui/icon';
import { InkIcon } from '../ui/ink-icon';
import { inkNamed } from '../ui/ink-icons';
import { HOVER } from '../ui/hover';
import { Press } from '../ui/press';
import type { PartProps } from './place';

export function Tiles(props: PartProps<'tiles'>) {
    const go = (page: string) => props.at.desk.host.go(page);
    return (
        <If
            when={props.block().style}
            else={
                <View class="flex-row flex-wrap gap-3">
                    <Each of={props.block().tiles} key={({ title }) => title}>
                        {(tile) => <Tile tile={tile()} />}
                    </Each>
                </View>
            }
        >
            <Entries tiles={props.block().tiles} go={go} />
        </If>
    );
}

/** 一行一个，点了去那一页：图标、名字和里面有什么。 */
export function Entries(props: { tiles: readonly AppTile[]; go: (page: string) => void }) {
    return (
        <Bubble tone="plain" class="p-0" filled>
            <Each of={props.tiles} key={({ page }) => page}>
                {(tile, index) => (
                    <Press
                        inset
                        accessibilityLabel={[tile().title, tile().note].filter(Boolean).join('，')}
                        onPress={() => props.go(tile().page)}
                        class={`min-h-[64px] flex-row items-center gap-[14px] px-4 py-2 active:bg-muted ${HOVER} ${
                            index() > 0 ? 'border-t border-border' : ''
                        }`}
                    >
                        <If when={inkNamed(tile().icon)}>
                            {(name) => <InkIcon name={name()} size={28} />}
                        </If>
                        <View class="min-w-0 flex-1">
                            <Text class="text-[15px] leading-[22px] font-semibold text-foreground">
                                {tile().title}
                            </Text>
                            <If when={tile().note}>
                                {(note) => (
                                    <Text
                                        class="text-[13px] leading-[19px] text-secondary-foreground"
                                        style={{ numberOfLines: 1 }}
                                    >
                                        {note()}
                                    </Text>
                                )}
                            </If>
                        </View>
                        <Icon name="chevron" size={16} class="tint-secondary-foreground" />
                    </Press>
                )}
            </Each>
        </Bubble>
    );
}

/** 只给人看的，念的写在整格上。 */
function Quiet(props: { class?: string; children?: JSX.Element }) {
    return (
        <View accessibilityElementsHidden class={props.class}>
            {props.children}
        </View>
    );
}

/** 平常的一格：小字写它管什么，下面是现在怎么样。 */
function Tile(props: { tile: AppTile }) {
    const spoken = () => {
        const { title, big, lines, note, marks = [] } = props.tile;
        const days = marks.flatMap(({ label, on }) => (on ? [label] : [])).join('、');
        return [title, big, ...lines, days, note].filter(Boolean).join('，');
    };
    return (
        <View
            accessible
            accessibilityLabel={spoken()}
            class="min-w-[140px] flex-1 basis-0"
            // 七个小方格、一天的刻度要宽一些才排得下
            style={{ flexGrow: props.tile.marks || props.tile.hours ? 1.4 : 1 }}
        >
            <Bubble tone="plain" class="min-h-[108px] flex-1 px-[14px] pt-3 pb-[14px]">
                <Text class="text-[13px] leading-[19px] text-secondary-foreground">
                    {props.tile.title}
                </Text>
                <If when={props.tile.big}>
                    {(big) => (
                        <Text
                            class="text-[30px] leading-[36px] font-bold text-foreground"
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
                        <Text class="text-[15px] leading-[22px] font-semibold text-foreground">
                            {line()}
                        </Text>
                    )}
                </Each>
                <If when={props.tile.marks}>{(marks) => <Days marks={marks()} />}</If>
                <If when={props.tile.hours}>{(hours) => <Hours hours={hours()} />}</If>
                <If when={props.tile.note}>
                    {(note) => (
                        <Text
                            class="text-[13px] leading-[19px] text-secondary-foreground"
                            style={{ fontVariant: ['tabular-nums'] }}
                        >
                            {note()}
                        </Text>
                    )}
                </If>
            </Bubble>
        </View>
    );
}

const percent = (part: number): `${number}%` => `${part * 100}%`;
/** 一段再短也画这么宽，看得见。 */
const SPAN_LEAST = 0.05;

/** 一天画成一条：哪一段里会到点，涂上颜色；每次到点一条短线。 */
function Hours(props: { hours: NonNullable<AppTile['hours']> }) {
    return (
        <Quiet class="mt-2 mb-1">
            <View class="h-[17px] overflow-hidden rounded-[6px] border-[1.5px] border-input bg-muted">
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
function Days(props: { marks: NonNullable<AppTile['marks']> }) {
    return (
        <Quiet class="mt-2 mb-1 flex-row flex-wrap gap-[3px]">
            <Each of={props.marks} key={({ label }) => label}>
                {(mark) => (
                    <View
                        class={`h-6 w-6 items-center justify-center rounded-[7px] ${
                            mark().on ? 'border-[1.5px] border-mine-line bg-mine' : ''
                        }`}
                    >
                        <Text
                            class={`text-[12px] leading-[18px] ${
                                mark().on
                                    ? 'font-bold text-mine-foreground'
                                    : 'text-secondary-foreground'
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

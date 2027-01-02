/**
 * 照 Bot 给的声明画一串内容：每种块画成什么、点了怎么办都在这里定，页面和对话里的卡片用的是同一套。Bot 新加一页
 * 或者一个功能时，App 不用更新；只有出了新的种类才要，见约定的 {@link AppBlock}。
 */
import { computed, type JSX, Text, untracked, View } from 'nsh';
import type { AppBlock } from '../../../src/host/app/contract';
import { Bubble } from '../ui/bubble';
import { Stripes } from '../ui/stripes';
import { type BlockHost, deskOf } from './desk';
import { Choose } from './choose';
import { Edits } from './edits';
import { Failure } from './failure';
import { FiguresButton } from './figures';
import { Headed, isHeaded } from './headed';
import { isWhole, longLists, Pick } from './pick';
import { Meters } from './meters';
import type { PartProps, Place } from './place';
import { Rows } from './rows';
import { Buttons, Form, Outward, Takeover } from './steps';
import { Code, Drawing, Files, Head, Prose, Said, Stamp, Words } from './things';
import { Tiles } from './tiles';

export type { BlockHost } from './desk';

/** 主模型的菜单由首页画在她的名字旁边，见 `pages/model-menu.tsx`。 */
type Drawn = Exclude<AppBlock['kind'], 'models'>;
const PARTS: {
    readonly [Kind in Drawn]: (props: PartProps<Kind>) => JSX.Element;
} = {
    head: Head,
    cell: Cell,
    tiles: Tiles,
    rows: (props) => <Rows block={props.block} at={props.at} below={props.below} draw={Stack} />,
    text: Words,
    markdown: Prose,
    say: Said,
    code: Code,
    files: Files,
    choose: (props) => (
        <Choose block={props.block} at={props.at} below={props.below} draw={Stack} />
    ),
    picture: Drawing,
    link: Outward,
    takeover: Takeover,
    buttons: Buttons,
    pick: Pick,
    form: Form,
    edits: Edits,
    meters: Meters,
};
const isKnown = ({ kind }: AppBlock) => Object.hasOwn(PARTS, kind);
/** 要画的：认识的，也不是只给旧的 App 看的。 */
const isShown = (block: AppBlock) => isKnown(block) && !(block.kind === 'text' && block.old);
/** 铺到格子边上的，自己带着线。 */
const isFlush = ({ kind }: AppBlock) => kind === 'rows';

/** 两块之间、格子四边各留多少。 */
const [GAP, ASK_GAP, INSET] = [16, 8, 14];

/** 一页的内容。`host` 要一直是同一个，填到一半的内容跟着它走。 */
export function Blocks(props: { blocks: () => readonly AppBlock[]; host: BlockHost }) {
    const desk = deskOf(untracked(() => props.host));
    const alone = computed(() => longLists(props.blocks()) === 1);
    return (
        <View class="gap-4">
            <Stack blocks={props.blocks} at={{ desk, where: 'page', depth: 0, path: '', alone }} />
            <Outdated blocks={props.blocks} />
        </View>
    );
}

/** 有不认识的种类时提醒一句，写在整串的最下面；在格子里时四边留空。 */
export function Outdated(props: { blocks: () => readonly AppBlock[]; inside?: boolean }) {
    return (
        <If when={isOutdated(props.blocks())}>
            <Text
                class={`text-center text-[12px] leading-[18px] text-muted-foreground ${props.inside ? 'px-[14px] pb-3' : ''}`}
            >
                更新 App 才能看到全部内容
            </Text>
        </If>
    );
}

function isOutdated(blocks: readonly AppBlock[]): boolean {
    return blocks.some(
        (block) =>
            !isKnown(block) ||
            (block.kind === 'cell' && isOutdated(block.blocks)) ||
            (block.kind === 'choose' && block.choices.some((one) => isOutdated(one.blocks))),
    );
}

/** 从上到下画一串。`capped`：上面贴着一条标题。 */
export function Stack(props: {
    blocks: () => readonly AppBlock[];
    at: Place;
    capped?: () => boolean;
}) {
    const { at } = props;
    const shown = computed(() => named(props.blocks().filter(isShown), at.path));
    /** 在格子里，四边要留空。 */
    const inside = at.depth > 0 && !at.flat;
    const gap = at.where === 'ask' ? ASK_GAP : GAP;
    return (
        <View>
            <Each of={shown()} key={({ path }) => path}>
                {(one, index) => {
                    const block = computed(() => one().block);
                    const capped = () => props.capped?.() ?? false;
                    const above = () => {
                        if (index() > 0) return gap;
                        return !inside || isFlush(block()) ? 0 : 12;
                    };
                    const below = () =>
                        inside && index() === shown().length - 1 && !isFlush(block()) ? INSET : 0;
                    const place = { ...at, path: one().path };
                    return (
                        <View
                            style={{
                                marginTop: above(),
                                marginBottom: below(),
                                marginHorizontal: inside && !isFlush(block()) ? INSET : 0,
                            }}
                        >
                            <Part block={block} at={place} below={() => index() > 0 || capped()} />
                            <If when={!isWhole(block(), place)}>
                                <Failure desk={at.desk} block={place.path} class="pt-[6px]" />
                            </If>
                        </View>
                    );
                }}
            </Each>
        </View>
    );
}

/** 名字里带着种类，所以一行从头到尾都是同一种。 */
function Part(props: PartProps<AppBlock['kind']>) {
    const { kind } = untracked(props.block);
    const Draw = PARTS[kind as Drawn] as unknown as (
        props: PartProps<AppBlock['kind']>,
    ) => JSX.Element;
    return <Draw block={props.block} at={props.at} below={props.below} />;
}

/**
 * 给每一块起一个不随内容更新变的名字：推送来了新的一串，还是原来那一块的就接着用原来的部件，正在打的字不会断。
 */
function named(blocks: readonly AppBlock[], path: string) {
    const seen = new Map<string, number>();
    return blocks.map((block) => {
        const name = `${path}/${block.kind} ${subjectOf(block)}`;
        const count = seen.get(name) ?? 0;
        seen.set(name, count + 1);
        return { block, path: count === 0 ? name : `${name} ${count}` };
    });
}

/** 说的是哪件事；认不出来的只按第几个算。 */
function subjectOf(block: AppBlock): string {
    if (block.kind === 'pick' || block.kind === 'form') return block.act;
    if (block.kind === 'buttons') return block.buttons[0]?.label ?? '';
    return block.kind === 'cell' ? (block.title ?? '') : '';
}

/**
 * 一格。有图标的，标题写在里面的标题栏上，见 `headed.tsx`；别的写在格子上面。套在格子里的、和在一行下面展开着的，标题写成
 * 小字，后一种也不再套框。
 */
function Cell(props: PartProps<'cell'>) {
    if (props.at.unfolded) {
        return (
            <View class="gap-1">
                <If when={props.block().title}>
                    {(title) => (
                        <Text class="text-[12px] leading-[18px] text-secondary-foreground">
                            {title()}
                        </Text>
                    )}
                </If>
                <Stack blocks={() => props.block().blocks} at={{ ...props.at, flat: true }} />
            </View>
        );
    }
    const nested = props.at.depth > 0;
    const title = () => props.block().title;
    const at = { ...props.at, depth: props.at.depth + 1 };
    const heading = () => (
        <If when={title() !== undefined || props.block().stamp}>
            <View
                class={`flex-row items-center justify-between gap-2 ${nested ? 'px-[14px] pt-[10px]' : 'min-h-[32px] px-[6px]'}`}
            >
                <Text
                    role="header"
                    class={`shrink font-bold text-foreground ${nested ? 'text-[13px] leading-[19px]' : 'text-[15px] leading-[22px]'}`}
                >
                    {title() ?? ''}
                </Text>
                <If when={props.block().figures}>
                    {(figures) => <FiguresButton items={figures()} size="large" />}
                </If>
                <If when={props.block().stamp}>{(stamp) => <Stamp stamp={stamp()} class="" />}</If>
            </View>
        </If>
    );
    const inside = (capped: boolean) => (
        <>
            <Stack blocks={() => props.block().blocks} at={at} capped={() => capped} />
            <If when={props.block().busy}>
                <Stripes />
            </If>
        </>
    );
    if (nested) {
        return (
            <View class="overflow-hidden rounded-[12px] border-[1.5px] border-input bg-card">
                {heading()}
                {inside(title() !== undefined)}
            </View>
        );
    }
    return (
        <If
            when={isHeaded(props.block())}
            else={
                <View>
                    {heading()}
                    <Bubble tone="plain" class="p-0" filled>
                        {inside(false)}
                    </Bubble>
                </View>
            }
        >
            <Headed block={props.block()} desk={props.at.desk}>
                {inside(false)}
            </Headed>
        </If>
    );
}

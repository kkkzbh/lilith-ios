/**
 * 照 Bot 给的声明画一串内容：每种块画成什么、点了怎么办都在这里定，页面和对话里的卡片用的是同一套。Bot 新加一页
 * 或者一个功能时，App 不用更新；只有出了新的种类才要，见约定的 {@link AppBlock}。
 */
import { computed, type JSX, Text, untracked, View } from 'nsh';
import type { AppBlock } from '../../../src/host/app/contract';
import { INK_DRAWINGS, type InkIconName } from '../../../src/host/web/client/src/ink-icons';
import { Brand } from '../ui/brand';
import { Cap } from '../ui/cap';
import { FocusLines } from '../ui/focus-lines';
import { InkIcon } from '../ui/ink-icon';
import { Slant } from '../ui/slant';
import { Stripes } from '../ui/stripes';
import { type BlockHost, deskOf } from './desk';
import { Failure } from './failure';
import { isWhole, longLists, Pick } from './pick';
import { type PartProps, type Place, roundedIn } from './place';
import { Rows } from './rows';
import { Buttons, Form, Inward, Outward } from './steps';
import { Code, Drawing, Files, Head, Prose, Said, Stamp, Words } from './things';
import { Tiles } from './tiles';

export type { BlockHost } from './desk';

const PARTS: {
    readonly [Kind in AppBlock['kind']]: (props: PartProps<Kind>) => JSX.Element;
} = {
    head: Head,
    cell: Cell,
    tiles: Tiles,
    rows: (props) => (
        <Rows
            block={props.block}
            at={props.at}
            below={props.below}
            under={props.under}
            draw={Stack}
        />
    ),
    text: Words,
    markdown: Prose,
    say: Said,
    code: Code,
    files: Files,
    picture: Drawing,
    link: Outward,
    web: Inward,
    buttons: Buttons,
    pick: Pick,
    form: Form,
};
const isKnown = ({ kind }: AppBlock) => Object.hasOwn(PARTS, kind);
/** 铺到格子边上的，自己带着线。 */
const isFlush = ({ kind }: AppBlock) => kind === 'rows' || kind === 'tiles';

/** 上边能照着上一块斜下来的。 */
const joins = ({ kind }: AppBlock) => kind === 'tiles' || kind === 'cell';
const isLead = (block: AppBlock | undefined) => block?.kind === 'cell' && block.lead === true;
/** 画在格子右上角的按钮。 */
const isAside = (block: AppBlock) => block.kind === 'buttons' && block.aside === true;

/** 两块之间、格子四边各留多少；主角那一格里挨得近。 */
const [GAP, ASK_GAP, INSET] = [12, 8, 14];
const LEAD = { gap: 2, inset: 16 } as const;
/** 主角那一格的下边斜多少，至少多高，右边给图标留多宽。 */
const [SLOPE, LEAD_LEAST, LEAD_SIDE] = [20, 146, 116];

/**
 * 一页的内容。`host` 要一直是同一个，填到一半的内容跟着它走；`under` 是上面紧挨着的一格下边斜了多少，第一块接着它。
 */
export function Blocks(props: {
    blocks: () => readonly AppBlock[];
    host: BlockHost;
    under?: number;
}) {
    const desk = deskOf(untracked(() => props.host));
    const alone = computed(() => longLists(props.blocks()) === 1);
    return (
        <View class="gap-3">
            <Stack
                blocks={props.blocks}
                at={{ desk, where: 'page', depth: 0, path: '', alone }}
                under={() => props.under ?? 0}
            />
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
        (block) => !isKnown(block) || (block.kind === 'cell' && isOutdated(block.blocks)),
    );
}

/** 从上到下画一串。`capped`：上面贴着一条标题；`under`：上面那一格的下边斜了多少。 */
export function Stack(props: {
    blocks: () => readonly AppBlock[];
    at: Place;
    capped?: () => boolean;
    under?: () => number;
}) {
    const { at } = props;
    const shown = computed(() =>
        named(props.blocks().filter(isKnown), at.path).filter(({ block }) => !isAside(block)),
    );
    /** 在格子里，四边要留空。 */
    const inside = at.depth > 0 && !at.flat;
    const inset = at.lead ? LEAD.inset : INSET;
    const gap = at.lead ? LEAD.gap : at.where === 'ask' ? ASK_GAP : GAP;
    return (
        <View>
            <Each of={shown()} key={({ path }) => path}>
                {(one, index) => {
                    const block = computed(() => one().block);
                    const capped = () => props.capped?.() ?? false;
                    const under = () => {
                        if (!joins(block())) return 0;
                        if (index() === 0) return props.under?.() ?? 0;
                        return isLead(shown()[index() - 1]?.block) ? SLOPE : 0;
                    };
                    const above = () => {
                        if (index() > 0) return gap - under();
                        return (!inside || isFlush(block()) ? 0 : 10) - under();
                    };
                    const below = () =>
                        inside && index() === shown().length - 1 && !isFlush(block()) ? inset : 0;
                    const place = { ...at, path: one().path };
                    return (
                        <View
                            style={{
                                marginTop: above(),
                                marginBottom: below(),
                                marginHorizontal: inside && !isFlush(block()) ? inset : 0,
                            }}
                        >
                            <Part
                                block={block}
                                at={place}
                                below={() => index() > 0 || capped()}
                                under={under}
                            />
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
    const Draw = PARTS[kind] as (props: PartProps<AppBlock['kind']>) => JSX.Element;
    return <Draw block={props.block} at={props.at} below={props.below} under={props.under} />;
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

/** 一格，标题写在旁白框里；在一行下面展开着时不再套格子，标题写成小字。 */
function Cell(props: PartProps<'cell'>) {
    if (props.at.unfolded) {
        return (
            <View class="gap-1">
                <If when={props.block().title}>
                    {(title) => (
                        <Text class="text-[12px] leading-[18px] text-muted-foreground">
                            {title()}
                        </Text>
                    )}
                </If>
                <Stack blocks={() => props.block().blocks} at={{ ...props.at, flat: true }} />
            </View>
        );
    }
    const nested = props.at.depth > 0;
    const lead = () => props.block().lead === true;
    const slanted = () => lead() || props.under() > 0;
    const title = () => props.block().title;
    const asides = computed(() =>
        named(props.block().blocks.filter(isKnown), props.at.path).filter(({ block }) =>
            isAside(block),
        ),
    );
    const at = { ...props.at, depth: props.at.depth + 1 };
    return (
        <View
            class={
                slanted()
                    ? 'p-[2px]'
                    : `bg-card ${nested ? 'border-[1.5px] border-input' : 'border-2 border-line'} ${roundedIn(at)}`
            }
            style={{
                minHeight: lead() ? LEAD_LEAST : 0,
                // 斜出去的那一段不放东西，里面本来就留着的空也算
                paddingTop: slanted() ? Math.max(2, props.under() - 6) : undefined,
                paddingBottom: lead() ? SLOPE : undefined,
            }}
        >
            <If when={slanted()}>
                <Slant slopes={{ top: props.under(), bottom: lead() ? SLOPE : 0 }} />
            </If>
            <If when={lead()}>
                <FocusLines spread={0.85} at={(width) => [width - 70, 78] as const} cut={SLOPE} />
                <Figure block={props.block()} />
            </If>
            <If when={title() || props.block().stamp || asides().length > 0}>
                <View class="flex-row items-start justify-between">
                    <View class="shrink">
                        <If when={title()}>{(words) => <Cap quiet={nested}>{words()}</Cap>}</If>
                    </View>
                    <If when={props.block().stamp}>
                        {(stamp) => <Stamp stamp={stamp()} class="mt-[9px] mr-3 ml-1" />}
                    </If>
                    <Each of={asides()} key={({ path }) => path}>
                        {(aside) => (
                            <Aside
                                block={() => aside().block}
                                at={{ ...at, path: aside().path }}
                                over={lead()}
                            />
                        )}
                    </Each>
                </View>
            </If>
            <View style={{ marginRight: lead() ? LEAD_SIDE : 0 }}>
                {/* 主角那一格从头到尾都是主角 */}
                <Stack
                    blocks={() => props.block().blocks}
                    at={untracked(lead) ? { ...at, lead: true } : at}
                    capped={() => title() !== undefined}
                />
            </View>
            <If when={props.block().busy}>
                <Stripes />
            </If>
        </View>
    );
}

/** 右上角的按钮，没做成的原因写在它下面。`over` 时浮在内容上面，不占一行。 */
function Aside(props: { block: () => AppBlock; at: Place; over: boolean }) {
    const buttons = () => props.block() as Extract<AppBlock, { readonly kind: 'buttons' }>;
    return (
        <View
            class={`max-w-[70%] items-end gap-1 ${props.over ? 'absolute top-2 right-2' : 'mt-2 mr-2 mb-2 ml-3'}`}
        >
            <Buttons block={buttons} at={props.at} below={() => false} under={() => 0} />
            <Failure desk={props.at.desk} block={props.at.path} class="text-right" />
        </View>
    );
}

/** 画在主角那一格右边的标志，集中线都指向它。 */
function Figure(props: { block: Extract<AppBlock, { readonly kind: 'cell' }> }) {
    const icon = () => {
        const { icon: name = '' } = props.block;
        return name in INK_DRAWINGS ? (name as InkIconName) : null;
    };
    return (
        <View class="absolute top-14 right-12" style={{ pointerEvents: 'none' }}>
            <If
                when={props.block.mark}
                else={<If when={icon()}>{(name) => <InkIcon name={name()} size={44} />}</If>}
            >
                {(mark) => <Brand mark={mark()} size={44} />}
            </If>
        </View>
    );
}

/**
 * 对话里的卡片。功能的面板是东西，一张方的格子，点了在原处换成下一页，对话里不多出消息；任务要对方做的事是她说的
 * 话，用她的气泡，给几个选项让对方挑也是；她做的网页直接显示。内容怎么画见 `blocks/blocks.tsx`。
 */
import {
    computed,
    createMotion,
    effect,
    type Signal,
    signal,
    Text,
    untracked,
    View,
    type ViewRef,
} from 'nsh';
import type { AppBlock, AppCard, AppItem } from '../../../src/host/app/contract';
import { Outdated, Stack } from '../blocks/blocks';
import { type BlockHost, type Desk, deskOf } from '../blocks/desk';
import { Failure } from '../blocks/failure';
import { act } from '../bot/chat';
import { botNow } from '../bot/clock';
import { openHtml, openInline, openScreen } from '../routes';
import { Bubble, FRAME } from '../ui/bubble';
import { IconButton } from '../ui/button';
import { Cap } from '../ui/cap';
import { Icon } from '../ui/icon';
import { FADE } from '../ui/motion';
import { Press } from '../ui/press';
import { Stripes } from '../ui/stripes';
import { FromQQ } from './from-qq';
import { HtmlCard } from './html-card';
import { turned } from './turns';
import { Written } from './written';

/** 一张卡片翻到了哪里、填了什么。列表的行会换成别的消息，所以按消息编号存在外面。 */
interface CardState {
    readonly desk: Desk;
    /** 打开着的分组，从外到里。换到别的页时留着，返回后还停在那里。 */
    readonly entered: Signal<readonly string[]>;
    /** 换过几次页。 */
    readonly turns: Signal<number>;
    /** 正看着的是哪一页，由画着它的那一行告诉。 */
    seen: () => PanelPage;
}
const states = new Map<string, CardState>();
const BLANK: PanelPage = { title: '', blocks: [], path: [] };

function stateOf(id: string): CardState {
    const known = states.get(id);
    if (known) return known;
    const entered = signal<readonly string[]>([]);
    const turns = signal(0);
    const host: BlockHost = {
        act: async (what, values) => {
            const { next } = await act(what, values);
            turns.update((count) => count + 1);
            if (next) openInline(next, null);
            return true;
        },
        open: (title, inside) => {
            const { blocks, path } = state.seen();
            // 太长的列表不是面板里的一组，另开一页
            if (groupIn(blocks, title) !== inside) {
                return openInline({ title, blocks: inside }, null);
            }
            state.desk.clear();
            // 从正看着的这一层往里走，不接在留着的、现在没有的分组后面
            entered.set([...path, title]);
            turns.update((count) => count + 1);
        },
        go: (page) => openScreen(page),
    };
    const state: CardState = { desk: deskOf(host), entered, turns, seen: () => BLANK };
    states.set(id, state);
    return state;
}

/** 面板现在显示的一页：最外面的，或者打开着的分组。 */
interface PanelPage {
    readonly title: string;
    readonly blocks: readonly AppBlock[];
    /** 打开着的分组里现在还有的，从外到里。 */
    readonly path: readonly string[];
}

function pageOf({ title, blocks }: AppCard, entered: readonly string[]): PanelPage {
    let page: PanelPage = { title, blocks, path: [] };
    for (const label of entered) {
        const inside = groupIn(page.blocks, label);
        if (!inside) break;
        page = { title: label, blocks: inside, path: [...page.path, label] };
    }
    return page;
}

/** 名叫 `label` 的按钮里带的内容。 */
function groupIn(blocks: readonly AppBlock[], label: string): readonly AppBlock[] | null {
    for (const block of blocks) {
        if (block.kind === 'cell') {
            const inside = groupIn(block.blocks, label);
            if (inside) return inside;
        }
        if (block.kind !== 'buttons') continue;
        const button = block.buttons.find((one) => one.label === label && one.open);
        if (button) return button.open!;
    }
    return null;
}

/** 卡片所在的那一行。 */
type RowOf = () => ViewRef | undefined;

export function Card(props: { item: () => AppItem; row: RowOf }) {
    // 换成另一张卡片时整个重来，填着的和翻到哪里都按编号另外存着
    return (
        <Each of={[props.item().id]}>
            {(id) => <Shown id={untracked(id)} item={props.item} row={props.row} />}
        </Each>
    );
}

function Shown(props: { id: string; item: () => AppItem; row: RowOf }) {
    const card = computed<AppCard>((before) => props.item().card ?? before!);
    // 是哪一种不会变；跟着内容读的话，每次换新都要整张重画
    const { html, kind } = untracked(card);
    if (html) return <Page card={card} />;
    if (kind === 'ask') return <Ask id={props.id} card={card} row={props.row} />;
    return <Panel id={props.id} card={card} row={props.row} />;
}

/** 换页以后淡入，并且让整张露出来。 */
function useTurns(id: string, turns: () => number, view: () => ViewRef | undefined, line: RowOf) {
    const motion = createMotion();
    let before = untracked(turns);
    effect(() => {
        const now = turns();
        if (now === before) return;
        before = now;
        const [shown, row] = [view(), line()];
        untracked(() => {
            void motion.play(FADE);
            if (shown && row) turned({ id, card: shown, row });
        });
    });
    return motion;
}

/** 从面板上面的返回键回去，和按钮一样只能一次做一件。 */
const BACK = '返回';

function Panel(props: { id: string; card: () => AppCard; row: RowOf }) {
    let view: ViewRef | undefined;
    const state = stateOf(untracked(() => props.id));
    const { desk, entered, turns } = state;
    const page = computed(() => pageOf(props.card(), entered()));
    state.seen = page;
    desk.page = () => JSON.stringify([props.card().title, props.card().back, page().path]);
    const motion = useTurns(props.id, turns, () => view, props.row);
    const back = () => {
        const { path } = page();
        if (path.length > 0) {
            desk.clear();
            entered.set(path.slice(0, -1));
            turns.update((count) => count + 1);
        } else {
            void desk.run(BACK, BACK, props.card().back!, () => []);
        }
    };
    return (
        <View
            ref={(one: ViewRef) => (view = one)}
            testID="panel"
            // 里面有铺到边的：左上角的名字、最下面走着的条纹
            class="overflow-hidden border-line bg-card"
            style={FRAME}
        >
            <View class="min-h-[34px] flex-row items-center gap-[6px] pr-3">
                <If when={props.card().from ?? page().title}>
                    {(from) => (
                        <View class="max-w-[60%] self-start">
                            <Cap>{from()}</Cap>
                        </View>
                    )}
                </If>
                <If when={page().path.length > 0 || props.card().back}>
                    <IconButton icon="back" label="返回" disabled={desk.busy()} onPress={back} />
                </If>
                <If when={props.card().from && page().title}>
                    {(title) => (
                        <Text
                            role="header"
                            class="shrink text-[14px] leading-[20px] font-bold text-card-foreground"
                            style={{ numberOfLines: 1 }}
                        >
                            {title()}
                        </Text>
                    )}
                </If>
            </View>
            <View style={motion.style}>
                <Stack
                    blocks={() => page().blocks}
                    at={{ desk, where: 'panel', depth: 1, path: '' }}
                    capped={() => true}
                />
                <Failure desk={desk} block={BACK} class="px-[14px] pb-3" />
                <Outdated blocks={() => page().blocks} inside />
            </View>
            <If when={desk.slow()}>
                <Stripes />
            </If>
        </View>
    );
}

/** 剩余时间多久算一次（毫秒）。 */
const TICK_MS = 15_000;

function Ask(props: { id: string; card: () => AppCard; row: RowOf }) {
    let view: ViewRef | undefined;
    const { desk, turns } = stateOf(untracked(() => props.id));
    useTurns(props.id, turns, () => view, props.row);
    const ticks = signal(0);
    // 刚连上时，Bot 那里是几点晚一点才知道
    const now = computed(() => (ticks(), botNow()));
    const waiting = () => props.card().until !== undefined;
    effect(() => {
        if (!waiting()) return;
        const timer = setInterval(() => ticks.update((times) => times + 1), TICK_MS);
        return () => clearInterval(timer);
    });
    const minutes = () => Math.ceil(((props.card().until ?? 0) - now()) / 60_000);
    const pending = () => waiting() && minutes() > 0;
    /** 回应过或者过期了，只留问的是什么。 */
    const blocks = () =>
        pending()
            ? props.card().blocks
            : props
                  .card()
                  .blocks.filter(({ kind }) => kind === 'text' || kind === 'files')
                  .map((block) =>
                      block.kind === 'text' ? { ...block, tone: 'muted' as const } : block,
                  );
    return (
        <View ref={(one: ViewRef) => (view = one)} testID="ask">
            <Bubble tone="theirs" class="gap-2 pt-[11.5px] pr-[13px] pb-[12px] pl-[14.5px]">
                <View class="flex-row items-baseline justify-between gap-[10px]">
                    <Text
                        role="header"
                        class="shrink text-[15px] leading-[23px] font-semibold text-theirs-foreground"
                    >
                        {props.card().title}
                    </Text>
                    <If when={pending()}>
                        <Text class="text-[12px] leading-[18px] text-primary-strong">
                            {`等待回应 · 还剩 ${minutes()} 分钟`}
                        </Text>
                    </If>
                </View>
                <Stack blocks={blocks} at={{ desk, where: 'ask', depth: 0, path: '' }} />
                <If when={pending()} else={<Result card={props.card} />}>
                    <Outdated blocks={blocks} />
                </If>
            </Bubble>
        </View>
    );
}

function Result(props: { card: () => AppCard }) {
    return (
        <Text class="text-[14px] leading-[21px] font-semibold text-theirs-foreground">
            {props.card().result ?? '已过期'}
        </Text>
    );
}

/** 选项卡片：问题是她说的一句，选项是对方能说的话。 */
export function Choice(props: { item: () => AppItem }) {
    return (
        <Each of={[props.item().id]}>
            {(id) => <Options id={untracked(id)} item={props.item} />}
        </Each>
    );
}

function Options(props: { id: string; item: () => AppItem }) {
    const { desk } = stateOf(untracked(() => props.id));
    const blocks = computed<readonly AppBlock[]>((before) => {
        const { choice } = props.item();
        return choice ? [choice] : before!;
    });
    return (
        <View class="items-start gap-[6px]">
            {/* 角标比选项高一层，选项很宽时不会盖住它 */}
            <View class="z-10 max-w-full">
                <Bubble tone="theirs">
                    <Written
                        id={props.id}
                        text={props.item().text}
                        class="text-[15px] leading-[23px] text-theirs-foreground"
                    />
                </Bubble>
                <FromQQ item={props.item} />
            </View>
            <View class="self-stretch">
                <Stack blocks={blocks} at={{ desk, where: 'ask', depth: 0, path: '' }} />
            </View>
        </View>
    );
}

/** 她做的一张网页，点了放大。 */
function Page(props: { card: () => AppCard }) {
    return (
        <Press
            disabled={!props.card().html}
            onPress={() => openHtml(props.card().title, props.card().html!)}
            class="group items-start overflow-hidden border-line bg-card active:bg-muted"
            style={FRAME}
        >
            <Cap>{props.card().title}</Cap>
            <If when={props.card().html}>
                {(path) => (
                    <>
                        <HtmlCard path={path()} />
                        <View class="flex-row items-center gap-1 px-[14px] py-[10px]">
                            <Text class="text-[13px] leading-[20px] font-medium text-secondary-foreground group-hover:text-foreground">
                                放大看
                            </Text>
                            <Icon name="chevron" size={14} class="tint-secondary-foreground" />
                        </View>
                    </>
                )}
            </If>
        </Press>
    );
}

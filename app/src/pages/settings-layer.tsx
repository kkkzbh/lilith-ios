/**
 * 设置：先挑一类，再看里面的。窗口宽时占满整个窗口，左边是几类，右边是挑中的那一类和从它里面打开的几页；窄时几类排成
 * 一页，点了推进去。两种都从点的那个图标处圆着展开，关掉时收回去。
 *
 * 分类由 Bot 给，只有“通用”是 App 自己的：它管的是这台设备。
 */
import {
    batch,
    cleanup,
    computed,
    createMotion,
    effect,
    type JSX,
    platform,
    reduceMotion,
    safeArea,
    signal,
    Text,
    untracked,
    View,
    windowSize,
} from 'nsh';
import { NavPage } from 'nsh/base';
import type { AppButton, AppRefresh, AppTile } from '../../../src/host/app/contract';
import { Entries } from '../blocks/tiles';
import type { BlockHost } from '../blocks/blocks';
import { pageAt } from '../bot/screens';
import {
    closeSettings,
    GENERAL,
    goBack,
    type Origin,
    type ScreenRoute,
    SETTINGS,
    settingsOpen,
    settingsPages,
    split,
    turnTo,
    veiled,
} from '../routes';
import { IconButton } from '../ui/button';
import { onceDrawn } from '../ui/drawn';
import { TOP_ROW, TopRow } from '../ui/top-row';
import { InkIcon } from '../ui/ink-icon';
import { inkNamed } from '../ui/ink-icons';
import { PUSH, RISE, UNVEIL, UNVEIL_MS, VEIL, VEIL_MS } from '../ui/motion';
import { Press } from '../ui/press';
import { Bar, followFocus, Steps, UPRIGHT } from './frame';
import { General } from './general-page';
import { Missed } from './missed';
import { Refresh } from './refresh';
import { Column, NONE, opened } from './screen-page';
import type { Sheet } from './sheet';

const TITLE = '设置';
/** 标题上面再留多少，左边“设置”那一行有多高；电脑上它和窗口按钮排在一行。 */
const [TOP, HEAD] = platform.desktop ? [0, TOP_ROW] : [34, 52];
/** 右边一页的标题那一行有多高。 */
const TITLE_ROW = 52;
/** 电脑上右边的几页都在窗口按钮那一条下面，滚动和滑进滑出也不越过它。网页没有窗口按钮，不用让。 */
const BELOW = platform.desktop && platform.os !== 'web' ? 34 : 0;
const OWN: AppTile = {
    title: '通用',
    page: GENERAL,
    icon: 'computers',
    lines: [],
    note: '主题、亮暗、字号',
};

/** 全部几类，自己的排第一；还没读到时只有自己的。 */
function categories(): readonly AppTile[] {
    const given = pageAt(SETTINGS)
        .blocks()
        .flatMap((block) => (block.kind === 'tiles' ? block.tiles : []));
    return [OWN, ...given];
}

/** 设置的第一页：窄时是几类，宽时几类在左边，这里就是“通用”。 */
export function settingsSheet(route: ScreenRoute): Sheet {
    const { page, host } = opened(route);
    return {
        title: () => (split() ? OWN.title : TITLE),
        steps: () => NONE,
        host,
        body: (
            <View class="flex-1">
                <If
                    when={split()}
                    else={
                        <Column>
                            <Missed problem={page.problem()} onRetry={() => page.retry()} />
                            <Entries tiles={categories()} go={host.go} />
                        </Column>
                    }
                >
                    <General />
                </If>
            </View>
        ),
    };
}

/** “通用”自己的一页，窄的时候从几类里点开。 */
export function generalSheet(host: BlockHost): Sheet {
    return {
        title: () => OWN.title,
        steps: () => NONE,
        host,
        body: (
            <View class="flex-1">
                <General />
            </View>
        ),
    };
}

/** 正圆着展开，里面的不用再各自浮上来。 */
const unveiling = signal(false);

/** 从一点圆着展开、收回去。摆好以后不再裁，滚动时不用多画一张中间图。 */
function Unveil(props: {
    origin: Origin | undefined;
    open: boolean;
    still: boolean;
    onVeiled: () => void;
    children: JSX.Element;
}) {
    const moves = () => props.origin !== undefined && !reduceMotion();
    /** 只剩一点，盖住整个窗口，还是不用裁了。 */
    const shape = signal<'point' | 'circle' | 'whole'>(
        untracked(() => (moves() && !props.still ? 'point' : 'whole')),
    );
    untracked(() => unveiling.set(shape() !== 'whole'));
    cleanup(() => unveiling.set(false));
    /** 从现在的样子走过去，走完再做 `then`；时间从真的动起来算起。 */
    const move = (to: 'point' | 'circle', then: () => void, ms: number) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const cancel = onceDrawn(() => {
            shape.set(to);
            timer = setTimeout(then, ms);
        });
        return () => {
            cancel();
            clearTimeout(timer);
        };
    };
    effect(() => {
        const { open } = props;
        return untracked(() => {
            if (open) {
                if (shape() === 'whole') return;
                return move(
                    'circle',
                    () =>
                        batch(() => {
                            shape.set('whole');
                            unveiling.set(false);
                        }),
                    UNVEIL_MS + 60,
                );
            }
            if (!moves()) return props.onVeiled();
            // 先摆上盖得住整个窗口的圆，下一帧才有东西可以缩
            shape.set('circle');
            return move('point', props.onVeiled, VEIL_MS);
        });
    });
    const clip = () => {
        const { origin } = props;
        if (!origin || shape() === 'whole') return undefined;
        const { width, height } = windowSize();
        const [x, y] = [width - origin.right, origin.top];
        const radius =
            shape() === 'point'
                ? 0
                : Math.ceil(Math.hypot(Math.max(x, width - x), Math.max(y, height - y)));
        const sides = [y - radius, width - x - radius, height - y - radius, x - radius];
        return `inset(${sides.map((side) => `${side}px`).join(' ')} round ${radius}px)`;
    };
    return (
        <View
            class={`flex-1 ${shape() === 'whole' ? '' : props.open ? UNVEIL : VEIL}`}
            style={{ clipPath: clip(), pointerEvents: props.open ? 'auto' : 'none' }}
        >
            {props.children}
        </View>
    );
}

const originOf = () => {
    const first = settingsPages()[0];
    return first?.page === 'screen' ? first.origin : undefined;
};

/** 盖住整个窗口的那一层，`children` 是里面的几页；窗口宽时几类在左边，几页在右边。 */
export function SettingsLayer(props: { still: boolean; children: JSX.Element }) {
    const { origin, still } = untracked(() => ({ origin: originOf(), still: props.still }));
    const page = pageAt(SETTINGS);
    page.open();
    effect(() => {
        if (settingsOpen()) return untracked(() => page.watch());
    });
    const lead = followFocus(() => settingsOpen() && settingsPages().length === 1);
    /** 挑中的是第几类；从别处打开、不属于哪一类的，留在上次那一类。 */
    let last = 0;
    const at = computed(() => {
        const second = settingsPages()[1];
        const address = second?.page === 'screen' ? second.address : GENERAL;
        const found = categories().findIndex((one) => one.page === address);
        last = found < 0 ? last : found;
        return last;
    });
    return (
        <View
            testID="settings"
            class="absolute inset-0 z-40"
            // 收回去的路上就点得到底下的，再点一次图标能折返
            style={{ pointerEvents: 'box-none' }}
        >
            <Unveil origin={origin} open={settingsOpen()} still={still} onVeiled={veiled}>
                <View accessibilityLabel={TITLE} class="flex-1 flex-row bg-background">
                    <If when={split()}>
                        <View
                            testID="categories"
                            class="w-[220px] bg-panel px-[14px]"
                            style={{ paddingTop: TOP }}
                        >
                            <TopRow height={HEAD} inside="-ml-1">
                                <IconButton
                                    ref={lead}
                                    icon="back"
                                    label="返回"
                                    onPress={closeSettings}
                                />
                                <Text
                                    role="header"
                                    class="text-[18px] leading-[26px] font-bold text-foreground"
                                >
                                    {TITLE}
                                </Text>
                            </TopRow>
                            <View role="tablist" accessibilityLabel="分类" class="mt-2">
                                <View
                                    class="absolute top-0 right-0 left-0 h-[46px] rounded-[14px] bg-card transition-transform duration-[340ms] ease-[cubic-bezier(0.22,0.85,0.2,1)]"
                                    style={{ transform: [{ translateY: at() * 46 }] }}
                                />
                                <Each of={categories()} key={({ page: address }) => address}>
                                    {(tile, index) => (
                                        <Press
                                            inset
                                            role="tab"
                                            accessibilityLabel={tile().title}
                                            accessibilityState={{ selected: index() === at() }}
                                            onPress={() => turnTo(tile().page)}
                                            class="h-[46px] flex-row items-center gap-3 rounded-[14px] px-3 transition-transform duration-150 active:scale-[0.96]"
                                        >
                                            <If when={inkNamed(tile().icon)}>
                                                {(name) => <InkIcon name={name()} size={24} />}
                                            </If>
                                            <Text class="text-[14px] leading-[21px] font-semibold text-foreground">
                                                {tile().title}
                                            </Text>
                                        </Press>
                                    )}
                                </Each>
                            </View>
                        </View>
                    </If>
                    <View class="flex-1" style={{ paddingTop: split() ? BELOW : 0 }}>
                        <View class="flex-1 overflow-hidden">{props.children}</View>
                        <If when={split() && BELOW > 0}>
                            <View
                                testID="settings-top"
                                class="absolute top-0 right-0 left-0"
                                style={{ height: BELOW }}
                                desktop={{ windowDrag: true }}
                            />
                        </If>
                    </View>
                </View>
            </Unveil>
        </View>
    );
}

/** 宽窗口里右边的一页。头一页是挑中的那一类，返回就是关掉设置。 */
export function SettingsFrame(props: {
    title: string;
    steps: readonly AppButton[];
    refresh?: AppRefresh;
    host: BlockHost;
    first: boolean;
    top: boolean;
    still: boolean;
    children: JSX.Element;
}) {
    const lead = followFocus(() => props.top && !props.first);
    const rise = createMotion(
        untracked(() => (props.first && !props.still && !unveiling() ? { enter: RISE } : {})),
    );
    return (
        <NavPage
            headerVisible={false}
            animation={props.first || props.still ? 'none' : PUSH}
            ios={UPRIGHT}
            popOnBack={!props.first}
            onBackPress={() => props.first && closeSettings()}
        >
            <View class="flex-1 bg-background" style={{ paddingTop: TOP }}>
                <View desktop={{ windowDrag: true }}>
                    <TopRow
                        height={TITLE_ROW}
                        class="w-full max-w-[712px] self-center"
                        inside="px-4"
                    >
                        <If when={!props.first}>
                            <IconButton ref={lead} icon="back" label="返回" onPress={goBack} />
                        </If>
                        <Text
                            role="header"
                            class={`line-clamp-1 min-w-0 flex-1 text-[18px] leading-[26px] font-bold text-foreground ${props.first ? 'pl-[6px]' : ''}`}
                        >
                            {props.title}
                        </Text>
                        <Steps steps={props.steps} host={props.host} />
                        <If when={props.refresh}>
                            {(refresh) => <Refresh refresh={refresh()} host={props.host} />}
                        </If>
                    </TopRow>
                </View>
                <View class="flex-1" style={rise.style}>
                    {props.children}
                </View>
            </View>
        </NavPage>
    );
}

/** 从左边缘往右划出多宽就关掉，能划的一条有多宽。 */
const [SWIPED, EDGE] = [56, 18];

/** 窄窗口里设置的第一页，返回就是关掉设置。 */
export function SettingsPage(props: { top: boolean; children: JSX.Element }) {
    return (
        <NavPage
            headerVisible={false}
            headerBackTitle={TITLE}
            animation="none"
            ios={UPRIGHT}
            popOnBack={false}
            onBackPress={closeSettings}
        >
            <View class="flex-1 bg-panel">
                <Bar
                    title={TITLE}
                    onBack={closeSettings}
                    class="bg-panel"
                    back={followFocus(() => props.top)}
                />
                {props.children}
                <If when={platform.os === 'ios'}>
                    <Edge />
                </If>
            </View>
        </NavPage>
    );
}

/** 系统的返回手势只在有上一页时才有，设置的头一页自己接。 */
function Edge() {
    let from = 0;
    return (
        <View
            accessibilityElementsHidden
            class="absolute bottom-0 left-0"
            style={{ top: safeArea().top + TOP_ROW, width: EDGE }}
            onStartShouldSetResponder={() => true}
            onResponderGrant={({ pageX }) => {
                from = pageX;
                return true;
            }}
            onResponderMove={({ pageX }) => {
                if (pageX - from > SWIPED && untracked(settingsOpen)) closeSettings();
            }}
        />
    );
}

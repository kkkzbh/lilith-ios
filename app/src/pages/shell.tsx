/**
 * 对话和它以外的页面怎么摆。窗口窄时一页盖着一页推进去，返回手势和动作都是系统的；宽时照网页摆成两栏：对话一直在左边，
 * 其余的在右边一栏里推入和返回，平时收着。放大的图片和网页、文件、接管窗口总是盖住整个窗口。
 *
 * 开着哪些页只有 `routes.ts` 那一份，两种摆法都照它画。每一页的内容在这里建好，换摆法时挪过去，不重来。
 */
import { pageAt } from '../bot/screens';
import {
    cleanup,
    computed,
    effect,
    type JSX,
    signal,
    untracked,
    View,
    type ViewRef,
    windowSize,
} from 'nsh';
import { createNavStack, NavPage, NavStack } from 'nsh/base';
import { agent } from '../bot/chat';
import { DOCK_FACE, DOCK_MIDDLE, glanceAt } from '../chat/dock';
import {
    arrange,
    CHAT,
    closePages,
    isSide,
    openPages,
    type Route,
    settingsOpen,
    settingsPages,
    type SideRoute,
    sidePages,
    GENERAL,
    isSettings,
    SETTINGS,
    split,
    topPage,
    unfolded,
} from '../routes';
import { out as onDesktop } from '../figure/desktop';
import { room } from '../place';
import { mood } from '../portrait/live';
import { headroom } from '../ui/top-row';
import { Face } from '../ui/portrait';
import { countTouch } from '../ui/touched';
import { addressSheet } from './address-page';
import { ChatPage } from './chat-page';
import { FilePage } from './file-page';
import { Frame, UPRIGHT } from './frame';
import { homeSheet } from './home-page';
import { HtmlPage } from './html-page';
import { PhotoPage } from './photo-page';
import { ScanPage } from './scan-page';
import { hostOf } from './host';
import { followPresence } from './presence';
import { inlineSheet, screenSheet } from './screen-page';
import {
    generalSheet,
    SettingsFrame,
    SettingsLayer,
    SettingsPage,
    settingsSheet,
} from './settings-layer';
import type { Sheet } from './sheet';
import {
    flying,
    followSide,
    keepWidth,
    out,
    resetWidth,
    resize,
    roomForSide,
    seat,
    sideWidth,
} from './side';
import { Ring, SIZE } from './head';
import { TakeoverPage } from './takeover-page';

/** 窗口这么宽就摆得下两栏，和网页一样。手机横过来也有这么宽，但是没有这么高，仍按一栏。 */
const [WIDE, TALL] = [768, 480];
/** 右边一栏的左边缘，能拖的一条有多宽；方向键一次调多宽。 */
const [GRIP, NUDGE] = [9, 24];
/** 两栏之间的线。 */
const LINE = 1;

function sheetOf(route: SideRoute): Sheet {
    if (route.page === 'inline') return inlineSheet(route);
    if (route.page === 'address') return addressSheet(route);
    if (route.address === SETTINGS) return settingsSheet(route);
    if (route.address === GENERAL) return generalSheet(hostOf(route));
    return route.home ? homeSheet(route) : screenSheet(route);
}

export function Shell() {
    const wide = () => {
        const { width, height } = room();
        return width >= WIDE && height >= TALL;
    };
    arrange(untracked(wide));
    const sheets = new Map<SideRoute, Sheet>();
    const whole = createNavStack<Route>([CHAT]);
    const side = createNavStack<SideRoute>([]);
    /** 设置里开着的几页，宽时排在右边。 */
    const inner = createNavStack<Route>([]);
    /** 正在换摆法。 */
    const still = signal(false);
    effect(() => {
        const two = wide();
        return untracked(() => {
            still.set(two !== split());
            if (!still()) return;
            const timer = setTimeout(() => {
                arrange(two);
                still.set(false);
            });
            return () => clearTimeout(timer);
        });
    });
    // 内容都建好了才轮到这里
    effect(() => {
        const [two, sides, all] = [split(), sidePages(), openPages()];
        const settings = settingsPages();
        untracked(() => {
            whole.setRoutes(
                all.filter((route) => (two ? !isSide(route) : !settings.includes(route))),
            );
            side.setRoutes(two ? [...sides] : []);
            inner.setRoutes([...inSettings()]);
        });
    });
    /** 设置那一层里摆着的几页。宽时设置自己那一页就是“通用”，换到别的几类时不压在它上面。 */
    const inSettings = () => {
        const all = settingsPages();
        return split() && all.length > 1 ? all.slice(1) : all;
    };
    /** 对方用系统的返回退掉的，这里也关掉。 */
    const follow = (mine: (route: Route) => boolean) => (event: { routes: readonly Route[] }) =>
        closePages(...openPages().filter((route) => mine(route) && !event.routes.includes(route)));
    const page = (route: SideRoute, first: () => boolean) => {
        const { title, back, steps, tools, refresh, retreat, bare, host, body } =
            sheets.get(route)!;
        if (isSettings(route)) {
            return <SettingsPage top={topPage() === route}>{body}</SettingsPage>;
        }
        return (
            <Frame
                title={title()}
                back={back?.()}
                steps={steps()}
                tools={tools?.()}
                refresh={refresh?.()}
                retreat={retreat?.()}
                bare={bare}
                host={host}
                first={first()}
                top={topPage() === route}
                still={still()}
                covered={settingsOpen() && !settingsPages().includes(route)}
                grown={route.page === 'screen' && route.from?.card === true}
            >
                {body}
            </Frame>
        );
    };
    const settingsPage = (route: SideRoute, first: () => boolean) => {
        const { title, steps, refresh, host, body } = sheets.get(route)!;
        return (
            <SettingsFrame
                title={title()}
                steps={steps()}
                refresh={refresh?.()}
                host={host}
                first={first()}
                top={topPage() === route}
                still={still()}
            >
                {body}
            </SettingsFrame>
        );
    };
    /** 盖在对话上面的一页，窄时每一页都是。 */
    const over = (route: Exclude<Route, { page: 'chat' }>) => {
        if (route.page === 'file') return <FilePage file={route.file} />;
        if (route.page === 'html') return <HtmlPage title={route.title} html={route.html} />;
        if (route.page === 'takeover') {
            return <TakeoverPage ask={route.ask} done={route.done} host={route.host} />;
        }
        if (route.page === 'photo') return <PhotoPage files={route.files} index={route.index} />;
        if (route.page === 'scan') return <ScanPage route={route} />;
        return page(route, () => false);
    };
    const layer = () => (
        <SettingsLayer still={still()}>
            <NavStack
                state={inner}
                style={{ flex: 1 }}
                onChange={follow((one) => inSettings().includes(one))}
            >
                {(one, index) => {
                    if (one.page === 'chat') return null;
                    return split() && isSide(one)
                        ? settingsPage(one, () => index() === 0)
                        : over(one);
                }}
            </NavStack>
        </SettingsLayer>
    );
    return (
        <View class="flex-1" onTouchStart={countTouch}>
            <Each of={[...sidePages(), ...settingsPages().filter(isSide)]}>
                {(item) => {
                    const route = untracked(item);
                    sheets.set(route, sheetOf(route));
                    cleanup(() => sheets.delete(route));
                    return null;
                }}
            </Each>
            <View class="flex-1" accessibilityElementsHidden={!split() && settingsOpen()}>
                <NavStack
                    state={whole}
                    style={{ flex: 1 }}
                    onChange={follow((route) =>
                        split() ? !isSide(route) : !settingsPages().includes(route),
                    )}
                >
                    {(route) => {
                        if (route.page !== 'chat') return over(route);
                        return (
                            <Front settings={layer()}>
                                <NavStack
                                    state={side}
                                    style={{ flex: 1 }}
                                    onChange={follow((one) =>
                                        sidePages().includes(one as SideRoute),
                                    )}
                                >
                                    {(one, index) => page(one, () => index() === 0)}
                                </NavStack>
                            </Front>
                        );
                    }}
                </NavStack>
            </View>
            <If when={!split() && settingsPages().length > 0}>{layer()}</If>
        </View>
    );
}

/** 对话，两栏时右边的一栏，和盖住它们的设置；`children` 是那一栏里的页面。 */
function Front(props: { settings: JSX.Element; children: JSX.Element }) {
    let talk: ViewRef | undefined;
    followPresence();
    effect(() => {
        const home = agent()?.home;
        if (!home) return;
        // 设置占满窗口时，几类排在左边，和它一起露出来
        const soon = split() ? [home, SETTINGS] : [home];
        untracked(() => soon.forEach((address) => void pageAt(address).prepare()));
    });
    followSide((motion) => talk?.animateLayout(motion));
    return (
        <NavPage headerVisible={false} headerBackTitle="对话" ios={UPRIGHT}>
            <View
                class="flex-1 overflow-hidden bg-background"
                // 她看着对方碰的、鼠标指着的地方
                onTouchStartCapture={({ pageX, pageY }) => glanceAt(pageX, pageY)}
                onTouchMoveCapture={({ pageX, pageY }) => glanceAt(pageX, pageY)}
                onMouseMove={({ pagePosition: { x, y } }) => glanceAt(x, y)}
            >
                {/* 设置盖着的时候，读屏不读到底下 */}
                <View
                    ref={talk}
                    accessibilityElementsHidden={settingsOpen()}
                    class="absolute top-0 bottom-0 left-0"
                    style={{ right: roomForSide() }}
                >
                    <ChatPage />
                </View>
                <If when={split() && sidePages().length > 0}>
                    <Side>{props.children}</Side>
                </If>
                {/* 一直摆着，不飞时看不见：起飞才建的话，图要等一下才解出来，会先空一帧 */}
                <If when={split() && !onDesktop()}>
                    <Flight />
                </If>
                <If when={split() && settingsPages().length > 0}>{props.settings}</If>
            </View>
        </NavPage>
    );
}

/** 右边的一栏，从右边滑进来，内容跟着淡入。 */
function Side(props: { children: JSX.Element }) {
    const inside = out.interpolate({ inputRange: [0.1, 0.6], outputRange: [0, 1] });
    const slide = () =>
        out.interpolate({ inputRange: [0, 1], outputRange: [sideWidth() + LINE, 0] });
    return (
        <View
            accessibilityLabel={agent()?.name}
            accessibilityElementsHidden={settingsOpen()}
            class="absolute top-0 right-0 bottom-0 z-20 bg-panel"
            style={{
                width: sideWidth(),
                translate: [slide(), 0],
                pointerEvents: unfolded() ? 'auto' : 'none',
            }}
        >
            <View class="absolute top-0 bottom-0 bg-border" style={{ left: -LINE, width: LINE }} />
            <View class="flex-1" style={{ opacity: inside }}>
                {props.children}
            </View>
            <Grip />
        </View>
    );
}

/** 拖着改宽度的左边缘，点两下回到原来的宽度。 */
function Grip() {
    const drag = ({ pageX }: { pageX: number }) => resize(windowSize().width - pageX);
    const nudge = (by: number) => {
        resize(sideWidth() + by);
        keepWidth();
    };
    return (
        <View
            testID="grip"
            accessibilityLabel="调整宽度"
            accessibilityValue={{ now: sideWidth() }}
            focusable
            hitSlop={{ top: 0, bottom: 0, left: 8, right: 4 }}
            class="group absolute top-0 bottom-0 cursor-col-resize items-center"
            style={{ left: -(GRIP + LINE) / 2, width: GRIP }}
            onStartShouldSetResponder={() => true}
            onResponderGrant={() => true}
            onResponderMove={drag}
            onResponderRelease={keepWidth}
            onResponderTerminate={keepWidth}
            onPress={({ clickCount }) => {
                if (clickCount !== 2) return;
                resetWidth();
                keepWidth();
            }}
            onKeyDown={({ key }) => {
                if (key === 'ArrowLeft') nudge(NUDGE);
                if (key === 'ArrowRight') nudge(-NUDGE);
            }}
        >
            <View
                class="flex-1 bg-primary opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100"
                style={{ width: LINE }}
            />
        </View>
    );
}

/** 正在飞的头像：从对话顶上的大小和位置，到首页上的。 */
function Flight() {
    const from = computed(() => ({
        x: windowSize().width / 2,
        y: DOCK_MIDDLE + headroom(),
    }));
    const along = (start: number, end: typeof seat.x) => end.sub(start).mul(out).add(start);
    return (
        <View
            accessibilityElementsHidden
            class="absolute z-30"
            style={{
                top: -SIZE / 2,
                left: -SIZE / 2,
                width: SIZE,
                height: SIZE,
                opacity: flying() ? 1 : 0,
                translate: [along(from().x, seat.x), along(from().y, seat.y)],
                scale: out.interpolate({ inputRange: [0, 1], outputRange: [DOCK_FACE / SIZE, 1] }),
                pointerEvents: 'none',
            }}
        >
            <Ring />
            <Face size={SIZE} faded={mood() === 'offline'} dressed />
        </View>
    );
}

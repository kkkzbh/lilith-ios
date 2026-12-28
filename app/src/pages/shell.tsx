/**
 * 对话和它以外的页面怎么摆。窗口窄时一页盖着一页推进去，返回手势和动作都是系统的；宽时照网页摆成两栏：对话一直在左边，
 * 其余的在右边一栏里推入和返回，平时收着。放大的图片和网页、文件、接管窗口总是盖住整个窗口。
 *
 * 开着哪些页只有 `routes.ts` 那一份，两种摆法都照它画。每一页的内容在这里建好，换摆法时挪过去，不重来。
 */
import {
    cleanup,
    effect,
    type JSX,
    safeArea,
    signal,
    untracked,
    View,
    type ViewRef,
    windowSize,
} from 'nsh';
import { createNavStack, NavPage, NavStack } from 'nsh/base';
import { agent } from '../bot/chat';
import { out as onDesktop } from '../figure/desktop';
import { DOCK_FACE, DOCK_MIDDLE, glanceAt } from '../chat/dock';
import {
    arrange,
    CHAT,
    closePages,
    isSide,
    openPages,
    type Route,
    type SideRoute,
    sidePages,
    split,
    topPage,
    unfolded,
} from '../routes';
import { room } from '../place';
import { mood } from '../portrait/live';
import { Face } from '../ui/portrait';
import { addressSheet } from './address-page';
import { ChatPage } from './chat-page';
import { FilePage } from './file-page';
import { Frame, UPRIGHT } from './frame';
import { homeSheet } from './home-page';
import { HtmlPage } from './html-page';
import { PhotoPage } from './photo-page';
import { ScanPage } from './scan-page';
import { inlineSheet, screenSheet } from './screen-page';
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
import { Ring, SIZE } from './splash';
import { TakeoverPage } from './takeover-page';

/** 窗口这么宽就摆得下两栏，和网页一样。手机横过来也有这么宽，但是没有这么高，仍按一栏。 */
const [WIDE, TALL] = [768, 480];
/** 右边一栏的左边缘，能拖的一条有多宽；方向键一次调多宽。 */
const [GRIP, NUDGE] = [9, 24];
/** 两栏之间的线。 */
const LINE = 2;

function sheetOf(route: SideRoute): Sheet {
    if (route.page === 'inline') return inlineSheet(route);
    if (route.page === 'address') return addressSheet(route);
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
        untracked(() => {
            whole.setRoutes(two ? all.filter((route) => !isSide(route)) : [...all]);
            side.setRoutes(two ? [...sides] : []);
        });
    });
    /** 对方用系统的返回退掉的，这里也关掉。 */
    const follow = (mine: (route: Route) => boolean) => (event: { routes: readonly Route[] }) =>
        closePages(...openPages().filter((route) => mine(route) && !event.routes.includes(route)));
    const page = (route: SideRoute, first: () => boolean) => {
        const { title, back, steps, tool, host, body } = sheets.get(route)!;
        return (
            <Frame
                title={title()}
                back={back?.()}
                steps={steps()}
                tool={tool}
                host={host}
                first={first()}
                top={topPage() === route}
                still={still()}
            >
                {body}
            </Frame>
        );
    };
    return (
        <View class="flex-1">
            <Each of={sidePages()}>
                {(item) => {
                    const route = untracked(item);
                    sheets.set(route, sheetOf(route));
                    cleanup(() => sheets.delete(route));
                    return null;
                }}
            </Each>
            <NavStack
                state={whole}
                style={{ flex: 1 }}
                onChange={follow((route) => !isSide(route) || !split())}
            >
                {(route) => {
                    if (route.page === 'file') return <FilePage file={route.file} />;
                    if (route.page === 'html') {
                        return <HtmlPage title={route.title} html={route.html} />;
                    }
                    if (route.page === 'takeover') {
                        return <TakeoverPage done={route.done} host={route.host} />;
                    }
                    if (route.page === 'photo') {
                        return <PhotoPage files={route.files} index={route.index} />;
                    }
                    if (route.page === 'scan') return <ScanPage route={route} />;
                    if (route.page !== 'chat') return page(route, () => false);
                    return (
                        <Front>
                            <NavStack
                                state={side}
                                style={{ flex: 1 }}
                                onChange={follow((one) => isSide(one) && split())}
                            >
                                {(one, index) => page(one, () => index() === 0)}
                            </NavStack>
                        </Front>
                    );
                }}
            </NavStack>
        </View>
    );
}

/** 对话，和两栏时右边的一栏；`children` 是那一栏里的页面。 */
function Front(props: { children: JSX.Element }) {
    let talk: ViewRef | undefined;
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
                <View
                    ref={talk}
                    class="absolute top-0 bottom-0 left-0"
                    style={{ right: roomForSide() }}
                >
                    <ChatPage />
                </View>
                <If when={split() && sidePages().length > 0}>
                    <Side>{props.children}</Side>
                </If>
                <If when={flying()}>
                    <Flight />
                </If>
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
            class="absolute top-0 right-0 bottom-0 z-20 bg-panel"
            style={{
                width: sideWidth(),
                translate: [slide(), 0],
                pointerEvents: unfolded() ? 'auto' : 'none',
            }}
        >
            <View class="absolute top-0 bottom-0 bg-line" style={{ left: -LINE, width: LINE }} />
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
    const from = untracked(() => ({
        x: windowSize().width / 2,
        y: DOCK_MIDDLE + safeArea().top,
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
                translate: [along(from.x, seat.x), along(from.y, seat.y)],
                scale: out.interpolate({ inputRange: [0, 1], outputRange: [DOCK_FACE / SIZE, 1] }),
                pointerEvents: 'none',
            }}
        >
            <Ring />
            <If when={!onDesktop()}>
                <Face size={SIZE} faded={mood() === 'offline'} />
            </If>
        </View>
    );
}

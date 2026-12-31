/**
 * App 里有哪些页面，怎么打开。开着哪些、谁在谁上面只记在这里；窗口宽时分成两栏、窄时一页盖着一页，都照它画，见
 * `pages/shell.tsx`。
 */
import { batch, computed, signal } from 'nsh';
import type { AppFile, AppScreen } from '../../src/host/app/contract';
import type { BlockHost, From } from './blocks/desk';

/** 设置占满窗口，从点的那个图标处圆着展开、收回去；位置离窗口右边和上边算起，窗口变宽变窄时不变。 */
export interface Origin {
    readonly right: number;
    readonly top: number;
}

/** Bot 给的一页：首页、任务、定时、活动、记忆、设置。 */
export interface ScreenRoute {
    readonly page: 'screen';
    /** 约定里给的地址。 */
    readonly address: string;
    /** 点头像打开的那一页，会动的她在那里也有一个。 */
    readonly home: boolean;
    /** 从哪张卡、哪一行打开的。 */
    readonly from?: From;
    /** 从哪里展开；只有设置有。 */
    readonly origin?: Origin;
}

/** 就地打开的内容：要填的几项，或者还要对方决定的一页。做成了就关掉。 */
export interface InlineRoute {
    readonly page: 'inline';
    readonly screen: AppScreen;
    /** 从哪一页打开的，那一页的内容会跟着换；从对话里打开的为 null。 */
    readonly from: string | null;
}

/** 改 Bot 的地址。连不上时也要打得开，所以由 App 自己画。 */
export interface AddressRoute {
    readonly page: 'address';
}

/** 宽窗口里排在右边一栏的。 */
export type SideRoute = ScreenRoute | InlineRoute | AddressRoute;

/** 接管 Bot 的浏览器。 */
export interface TakeoverRoute {
    readonly page: 'takeover';
    /** 哪个请求，见 `AppBlock` 的 `takeover`。 */
    readonly ask: string;
    /** 操作完了要做的事，交给谁做。 */
    readonly done: string;
    readonly host: BlockHost;
}

/** 手机上扫一张二维码，扫到的字交给 `found`。 */
export interface ScanRoute {
    readonly page: 'scan';
    readonly found: (text: string) => void;
}

/** 总是盖住整个窗口的。 */
export type FullRoute =
    /** 一个文件。 */
    | { readonly page: 'file'; readonly file: AppFile }
    /** 放大看她做的一张网页，`html` 是内容的地址。 */
    | { readonly page: 'html'; readonly title: string; readonly html: string }
    | TakeoverRoute
    | ScanRoute
    /** 放大看一条里的图片，先看第几张。 */
    | { readonly page: 'photo'; readonly files: readonly AppFile[]; readonly index: number };

export interface ChatRoute {
    readonly page: 'chat';
}
export type Route = ChatRoute | SideRoute | FullRoute;

export const CHAT: ChatRoute = { page: 'chat' };
export const isSide = (route: Route): route is SideRoute =>
    route.page === 'screen' || route.page === 'inline' || route.page === 'address';

/** 开着的，从下到上，最下面总是对话。 */
const opened = signal<readonly Route[]>([CHAT]);
/** 右边一栏已经收起，还在滑出去的那几页。 */
const leaving = signal<readonly SideRoute[]>([]);
/** 设置已经关掉，还在收回去的那几页。 */
const veiling = signal<readonly Route[]>([]);
const twoColumns = signal(false);

export const openPages = (): readonly Route[] => opened();
export const topPage = (): Route => opened().at(-1)!;
/** 分成两栏：对话一直在左边，{@link SideRoute} 在右边一栏里。 */
export const split = (): boolean => twoColumns();
/** 设置的第一页，和只管这台设备的那一页；别的都由 Bot 给。 */
export const [SETTINGS, GENERAL] = ['settings', 'settings/general'];
export const isSettings = (route: Route): boolean =>
    route.page === 'screen' && route.address === SETTINGS;

/**
 * 设置和从它里面打开的几页另占满整个窗口，盖在别的上面：它圆着展开、收回去的路上，四周露着底下那一页，而手机的系统
 * 把推进来的一页底下的收走了，露不出来。两栏时图片这些仍盖在设置上面，不算在里面；一栏时排在设置后面的都在里面。
 *
 * @returns `side` 是右边一栏的，`layer` 是设置的，头一页总是设置自己。
 */
function sorted(routes: readonly Route[]): {
    readonly side: readonly SideRoute[];
    readonly layer: readonly Route[];
} {
    const at = routes.findIndex(isSettings);
    if (at < 0) return { side: routes.filter(isSide), layer: [] };
    const above = routes.slice(at);
    return {
        side: routes.slice(0, at).filter(isSide),
        layer: split() ? above.filter(isSide) : above,
    };
}
/** 右边那一栏是展开的。 */
export const unfolded = computed(() => split() && sorted(opened()).side.length > 0);
/** 右边那一栏里要画的几页，收起的路上还在。 */
export const sidePages = computed<readonly SideRoute[]>(() => {
    const { side } = sorted(opened());
    return side.length > 0 || !split() ? side : leaving();
});
/** 设置占满了窗口；收回去的路上已经不算。 */
export const settingsOpen = computed(() => sorted(opened()).layer.length > 0);
/** 占满窗口的设置里要画的几页，收回去的路上还在。 */
export const settingsPages = computed<readonly Route[]>(() => {
    const { layer } = sorted(opened());
    return layer.length > 0 ? layer : veiling();
});

/** 对话露在外面：两栏时只有盖住整个窗口的才盖得住它。 */
export const chatShown = computed(
    () =>
        !settingsOpen() &&
        opened().every((route) => route.page === 'chat' || (split() && isSide(route))),
);
/** 换成一栏或者两栏，开着的都不变。 */
export function arrange(two: boolean): void {
    batch(() => {
        twoColumns.set(two);
        leaving.set([]);
        veiling.set([]);
    });
}

/** 右边一栏滑出去了，那几页不用再留。 */
export const slidOut = (): void => leaving.set([]);
/** 设置收回去了，那几页不用再留。 */
export const veiled = (): void => veiling.set([]);

function show(next: readonly Route[]): void {
    batch(() => {
        const [before, after] = [sorted(opened()), sorted(next)];
        if (split() && before.side.length > 0) {
            leaving.set(after.side.length > 0 ? [] : before.side);
        }
        if (before.layer.length > 0) veiling.set(after.layer.length > 0 ? [] : before.layer);
        opened.set(next);
    });
}

function push(route: Route): void {
    show([...opened(), route]);
}

/** 关掉这几页，盖在上面的留着。 */
export function closePages(...gone: readonly Route[]): void {
    const rest = opened().filter((route) => route.page === 'chat' || !gone.includes(route));
    if (rest.length < opened().length) show(rest);
}

/** 退一页。 */
export const goBack = (): void => closePages(topPage());

/** 关掉设置，连同从它里面打开的几页。 */
export function closeSettings(): void {
    const stack = opened();
    const at = stack.findIndex(isSettings);
    if (at >= 0) closePages(...stack.slice(at));
}

/** 设置里退一步，已经在头一页上就关掉设置。 */
export function backInSettings(): void {
    // 头一页是设置自己；两栏时它上面是挑中的那一类，两页算一页
    if (settingsPages().length > (split() ? 2 : 1)) goBack();
    else closeSettings();
}

/** 占满窗口的设置里换到另一类。 */
export function turnTo(address: string): void {
    const stack = opened();
    const at = stack.findIndex(isSettings);
    if (at < 0) return;
    const kept = stack
        .slice(at + 1)
        .find((one) => one.page === 'screen' && one.address === address);
    show([...stack.slice(0, at + 1), kept ?? { page: 'screen', address, home: false }]);
}

/** 收起右边一栏。 */
export const fold = (): void => closePages(...opened().filter(isSide));

/** 让对话露出来：两栏时它一直在，只关掉盖住整个窗口的。 */
export function backToChat(): void {
    closePages(...opened().filter((route) => !split() || !isSide(route)));
}

/** 要看最新的那几句的次数；每多一次，对话就回到底部。 */
export const latestWanted = signal(0);

/** 点了通知：回到对话，停在刚说的那几句。 */
export function seeLatest(): void {
    backToChat();
    latestWanted.update((times) => times + 1);
}

/** 从头开始，只剩对话。 */
export function startOver(): void {
    batch(() => {
        opened.set([CHAT]);
        leaving.set([]);
        veiling.set([]);
    });
}

/**
 * 打开 Bot 给的一页。
 *
 * @param address - 约定里给的地址。
 * @param home - 是不是首页。
 * @param more - 从哪张卡、哪一行打开的；设置从哪里展开。
 */
export function openScreen(
    address: string,
    home = false,
    more: Pick<ScreenRoute, 'from' | 'origin'> = {},
): void {
    const same = (route: Route) => route.page === 'screen' && route.address === address;
    // 推入一页的工夫里又点了一下
    if (same(topPage())) return;
    // 正滑出去的就是它，原样滑回来
    const back = [...leaving(), ...veiling()].find(same);
    push(back ?? { page: 'screen', address, home, ...more });
}

/**
 * 对话上面换成 Bot 给的这几页，已经开着的留着不重来。
 *
 * @param addresses - 约定里给的地址，从下到上；空的只剩对话。
 * @param home - 首页的地址。
 */
export function visit(addresses: readonly string[], home: string): void {
    const pages = addresses.map(
        (address) =>
            opened().find((route) => route.page === 'screen' && route.address === address) ??
            ({ page: 'screen', address, home: address === home } as const),
    );
    show([CHAT, ...new Set(pages)]);
}

/** 打开改地址的一页。 */
export function openAddress(): void {
    if (!opened().some(({ page }) => page === 'address')) push({ page: 'address' });
}

/**
 * 就地打开一串内容。
 *
 * @param screen - 标题和内容。
 * @param from - 从哪一页打开的；从对话里打开的为 null。
 */
export function openInline(screen: AppScreen, from: string | null): void {
    push({ page: 'inline', screen, from });
}

/** 打开一个文件。 */
export function openFile(file: AppFile): void {
    push({ page: 'file', file });
}

/** 放大看她做的一张网页。 */
export function openHtml(title: string, html: string): void {
    push({ page: 'html', title, html });
}

/** 打开接管窗口，`ask`、`done` 和 `host` 见 {@link TakeoverRoute}。 */
export function openTakeover(ask: string, done: string, host: BlockHost): void {
    push({ page: 'takeover', ask, done, host });
}

/** 放大看图片，先看第 `index` 张。 */
export function openPhotos(files: readonly AppFile[], index: number): void {
    push({ page: 'photo', files, index });
}

/** 扫一张二维码，扫到以后那一页自己关掉。只有手机上有相机可用。 */
export function openScanner(found: (text: string) => void): void {
    push({ page: 'scan', found });
}

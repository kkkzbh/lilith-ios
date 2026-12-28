/**
 * App 里有哪些页面，怎么打开。开着哪些、谁在谁上面只记在这里；窗口宽时分成两栏、窄时一页盖着一页，都照它画，见
 * `pages/shell.tsx`。
 */
import { batch, computed, signal } from 'nsh';
import type { AppFile, AppScreen } from '../../src/host/app/contract';
import type { BlockHost } from './blocks/desk';

/** Bot 给的一页：首页、任务、定时、活动、记忆、设置。 */
export interface ScreenRoute {
    readonly page: 'screen';
    /** 约定里给的地址。 */
    readonly address: string;
    /** 点头像打开的那一页，会动的她在那里也有一个。 */
    readonly home: boolean;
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
const twoColumns = signal(false);

export const openPages = (): readonly Route[] => opened();
export const topPage = (): Route => opened().at(-1)!;
/** 分成两栏：对话一直在左边，{@link SideRoute} 在右边一栏里。 */
export const split = (): boolean => twoColumns();
/** 对话露在外面：两栏时只有盖住整个窗口的才盖得住它。 */
export const chatShown = computed(() =>
    opened().every((route) => route.page === 'chat' || (split() && isSide(route))),
);
/** 右边那一栏是展开的。 */
export const unfolded = computed(() => split() && opened().some(isSide));
/** 右边那一栏里要画的几页，收起的路上还在。 */
export const sidePages = computed<readonly SideRoute[]>(() => {
    const sides = opened().filter(isSide);
    return sides.length > 0 || !split() ? sides : leaving();
});

/** 换成一栏或者两栏，开着的都不变。 */
export function arrange(two: boolean): void {
    batch(() => {
        twoColumns.set(two);
        leaving.set([]);
    });
}

/** 右边一栏滑出去了，那几页不用再留。 */
export const slidOut = (): void => leaving.set([]);

function show(next: readonly Route[]): void {
    batch(() => {
        if (unfolded()) leaving.set(next.some(isSide) ? [] : opened().filter(isSide));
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
    });
}

/**
 * 打开 Bot 给的一页。
 *
 * @param address - 约定里给的地址。
 * @param home - 是不是首页。
 */
export function openScreen(address: string, home = false): void {
    const same = (route: Route) => route.page === 'screen' && route.address === address;
    // 推入一页的工夫里又点了一下
    if (same(topPage())) return;
    // 正滑出去的就是它，原样滑回来
    push(leaving().find(same) ?? { page: 'screen', address, home });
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

/** 打开接管窗口，`done` 和 `host` 见 {@link TakeoverRoute}。 */
export function openTakeover(done: string, host: BlockHost): void {
    push({ page: 'takeover', done, host });
}

/** 放大看图片，先看第 `index` 张。 */
export function openPhotos(files: readonly AppFile[], index: number): void {
    push({ page: 'photo', files, index });
}

/** 扫一张二维码，扫到以后那一页自己关掉。只有手机上有相机可用。 */
export function openScanner(found: (text: string) => void): void {
    push({ page: 'scan', found });
}

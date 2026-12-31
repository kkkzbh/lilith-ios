/**
 * 对话以外的页面，内容由 Bot 给，见约定的 {@link AppScreen}。这次打开 App 之后看过的都留着，再打开时先显示，同时
 * 读新的；正看着的那一页变了就重新读，被盖住或者 App 在后台时先记着。
 */
import { signal, untracked } from 'nsh';
import type { AppBlock, AppScreen } from '../../../src/host/app/contract';
import { closePages, openPages } from '../routes';
import { connected, onChanged } from './chat';
import { type Bot, BotError, reasonOf } from './client';

/** 最多留着这么多页；都还开着时可以更多。 */
const KEPT = 40;
/** 提前读好的，这么久以内打开不用再读（毫秒）。 */
const FRESH_MS = 10_000;
/** 更早的没读到，隔多久再读（毫秒）。 */
const AGAIN_MS = 3_000;
/** 更早的连着这么多次没读到，就不再自己读，说明原因。 */
const TRIES = 2;

/** 把两段接起来；接缝两边是同一天的，并成一格。 */
function joined(above: readonly AppBlock[], below: readonly AppBlock[]): readonly AppBlock[] {
    const [last, first] = [above.at(-1), below[0]];
    if (last?.kind === 'rows' && first?.kind === 'rows') {
        const rows = [...last.rows, ...first.rows];
        return [...above.slice(0, -1), { ...last, rows }, ...below.slice(1)];
    }
    if (last?.kind === 'cell' && first?.kind === 'cell' && last.title === first.title) {
        const blocks = joined(last.blocks, first.blocks);
        return [...above.slice(0, -1), { ...last, blocks }, ...below.slice(1)];
    }
    return [...above, ...below];
}

/** 一页，和拉到底以后接着读到的几段。 */
export class Page {
    private readonly parts = signal<readonly AppScreen[]>([]);
    private readonly problemNow = signal<string | null>(null);
    /** 有几处正看着它。 */
    private watching = 0;
    private stale = true;
    /** 什么时候替它读好的，见 {@link prepare}。 */
    private aheadAt = -Infinity;
    /** 在路上的那次读取；没有时为 null。 */
    private reading: AbortController | null = null;
    private extending = false;
    /** 更早的刚没读到，隔一会儿再理。 */
    private cooling: ReturnType<typeof setTimeout> | null = null;
    /** 更早的连着几次没读到。 */
    private missed = 0;
    private readonly stuckNow = signal<string | null>(null);
    private readonly againNow = signal(0);
    /** 内容换过几次；读的工夫里换过的话，读到的可能是换之前的。 */
    private version = 0;

    constructor(
        private readonly bot: Bot,
        readonly address: string,
    ) {}

    /** 还没读到时为 null。 */
    readonly screen = (): AppScreen | null => this.parts()[0] ?? null;
    /** 没读到的原因；读到了为 null。 */
    readonly problem = (): string | null => this.problemNow();
    /** 更早的没读到的原因；还会自己再读，或者读到了时为 null。 */
    readonly stuck = (): string | null => this.stuckNow();
    /** 又能接着读更早的了，每次都变。内容的高度没变，还停在底部的要自己再来看一次。 */
    readonly again = (): number => this.againNow();
    /** 有哪里正看着它。 */
    readonly watched = (): boolean => this.watching > 0;
    /** 几段接在一起的内容。 */
    blocks(): readonly AppBlock[] {
        return this.parts()
            .map(({ blocks }) => blocks)
            .reduce(joined, []);
    }

    /** 打开了：先显示上次看到的，一露出来就读新的。 */
    open(): void {
        // 刚替它读好的不用再读；这之后又变了的话，已经记着要读了
        if (Date.now() - this.aheadAt > FRESH_MS) this.stale = true;
        this.aheadAt = -Infinity;
    }

    /** 关掉了：只留下第一段，下次打开时先显示它。别处正看着时不动。 */
    close(): void {
        if (this.watching > 0) return;
        this.unstick();
        if (this.parts().length <= 1) return;
        this.version += 1;
        this.parts.update((parts) => parts.slice(0, 1));
    }

    /** 开始看着它；返回的函数在不看时叫一次。 */
    watch(): () => void {
        this.watching += 1;
        void this.refresh();
        return () => {
            this.watching -= 1;
        };
    }

    /** 多半马上就要看：一次也没读到过的先读好，打开时内容一次就齐。 */
    async prepare(): Promise<void> {
        if (untracked(this.screen)) return;
        this.watching += 1;
        await this.refresh();
        this.watching -= 1;
        // 没读好的不用说，打开时会再读
        if (this.watching === 0) this.problemNow.set(null);
        if (!this.stale) this.aheadAt = Date.now();
    }

    /** 内容变了。 */
    outdated(): void {
        this.stale = true;
        void this.refresh();
    }

    /** 从头再读一次，在路上的那次不要了：它可能走在已经断掉的连接上。 */
    restart(): void {
        this.stale = true;
        this.reading?.abort();
        void this.refresh();
    }

    /** 没读到，再试一次。 */
    retry(): void {
        this.problemNow.set(null);
        this.restart();
    }

    /**
     * 做完一件事之后的样子。
     *
     * @param screen - 没有这一页了为 null，从看着它的地方退回去。
     */
    replace(screen: AppScreen | null): void {
        this.version += 1;
        if (screen === null) return this.leave();
        const [first, ...rest] = this.parts();
        // 后面几段接得上就留着，免得正看着的地方没了
        this.show(first?.more === screen.more ? [screen, ...rest] : [screen]);
    }

    /** 接着读更早的一段。没读到时隔一会儿自己再读，连着没读到就说明原因。 */
    async extend(): Promise<void> {
        const more = this.parts().at(-1)?.more;
        if (more === undefined || this.extending || this.cooling) return;
        this.extending = true;
        try {
            const next = await this.read(more);
            this.extending = false;
            // 期间换过内容的话，这一段就接不上了，照新的再读
            if (this.parts().at(-1)?.more === more) {
                this.version += 1;
                this.unstick();
                this.parts.update((parts) => [...parts, next]);
            } else {
                this.askAgain();
            }
        } catch (error) {
            this.extending = false;
            console.warn(`更早的消息读取失败：${String(error)}`);
            this.missed += 1;
            if (this.missed >= TRIES) this.stuckNow.set(reasonOf(error));
            this.cooling = setTimeout(() => {
                this.cooling = null;
                if (this.missed < TRIES) this.askAgain();
            }, AGAIN_MS);
        }
    }

    /** 更早的没读到，再试一次。 */
    extendAgain(): void {
        if (this.cooling) clearTimeout(this.cooling);
        this.cooling = null;
        this.stuckNow.set(null);
        void this.extend();
    }

    private askAgain(): void {
        this.againNow.update((count) => count + 1);
    }

    private unstick(): void {
        this.missed = 0;
        this.stuckNow.set(null);
    }

    /** 同时只有一个请求在路上；读的工夫里又变了，读完再读一次。 */
    private async refresh(): Promise<void> {
        if (this.reading) return;
        while (this.stale && this.watching > 0) {
            this.stale = false;
            const { version } = this;
            this.reading = new AbortController();
            try {
                const parts = await this.readAll(this.reading.signal);
                if (version === this.version) this.show(parts);
                else this.stale = true;
            } catch (error) {
                // 读的工夫里又变了，或者连接换过了：接着读，不算没读到
                if (this.stale) continue;
                this.stale = true;
                if (error instanceof BotError && error.status === 404) this.leave();
                else this.problemNow.set(reasonOf(error));
                break;
            }
        }
        this.reading = null;
    }

    /** 从头读到现在显示的这么多段。 */
    private async readAll(stop: AbortSignal): Promise<readonly AppScreen[]> {
        const count = Math.max(1, untracked(this.parts).length);
        const parts = [await this.read(this.address, stop)];
        while (parts.length < count && parts.at(-1)!.more !== undefined) {
            parts.push(await this.read(parts.at(-1)!.more!, stop));
        }
        return parts;
    }

    private read(address: string, stop?: AbortSignal): Promise<AppScreen> {
        return this.bot.get(`/screens/${address}`, stop);
    }

    private show(parts: readonly AppScreen[]): void {
        this.problemNow.set(null);
        const before = this.parts();
        // 和显示着的一样就不动，免得整页重画
        if (JSON.stringify(parts) === JSON.stringify(before)) return;
        this.parts.set(parts);
        if (before.length > 0 && before.at(-1)!.more !== parts.at(-1)!.more) this.askAgain();
    }

    /** 没有这一页了。 */
    private leave(): void {
        pages.delete(this.address);
        const here = openPages().filter(
            (route) => route.page === 'screen' && route.address === this.address,
        );
        closePages(...here);
    }
}

const pages = new Map<string, Page>();
let owner: Bot | null = null;

onChanged((names) => {
    for (const page of pages.values()) {
        if (names === null) page.restart();
        else if (names.includes(page.address.split('/', 1)[0]!)) page.outdated();
    }
});

/** 自己开着一页，或者展开在别的页里。 */
const isOpen = (address: string) =>
    pages.get(address)?.watched() ||
    openPages().some((route) => route.page === 'screen' && route.address === address);

/**
 * 找到一页，不读。
 *
 * @param address - 约定里给的地址。
 */
export function pageAt(address: string): Page {
    const bot = connected();
    if (bot !== owner) pages.clear();
    owner = bot;
    const page = pages.get(address) ?? new Page(bot, address);
    // 最近用过的排在最后，留不下时先去掉最前面的。还开着的不能去掉：部件手上是这一个，换新时要找得到它
    pages.delete(address);
    pages.set(address, page);
    for (const old of [...pages.keys()].filter((one) => !isOpen(one))) {
        if (pages.size <= KEPT) break;
        pages.delete(old);
    }
    return page;
}

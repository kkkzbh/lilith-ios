/**
 * 一串内容上正在做的事和填到一半的东西。放在部件外面、跟着 {@link BlockHost} 走：推送会把同一串内容换新，对话的
 * 列表也会把翻走的行挪给别的消息用，填着的都不能跟着没了。
 */
import { batch, signal, type Signal } from 'nsh';
import type { AppBlock, AppRow } from '../../../src/host/app/contract';
import type { Attachment } from '../bot/outbox';
import { feel } from '../ui/feel';

/** 点了之后交给谁做。同一串内容一直用同一个对象，填着的内容按它存。 */
export interface BlockHost {
    /** 做一件事，返回做成了没有；没做成、而且有地方说时抛出，消息可以直接给人看。 */
    act(act: string, values: readonly string[]): Promise<boolean>;
    /** 就地打开按钮里带的内容，或者一份太长的列表。 */
    open(title: string, blocks: readonly AppBlock[]): void;
    /** 打开一页。 */
    go(page: string, from?: From): void;
    /** 回到对话里说；不在页面上的没有。 */
    talk?(): void;
    /** 这一串内容自己是哪一页；不是页面的没有。 */
    readonly page?: string;
    /** 一打开就展开着的那一行。 */
    readonly row?: string;
}

/** 从哪里打开一页。 */
export interface From {
    /** 从一张标题写在里面的卡：它滑过去，展成那一页。 */
    readonly card?: true;
    /** 点的是哪一行，打开以后展开着。 */
    readonly row?: string;
}

/** 多久还没做完才显示进度（毫秒），多数一下就好。 */
const SLOW_MS = 400;

/** 点的是哪一块里的哪个。 */
interface Spot {
    readonly block: string;
    readonly which: string;
}

/** 没做成的一件，和做的时候开着的是哪一页。 */
interface Failed extends Spot {
    readonly page: string;
    readonly why: string;
}

type Kept<T> = Readonly<Record<string, T>>;

let made = 0;

export class Desk {
    /** 每一串内容各有一个，不重复。 */
    readonly id = (made += 1);
    /** 正在做的；没有时为 null。 */
    private readonly doing = signal<Spot | null>(null);
    private readonly late = signal(false);
    private readonly failed = signal<Failed | null>(null);
    /** 改过、还没交上去的字，按表单和这一项。 */
    readonly words: Signal<Kept<string>> = signal({});
    /** 选好、还没交上去的图。 */
    readonly pictures: Signal<Kept<Attachment>> = signal({});
    /** 改过、还没确定的多选，和先选一个再填的选了哪个，按这一块。 */
    readonly ticks: Signal<Kept<readonly string[]>> = signal({});

    /** 点过的行展开着没有，和点的时候它一开始是什么样；那一样变了就不再算。 */
    readonly turned: Signal<Kept<{ readonly from: AppRow['fold']; readonly open: boolean }>> =
        signal({});

    /** 同一处会换页的，现在是哪一页，由画着它的部件告诉；推送换了页，上一页没做成的原因就不再写。 */
    page: () => string = () => '';

    constructor(readonly host: BlockHost) {}

    readonly busy = () => this.doing() !== null;
    /** 正在做、而且等了一会儿了。 */
    readonly slow = () => this.late();

    /** 正在做的是不是这一个。 */
    working(block: string, which: string): boolean {
        const now = this.doing();
        return now?.block === block && now.which === which;
    }

    /** 这一块里没做成的原因；没有时为 null。 */
    failure(block: string): string | null {
        const last = this.failed();
        return last?.block === block && last.page === this.page() ? last.why : null;
    }

    /** 对方自己翻到了别处，回来时不用再说刚才没做成。 */
    clear(): void {
        this.failed.set(null);
    }

    /** 不是做事的时候出的错，例如没选成图片。 */
    complain(block: string, why: string): void {
        this.failed.set({ block, which: '', page: this.page(), why });
    }

    /**
     * 做一件事。已经有一件在做时不做。
     *
     * @param values - 带上的值；要先上传图片时可以晚一点给。
     * @returns 做成了没有。
     */
    async run(
        block: string,
        which: string,
        act: string,
        values: () => readonly string[] | Promise<readonly string[]>,
    ): Promise<boolean> {
        if (this.doing() !== null) return false;
        const page = this.page();
        batch(() => {
            this.doing.set({ block, which });
            this.failed.set(null);
        });
        const timer = setTimeout(() => this.late.set(true), SLOW_MS);
        try {
            const done = await this.host.act(act, await values());
            if (done) feel.done();
            return done;
        } catch (error) {
            this.failed.set({ block, which, page, why: (error as Error).message });
            feel.failed();
            return false;
        } finally {
            clearTimeout(timer);
            batch(() => {
                this.doing.set(null);
                this.late.set(false);
            });
        }
    }

    /** 交上去了，这一块里填的不用再留。 */
    forget(block: string): void {
        const others = <T>(all: Kept<T>) =>
            Object.fromEntries(Object.entries(all).filter(([key]) => !isOf(block, key)));
        batch(() => {
            this.words.update(others);
            this.pictures.update(others);
            this.ticks.update(others);
        });
    }

    /** 不要了：放在 `path` 下面的几块里填的、选的和没做成的原因都不留。 */
    abandon(path: string): void {
        const others = <T>(all: Kept<T>) =>
            Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith(`${path}/`)));
        batch(() => {
            this.words.update(others);
            this.pictures.update(others);
            this.ticks.update(others);
            if (this.failed()?.block.startsWith(`${path}/`)) this.failed.set(null);
        });
    }
}

/** 一块里的一项，存的时候用的名字。 */
export const slot = (block: string, name: string) => `${block}\n${name}`;
const isOf = (block: string, key: string) => key === block || key.startsWith(`${block}\n`);

const desks = new WeakMap<BlockHost, Desk>();

export function deskOf(host: BlockHost): Desk {
    const known = desks.get(host);
    if (known) return known;
    const desk = new Desk(host);
    desks.set(host, desk);
    return desk;
}

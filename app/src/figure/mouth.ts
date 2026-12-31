/**
 * 站在桌面上的她开口的唯一关口：主对话里说的、看着游戏插的话和自带的随口话都从这里出去，所以不会两句一起说，随口话给真话
 * 让路，不方便时先攒着。
 */
import type { AppTold } from '../../../src/host/app/contract';

/**
 * 她要说的一句话。`from` 是谁的话：`skin` 是自带的随口话，`bot` 是主对话里说的，`aside` 是看着游戏插的话，`notice` 是程序的
 * 状态。
 */
export interface Speech extends AppTold {
    readonly from: 'skin' | 'bot' | 'aside' | 'notice';
    /** 主对话里的哪一条，要念出来时用。 */
    readonly seq?: number;
    /** 插的话的编号；说出口了、对方标了好坏时凭它告诉 Bot。 */
    readonly offer?: string;
    /** 录好的声音的地址，从服务的根开始写；主对话里的语音才有。 */
    readonly recording?: string;
    /** 只出字，不出声。 */
    readonly silent?: boolean;
    /** 请对方去对话里看；对话已经开在眼前时不出气泡。 */
    readonly toPage?: boolean;
    /** 等不得，攒着时也马上说：到点的提醒，对方刚做的事没做成。 */
    readonly urgent?: boolean;
}

/** 正在说的一句，编号用来对上“说完了”。 */
export interface Spoken extends Speech {
    readonly id: number;
}

/** 说不下的，请对方去对话里看，`what` 是什么。 */
export const toPage = (what: string): Speech => ({
    from: 'notice',
    text: `${what}，点击查看`,
    toPage: true,
});

/** 一次来的话最多说最近这么多句。 */
const HELD_ALOUD = 5;

/** 一直没有说完（例如声音卡住了）时，多久当作说完了（毫秒）。 */
const LONGEST_MS = 45_000;

/** 每个字另外多等多久。 */
const READING_MS = 150;

/** 见本模块说明。 */
export class Mouth {
    private current: Spoken | null = null;
    private until = 0;
    private readonly waiting: Speech[] = [];
    private held: Speech[] | null = null;
    private count = 0;

    /**
     * @param show - 让她说这一句。
     * @param now - 现在的时间（毫秒）。
     */
    constructor(
        private readonly show: (speech: Spoken) => void,
        private readonly now: () => number = Date.now,
    ) {}

    /** 正在说，或者还有话排着。 */
    get busy(): boolean {
        if (this.current && this.now() > this.until) this.spoken(this.current.id);
        return this.current !== null;
    }

    /** 说完这一句，还有话接着说。 */
    get following(): boolean {
        return this.waiting.length > 0 || this.current?.next !== undefined;
    }

    /** 正在说的话。 */
    get saying(): Spoken | null {
        return this.busy ? this.current : null;
    }

    /**
     * 有话要说：正在说别的真话就排队，正在说随口话就打断它，攒着的时候先收下，等不得的除外。
     *
     * @param speech - 要说的话。
     */
    tell(speech: Speech): void {
        if (this.held && !speech.urgent) this.held.push(speech);
        else if (this.waiting.length > 0 || (this.busy && this.current!.from !== 'skin')) {
            this.waiting.push(speech);
        } else this.start(speech);
    }

    /**
     * 一次来了好几句，例如断开期间错过的：只说最近几句，更早的请对方展开看。攒着的时候先收下。
     *
     * @param speeches - 从早到晚。
     */
    catchUp(speeches: readonly Speech[]): void {
        if (this.held) return void this.held.push(...speeches);
        const earlier = speeches.length - HELD_ALOUD;
        if (earlier > 0) {
            this.waiting.push(toPage(`前面还有 ${earlier} 句`));
        }
        this.waiting.push(...speeches.slice(-HELD_ALOUD));
        if (!this.busy) this.advance();
    }

    /**
     * 随口说一句。
     *
     * @param line - 台词。
     * @param silent - 只出字，不放配音。
     * @returns 说出去了没有；正在说真话时不抢。
     */
    quip(line: AppTold, silent = false): boolean {
        if (this.busy && this.current!.from !== 'skin') return false;
        this.start({ ...line, from: 'skin', silent });
        return true;
    }

    /**
     * 开始或停止攒着。停止时把攒下的依次说出来，正在打招呼的话接在后面。
     *
     * @param on - 要不要攒着。
     * @returns 有没有攒下的话要说了。
     */
    hold(on: boolean): boolean {
        if (on) {
            this.held ??= [];
            return false;
        }
        const held = this.held ?? [];
        this.held = null;
        if (held.length === 0) return false;
        this.catchUp(held);
        return true;
    }

    /**
     * 一句说完了。
     *
     * @param id - 哪一句；已经被别的话打断时没有效果。
     */
    spoken(id: number): void {
        if (this.current?.id !== id) return;
        const { next, from, silent = false } = this.current;
        this.current = null;
        if (!this.advance() && next) this.start({ ...next, from, silent });
    }

    /** 说下一句排着的话。 */
    private advance(): boolean {
        const following = this.waiting.shift();
        if (following) this.start(following);
        return following !== undefined;
    }

    private start(speech: Speech): void {
        this.count += 1;
        this.current = { ...speech, id: this.count };
        this.until = this.now() + LONGEST_MS + (speech.text?.length ?? 0) * READING_MS;
        this.show(this.current);
    }
}

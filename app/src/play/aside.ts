/**
 * 等空当：看着画面想说的一句话，等配音停了、她自己也没在说话时再说；等不到就算了。
 *
 * 快模型写话要几秒，说的又是眼前的事，晚了就对不上画面，所以不排队：同一时刻只留最新的一句。
 */

import type { AppRemark } from '../../../src/host/app/contract';

/** 想说的一句话，编号是 Bot 给的，说出口之后用它告诉 Bot。 */
export type Offer = NonNullable<AppRemark['offer']>;

/** 最多等多久（毫秒）。 */
const STALE_MS = 8_000;

/** 见本模块说明。 */
export class Aside {
    private pending: (Offer & { readonly until: number }) | null = null;
    private open = false;

    /**
     * @param free - 她自己是不是没在说话。
     * @param say - 说出来。
     * @param now - 现在的时间（毫秒）。
     */
    constructor(
        private readonly free: () => boolean,
        private readonly say: (offer: Offer) => void,
        private readonly now: () => number = Date.now,
    ) {}

    /** 有一句想说的，换掉还没说出口的上一句。 */
    offer(offer: Offer): void {
        this.pending = { ...offer, until: this.now() + STALE_MS };
        this.attempt();
    }

    /** 游戏里现在有没有空当。 */
    setOpen(open: boolean): void {
        this.open = open;
        this.attempt();
    }

    /** 能说就说；她刚说完别的话时也要再看一次。 */
    attempt(): void {
        if (!this.pending || !this.open || !this.free()) return;
        const { until, ...offer } = this.pending;
        this.pending = null;
        if (this.now() <= until) this.say(offer);
    }

    /** 不说了：换了场景，或者对方开口了。 */
    drop(): void {
        this.pending = null;
    }
}

/**
 * 出声前先排队：会动的头像、对话里的语音，桌面上的，还有网页上的都是同一个她，同一时刻只让一个说，由 Bot 管着轮到谁，
 * 见 `src/host/floor.ts`。
 */
import { Ears } from 'lilith-native';
import { connected } from './chat';

/** 问不到轮没轮到时，最多等这么久（毫秒），之后照常说。 */
const ASK_MS = 1_000;

/** App 里一处会出声的地方。 */
export class VoiceTurn {
    private readonly who = crypto.randomUUID();
    /** 问过几次，和占没占着。 */
    private asked = 0;
    private held = false;
    /** 正在让出去；让完了再要，不会反过来把刚要到的让掉。 */
    private giving: Promise<unknown> = Promise.resolve();

    /**
     * 要出声了。轮到了就叫醒对方的耳机，听得见了才返回。
     *
     * @param text - 要说的话，用来估计说多久。
     * @param wanted - 等的工夫里还要不要说；不要了，轮到了也马上让出去。
     * @returns 0 是轮到了；否则是别处的她还要说多久（毫秒）。
     */
    async take(text: string, wanted: () => boolean = () => true): Promise<number> {
        const mine = (this.asked += 1);
        const late = new Promise<number>((resolve) => setTimeout(() => resolve(0), ASK_MS));
        const ms = 3_000 + text.length * 300;
        const asked = this.giving
            .then(() => connected().post<{ wait: number }>('/voice', { who: this.who, ms }))
            .then(
                ({ wait }) => wait,
                () => 0,
            );
        const wait = await Promise.race([asked, late]);
        if (wait > 0) return wait;
        this.held = true;
        if (wanted()) await Ears.wake();
        // 后来又问过的话，这个机会归后面那一句
        if (!wanted() && mine === this.asked) await this.give();
        return 0;
    }

    /** 不出声了，让给别处。没占着时什么都不做。 */
    async give(): Promise<void> {
        if (!this.held) return;
        this.held = false;
        this.giving = connected()
            .post('/voice', { who: this.who, ms: 0 })
            .catch(() => {});
        await this.giving;
    }
}

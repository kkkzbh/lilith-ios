/**
 * 站在桌面上的她把一句话说出来：要出声的，等声音、对方的耳机都准备好，也轮到她出声了，再让字、动作和声音一起来；等不及就
 * 只出字。说完了气泡再留一会儿。
 */
import { AudioPlayer, batch, signal } from 'nsh';
import { VoiceTurn } from '../bot/floor';
import { muted } from '../portrait/live';
import type { Spoken } from './mouth';

/** 轮到她了，声音从听的地方开始响起来，最多等多久（毫秒）。 */
const START_WAIT_MS = 3_000;
/** 字多久出一个（毫秒）；长的话打快一点，全部出来最多这么久。 */
const [LETTER_MS, LETTERS_MS] = [45, 4_000];
/** 有话等对方选时，留多久（毫秒）。 */
const CHOICE_MS = 20_000;

/** 气泡里的一句。 */
export interface Telling {
    readonly speech: Spoken;
    /** 出来了几个字。 */
    readonly letters: number;
}

const tellingNow = signal<Telling | null>(null);
const movingNow = signal<Spoken | null>(null);
const soundingNow = signal(false);
const pausingNow = signal(false);
const voicedNow = signal(false);
/** 气泡里的一句；没有时为 null。 */
export const telling = () => tellingNow();
/** 她正动着嘴说的一句；说完了、气泡还留着时为 null。 */
export const moving = () => movingNow();
/** 声音还在响；只出字的，字还在往外出。 */
export const sounding = () => soundingNow();
/** 说完了一句，下一句还没开口。 */
export const pausing = () => pausingNow();
/** 正在出声，不算只出字的。 */
export const voiced = () => voicedNow();
/** 鼠标停在气泡上，正在看，先不收。 */
export const lookingAt = signal(false);

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 一句话的声音从哪里来。 */
export interface Sound {
    /** 去拿，返回在哪里听；没有时为 null。 */
    readonly fetch: (stop: AbortSignal) => Promise<string | null>;
    /** 还没准备好时最多等多久（毫秒）。 */
    readonly patience: number;
}

/** 怎么说这一句由外面定。 */
export interface Delivery {
    /** 只出字时为 null。 */
    readonly sound: Sound | null;
    /** 别处的她正在说时等一等；不等的只出字。 */
    readonly polite: boolean;
    /** 话说出口了，字已经在往外出。 */
    readonly onBegin: () => void;
    /** 后面还有没有话接着说。 */
    readonly more: () => boolean;
    /** 说完了，可以接着说下一句。 */
    readonly onDone: () => void;
}

/** 见本模块说明。同一时刻只有一句。 */
export class Speaker {
    private readonly turns = new VoiceTurn();
    private player: AudioPlayer | null = null;
    /** 还没响起来的声音；停下它就只出字。 */
    private preparing: AbortController | null = null;
    /** 第几句；换了别的话，前一句就停下。 */
    private round = 0;

    /** 说这一句，正在说的停下。 */
    async say(speech: Spoken, delivery: Delivery): Promise<void> {
        const mine = (this.round += 1);
        this.stop();
        const over = () => mine !== this.round;
        const { text = '' } = speech;
        await this.prepare(text, delivery);
        if (over()) return;
        const { player } = this;
        const heard = player !== null;
        // 接着说的一句也出声时沿用这次机会，不先让出去
        if (!heard) void this.turns.give();
        batch(() => {
            movingNow.set(speech);
            soundingNow.set(true);
            pausingNow.set(false);
            tellingNow.set(text ? { speech, letters: 0 } : null);
        });
        delivery.onBegin();
        const finished = player && this.played(player);
        const lasts = text.length * LETTER_MS;
        if (!heard) setTimeout(() => over() || soundingNow.set(false), lasts);
        await this.write(speech, text, over);
        await finished;
        if (over()) return;
        batch(() => {
            movingNow.set(null);
            soundingNow.set(false);
            pausingNow.set(delivery.more());
        });
        const reading = 1_000 + text.length * 70;
        await linger(speech.choices?.length ? CHOICE_MS : heard ? 700 : reading, over);
        if (over()) return;
        delivery.onDone();
        // 接着说了别的话，这一句就收了
        if (over()) return;
        // 随口话听过就算，真话留着给人看
        const kept = !(heard && speech.from === 'skin') && !speech.choices?.length;
        if (kept) await linger(4_000 + text.length * 50, over);
        if (!over()) this.hush();
    }

    /** 不说了，收起气泡。 */
    hush(): void {
        this.round += 1;
        this.stop();
        pausingNow.set(false);
        void this.turns.give();
    }

    /** 声音停下，还没响的不等了；字照样出完。 */
    silence(): void {
        this.preparing?.abort();
        if (!this.player) return;
        this.player.dispose();
        this.player = null;
        batch(() => {
            soundingNow.set(false);
            voicedNow.set(false);
        });
        void this.turns.give();
    }

    private stop(): void {
        this.preparing?.abort();
        this.player?.dispose();
        this.player = null;
        batch(() => {
            movingNow.set(null);
            soundingNow.set(false);
            voicedNow.set(false);
            tellingNow.set(null);
            lookingAt.set(false);
        });
    }

    /** 字一个个出来。 */
    private async write({ id }: Spoken, text: string, over: () => boolean): Promise<void> {
        const began = Date.now();
        const each = Math.min(LETTER_MS, LETTERS_MS / Math.max(1, text.length));
        const all = [...text];
        for (let shown = 0; shown < all.length; ) {
            await pause(LETTER_MS);
            if (over()) return;
            shown = Math.min(all.length, Math.ceil((Date.now() - began) / each));
            tellingNow.update((now) => (now?.speech.id === id ? { ...now, letters: shown } : now));
        }
    }

    /** 让声音响起来；只出字的，等不及的，轮不到的，都没有 {@link player}。 */
    private async prepare(text: string, { sound, polite }: Delivery): Promise<void> {
        if (muted() || !sound) return;
        const stop = new AbortController();
        const { signal } = stop;
        this.preparing = stop;
        const stopped = new Promise<null>((resolve) => {
            signal.addEventListener('abort', () => resolve(null));
        });
        const src = await Promise.race([
            sound.fetch(signal).catch((error: unknown) => {
                if (!signal.aborted) console.warn(`这一句没有声音：${String(error)}`);
                return null;
            }),
            pause(sound.patience).then(() => null),
            stopped,
        ]);
        if (src === null) return stop.abort();
        const wanted = () => !signal.aborted;
        for (;;) {
            const wait = await Promise.race([this.turns.take(text, wanted), stopped]);
            if (wait === null) return;
            if (wait === 0) break;
            if (!polite) return;
            await Promise.race([pause(wait), stopped]);
        }
        const player = new AudioPlayer(src);
        const played = await Promise.race([
            player.play().then(
                () => true,
                () => false,
            ),
            pause(START_WAIT_MS).then(() => false),
            stopped,
        ]);
        if (!played || !wanted()) return player.dispose();
        this.player = player;
        voicedNow.set(true);
    }

    /** 等声音放完；停下了，或者放到一半坏了也算。 */
    private played(player: AudioPlayer): Promise<void> {
        return new Promise((resolve) => {
            const end = () => {
                if (this.player === player) this.silence();
                resolve();
            };
            player.on('end', end);
            player.on('error', ({ message }) => {
                console.warn(`这一句没放完：${message}`);
                end();
            });
            // 被停下的不会再有动静
            const watch = setInterval(() => {
                if (this.player === player) return;
                clearInterval(watch);
                resolve();
            }, 200);
        });
    }
}

/** 留一会儿；鼠标还停在气泡上就一直留着。 */
async function linger(ms: number, over: () => boolean): Promise<void> {
    const until = Date.now() + ms;
    while (!over() && (Date.now() < until || lookingAt())) await pause(200);
}

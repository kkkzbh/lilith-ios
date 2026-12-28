/**
 * 和对方一起玩游戏：桌面上认出了游戏就开始看，关掉为止。插什么话、什么时候不插见 `play/play.ts`，她怎么说、什么姿势归
 * `her.ts`；想说的话先念好备着，因为空当只有一两秒，到时候才开始念就错过了。
 */
import { type Accessor, effect, signal, untracked } from 'nsh';
import { Desk, Ears, type Game, Senses } from 'lilith-native';
import type { AppMood, AppRemark, AppSpeech, AppWatched } from '../../../src/host/app/contract';
import { connected, onPicture } from '../bot/chat';
import type { Offer } from '../play/aside';
import { type Play, startPlay } from '../play/play';
import { muted } from '../portrait/live';
import { composing } from './beside';
import { typing } from './hover';
import { voiced } from './speaker';

/** 备着的话，第一声最多等多久（毫秒）。 */
const REHEARSAL_MS = 3_000;
/** 看着看着断了，隔这么久（毫秒）再看；同一个游戏里断了这么多次就不看了。 */
const [AGAIN_MS, BREAKS] = [2_000, 3];

const playNow = signal<Play | null>(null);
const moodNow = signal<AppMood>('calm');
/** 正在一起玩。 */
export const playing = () => playNow() !== null;
/** 看着游戏的心情，也是说话的语气；没在玩时总是平静的。 */
export const spirit = () => moodNow();

/** 备着的一句：是哪一句，和在哪里听。 */
let rehearsed: { readonly id: string; readonly src: Promise<string | null> } | null = null;
let rehearsing: AbortController | null = null;

/** 她那一头要做的事。 */
export interface Company {
    /** 她站在桌面上。 */
    readonly here: () => boolean;
    /** 她是不是没在说话。 */
    readonly free: () => boolean;
    /** 这时能不能出声。 */
    readonly audible: () => boolean;
    /** 开始一起玩 `game`；`again` 是刚才断了，接着看。 */
    readonly onBegin: (game: string, again: boolean) => void;
    readonly onEnd: () => void;
    readonly onSay: (offer: Offer) => void;
    /** 突然一声巨响。 */
    readonly onBurst: () => void;
    readonly onProblem: (problem: string) => void;
}

/** 从打开 App 起一直跟着走，由 `her.ts` 叫一次。 */
export function startPlaying(company: Company): void {
    const games = signal<Accessor<Game | null> | null>(null);
    /** 在哪个游戏里断过几次。 */
    const broken = signal<{ readonly pid: number; readonly times: number }>({ pid: 0, times: 0 });
    const onBreak = (pid: number, why: string) => {
        const { pid: before, times } = broken();
        const now = { pid, times: before === pid ? times + 1 : 1 };
        if (now.times === BREAKS) company.onProblem(`看不到游戏了：${why}`);
        else setTimeout(() => broken.set(now), AGAIN_MS);
    };
    void Desk.game().then((read) => games.set(read));
    onPicture(() => untracked(playNow)?.show());
    effect(() => {
        const game = company.here() ? games()?.() : null;
        const { pid, times } = broken();
        if (!game) return;
        const again = pid === game.pid && times > 0;
        return untracked(() => begin(game, again, company, (why) => onBreak(game.pid, why)));
    });
    effect(() => {
        const on = typing() || composing();
        untracked(playNow)?.setTyping(on);
    });
    effect(() => {
        const on = voiced();
        if (playNow()) Senses.ask(on ? 'duck' : 'unduck');
    });
}

/** 开始看，返回怎么停下；没让停就断了时叫 `onBreak`。`again` 是断了以后接着看。 */
function begin(
    { name, pid, screen }: Game,
    again: boolean,
    company: Company,
    onBreak: (why: string) => void,
): () => void {
    let wanted = true;
    let watch: number;
    try {
        watch = Senses.watch(screen, pid);
    } catch (error) {
        console.warn(`看不了游戏：${String(error)}`);
        return () => {};
    }
    const id = new Date().toISOString().replaceAll(/[:.]/g, '-');
    const play = startPlay({
        eyes: { next: () => Senses.next(watch), ask: Senses.ask },
        id,
        game: name,
        look: (seen) => connected().post<AppRemark>('/watch/looks', seen satisfies AppWatched),
        end: () => connected().post('/watch/end', { play: id }),
        free: company.free,
        onMood: (mood) => moodNow.set(mood),
        prepare: (offer) => rehearse(offer, company.audible()),
        onSay: company.onSay,
        onBurst() {
            moodNow.set('surprised');
            company.onBurst();
        },
        onProblem: company.onProblem,
    });
    playNow.set(play);
    company.onBegin(name, again);
    void play.done.then((why) => {
        if (why !== null) console.warn(`看着看着断了：${why}`);
        if (playNow() !== play) return;
        playNow.set(null);
        moodNow.set('calm');
        rehearsing?.abort();
        company.onEnd();
        if (why !== null && wanted) onBreak(why);
    });
    return () => {
        wanted = false;
        Senses.stop();
    };
}

/** 先念出来备着，有第一声了，或者等不及了才完成。新的一句换掉上一句。 */
async function rehearse({ id }: Offer, audible: boolean): Promise<void> {
    rehearsing?.abort();
    rehearsed = null;
    if (muted() || !audible) return;
    void Ears.wake();
    const stop = new AbortController();
    rehearsing = stop;
    const bot = connected();
    const src = bot.post<AppSpeech>('/speech', { offer: id, mood: moodNow() }, stop.signal).then(
        ({ src: at }) => at && bot.url(at),
        () => null,
    );
    rehearsed = { id, src };
    await Promise.race([src, new Promise((resolve) => setTimeout(resolve, REHEARSAL_MS))]);
}

/** 备着的那句在哪里听；没有备着、念不出来时为 null。 */
export const rehearsal = (offer: string): Promise<string | null> =>
    rehearsed?.id === offer ? rehearsed.src : Promise.resolve(null);

/** 对方说话了，之前想说的都不说了。 */
export const interrupted = (): void => playNow()?.spoke();
/** 正要回答对方，先不插话。 */
export const hushed = (): void => playNow()?.hush();
/** 她说完了一句，看看还有没有想插的。 */
export const spokeUp = (): void => playNow()?.finished();
/** 对方标了一句话好还是烦；没说话时标的是刚才该说。 */
export const mark = (offer: string | null, as: 'good' | 'bad' | 'missed'): void =>
    void connected()
        .post('/watch/marks', { offer, mark: as })
        .catch(() => {});

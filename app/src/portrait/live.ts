/**
 * 会动的头像在做什么、说什么。规则和网页一样，直接用网页那份判断；怎么画见 `figure.tsx`。
 *
 * 她做的每个动作、说的每句话都由一件刚发生的事引出，平时只有呼吸、眨眼，看着对方碰的地方。对话和首页上都有她，
 * 露在外面时才动，对方也在旁边时才说；不在时办完的事，回来再说。
 */
import {
    type Accessor,
    AudioPlayer,
    computed,
    effect,
    lifecycle,
    network,
    signal,
    Storage,
    untracked,
} from 'nsh';
import { Ears, Files, Presence } from 'lilith-native';
import type { AppLine, AppLook, AppScript } from '../../../src/host/app/contract';
import { gazeAt, LineBag, Manners } from '../../../src/host/web/client/src/portrait/behavior';
import type { MoodName, Occasion } from '../../../src/host/web/client/src/portrait/manifest';
import { agent, asking, connected, link, now, onMoment, rows } from '../bot/chat';
import { cached, download, picture } from '../bot/downloads';
import { VoiceTurn } from '../bot/floor';
import { out } from '../figure/desktop';
import { openPages, type Route, topPage } from '../routes';
import { feel } from '../ui/feel';

/** 手指离开、停下输入之后，还看着那里多久（毫秒）。 */
const [WATCH_TOUCH_MS, WATCH_TYPING_MS] = [4_000, 1_800];
/** 对方这么久没来，再来时打个招呼（毫秒）。 */
const GREET_AFTER_MS = 4 * 60 * 60_000;
/** 这么久没打字，再开始打字时应一声（毫秒）。 */
const LISTEN_AFTER_MS = 30 * 60_000;
/** 对方的话这么久还没回，说一声在想（毫秒）。 */
const THINKING_AFTER_MS = 12_000;
/** 断开了这么久，再连上时说一声（毫秒）。 */
const RECONNECTED_AFTER_MS = 5_000;
/** 不在时办完的事，这么久之内回来才说（毫秒）；隔了一夜，对方在对话里早就看到了。 */
const KEEP_MS = 30 * 60_000;
/** 点她、摸她隔多久再理一次（毫秒）；一直摸就一直做，上一次快做完了再接。 */
const [TOUCH_GAP_MS, RUB_GAP_MS] = [700, 2_000];
/** 不知道配音有多长时，最多念这么久；知道时比它再多等一会儿（毫秒）。 */
const [LONGEST_MS, SLACK_MS] = [60_000, 5_000];
/** 说过的话在这段时间里还算刚说的（毫秒），对方接着开口时要带给智能体。 */
const RECENT_MS = 3 * 60_000;
/** 最多带最近这么多句：接口一次收 20 句，桌面上对方点着说的那一来一回也在里面。 */
const SAID_MOST = 18;
/** 存在手机上的两样：静音，和对方上次看着她是什么时候。 */
const [MUTED, SEEN] = ['portrait-muted', 'portrait-seen'];

/** 台词表在本机的地址；没有会动的她，或者还没下载好时为 null。 */
const scriptSrc = computed(() => {
    const source = agent()?.portrait?.script;
    return source ? picture(connected(), source)() : null;
});
const scriptRead = signal<{ readonly src: string; readonly script: AppScript } | null>(null);
/** 什么时候做什么、说什么；换了皮肤，新的读出来之前没有。 */
const scriptNow = computed(() => {
    const read = scriptRead();
    return read !== null && read.src === scriptSrc() ? read.script : null;
});
const captionNow = signal<string | null>(null);
const mutedNow = signal(false);
const reactNow = signal<AppLook | null>(null);
const lookNow = signal<readonly [number, number] | null>(null);
const talkingNow = signal(false);

/** 正在说的话，画成指着她的气泡；没有时为 null。 */
export const caption = () => captionNow();
/** 声音关掉了。 */
export const muted = () => mutedNow();
/** 最近一次反应，每次都是新的。 */
export const reaction = () => reactNow();
export const look = () => lookNow();
export const talking = () => talkingNow();
/** 样子跟着正在发生的事变，头像外圈也照它画。 */
export const mood = computed((): MoodName => {
    if (link() === 'lost') return 'offline';
    if (asking()) return 'asking';
    return now().doing !== null || now().tasks.length > 0 ? 'busy' : 'idle';
});
const isHome = (route: Route) => route.page === 'screen' && route.home;
/** 首页开着，她就画在那里：两处一起画要占两份内存。 */
const atHome = computed(() => openPages().some(isHome));
/** 动作文件在本机的地址；没有会动的她、还没下载好，或者她在桌面上时为 null。 */
const moves = computed(() => {
    const portrait = out() ? null : agent()?.portrait;
    return portrait ? picture(connected(), portrait.figure)() : null;
});
/** 对话上面的她用的动作文件；没有，或者她在首页时为 null。 */
export const figure = () => (atHome() ? null : moves());
/** 首页上的她用的动作文件；没有，或者首页没开时为 null。 */
export const homeFigure = () => (atHome() ? moves() : null);
/** 她露在窗口里：App 开着，她没去桌面上，在的那一页没被别的盖住。 */
export const present = computed(() => {
    const top = topPage();
    return !out() && lifecycle() !== 'background' && (top.page === 'chat' || isHome(top));
});
/** 对方在不在电脑跟前，一直跟着变；手机上说不上来。 */
const whereabouts = signal<Accessor<string> | null>(null);
/** 好一阵没碰键盘鼠标了。 */
export const away = computed(() => whereabouts()?.() === 'away');
/** 她露在外面，对方也在旁边：好一阵没碰键盘鼠标就当作不在，这时出声会把人吵醒。 */
const near = computed(() => present() && !away());

const bag = new LineBag();
let manners = new Manners();
/** 对方上次看着她是什么时候；还没从手机上读出来时为 null。 */
let seenAt: number | null = null;
let typedAt = Date.now();
let touchedAt = 0;
/** 看不到她时办完的事，等看得到了再说。 */
let kept: { readonly occasion: Occasion; readonly at: number } | null = null;
let said: { readonly text: string; readonly at: number }[] = [];
let player: AudioPlayer | null = null;
/** 第几句话；等轮到的工夫里换了别的话，前一句就不说了。 */
let turn = 0;
/** 头像出声排的队。 */
const voiceTurn = new VoiceTurn();
/** 正在问轮没轮到她。 */
let queued: Promise<void> | null = null;
let hushTimer: ReturnType<typeof setTimeout> | undefined;
let quietTimer: ReturnType<typeof setTimeout> | undefined;
/** 到这时候（毫秒），写着的那一句读得完了。 */
let readBy = 0;
let watchTimer: ReturnType<typeof setTimeout> | undefined;

/** 从打开 App 起一直跟着正在发生的事走。在界面的入口里叫一次。 */
export function startPortrait(): void {
    void Storage.getItem(MUTED).then((stored) => mutedNow.set(stored !== null));
    void Presence.state().then((state) => whereabouts.set(state));
    effect(() => {
        const src = scriptSrc();
        manners = new Manners();
        if (!src) return;
        const source = untracked(agent)!.portrait!.script;
        let current = true;
        void Files.read(src).then(
            (text) => {
                if (!current) return;
                scriptRead.set({ src, script: JSON.parse(text) as AppScript });
                void prefetch(source, text, () => current);
            },
            (error) => console.warn(`台词没读出来：${String(error)}`),
        );
        return () => {
            current = false;
        };
    });
    onMoment(({ happened, spoken }) => {
        if (spoken) speak(spoken);
        for (const happening of happened) react(happening);
    });
    effect(() => {
        if (asking()) untracked(() => react('asking'));
    });
    const unanswered = computed(() => now().doing !== null && rows().at(-1)?.item.side === 'mine');
    effect(() => {
        if (!unanswered()) return;
        const timer = setTimeout(() => react('thinking'), THINKING_AFTER_MS);
        return () => clearTimeout(timer);
    });
    let lostAt: number | null = null;
    effect(() => {
        if (link() === 'lost') lostAt ??= Date.now();
        if (link() !== 'online') return;
        const away = lostAt === null ? 0 : Date.now() - lostAt;
        lostAt = null;
        if (away >= RECONNECTED_AFTER_MS) untracked(() => react('reconnected'));
    });
    effect(() => {
        atHome();
        // 换了一处来画，做过的反应不再做一遍
        return () => reactNow.set(null);
    });
    effect(() => {
        if (!present()) return;
        return () => {
            void hush();
            lookNow.set(null);
        };
    });
    effect(() => {
        // 先连上：不在时办完的事比打招呼要紧。还没连上的不算见着了，否则隔了一夜回来，连上时像刚见过
        if (!near() || scriptNow() === null || link() !== 'online') return;
        void untracked(attend);
        return saw;
    });
}

/** 这个钟点之前对方都看着她。 */
function saw(): void {
    seenAt = Date.now();
    void Storage.setItem(SEEN, String(seenAt));
}

/** 对方来了：先说没说上的事，没有就看要不要打招呼。 */
async function attend(): Promise<void> {
    seenAt ??= Number(await Storage.getItem(SEEN));
    const gone = Date.now() - seenAt;
    saw();
    const waiting = kept;
    kept = null;
    if (waiting && Date.now() - waiting.at < KEEP_MS) react(waiting.occasion);
    else if (gone >= GREET_AFTER_MS) react('greet');
}

/**
 * 趁着不用流量时把配音都存到这台设备上，说的时候才能和动作一起来。
 *
 * @param source - 台词表的地址。
 * @param text - 台词表的内容，里面写着用到的配音。
 * @param current - 还是不是这一份。
 */
export async function prefetch(
    source: string,
    text: string,
    current: () => boolean,
): Promise<void> {
    const voices = new Set<string>();
    JSON.parse(text, (key, value: unknown) => {
        if (key === 'voice') voices.add(value as string);
        return value;
    });
    for (const voice of voices) {
        if (!current() || network().expensive || network().constrained) return;
        try {
            await download(connected(), beside(source, voice));
        } catch {
            // 网络不好就先算了，说到那句时再下
            return;
        }
    }
}

/** 台词表旁边的一个文件。 */
export function beside(source: string, name: string): string {
    return source.slice(0, source.lastIndexOf('/') + 1) + name;
}

/** 她站在桌面上时，刚发生的事由那边的她回应。 */
let elsewhere: (occasion: Occasion) => void = () => {};
export function onDesktop(listener: typeof elsewhere): void {
    elsewhere = listener;
}

/** 一件事刚发生：该说就说一句，不该说就只换个样子。对方不在旁边时，只有到点的提醒照说。 */
function react(occasion: Occasion): void {
    if (out()) {
        if (manners.allow(occasion, Date.now(), true)) elsewhere(occasion);
        return;
    }
    const script = scriptNow();
    if (occasion === 'due' ? !present() : !near()) {
        if (occasion === 'done' || occasion === 'failed') kept = { occasion, at: Date.now() };
        return;
    }
    if (!script || mood() === 'offline') return;
    if (manners.allow(occasion, Date.now(), true) && say(occasion, script)) return;
    const look = script.looks[occasion];
    if (look && captionNow() === null) reactNow.set({ ...look });
}

/** 说一句这个场合的话；没有合适的时返回 false。 */
function say(occasion: Occasion, { lines, looks }: AppScript): boolean {
    const line = bag.pick(lines[occasion] ?? NOTHING, new Date());
    if (!line) return false;
    void hush();
    const mine = turn;
    const look = line.act || line.face ? line : (looks[occasion] ?? {});
    const wanted = () => mine === turn;
    // 正碰着她，动作和字马上就有，声音轮到了再跟上；别的时候没人在等，等声音一起来
    const atOnce = TOUCHED.has(occasion);
    if (atOnce) show(line.text, look);
    queued = voiceOf(line, wanted).then((voice) => {
        if (!wanted()) return;
        if (!atOnce) show(line.text, look);
        if (voice) utter(voice);
    });
    return true;
}
const NOTHING: readonly AppLine[] = [];
const TOUCHED: ReadonlySet<Occasion> = new Set(['touch', 'rub']);

/**
 * 这句话的配音，已经轮到出声；静音、还没下载好，或者别处的她正在说时为 null，只出字。`wanted` 是还要不要说它。
 */
async function voiceOf({ text, voice }: AppLine, wanted: () => boolean): Promise<string | null> {
    const source = agent()?.portrait?.script;
    if (!voice || !source || mutedNow()) return null;
    const path = beside(source, voice);
    const src = cached(path);
    if (!src) {
        void download(connected(), path).catch(() => {});
        return null;
    }
    return (await voiceTurn.take(text ?? '', wanted)) === 0 ? src : null;
}

/** 做个动作，写出一句话；没有声音时，读得完就收起来。 */
function show(text: string | undefined, look: AppLook): void {
    reactNow.set({ face: look.face, act: look.act });
    if (text) {
        captionNow.set(text);
        noteSaid(text);
        clearTimeout(quietTimer);
        talkingNow.set(true);
    }
    const reading = 1_500 + (text?.length ?? 0) * 120;
    readBy = Date.now() + reading;
    finish(reading);
}

function finish(after: number): void {
    clearTimeout(hushTimer);
    hushTimer = setTimeout(() => void hush(), after);
}

/** 念出正写着的那一句。 */
function utter(voice: string): void {
    // 不打断手机上正在放的音乐；手机静音时跟着没有声音
    const next = new AudioPlayer(voice, { session: 'mixWithOthers' });
    player = next;
    // 有配音时说到念完为止
    next.on('end', () => player === next && finish(700));
    // 来了电话、放不下去了：没听完的，留够读完的时间
    const cut = () => player === next && finish(Math.max(700, readBy - Date.now()));
    next.on('pause', cut);
    next.on('error', ({ message }) => {
        console.warn(`配音放不出来：${message}`);
        cut();
    });
    next.play().then(
        () => {
            if (player !== next) return;
            clearTimeout(hushTimer);
            // 万一没说念完了，也不能一直张着嘴
            const lasts = next.duration;
            finish((lasts > 0 ? lasts * 1000 : LONGEST_MS) + SLACK_MS);
        },
        () => {},
    );
}

/** 正在说的停下，等到让出了声音。 */
export async function hush(): Promise<void> {
    turn += 1;
    clearTimeout(hushTimer);
    const speaking = player;
    player = null;
    speaking?.dispose();
    if (captionNow() !== null) {
        captionNow.set(null);
        talkingNow.set(false);
    }
    await Promise.all([queued, voiceTurn.give()]);
}

/** 智能体刚发来几句话：跟着动嘴。 */
function speak(text: string): void {
    if (captionNow() !== null || !present()) return;
    talkingNow.set(true);
    clearTimeout(quietTimer);
    quietTimer = setTimeout(
        () => captionNow() === null && talkingNow.set(false),
        Math.min(6_000, 900 + text.length * 90),
    );
}

/** 对方在输入框里打字。 */
export function listen(): void {
    const quiet = Date.now() - typedAt;
    typedAt = Date.now();
    if (quiet >= LISTEN_AFTER_MS) react('listen');
}

/** 鼠标移到了她身上，多半要碰她：先叫醒耳机，碰的时候就不用等。 */
export function approach(): void {
    if ((out() || moves() !== null) && !mutedNow()) void Ears.wake();
}

/** 被点了一下。 */
export function touch(): void {
    if (Date.now() - touchedAt < TOUCH_GAP_MS) return;
    touchedAt = Date.now();
    feel.touched();
    react('touch');
}

/** 被摸头。 */
export function rub(): void {
    if (Date.now() - touchedAt < RUB_GAP_MS) return;
    touchedAt = Date.now();
    feel.touched();
    react('rub');
}

/** 打开或关掉声音。 */
export function toggleMuted(): void {
    const next = !mutedNow();
    mutedNow.set(next);
    if (next) void Storage.setItem(MUTED, '1');
    else void Storage.removeItem(MUTED);
    if (player) player.volume = next ? 0 : 1;
}

interface Point {
    readonly x: number;
    readonly y: number;
}

/**
 * 看向对方正在碰的地方，过一会儿再转回来。
 *
 * @param eyes - 她的眼睛在哪里。
 * @param at - 对方碰着哪里，或者在哪里打字。
 * @param typing - 是不是在打字。
 */
export function watch(eyes: Point, at: Point, typing = false): void {
    if (mood() === 'offline') return;
    lookNow.set(gazeAt(eyes, at));
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => lookNow.set(null), typing ? WATCH_TYPING_MS : WATCH_TOUCH_MS);
}

function recentSaid() {
    return said.filter(({ at }) => Date.now() - at < RECENT_MS);
}

/** 她随口说了一句，智能体自己还不知道。接连说了很多的，只记最近几句。 */
export function noteSaid(text: string): void {
    said = [...recentSaid(), { text, at: Date.now() }].slice(-SAID_MOST);
}

/** 她刚才随口说的、智能体自己还不知道的话。对方接着开口时带给智能体，只给一次。 */
export function takeSaid(): readonly string[] {
    const recent = recentSaid();
    said = [];
    return recent.map(({ text }) => text);
}

/**
 * 对话：先显示手机上存着的，再连上 Bot 补齐错过的；断了自己重连。写好的话先显示出来再送，没送到的留着，连上
 * 以后接着送。
 */
import {
    type Accessor,
    batch,
    computed,
    effect,
    lifecycle,
    network,
    platform,
    signal,
    Storage,
    untracked,
    wakeCount,
} from 'nsh';
import { Application } from 'nsh/desktop';
import { Away } from 'lilith-native';
import type {
    AppAccepted,
    AppActed,
    AppAgent,
    AppRelease,
    AppFile,
    AppHappening,
    AppItem,
    AppNow,
    AppFound,
    AppPage,
    AppReacted,
    AppUpdate,
} from '../../../src/host/app/contract';
import { startOver } from '../routes';
import { account, keep, keyNow, moveTo, pairingOf, settled, signIn, signOut } from './account';
import { type Account, Bot, BotError, reasonOf, type Route, UNREACHABLE } from './client';
import { botNow, followDays, setBotClock } from './clock';
import {
    EMPTY,
    extended,
    placed,
    reacted,
    received,
    recent,
    type Conversation,
} from './conversation';
import { downloadAgain, forgetDownloads, unpack } from './downloads';
import { attached, BLANK, draft, type Draft, drafted, quoting, write } from './draft';
import { recall } from './kept';
import { listen } from './nearby';
import {
    type Attachment,
    drop,
    forgetUploads,
    handIn,
    handOver,
    hopeless,
    passedOf,
    relocated,
    tidy,
    uploadAll,
} from './outbox';
import { isLocal, leave, recallServer, remember, server } from './places';
import { type Row, rowsOf } from './rows';
import { sleep } from './sleep';
import { unfinished } from './unfinished';

const STORED = 'chat';
/** 手机上存最近这么多条，打开时马上有得看。 */
const STORED_ITEMS = 80;
const SAVE_AFTER_MS = 800;
/** 断开后隔多久重连（毫秒），连不上就越隔越久。 */
const [RETRY_MS, RETRY_MAX_MS] = [1_000, 15_000];
/** 走的不是最好的路时，隔多久再看一次更好的通了没有（毫秒）：也许刚回到家，也许刚打开 Tailscale。 */
const BETTER_AGAIN_MS = 60_000;
/** App 和 Bot 有一边太旧时，隔多久再看一次更新了没有（毫秒）。 */
const OUTDATED_AGAIN_MS = 30_000;
/** 连不上时，没送到的隔多久再送（毫秒）。 */
const RESEND_MS = 3_000;
/**
 * 连着却没送成的一条隔多久再送（毫秒），一次比一次久；都不成就停下，等对方决定。加起来比断了网多久才会发现要长，
 * 刚断网时不会错怪这一条。
 */
const SETBACK_MS = [3_000, 6_000, 12_000, 24_000];
/** 更早的没读到，隔多久再读（毫秒）；连着这么多次都没有，就说明原因、等对方点。 */
const [EARLIER_AGAIN_MS, EARLIER_TRIES] = [3_000, 3];
/** 要翻到很早的一条时，一页读这么多。 */
const MOST_EARLIER = 100;
/** 一件事还没做完时，隔多久再问（毫秒）。 */
const ASK_AGAIN_MS = 1_000;
/** 问不到做没做成时，隔多久再问（毫秒），一次比一次久；都问不到就报错。 */
const LOST_AGAIN_MS = [1_000, 3_000, 8_000];
/** 她一次说好几句时，第一句和之后每句隔多久出现（毫秒）。 */
const [REVEAL_FIRST_MS, REVEAL_NEXT_MS] = [150, 400];

/** 写好了、Bot 还没收下的一条。 */
interface Outgoing {
    readonly item: AppItem;
    readonly attachments: readonly Attachment[];
    /** 停下不送了的原因；还在送时为 null。 */
    readonly failure: string | null;
    /** 她在这之前随口说过、智能体还不知道的话。 */
    readonly said: readonly string[];
}

/** 还要再送的一条，上一次为什么没成。 */
interface Setback {
    readonly reason: string;
    /** 连着却没送成的有几次。 */
    readonly tries: number;
    /** 到这时候（毫秒）再送。 */
    readonly until: number;
}

/** 问不到做没做成的一件事。 */
interface Unsettled {
    readonly id: string;
    /** 第一次发的时候 Bot 是哪一次启动的。 */
    readonly boot: string;
}

/** 刚收到的一帧里，会动的她要跟着反应的内容。 */
export interface Moment {
    readonly happened: readonly AppHappening[];
    /** 她刚说的几句话，连在一起；没说时为空字符串。 */
    readonly spoken: string;
}

/** 存到手机上的内容。 */
interface Stored {
    /** 是哪次配对的，见 {@link pairingOf}；换了一个就不能用了。 */
    readonly pairing: string;
    readonly conversation: Conversation;
    readonly agent: AppAgent | null;
    readonly outgoing: readonly Outgoing[];
    /** 和要送的一次写完：刚发出去就断电，重开也不会又在输入框里。 */
    readonly draft: Draft;
    /** 页面里填到一半的。 */
    readonly unfinished: ReturnType<typeof unfinished>;
}

/** 被断开以后还没连上时存着的：只有输入框里留下的，不是哪个 Bot 的。 */
interface Left {
    readonly pairing: null;
    readonly draft: Draft;
}

/** - `connecting`：正在连；`online`：连着；`lost`：断开了，正在重连。 */
export type Link = 'connecting' | 'online' | 'lost';

const conversation = signal<Conversation>(EMPTY);
const outgoing = signal<readonly Outgoing[]>([]);
const setbacks = signal<ReadonlyMap<string, Setback>>(new Map());
const agentNow = signal<AppAgent | null>(null);
/** 连着的服务端放着的客户端新版；还没连上过、没有时为 null。 */
const releaseNow = signal<AppRelease | null>(null);
const IDLE: AppNow = { doing: null, thinking: false, tasks: [] };
const activity = signal<AppNow>(IDLE);
/** 她收下了、马上要回，推送里还没说开始。 */
const owedNow = signal(false);
/** 说过几次她在做什么。 */
let told = 0;
const linkNow = signal<Link>('connecting');
/** Bot 这一次启动的编号；打开 App 之后还没连上过时为 null。 */
const bootNow = signal<string | null>(null);
const problemNow = signal<string | null>(null);
/** 手机上存着的已经读好了，是哪个 Bot 的。 */
/** 读出来的是哪把密钥的。 */
const loadedFor = signal<string | null>(null);
/** 自己最近发出的一条。 */
const lastSentNow = signal<string | null>(null);
/** 打开之后新到的、还没露过面的，第一次显示时动一下。 */
const arrivals = new Set<string>();
/** 收到了、还没轮到显示的几句。 */
const waiting = signal<ReadonlySet<string>>(new Set());

/** 问不到做没做成的事，按做的是什么存：对方原样再点时沿用编号，不会做两遍。 */
const unsettled = new Map<string, Unsettled>();

let noticing: (moment: Moment) => void = () => {};
let showing = () => {};
const changing: ((pages: readonly string[] | null) => void)[] = [];
/** `missed` 是断开期间来的，重新连上时一起补上。 */
type OnNews = (items: readonly AppItem[], missed: boolean) => void;
const telling: OnNews[] = [];

/** 有事发生时告诉会动的她。 */
export function onMoment(listener: (moment: Moment) => void): void {
    noticing = listener;
}

/**
 * 对话以外的页面变了时告诉它们。`pages` 是地址的第一段；刚接上连接时为 null，断开期间哪一页都可能变过。
 */
export function onChanged(listener: (pages: readonly string[] | null) => void): void {
    changing.push(listener);
}

/** 智能体要看一眼对方正在玩的游戏时告诉它。 */
export function onPicture(listener: () => void): void {
    showing = listener;
}

/**
 * 对话里多出来几条时告诉要提醒对方的人，自己从这里发的不算。断开期间错过的，重新连上时也告诉；打开 App 之前就有的
 * 不算。
 */
export function onNews(listener: OnNews): void {
    telling.push(listener);
}

export const agent = () => agentNow();
export const release = () => releaseNow();
export const now = () => activity();
export const link = () => linkNow();
/** 正在回话，或者在想怎么回。断线时不知道它停没停，当作没有。 */
export const replying = () => linkNow() !== 'lost' && activity().doing !== null;
export const boot = () => bootNow();
export const loaded = computed(() => account() !== null && loadedFor() === keyNow());
/** 要对方处理才能继续的问题，例如 App 太旧；没有时为 null。 */
export const problem = () => problemNow();
export const hasEarlier = () => conversation().more;
export const lastSent = () => lastSentNow();
/** 还有几句收到了、没轮到显示。 */
export const revealing = () => waiting().size > 0;
/** 话已经到她那里，她还没开始回。 */
export const owed = () => owedNow();
/** 对话到哪一条了；还没有时为 0。 */
export const latest = computed(() => conversation().items.at(-1)?.seq ?? 0);
/** 那个数是从哪里编起的；还没连上过时为 null。 */
export const origin = computed(() => conversation().origin);
/** 还在送的消息的编号。 */
export const unsent = computed<readonly string[]>(() =>
    outgoing().flatMap(({ item, failure }) => (failure === null ? [item.id] : [])),
);
/** 停下不送了的消息的编号。 */
export const halted = computed<readonly string[]>(() =>
    outgoing().flatMap(({ item, failure }) => (failure === null ? [] : [item.id])),
);
/** 有一条正在送，或者交给系统送着。 */
export const delivering = () => sending() !== null;
/** 有没有等着对方回应的事。 */
export const asking = computed(() =>
    conversation().items.some(({ card }) => card?.until !== undefined && card.until > botNow()),
);

/** 这一条是不是刚到、还没露过面；只有第一次问时是。 */
export function takeArrival(id: string): boolean {
    return arrivals.delete(id);
}

/** 对话里的每一行，从早到晚。 */
export const rows = computed<readonly Row[]>((before) => {
    const { items } = conversation();
    const held = waiting();
    const shown = held.size > 0 ? items.filter(({ id }) => !held.has(id)) : items;
    const unsent = outgoing().map(({ item }) => item);
    return rowsOf(unsent.length > 0 ? [...shown, ...unsent] : shown, before);
});

/** 还在送的一条，上一次没送成的原因；一直顺利，或者带着文件、正接着传时为 null。 */
export function setbackOf(id: string): string | null {
    const passing = sending();
    if (passing?.id === id && passing.files.length > 0) return null;
    return setbacks().get(id)?.reason ?? null;
}

/** 这一条在等前面的文件传完，还没轮到。 */
export function isBehind(id: string): boolean {
    const one = sending();
    return one !== null && one.id !== id && one.files.length > 0;
}

/** 正在送的一条，带的文件传了几成，从 0 到 1；还说不上来时为 null。 */
export function progressOf(id: string): number | null {
    const one = sending();
    return one?.id === id ? passedOf(one.files) : null;
}

/** 一条停下不送了的原因；送到了、还在送时为 null。 */
export function failureOf(id: string): string | null {
    return outgoing().find(({ item }) => item.id === id)?.failure ?? null;
}

/** 这一条是不是还没送到。 */
export function isSending(id: string): boolean {
    return outgoing().some(({ item }) => item.id === id);
}

const bot = computed(() => {
    if (keyNow() === undefined) return null;
    const next = new Bot(untracked(account)!);
    next.server = () => untracked(server);
    next.onMove = (base) => shift({ ...next.account, base });
    return next;
});

/** 重新连几次了：对方改了地址，正连着的也换过去。 */
const redialed = signal(0);

/** 连着的 Bot；只在连着时才看得到的界面里用。断开和换成别的 Bot 时界面整个换掉，所以不跟着它变。 */
export function connected(): Bot {
    return untracked(bot)!;
}

const overNow = signal<Accessor<boolean>>(() => true);
/** 看不见以后，系统也不再给工夫了，见 `Away.over`。 */
export const stopping = () => overNow()();

/** 从打开 App 起一直跟着连上的 Bot 走。在界面的入口里叫一次。 */
export function startChat(): void {
    const unpacked = unpack();
    const known = recallServer();
    void Away.over().then((read) => overNow.set(read));
    /**
     * 手机上看不见、系统也不再给工夫时不连：连接会被掐断，回到前台再接着补。电脑上最小化了也连着，好提醒新到的话。换了
     * 网络、电脑睡醒了都重新连。
     */
    const reach = computed(() =>
        lifecycle() === 'background' && stopping() && !platform.desktop
            ? null
            : `${network().kind} ${wakeCount()}`,
    );
    effect(() => {
        const key = keyNow();
        if (key === undefined || untracked(loadedFor) === key) return;
        void Promise.all([unpacked, known])
            .then(() => recall<Stored | Left>(STORED, (stored) => take(key, stored)))
            .then(() => {
                loadedFor.set(key);
                void deliver();
            });
    });
    void Promise.all([unpacked, settled()])
        .then(() => recall<Stored | Left>(STORED, takeLeft))
        .catch((error: unknown) => console.warn(`留下的话没读出来：${String(error)}`));
    effect(() => {
        redialed();
        const current = bot();
        if (!current || !loaded() || reach() === null) return;
        const stop = new AbortController();
        void untracked(() => follow(current, stop.signal));
        return () => {
            stop.abort();
            // 自己断的不算断了，可是也不再连着
            if (untracked(linkNow) === 'online') linkNow.set('connecting');
        };
    });
    followDays();
    let places = 0;
    effect(() => {
        const now = server()?.addresses.length ?? 0;
        if (now > places) untracked(() => heard());
        places = now;
    });
    let road = untracked(reach);
    effect(() => {
        const now = reach();
        if (now === null || now === road) return;
        sendAnew();
        road = now;
    });
    effect(() => {
        if (!loaded()) return;
        drafted();
        unfinished();
        untracked(saveSoon);
    });
    effect(() => {
        if (lifecycle() === 'background') untracked(save);
    });
    Application.on('quit', save);
}

/** 接着用这台设备上存着的对话。形状不对的在动到现在的之前就抛出。 */
async function take(key: string, stored: Stored | Left | null): Promise<void> {
    const usable = stored?.pairing === pairingOf(key) ? stored : null;
    const left = stored?.pairing === null ? stored.draft : null;
    const kept = recent(usable?.conversation ?? EMPTY, STORED_ITEMS);
    const waited = usable?.outgoing ?? [];
    // 都没存着的，是刚连上：输入框里现在的就是要留的
    const { text: words, files, quoted } = usable?.draft ?? left ?? drafted();
    await tidy([...waited.flatMap(({ attachments }) => attachments), ...files]);
    const queue = waited.map((one) => {
        const attachments = one.attachments.map(relocated);
        return { ...one, attachments, item: { ...one.item, files: attachments.map(asFile) } };
    });
    const written = { text: words, files: files.map(relocated), quoted };
    unsettled.clear();
    batch(() => {
        write(written);
        unfinished.set(usable?.unfinished ?? []);
        bootNow.set(null);
        conversation.set(kept);
        agentNow.set(usable?.agent ?? null);
        outgoing.set(queue);
        setbacks.set(new Map<string, Setback>());
        activity.set(IDLE);
        owedNow.set(false);
        missedNow.set(null);
        waiting.set(new Set<string>());
        linkNow.set('connecting');
        problemNow.set(null);
    });
}

/** 上次被断开以后没再连上就关了：留下的字和文件放回来，照旧说清原因。 */
function takeLeft(stored: Stored | Left | null): void {
    if (stored?.pairing !== null || untracked(account) !== null) return;
    const { text, files } = stored.draft;
    const mine = { text, files: files.map(relocated) };
    batch(() => {
        write(mine);
        dismissedNow.set(true);
    });
}

let saving: ReturnType<typeof setTimeout> | null = null;

function saveSoon(): void {
    saving ??= setTimeout(save, SAVE_AFTER_MS);
}

async function save(): Promise<void> {
    if (saving) clearTimeout(saving);
    saving = null;
    const current = account();
    if (!current || !loaded()) return;
    const stored: Stored = {
        pairing: pairingOf(current.key),
        conversation: recent(conversation(), STORED_ITEMS),
        agent: agentNow(),
        outgoing: outgoing(),
        draft: drafted(),
        unfinished: unfinished(),
    };
    await Storage.setItem(STORED, JSON.stringify(stored));
}

/** 又多知道一个能连到 Bot 的地址时叫：等着重连的不用再等。 */
let heard = () => {};

/** 等到有更好的路通了；不用等了时为 false。 */
async function better(current: Bot, stop: AbortSignal): Promise<boolean> {
    while (!stop.aborted) {
        if (await current.better(stop)) return !stop.aborted;
        await sleep(BETTER_AGAIN_MS, stop);
    }
    return false;
}

/**
 * 一直连着，断了就重连，直到不再需要。等着重连时别的请求通了，就不再等。连着的时候有更好的路通了，马上重连换过去，不算
 * 断了；没换成的话，这个网络里不再换。
 */
async function follow(current: Bot, signal: AbortSignal): Promise<void> {
    let pause = 0;
    /** 为了换掉它才重连的那条路。 */
    let leaving: Route | null = null;
    let content = false;
    let deaf = () => {};
    signal.addEventListener('abort', () => deaf());
    while (!signal.aborted) {
        let outdated = false;
        const swap = new AbortController();
        const over = AbortSignal.any([signal, swap.signal]);
        try {
            let first = true;
            for await (const update of current.updates(conversation().cursor, over)) {
                if (signal.aborted) return;
                pause = 0;
                deaf();
                receive(update, first);
                if (first) {
                    deliverNow();
                    content ||= leaving === current.route;
                    leaving = null;
                    if (!content) void better(current, over).then((yes) => yes && swap.abort());
                }
                first = false;
            }
        } catch (error) {
            if (signal.aborted) return;
            const { code, message } = error instanceof BotError ? error : {};
            if (code === 'unpaired') return dismiss();
            outdated = code === 'unsupported_version' || code === 'clock';
            if (outdated) problemNow.set(message!);
        }
        if (signal.aborted) return;
        if (swap.signal.aborted) {
            leaving = current.route;
            continue;
        }
        swap.abort();
        linkNow.set('lost');
        // 也许是那台电脑换了 IP，听它现在在哪里
        if (untracked(isLocal)) {
            deaf();
            deaf = listen();
        }
        const one = untracked(sending);
        caught ??= { one, passed: one && passedOf(one.files) };
        pause = outdated
            ? OUTDATED_AGAIN_MS
            : Math.min(Math.max(pause * 2, RETRY_MS), RETRY_MAX_MS);
        const reachable = new AbortController();
        current.onAnswer = () => reachable.abort();
        heard = () => reachable.abort();
        await sleep(pause, AbortSignal.any([signal, reachable.signal]));
        heard = () => {};
        current.onAnswer = null;
    }
}

/** Bot 那里断开了这台设备，还没再连上。 */
const dismissedNow = signal(false);
export const dismissed = () => dismissedNow();

/** Bot 不认这台设备了：对话从这里删掉。写了没发出去的是自己的，留在输入框里，再连上接着发。 */
function dismiss(): void {
    const queue = untracked(outgoing);
    const text = [...queue.map(({ item }) => item.text), untracked(draft)]
        .filter((words) => words.trim() !== '')
        .join('\n');
    const files = [...queue.flatMap(({ attachments }) => attachments), ...untracked(attached)];
    batch(() => {
        signOut();
        forget({ text, files });
        dismissedNow.set(true);
    });
}

/** 连上一个 Bot，原来连着的那个不要了。没存下来时抛出，原来的照旧。 */
export async function enter(next: Account): Promise<void> {
    await keep(next);
    // 被断开以后留着的，接着写
    const mine = untracked(() =>
        account() === null ? { text: draft(), files: attached() } : BLANK,
    );
    batch(() => {
        signIn(next);
        forget(mine);
        dismissedNow.set(false);
    });
}

/** 换成同一个 Bot 的新地址，对话接着聊。没存下来时抛出，原来的照旧。 */
export async function relocate(next: Account): Promise<void> {
    await keep(next);
    use(next);
    redialed.update((times) => times + 1);
}

/** 从另一个地址连上了，之后的请求也去那里。没存下来也不要紧，下次打开再找一次。 */
function shift(next: Account): void {
    use(next);
    keep(next).catch((error: unknown) => console.warn(`换了的地址没存下来：${String(error)}`));
}

function use(next: Account): void {
    const current = connected();
    batch(() => {
        leave(current.account.base);
        current.account = next;
        moveTo(next);
    });
}

/** 对话、没送到的和看过的图片都从手机上删掉，从对话重新开始；输入框里只剩 `mine`，也存着，这时关掉 App 也不丢。 */
function forget(mine: Draft): void {
    if (saving) clearTimeout(saving);
    saving = null;
    sending()?.stop.abort();
    outgoing.set([]);
    write(mine);
    unfinished.set([]);
    void tidy(mine.files);
    agentNow.set(null);
    releaseNow.set(null);
    startOver();
    void Storage.setItem(STORED, JSON.stringify({ pairing: null, draft: mine } satisfies Left));
    remember(null);
    forgetDownloads();
    Away.forget();
}

/** 收下一帧。接上连接之后新到的几句，一句一句地出现。 */
function receive(update: AppUpdate, first: boolean): void {
    frames += 1;
    for (const item of update.items ?? []) pushedIn.set(item, frames);
    const opening = bootNow() === null;
    let spoken = '';
    let news: readonly AppItem[] = [];
    batch(() => {
        const before = conversation();
        const known = new Set(before.items.map(({ id }) => id));
        const fresh = first ? [] : (update.items ?? []).filter(({ id }) => !known.has(id));
        for (const { id } of fresh) if (!isSending(id)) arrivals.add(id);
        // 接不上时整页都给，比原来最后一条还早的不是新的
        const latest = before.items.at(-1)?.seq ?? -1;
        if (!opening) {
            news = (update.items ?? []).filter(
                ({ id, seq }) => seq > latest && !known.has(id) && !isSending(id),
            );
        }
        conversation.set(received(before, update));
        const replies = fresh.filter(({ side }) => side === 'theirs');
        hold(replies);
        spoken = replies.map(({ text }) => text).join('');
        for (const item of update.items ?? []) settle(item);
        const oldest = before.items[0]?.seq ?? 0;
        if (extending) early.push(...(update.items ?? []).filter(({ seq }) => seq < oldest));
        if (update.now) {
            told += 1;
            activity.set(update.now);
            owedNow.set(false);
        }
        if (update.agent) agentNow.set(update.agent);
        if (update.release !== undefined) releaseNow.set(update.release);
        if (update.boot) bootNow.set(update.boot);
        if (update.server) remember(update.server);
        if (update.clock) setBotClock(update.clock);
        linkNow.set('online');
        problemNow.set(null);
    });
    const { happened = [] } = update;
    if (spoken || happened.length > 0) noticing({ happened, spoken });
    if (news.length > 0) for (const tell of telling) tell(news, first);
    if (update.picture) showing();
    if (first) {
        // 断线时没拿到的
        downloadAgain();
        if (missedNow() !== null) void loadEarlier();
    }
    if (first || update.changed) {
        for (const tell of changing) tell(first ? null : update.changed!);
    }
    // 只是进度变了不用存；位置旧一点也没关系，下次多补几条
    if (update.items || update.reset || update.agent) saveSoon();
}

let releasing = false;

/** 先不显示，隔一会儿放出来一句。 */
function hold(items: readonly AppItem[]): void {
    if (items.length === 0) return;
    waiting.update((held) => new Set([...held, ...items.map(({ id }) => id)]));
    if (releasing) return;
    releasing = true;
    const next = () => {
        const [id, ...rest] = waiting();
        if (id !== undefined) waiting.set(new Set(rest));
        if (rest.length > 0) setTimeout(next, REVEAL_NEXT_MS);
        else releasing = false;
    };
    setTimeout(next, REVEAL_FIRST_MS);
}

/** 翻页期间变了的、比存着的还早的消息。 */
let early: AppItem[] = [];
let extending: Promise<void> | null = null;
/** 更早的连着几次没读到。 */
let misses = 0;
let earlierSoon: ReturnType<typeof setTimeout> | undefined;
/** 更早的没读到的原因；还会自己再读，或者读到了时为 null。 */
const missedNow = signal<string | null>(null);
export const missedEarlier = () => missedNow();

/** 往前翻一页，正在翻就等那一页。没读到时自己再读几次，都没有就说明原因；断线的等连上了再读。 */
export function loadEarlier(count?: number): Promise<void> {
    extending ??= extend(count).finally(() => (extending = null));
    return extending;
}

/** 一直翻到 `seq` 这一条，返回翻到了没有。 */
export async function loadBackTo(seq: number): Promise<boolean> {
    for (;;) {
        const oldest = conversation().items[0];
        if (!oldest || oldest.seq <= seq) return oldest !== undefined;
        await loadEarlier(MOST_EARLIER);
        if (conversation().items[0]?.id === oldest.id) return false;
    }
}

/** 更早的里面哪几条写着这段字，从晚到早。 */
export async function findEarlier(words: string): Promise<readonly number[]> {
    const { items, more } = conversation();
    if (!more || !items[0]) return [];
    const query = `words=${encodeURIComponent(words)}&before=${items[0].seq}`;
    return (await connected().get<AppFound>(`/find?${query}`)).seqs;
}

async function extend(count?: number): Promise<void> {
    clearTimeout(earlierSoon);
    // 对话换过一遍，也许已经没有更早的了
    missedNow.set(null);
    const oldest = conversation().items[0];
    if (!oldest || !conversation().more) return;
    early = [];
    try {
        const limit = count === undefined ? '' : `&limit=${count}`;
        const page = await connected().get<AppPage>(`/items?before=${oldest.seq}${limit}`);
        // 期间整个换过一遍的话，这一页就接不上了
        if (conversation().items[0]?.id === oldest.id) {
            conversation.update((before) => extended(before, page, early));
        }
        misses = 0;
    } catch (error) {
        console.warn(`更早的消息读取失败：${String(error)}`);
        misses += 1;
        if (linkNow() === 'online' && misses < EARLIER_TRIES) {
            earlierSoon = setTimeout(() => void loadEarlier(), EARLIER_AGAIN_MS);
        } else {
            misses = 0;
            missedNow.set(reasonOf(error));
        }
    }
}

/**
 * 把输入框里写好的发出去：马上显示，再送给 Bot，输入框同时清空。
 *
 * @param said - 她在这之前随口说过、智能体还不知道的话。
 * @returns 这一条的编号。
 */
export function send(said: readonly string[]): string {
    const [text, attachments, quoted] = [draft().trim(), attached(), quoting()];
    const item: AppItem = {
        id: crypto.randomUUID(),
        seq: Number.MAX_SAFE_INTEGER,
        at: Date.now(),
        side: 'mine',
        kind: 'text',
        text,
        files: attachments.map(asFile),
        via: null,
        state: null,
        ...(quoted ? { quoted } : {}),
    };
    arrivals.add(item.id);
    batch(() => {
        outgoing.update((all) => [...all, { item, attachments, failure: null, said }]);
        lastSentNow.set(item.id);
        write(BLANK);
    });
    void save();
    void deliver();
    return item.id;
}

/** 停下不送的再送。 */
export function resend(id: string): void {
    forgetUploads(outgoing().find(({ item }) => item.id === id)?.attachments ?? []);
    halt(id, null);
    void deliver();
}

/** 还没送到的不发了，正在送也停下。刚好已经被 Bot 收下的话，它会照常出现在对话里。 */
export function discard(id: string): void {
    const now = sending();
    if (now?.id === id) now.stop.abort();
    drop(remove(id)?.attachments ?? []);
    saveSoon();
}

/** 从还没送到的里面拿掉一条；本来就不在里面时为 null。 */
function remove(id: string): Outgoing | null {
    const one = outgoing().find(({ item }) => item.id === id);
    if (!one) return null;
    batch(() => {
        outgoing.update((all) => all.filter((other) => other !== one));
        setBack(id, null);
    });
    return one;
}

/** 停下不送，写明原因；`reason` 为 null 时重新开始送。 */
function halt(id: string, reason: string | null): void {
    batch(() => {
        outgoing.update((all) =>
            all.map((one) => (one.item.id === id ? { ...one, failure: reason } : one)),
        );
        setBack(id, null);
    });
    saveSoon();
}

function setBack(id: string, setback: Setback | null): void {
    if (!setback && !setbacks().has(id)) return;
    setbacks.update((all) => {
        const next = new Map(all);
        if (setback) next.set(id, setback);
        else next.delete(id);
        return next;
    });
}

/** 停下正在回的这一次。 */
export async function stop(): Promise<void> {
    await connected().post('/stop', {});
}

/**
 * 做一件卡片或者页面上能做的事，等到做完。断线、太久没有回应时拿同一个编号接着问，不会重复做。对话里换了的和
 * 多出来的马上放上，不等推送。
 *
 * @param what - 约定里给的 `act`。
 * @param values - 对方填的或者挑的。
 * @param page - 正开着的那一页；从对话里点的省略。
 * @throws 没做成，或者问不到做没做成；消息可以直接给人看。
 */
export async function act(
    what: string,
    values: readonly string[],
    page?: string,
): Promise<AppActed> {
    const current = connected();
    const key = JSON.stringify([page, what, values]);
    const before = unsettled.get(key);
    const id = before?.id ?? crypto.randomUUID();
    let boot = before?.boot;
    let lost = 0;
    const since = frames;
    for (;;) {
        let pause: number | undefined = ASK_AGAIN_MS;
        let acted: AppActed | null = null;
        try {
            const deed = { id, act: what, values, page, boot };
            // 不知道 Bot 是哪一次启动的就不能发：没有回答时没法再问
            boot ??= bootNow() ?? undefined;
            if (boot === undefined) throw new Error('尚未连接');
            acted = await current.act(deed);
            lost = 0;
        } catch (error) {
            if (error instanceof BotError && error.code !== UNREACHABLE) {
                unsettled.delete(key);
                if (error.code === 'unpaired' && untracked(bot) === current) dismiss();
                throw error;
            }
            pause = LOST_AGAIN_MS[lost];
            lost += 1;
            if (pause === undefined) {
                if (boot !== undefined) unsettled.set(key, { id, boot });
                throw new Error(reasonOf(error));
            }
        }
        if (acted) {
            // 做成了一件，之前没问到的那些再点就是另一回事了
            unsettled.clear();
            place(acted.items ?? [], since);
            return acted;
        }
        await sleep(pause);
    }
}

/**
 * 在一条消息上贴一个表情，或者撤掉，只动自己的那一份。马上画上，没成时再改回来。
 *
 * @throws 没成的原因。
 */
export async function react(id: string, emoji: string, on: boolean): Promise<void> {
    const seq = conversation().items.find((item) => item.id === id)?.seq;
    if (seq === undefined) return;
    const since = frames;
    const change = (add: boolean) =>
        conversation.update((before) => ({
            ...before,
            items: before.items.map((item) => {
                if (item.id !== id) return item;
                return { ...item, reactions: reacted(item.reactions ?? [], emoji, add) };
            }),
        }));
    change(on);
    try {
        const { item } = await connected().post<AppReacted>('/reactions', { seq, emoji, on });
        place([item], since);
    } catch (error) {
        change(!on);
        throw error;
    }
}

/** 推送来的第几帧，和每一条是第几帧给的。 */
let frames = 0;
const pushedIn = new WeakMap<AppItem, number>();

/** 做完一件事之后，对话里换了的和多出来的。`since` 那一帧以后推送给过的更新，不用这里的。 */
function place(answered: readonly AppItem[], since: number): void {
    const before = conversation();
    const newer = before.items.filter((item) => (pushedIn.get(item) ?? 0) > since);
    const kept = new Set(newer.map(({ id }) => id));
    const items = answered.filter(({ id }) => !kept.has(id));
    if (items.length === 0) return;
    const known = new Set(before.items.map(({ id }) => id));
    const after = placed(before, items);
    for (const { id } of after.items) if (!known.has(id)) arrivals.add(id);
    conversation.set(after);
    saveSoon();
}

/** Bot 收下的一条；推送先到的话已经有了，而且更新。 */
function accept(item: AppItem): void {
    batch(() => {
        const before = conversation();
        if (!before.items.some(({ id }) => id === item.id)) {
            conversation.set({ ...before, items: [...before.items, item] });
        }
        settle(item);
    });
    saveSoon();
}

/** 这一条已经在 Bot 那里了，不用再送。 */
function settle({ id, files }: AppItem): void {
    const one = outgoing().length > 0 && remove(id);
    if (one) handOver(one.attachments, files);
}

/** 正在送的一条和它带的文件，撤掉它时中断。 */
const sending = signal<{
    readonly id: string;
    readonly files: readonly Attachment[];
    readonly stop: AbortController;
} | null>(null);
let waking: ReturnType<typeof setTimeout> | undefined;

/** 正在送的走的是断了的那条路，换一条马上再送；iPhone 上由系统送，它自己会换。 */
function sendAnew(): void {
    if (platform.os !== 'ios') untracked(sending)?.stop.abort();
}

/** 推送断开的时候正在送的，和那时候传了多少。 */
let caught: { readonly one: ReturnType<typeof sending>; readonly passed: number | null } | null =
    null;

/** 刚连上：还要再送的都不用等了。断开以前就在送、断开以后一点没动的，走的是断了的那条路，也马上再送。 */
function deliverNow(): void {
    const one = untracked(sending);
    if (one && caught?.one === one && caught.passed === passedOf(one.files)) sendAnew();
    caught = null;
    if (setbacks().size > 0) {
        setbacks.update((all) => new Map([...all].map(([id, one]) => [id, { ...one, until: 0 }])));
    }
    void deliver();
}

/**
 * 按顺序送还没送到的，前面的文件传完才轮到后面的：跟在文件后面的多半是说它的话，先到了就对不上。连不上时都等着；连着却
 * 没送成的那一条先让到一边，不挡住后面的。
 */
async function deliver(): Promise<void> {
    if (untracked(sending)) return;
    clearTimeout(waking);
    while (account()) {
        const queue = outgoing().filter(({ failure }) => failure === null);
        if (queue.length === 0) return;
        const due = ({ item }: Outgoing) => setbacks().get(item.id)?.until ?? 0;
        const next = queue.find((one) => due(one) <= Date.now());
        if (!next) {
            waking = setTimeout(deliver, Math.min(...queue.map(due)) - Date.now());
            return;
        }
        const stop = new AbortController();
        sending.set({ id: next.item.id, files: next.attachments, stop });
        try {
            await sendOne(next, stop.signal);
        } catch (error) {
            if (!stop.signal.aborted) stumble(next, error);
        } finally {
            sending.set(null);
        }
    }
}

async function sendOne(one: Outgoing, stop: AbortSignal): Promise<void> {
    const bot = connected();
    const { item, attachments, said } = one;
    const files = await uploadAll(bot, attachments, stop);
    const body = {
        id: item.id,
        text: item.text,
        files: files.map(({ id }) => id),
        said,
        quoted: item.quoted?.seq,
    };
    const before = told;
    const accepted = await handIn<AppAccepted>(bot, item.id, '/messages', body, stop);
    batch(() => {
        // 对话里不显示的，也不用再送
        if (accepted.item) accept(accepted.item);
        else remove(item.id);
        // 路上推送已经说过她在做什么的，听推送的
        if (accepted.busy && told === before) owedNow.set(true);
    });
}

/** 没送成：再送也一样的停下；连不上的一起等；连着却没成的，自己隔一会儿再送。 */
function stumble({ item: { id }, attachments }: Outgoing, error: unknown): void {
    const answered = error instanceof BotError && error.code !== UNREACHABLE;
    if (answered && error.code === 'unpaired') dismiss();
    // 不让连了，或者推送先告诉我们它已经到了
    if (!isSending(id)) return;
    if (hopeless(error)) return halt(id, (error as Error).message);
    if (!answered && linkNow() !== 'online') {
        const [reason, until] = [reasonOf(error), Date.now() + RESEND_MS];
        batch(() => {
            for (const { item, failure } of outgoing()) {
                const tries = setbacks().get(item.id)?.tries ?? 0;
                if (failure === null) setBack(item.id, { reason, tries, until });
            }
        });
        return;
    }
    const reason =
        error instanceof BotError
            ? error.message
            : attachments.length > 0
              ? '文件上传失败'
              : 'Lilith 没有回应';
    const tries = setbacks().get(id)?.tries ?? 0;
    const pause = SETBACK_MS[tries];
    if (pause === undefined) return halt(id, reason);
    setBack(id, { reason, tries: tries + 1, until: Date.now() + pause });
}

/** 还没送到的文件，写成对话里的样子。 */
function asFile({ key, name, mime, size, src, picture }: Attachment): AppFile {
    return {
        id: key,
        name,
        mime,
        size,
        url: src,
        ...(picture ? { preview: { url: src, ...picture } } : {}),
    };
}

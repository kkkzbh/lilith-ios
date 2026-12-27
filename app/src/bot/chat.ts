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
    AppFile,
    AppHappening,
    AppItem,
    AppNow,
    AppPage,
    AppUpdate,
} from '../../../src/host/app/contract';
import { startOver } from '../routes';
import { account, signIn, signOut } from './account';
import { type Account, Bot, BotError, reasonOf, UNREACHABLE } from './client';
import { EMPTY, extended, placed, received, recent, type Conversation } from './conversation';
import { downloadAgain, forgetDownloads, unpack } from './downloads';
import { attached, BLANK, draft, type Draft, write } from './draft';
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
import { type Row, rowsOf } from './rows';
import { unfinished } from './unfinished';

const STORED = 'chat';
/** 手机上存最近这么多条，打开时马上有得看。 */
const STORED_ITEMS = 80;
const SAVE_AFTER_MS = 800;
/** 断开后隔多久重连（毫秒），连不上就越隔越久。 */
const [RETRY_MS, RETRY_MAX_MS] = [1_000, 15_000];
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
    /** 是哪个 Bot 的；换了一个就不能用了。 */
    readonly base: string;
    readonly conversation: Conversation;
    readonly agent: AppAgent | null;
    readonly outgoing: readonly Outgoing[];
    /** 和要送的一次写完：刚发出去就断电，重开也不会又在输入框里。 */
    readonly draft: Draft;
    /** 页面里填到一半的。 */
    readonly unfinished: ReturnType<typeof unfinished>;
}

/** - `connecting`：正在连；`online`：连着；`lost`：断开了，正在重连。 */
export type Link = 'connecting' | 'online' | 'lost';

const conversation = signal<Conversation>(EMPTY);
const outgoing = signal<readonly Outgoing[]>([]);
const setbacks = signal<ReadonlyMap<string, Setback>>(new Map());
const agentNow = signal<AppAgent | null>(null);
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
const loadedFor = signal<Account | null>(null);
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
export const now = () => activity();
export const link = () => linkNow();
/** 正在回话，或者在想怎么回。断线时不知道它停没停，当作没有。 */
export const replying = () => linkNow() !== 'lost' && activity().doing !== null;
export const boot = () => bootNow();
export const loaded = computed(() => account() !== null && loadedFor() === account());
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
/** 还在送的消息的编号。 */
export const unsent = computed<readonly string[]>(() =>
    outgoing().flatMap(({ item, failure }) => (failure === null ? [item.id] : [])),
);
/** 有没有等着对方回应的事。 */
export const asking = computed(() =>
    conversation().items.some(({ card }) => card?.until !== undefined && card.until > Date.now()),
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

/** 还在送的一条，上一次没送成的原因；一直顺利时为 null。 */
export function setbackOf(id: string): string | null {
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

const keyNow = computed(() => account()?.key);
const bot = computed(() => (keyNow() === undefined ? null : new Bot(untracked(account)!)));

/** 连着的 Bot；只在连着时才看得到的界面里用。断开和换成别的 Bot 时界面整个换掉，所以不跟着它变。 */
export function connected(): Bot {
    return untracked(bot)!;
}

/** 从打开 App 起一直跟着连上的 Bot 走。在界面的入口里叫一次。 */
export function startChat(): void {
    const unpacked = unpack();
    const over = signal<Accessor<boolean>>(() => true);
    void Away.over().then((read) => over.set(read));
    /**
     * 手机上看不见、系统也不再给工夫时不连：连接会被掐断，回到前台再接着补。电脑上最小化了也连着，好提醒新到的话。换了
     * 网络、电脑睡醒了都重新连。
     */
    const reach = computed(() =>
        lifecycle() === 'background' && over()() && !platform.desktop
            ? null
            : `${network().kind} ${wakeCount()}`,
    );
    effect(() => {
        const current = account();
        if (!current || untracked(loadedFor) === current) return;
        void unpacked
            .then(() => load(current))
            .then(() => {
                loadedFor.set(current);
                void deliver();
            });
    });
    effect(() => {
        // Bot 搬了家也重新连
        const current = account() && bot();
        if (!current || !loaded() || reach() === null) return;
        const stop = new AbortController();
        void untracked(() => follow(current, stop.signal));
        return () => {
            stop.abort();
            // 自己断的不算断了，可是也不再连着
            if (untracked(linkNow) === 'online') linkNow.set('connecting');
        };
    });
    effect(() => {
        if (!loaded()) return;
        draft();
        attached();
        unfinished();
        untracked(saveSoon);
    });
    effect(() => {
        if (lifecycle() === 'background') untracked(save);
    });
    Application.on('quit', save);
}

/** 读出手机上存着的对话。 */
async function load({ base }: Account): Promise<void> {
    const text = await Storage.getItem(STORED);
    const stored = text ? (JSON.parse(text) as Stored) : null;
    const usable = stored?.base === base ? stored : null;
    const left = (usable?.outgoing ?? []).map((one) => {
        const attachments = one.attachments.map(relocated);
        return { ...one, attachments, item: { ...one.item, files: attachments.map(asFile) } };
    });
    const { text: words, files } = usable?.draft ?? BLANK;
    const written = { text: words, files: files.map(relocated) };
    tidy([...left.flatMap(({ attachments }) => attachments), ...written.files]);
    unsettled.clear();
    batch(() => {
        write(written);
        unfinished.set(usable?.unfinished ?? []);
        bootNow.set(null);
        conversation.set(usable?.conversation ?? EMPTY);
        agentNow.set(usable?.agent ?? null);
        outgoing.set(left);
        setbacks.set(new Map<string, Setback>());
        activity.set(IDLE);
        owedNow.set(false);
        missedNow.set(null);
        waiting.set(new Set<string>());
        linkNow.set('connecting');
        problemNow.set(null);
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
        base: current.base,
        conversation: recent(conversation(), STORED_ITEMS),
        agent: agentNow(),
        outgoing: outgoing(),
        draft: { text: draft(), files: attached() },
        unfinished: unfinished(),
    };
    await Storage.setItem(STORED, JSON.stringify(stored));
}

/** 一直连着，断了就重连，直到不再需要。等着重连时别的请求通了，就不再等。 */
async function follow(current: Bot, signal: AbortSignal): Promise<void> {
    let pause = 0;
    while (!signal.aborted) {
        let outdated = false;
        try {
            let first = true;
            for await (const update of current.updates(conversation().cursor, signal)) {
                if (signal.aborted) return;
                pause = 0;
                receive(update, first);
                if (first) deliverNow();
                first = false;
            }
        } catch (error) {
            if (signal.aborted) return;
            const { code, message } = error instanceof BotError ? error : {};
            if (code === 'unpaired') return leave();
            outdated = code === 'unsupported_version';
            if (outdated) problemNow.set(message!);
        }
        if (signal.aborted) return;
        linkNow.set('lost');
        pause = outdated
            ? OUTDATED_AGAIN_MS
            : Math.min(Math.max(pause * 2, RETRY_MS), RETRY_MAX_MS);
        const reachable = new AbortController();
        current.onAnswer = () => reachable.abort();
        await sleep(pause, AbortSignal.any([signal, reachable.signal]));
        current.onAnswer = null;
    }
}

/** 断开这台设备。 */
export function leave(): void {
    signOut();
    forget();
}

/** 连上一个 Bot，原来连着的那个不要了。没存下来时抛出，原来的照旧。 */
export function enter(next: Account): void {
    batch(() => {
        signIn(next);
        forget();
    });
}

/** 换成同一个 Bot 的新地址，对话接着聊。没存下来时抛出，原来的照旧。 */
export function relocate(next: Account): void {
    batch(() => {
        signIn(next);
        connected().account = next;
        if (untracked(loadedFor)) loadedFor.set(next);
    });
    // 存着的写着是哪个地址的，和钥匙串里的对不上就读不回来
    void save();
}

/** 对话、没送到的和看过的图片都从手机上删掉，从对话重新开始。 */
function forget(): void {
    if (saving) clearTimeout(saving);
    saving = null;
    sending()?.stop.abort();
    outgoing.set([]);
    write(BLANK);
    unfinished.set([]);
    tidy([]);
    startOver();
    void Storage.removeItem(STORED);
    forgetDownloads();
    Away.forget();
}

/** 收下一帧。接上连接之后新到的几句，一句一句地出现。 */
function receive(update: AppUpdate, first: boolean): void {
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
        if (update.boot) bootNow.set(update.boot);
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
let extending = false;
/** 更早的连着几次没读到。 */
let misses = 0;
let earlierSoon: ReturnType<typeof setTimeout> | undefined;
/** 更早的没读到的原因；还会自己再读，或者读到了时为 null。 */
const missedNow = signal<string | null>(null);
export const missedEarlier = () => missedNow();

/** 往前翻一页。没读到时自己再读几次，都没有就说明原因；断线的等连上了再读。 */
export async function loadEarlier(): Promise<void> {
    const oldest = conversation().items[0];
    if (extending || !oldest || !conversation().more) return;
    clearTimeout(earlierSoon);
    missedNow.set(null);
    extending = true;
    early = [];
    try {
        const page = await connected().get<AppPage>(`/items?before=${oldest.seq}`);
        // 期间整个换过一遍的话，这一页就接不上了
        if (conversation().items[0]?.id === oldest.id) {
            conversation.update((before) => extended(before, page, early));
        }
        misses = 0;
    } catch (error) {
        console.warn(`更早的没读到：${String(error)}`);
        misses += 1;
        if (linkNow() === 'online' && misses < EARLIER_TRIES) {
            earlierSoon = setTimeout(() => void loadEarlier(), EARLIER_AGAIN_MS);
        } else {
            misses = 0;
            missedNow.set(reasonOf(error));
        }
    } finally {
        extending = false;
    }
}

/**
 * 把输入框里写好的发出去：马上显示，再送给 Bot，输入框同时清空。
 *
 * @param said - 她在这之前随口说过、智能体还不知道的话。
 * @returns 这一条的编号。
 */
export function send(said: readonly string[]): string {
    const [text, attachments] = [draft().trim(), attached()];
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
 * @param closed - 对方关掉了那一页时中断，不再等。
 * @throws 没做成、问不到做没做成，或者不再等了；消息可以直接给人看。
 */
export async function act(
    what: string,
    values: readonly string[],
    page?: string,
    closed?: AbortSignal,
): Promise<AppActed> {
    const current = connected();
    const key = JSON.stringify([page, what, values]);
    const before = unsettled.get(key);
    const id = before?.id ?? crypto.randomUUID();
    let boot = before?.boot;
    let lost = 0;
    for (;;) {
        let pause: number | undefined = ASK_AGAIN_MS;
        let acted: AppActed | null = null;
        try {
            const deed = { id, act: what, values, page, boot };
            // 不知道 Bot 是哪一次启动的就不能发：没有回答时没法再问
            boot ??= bootNow() ?? undefined;
            if (boot === undefined) throw new Error('还没连上过');
            acted = await current.act(deed, closed);
            lost = 0;
        } catch (error) {
            if (closed?.aborted) throw error;
            if (error instanceof BotError && error.code !== UNREACHABLE) {
                unsettled.delete(key);
                if (error.code === 'unpaired' && untracked(bot) === current) leave();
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
            place(acted.items ?? []);
            return acted;
        }
        await sleep(pause, closed);
        closed?.throwIfAborted();
    }
}

/** 做完一件事之后，对话里换了的和多出来的。 */
function place(items: readonly AppItem[]): void {
    if (items.length === 0) return;
    const before = conversation();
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

/** 刚连上：还要再送的都不用等了。 */
function deliverNow(): void {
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
    const body = { id: item.id, text: item.text, files: files.map(({ id }) => id), said };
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
    if (answered && error.code === 'unpaired') leave();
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
              ? '文件没传上去'
              : 'Bot 没有回应';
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

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        const done = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', done);
            resolve();
        };
        const timer = setTimeout(done, ms);
        signal?.addEventListener('abort', done);
    });
}

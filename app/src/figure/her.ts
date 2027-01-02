/**
 * 站在桌面上的她怎么过这一阵：把对方在电脑上的情况、主对话里的动静告诉 `life.ts`，它决定什么姿势、什么时候开口；要说的话都
 * 经过 `mouth.ts` 排好，由 `speaker.ts` 说出来。她在哪里、多大归 `desktop.ts`。
 *
 * 出声是为了对方不用转过来看：对着她说话时她出声回，她主动找对方时出声，一起玩游戏、眼睛在画面上时出声。对方正看着字，或者
 * 耳朵正忙着时只出字：在对话里打字聊，在看视频，在开会。
 */
import { type Accessor, batch, computed, effect, signal, Storage, untracked } from 'nsh';
import { Window } from 'nsh/desktop';
import { Desk, type Doing, Ears, Files } from 'lilith-native';
import type { AppItem, AppLife, AppMoment, AppSpeech } from '../../../src/host/app/contract';
import { Unseen } from '../../../src/host/app/notices';
import { agent, connected, lastSent, link, onNews, replying } from '../bot/chat';
import { download, picture } from '../bot/downloads';
import { recall } from '../bot/kept';
import { besides, wordsIn } from '../bot/words';
import { away, beside, muted, noteSaid, onDesktop, prefetch, takeSaid } from '../portrait/live';
import { place } from '../place';
import { chatShown } from '../routes';
import { can, drop, held, lift, out, pose, seated, sized } from './desktop';
import { type Around, type Days, Life } from './life';
import { Mouth, type Speech, type Spoken, toPage } from './mouth';
import { hushed, interrupted, playing, rehearsal, spirit, spokeUp, startPlaying } from './playing';
import { type Sound, Speaker } from './speaker';

/** 隔多久看一次她该做什么，隔多久记一次对方还在（毫秒）。 */
const [TICK_MS, SEEN_MS] = [5_000, 10 * 60_000];
/** 在对话里或者别处打字之后，多久以内算还在那边看着（毫秒）。 */
const READING_MS = 2 * 60_000;
/** 对她说了话之后，多久以内她说的算回答（毫秒）。 */
const ANSWER_MS = 2 * 60_000;
/** 刚站出来时等台词最多等多久（毫秒），没有台词也能站着。 */
const LINES_WAIT_MS = 3_000;
/** 声音还没准备好时最多等多久（毫秒）：放录好的，趁空当插话，对方在等回答，她自己找对方说话。 */
const [RECORDED_WAIT_MS, ASIDE_WAIT_MS, ANSWER_WAIT_MS, VISIT_WAIT_MS] = [
    1_500, 500, 3_000, 20_000,
];
/** 鼠标在她身上活动时，隔多久叫一次耳机（毫秒）。 */
const NEAR_MS = 5_000;

/** 存在电脑上的：戴着什么，上次见到对方是什么时候，一天只做一次的事上次是哪天。 */
interface Diary {
    readonly trinkets: Readonly<Record<string, string>>;
    readonly seenAt: number | null;
    readonly days: Days;
}
const DIARY = 'figure-diary';
const diary = signal<Diary | null>(null);
function note(change: Partial<Diary>): void {
    const kept = diary();
    if (!kept) return;
    diary.set({ ...kept, ...change });
    void Storage.setItem(DIARY, JSON.stringify(diary()));
}

const doing = signal<Accessor<Doing> | null>(null);
const QUIET: Doing = { activity: null, music: false, watching: false, meeting: false };
const doingNow = () => doing()?.() ?? QUIET;
const aroundNow = (): Around => {
    const { activity = null, music, meeting } = doingNow();
    return { away: away(), activity, music, meeting };
};

/** 她平时说的话，在本机的地址；没有、还没下载好时为 null。 */
const lifeSrc = computed(() => {
    const source = out() ? agent()?.portrait?.life : null;
    return source ? picture(connected(), source)() : null;
});
const lifeRead = signal<{ readonly src: string; readonly told: AppLife } | null>(null);
const SILENT: AppLife = { looks: {}, lines: {}, topics: [], trinkets: {} };
const told = computed(() => {
    const read = lifeRead();
    return read !== null && read.src === lifeSrc() ? read.told : null;
});
/** 对方能点着和她说的话，和她能戴的配饰。 */
/** 对方在开会，来的话她先收着。 */
const discreetNow = signal(false);
export const discreet = () => discreetNow();

export const topics = () => told()?.topics ?? [];
export const wardrobe = () => told()?.trinkets ?? {};

/** 正戴着的，按戴在哪里分；戴上或者摘下一件。 */
const worn = () => diary()?.trinkets ?? {};
export const wearing = (place: string, name: string) => worn()[place] === name;
export function adorn(place: string, name: string): void {
    const { [place]: before, ...others } = worn();
    note({ trinkets: before === name ? others : { ...others, [place]: name } });
}
/** 画她时用的名字。换了皮肤，没有的那件不画。 */
export const trinkets = computed(() => Object.values(worn()));
/** 她戴着这几件时的静态图在本机的地址；什么都没戴、皮肤没带这些图，或者还没下载好时为 null。 */
export const dressed = computed(() => {
    const folder = agent()?.portrait?.dressed;
    if (!folder || trinkets().length === 0) return null;
    const name = encodeURIComponent(trinkets().toSorted().join('+'));
    return picture(connected(), `${folder}${name}.png`)();
});

const actNow = signal<{ readonly name: string } | null>(null);
/** 最近要她做的一个动作，每次都是新的。 */
export const act = () => actNow();
export const music = () => doingNow().music;
/** 正在回话，或者在想怎么回时，是想事情的样子。 */
export const mood = () => (replying() ? 'thinking' : spirit());

const speaker = new Speaker();
let life: Life | null = null;
let mouth: Mouth | null = null;
let elsewhereAt = -Infinity;
let talkedAt = -Infinity;
/** 在她身上的小输入框里说的，最近一条是哪一条。 */
let toHer: string | null = null;
/** 有个提醒到点了，写着是什么的那一条马上就来。 */
let due = false;
let nearAt = 0;

/** 对话正露在对方眼前：回答在那里看，她说话时不另出气泡。 */
export const reading = () =>
    chatShown() &&
    (place() === 'beside' ? !held() : (Window.get('main')?.state()?.focused ?? false));

/** 等台词等得够久了。 */
const late = signal(false);
/** 她站出来了；和已经画得出来，也有话可说了。 */
const here = computed(() => out() && diary() !== null);
const ready = computed(() => here() && sized() && (told() !== null || late()));

/** 从打开 App 起一直跟着走，在界面的入口里叫一次。 */
export function startHer(): void {
    void Desk.doing().then((read) => doing.set(read));
    void recall<Diary>(DIARY, (kept) =>
        diary.set({ trinkets: {}, seenAt: null, days: {}, ...kept }),
    );
    // 在桌面上换好，回到窗口里就要用
    effect(() => void dressed());
    effect(() => {
        const src = lifeSrc();
        const source = untracked(agent)?.portrait?.life;
        if (!src || !source) return;
        let current = true;
        void Files.read(src).then(
            (text) => {
                if (!current) return;
                lifeRead.set({ src, told: JSON.parse(text) as AppLife });
                void prefetch(source, text, () => current);
            },
            (error) => console.warn(`台词没读出来：${String(error)}`),
        );
        return () => (current = false);
    });
    effect(() => {
        if (!out()) return;
        const timer = setTimeout(() => late.set(true), LINES_WAIT_MS);
        return () => {
            clearTimeout(timer);
            late.set(false);
        };
    });
    effect(() => {
        if (here()) return untracked(begin);
    });
    effect(() => {
        if (ready()) untracked(appear);
        else untracked(() => life?.vanish());
    });
    effect(() => {
        const around = aroundNow();
        untracked(() => life?.onAround(around));
    });
    effect(() => {
        const on = seated();
        untracked(() => life?.setPerched(on));
    });
    effect(() => {
        if (!replying()) return;
        hushed();
        // 加载要好几秒，趁她想的时候做
        if (ready()) untracked(warmUp);
    });
    startPlaying({
        here,
        free: () => !mouth?.busy,
        audible: () => !doingNow().watching && !doingNow().meeting,
        onBegin(game, again) {
            life?.setPlaying(true);
            warmUp();
            if (!again) tell({ from: 'notice', text: `一起玩《${game}》` });
        },
        onEnd: () => life?.setPlaying(false),
        onSay: ({ id, text }) => tell({ from: 'aside', text, offer: id }),
        onBurst: () => life?.startle(),
        onProblem: (text) => tell({ from: 'notice', text }),
    });
    const apart = new Unseen();
    let sent = untracked(lastSent);
    effect(() => {
        const id = lastSent();
        if (id === null || id === sent) return;
        sent = id;
        apart.saidHere();
        untracked(() => addressed(id === toHer));
    });
    effect(() => {
        // 开会时声音会被对面听见
        if (muted() || doingNow().meeting) speaker.silence();
    });
    onNews((items, missed) => {
        const unseen = apart.among(items);
        if (!missed) return items.forEach(heard);
        const typed = items.findLast(({ side }) => side === 'mine');
        // 都是 Bot 记的时间，只互相比
        if (typed && items.at(-1)!.at - typed.at < READING_MS) elsewhereAt = Date.now();
        // 断开期间的早就过了念出来的时候，也别一句句从头说
        const speeches = unseen
            .flatMap((item) =>
                item.kind === 'reminder'
                    ? [{ from: 'bot' as const, text: item.text }]
                    : speechesOf(item),
            )
            .map((one) => ({ ...one, silent: true }));
        if (speeches.length === 0) return;
        life?.rouse();
        mouth?.catchUp(speeches);
    });
    onDesktop((occasion) => {
        if (occasion === 'due') return void (due = true);
        if (away()) return;
        const name = told()?.looks[occasion]?.act;
        if (!life?.happen(occasion) && name) actNow.set({ name });
    });
}

/** 她站出来了，到回去为止。这期间换了皮肤，过的还是这一阵，攒着的话也还在。 */
function begin(): () => void {
    const days = { ...diary()!.days };
    const mine = new Mouth(say);
    mouth = mine;
    const living = new Life({
        mouth: mine,
        can,
        told: () => told() ?? SILENT,
        pose,
        act: (name) => actNow.set({ name }),
        onDiscreet: (on) => discreetNow.set(on),
        onExchange,
        onMoment: (moment) => quietly('/moments', moment satisfies AppMoment),
        days,
        saveDays: () => note({ days: { ...days } }),
    });
    life = living;
    living.setPerched(seated());
    living.onAround(aroundNow());
    const timer = setInterval(() => {
        living.tick();
        if (!away() && Date.now() - (diary()?.seenAt ?? 0) >= SEEN_MS) seen();
    }, TICK_MS);
    if (ready()) appear();
    return () => {
        clearInterval(timer);
        if (!away()) seen();
        speaker.hush();
        life = mouth = null;
        actNow.set(null);
        discreetNow.set(false);
        // 下次出来先站着，不从躲着的地方开始
        pose('stand');
    };
}

/** 画得出来了。 */
function appear(): void {
    if (!life) return;
    const seenAt = diary()?.seenAt ?? Date.now();
    life.begin(Date.now() - seenAt);
    seen();
}

/** 这个钟点之前都见着对方。 */
const seen = () => note({ seenAt: Date.now() });

/** 主对话里刚来了一条。 */
function heard(item: AppItem): void {
    // 对方正在别处打字
    if (item.side === 'mine') elsewhereAt = Date.now();
    if (item.kind === 'reminder' && due) {
        due = false;
        life?.remind(item.text);
    }
    for (const speech of speechesOf(item)) tell(speech);
}

/** 主对话里的一条，她怎么说；不用说的为空。 */
function speechesOf(item: AppItem): readonly Speech[] {
    // 也发到了聊天软件的，对方在那边看；看着游戏说的，已经说过了
    if (item.side !== 'theirs' || item.via || item.spoken) return [];
    const words = wordsIn(item);
    const [recorded] = item.kind === 'voice' ? item.files : [];
    const more = item.card && words ? null : besides(item);
    return [
        ...(words
            ? [
                  {
                      from: 'bot' as const,
                      text: words,
                      seq: item.seq,
                      ...(recorded && { recording: recorded.url }),
                  },
              ]
            : []),
        ...(more ? [toPage(`发来${more}`)] : []),
    ];
}

/** 对方拖到她身上的东西没都带上，`why` 是为什么。 */
export const refuse = (why: string): void => tell({ from: 'notice', text: why, urgent: true });

/** 有话要说：睡着就先醒过来。 */
function tell(speech: Speech): void {
    life?.rouse();
    mouth?.tell(speech);
}

/** 让她说这一句。 */
function say(speech: Spoken): void {
    const { from, text, offer, silent, urgent } = speech;
    if (from === 'skin' && text) noteSaid(text);
    const { watching, meeting } = doingNow();
    const reading = from !== 'aside' && busyEyes();
    const listening = from === 'skin' || urgent || (!reading && !watching);
    void speaker.say(speech, {
        sound: listening && !silent && !meeting ? soundOf(speech) : null,
        polite: from !== 'skin' && from !== 'aside',
        onBegin: () => void (offer && quietly('/watch/said', { offer })),
        more: () => mouth?.following ?? false,
        onDone: () => {
            mouth?.spoken(speech.id);
            life?.onSpoken();
            spokeUp();
        },
    });
}

/** 这一句的声音从哪里来；本来就没有的为 null。 */
function soundOf({ recording, voice, offer, seq }: Spoken): Sound | null {
    const source = agent()?.portrait?.life;
    const recorded = recording ?? (voice && source ? beside(source, voice) : null);
    if (recorded) {
        return { fetch: () => download(connected(), recorded), patience: RECORDED_WAIT_MS };
    }
    if (offer) return { fetch: () => rehearsal(offer), patience: ASIDE_WAIT_MS };
    if (seq === undefined) return null;
    const waiting = Date.now() - talkedAt < ANSWER_MS;
    return {
        async fetch(stop) {
            const bot = connected();
            const { src } = await bot.post<AppSpeech>('/speech', { seq, mood: spirit() }, stop);
            return src && bot.url(src);
        },
        patience: waiting ? ANSWER_WAIT_MS : VISIT_WAIT_MS,
    };
}

/** 对方的眼睛在字上：刚在对话里，或者在别的设备上说过话。 */
const busyEyes = () => Date.now() - elsewhereAt < READING_MS;

/** 对方说话了；`aside` 是在她身上的小输入框里说的，不用看着字，她出声回。玩着游戏时眼睛在画面上，也一样。 */
function addressed(aside: boolean): void {
    elsewhereAt = aside || playing() ? -Infinity : Date.now();
    talkedAt = Date.now();
    interrupted();
    if (!life) return;
    life.talk();
    warmUp();
    if (link() === 'lost') tell({ from: 'notice', text: '连接断开，恢复后自动发送' });
}

/** 在她身上的小输入框里说一句，`send` 发出去，返回是哪一条。 */
export function talkToHer(send: () => string): void {
    batch(() => (toHer = send()));
}

/** 点进了她身上的小输入框：接下来是对着她说，不是在对话里看着字。 */
export function heedful(): void {
    elsewhereAt = -Infinity;
    warmUp();
}

/** 她多半马上要回话，先把声音和耳机准备好。 */
function warmUp(): void {
    if (muted() || !out()) return;
    void Ears.wake();
    void connected()
        .post('/speech/ready', {})
        .catch(() => {});
}

/** 对方点着说了一句，她也回了：智能体自己不知道，告诉它，它才接得上。 */
function onExchange(said: string, reply: string): void {
    const before = takeSaid();
    const hers = (reply && before.at(-1) === reply ? before.slice(0, -1) : before).map((text) => ({
        side: 'theirs' as const,
        text,
    }));
    quietly('/said', {
        lines: [
            ...hers,
            { side: 'mine', text: said },
            ...(reply ? [{ side: 'theirs', text: reply }] : []),
        ],
    });
}

/** Bot 没开时，她在桌面上照样过，只是这些它不知道。 */
function quietly(route: string, body: object): void {
    void connected()
        .post(route, body)
        .catch(() => {});
}

/** 鼠标在她身上：多半要碰她，先叫醒耳机，碰的时候就不用等。 */
export function near(): void {
    if (muted() || Date.now() - nearAt < NEAR_MS) return;
    nearAt = Date.now();
    void Ears.wake();
}

/** 碰了她，`kind` 是哪一处，见 {@link Life.touch}。 */
export const touched = (kind: string): void => life?.touch(kind);
/** 拎起来，和放下。先挪好位置，再说话。 */
export const lifted = (): void =>
    batch(() => {
        lift();
        life?.touch('lift');
    });
export function dropped(at: Parameters<typeof drop>[0]): void {
    drop(at);
    life?.setPerched(seated());
    life?.touch('drop');
}
export const ask = (posture: string): void => life?.ask(posture);
/** 点着和她说一句，`path` 是每一层选了第几个。 */
export const topic = (path: readonly number[]): void => life?.topic(path);
/** 回答她问的那一句，选了第几个。 */
export const answer = (id: number, index: number): void => life?.answer(id, index);

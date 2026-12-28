/**
 * 站在桌面上的她自己怎么过：什么时候站着、坐着、休息、睡觉，什么时候随口说句话。
 *
 * 姿势不是一步步切换的，而是每次由现在的情况重新算出来（见 {@link Life.wanted}），所以不管先后发生
 * 了什么，都不会停在不对的样子上。随口说的全是皮肤自带的台词，不花模型调用；少数值得真聊两句的时刻
 * 才告诉主对话，说不说由它决定。
 */
import type {
    AppLife,
    AppLook,
    AppMoment,
    AppTold,
    AppTopic,
} from '../../../src/host/app/contract';
import { LineBag } from '../../../src/host/web/client/src/portrait/behavior';
import type { Mouth } from './mouth';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 几点到几点算夜里：换睡衣，休息时躺着。 */
const NIGHT = [23, 7] as const;
/** 离开这么久就睡着；夜里人在但这么久没理她也睡。 */
const [SLEEP_AWAY, SLEEP_ALONE] = [10 * MINUTE, 30 * MINUTE];
/** 这么久没人理就去休息，休息多久，和两次休息至少隔多久。 */
const [REST_ALONE, REST_FOR, REST_APART] = [8 * MINUTE, 20 * MINUTE, 15 * MINUTE];
/** 睡着时被碰到第几下会醒。 */
const STIRS_TO_WAKE = 3;
/** 这么久没理她再来找她，说的话不一样。 */
const MISSED_AFTER = HOUR;
/** 隔了多久没见，打招呼时说哪一类话。 */
const GONE: readonly (readonly [number, string])[] = [
    [365 * DAY, 'gone_year'],
    [90 * DAY, 'gone_season'],
    [28 * DAY, 'gone_month'],
    [7 * DAY, 'gone_week'],
    [1.5 * DAY, 'gone_day'],
];
/** 接连碰同一处：隔多久以内算接连，第几下起换一类话。 */
const [STREAK_GAP, STREAK] = [15_000, 4];
/** 拎来拎去时，隔这么久才再说一句。 */
const CARRY_APART = 20_000;

/** 主动开口之间至少隔多久。 */
const TALK_APART = 3 * MINUTE;
/** 闲聊第一次等多久；没人接话就翻倍，最多隔多久。 */
const [IDLE_FIRST, IDLE_LONGEST] = [6 * MINUTE, HOUR];
/** 整点报时之前要安静这么久。 */
const HOUR_SILENCE = 25 * MINUTE;
/** 说梦话隔多久。 */
const DREAM_APART = 12 * MINUTE;
/** 一个程序用了多久才提一句；同一类多久提一次，任意两类之间隔多久。 */
const [REMARK_AFTER, REMARK_SAME, REMARK_ANY] = [90_000, 90 * MINUTE, 20 * MINUTE];
/** 连着用电脑多久就劝一次。 */
const LONG_SITTING = 4 * HOUR;
/** 说了“安静陪我”之后安静多久。 */
const QUIET_FOR = HOUR;
/** 对方刚说过话之后这么久里的回答，开会时也照说。 */
const ANSWERING = 2 * MINUTE;
/** 离开这么久，早上回来算是新的一天。 */
const NIGHT_AWAY = 4 * HOUR;
/** 说心情这么久之内只告诉主对话一次。 */
const MOOD_APART = 30 * MINUTE;

const NOTHING: readonly AppTold[] = [];

/** 一天只做一次的事，记着上次是哪天。 */
export type Days = Record<string, string>;

/** 对方在电脑上的情况。 */
export interface Around {
    /** 键盘鼠标停了一会儿，人多半不在；看视频时不算。 */
    readonly away: boolean;
    /** 用着的程序是哪一类，也是提起它的场合；认不出时为 null。 */
    readonly activity: string | null;
    readonly music: boolean;
    readonly meeting: boolean;
}

/** 她能做的事。 */
export interface LifeOptions {
    readonly mouth: Mouth;
    /** 她会不会这种姿势。 */
    readonly can: (posture: string) => boolean;
    /** 对方在开会，来的话先收着不说（`true`），或者不用收着了；常常叫，不一定变了。 */
    readonly onDiscreet: (on: boolean) => void;
    /** 平时说的话。 */
    readonly told: () => Pick<AppLife, 'looks' | 'lines' | 'topics'>;
    /** 换成一个姿势。 */
    readonly pose: (posture: string) => void;
    /** 做一个动作。 */
    readonly act: (name: string) => void;
    /** 对方点着说了一句话 `said`，她回的是 `reply`。 */
    readonly onExchange: (said: string, reply: string) => void;
    /** 有件值得聊的事，交给主对话决定要不要说。 */
    readonly onMoment: (moment: AppMoment) => void;
    /** 一天只做一次的事上次是哪天做的，和记下来。 */
    readonly days: Days;
    readonly saveDays: () => void;
    readonly now?: () => number;
    readonly random?: () => number;
}

/** 见本模块说明。 */
export class Life {
    private readonly now: () => number;
    private readonly bag: LineBag;
    private around: Around = { away: false, activity: null, music: false, meeting: false };
    /** 要她换成的姿势；还没说过时为 null。 */
    private posture: string | null = null;
    /** 画得出来，和这一次站出来打过招呼了。 */
    private shown = false;
    private greeted = false;

    /** 对方让她保持的姿势。 */
    private asked: string | null = null;
    private hidden = false;
    private hideAfterLine = false;
    private asleep = false;
    private stirs = 0;
    private resting = false;
    private restAt = 0;
    private lifted = false;
    private perched = false;
    private playing = false;

    /** 上次理她、上次对 Bot 说话、上次随口说话分别是什么时候。 */
    private attended: number;
    private talkedAt = -Infinity;
    private spokeAt = -Infinity;
    /** 上次拎着说话是什么时候，和这一次说不说。 */
    private carriedAt = -Infinity;
    private carriedAloud = false;
    /** 接连碰了同一处几下。 */
    private streak = { kind: '', count: 0 };
    private awaySince: number | null = null;
    private presentSince: number;
    private quietUntil = 0;
    private idleAt = 0;
    private idleGap = IDLE_FIRST;
    private sittings = 0;
    private activitySince = 0;
    private remarked = true;
    private readonly remarkedAt = new Map<string, number>();
    private moodAt = -Infinity;
    private startledAt = -Infinity;

    constructor(private readonly options: LifeOptions) {
        this.now = options.now ?? Date.now;
        this.bag = new LineBag(options.random);
        this.attended = this.now();
        this.presentSince = this.attended;
        this.idleAt = this.attended;
        // 还没画出来时说的话没人看得到
        options.mouth.hold(true);
    }

    /**
     * 画得出来了。头一次时打个招呼。
     *
     * @param gone - 离上次见到对方多久（毫秒）。
     */
    begin(gone: number): void {
        this.shown = true;
        this.settle();
        if (this.greeted) return;
        this.greeted = true;
        this.greet(gone);
        this.morning();
    }

    /** 一时画不出来，例如正在换皮肤：话先攒着，回来时还是原来的姿势。 */
    vanish(): void {
        this.shown = false;
        this.settle();
    }

    /** 每隔几秒调用一次：该休息就休息，该说话就说话。 */
    tick(): void {
        const now = this.now();
        const alone = now - this.attended;
        if (!this.playing && !this.hidden && !this.lifted && !this.asleep) {
            if (alone >= SLEEP_ALONE) this.asked = null;
            const gone = this.awaySince !== null && now - this.awaySince >= SLEEP_AWAY;
            if (!this.asked && !this.perched && (gone || (this.night() && alone >= SLEEP_ALONE))) {
                this.say(gone ? 'bedtime' : 'goodnight');
                this.fallAsleep();
            } else if (
                this.resting ? now >= this.restAt : alone >= REST_ALONE && now >= this.restAt
            ) {
                this.resting = !this.resting;
                this.restAt = now + (this.resting ? REST_FOR : REST_APART);
            }
        }
        this.settle();
        this.chat();
    }

    /** 对方在电脑上的情况有了变化。 */
    onAround(around: Around): void {
        const now = this.now();
        const last = this.around;
        this.around = around;
        if (around.activity !== last.activity) {
            this.activitySince = now;
            this.remarked = false;
        }
        if (around.away && !last.away) {
            this.awaySince = now;
            this.options.act('look_around');
        }
        if (!around.away && last.away) this.back(now - (this.awaySince ?? now));
        this.settle();
    }

    /** 开始或结束一起玩游戏。玩的时候她站着看，不自己找话说。 */
    setPlaying(playing: boolean): void {
        this.playing = playing;
        this.asked = null;
        this.getUp();
        this.attend();
        this.settle();
    }

    /** 游戏里突然一声巨响，吓了她一跳；刚叫过就不再叫。 */
    startle(): void {
        if (this.hidden || this.now() - this.startledAt < TALK_APART) return;
        if (this.say('startled')) this.startledAt = this.now();
    }

    /** 刚发生了一件她会有反应的事 `occasion`，说一句；没有合适的话，或者正在说真话时返回 false。 */
    happen(occasion: string): boolean {
        this.rouse();
        return this.say(occasion, this.options.told().looks[occasion]);
    }

    /** 到点了，`what` 是什么到点了。人不在跟前、在开会也马上说。 */
    remind(what: string): void {
        this.rouse();
        const { lines, looks } = this.options.told();
        const line = this.bag.pick(lines.due ?? NOTHING, new Date(this.now()));
        this.options.mouth.tell({
            ...looks.due,
            ...line,
            from: 'bot',
            text: line?.text ? `${line.text}\n${what}` : what,
            urgent: true,
        });
    }

    /** 站到了窗口的上沿，或者从上面下来了。 */
    setPerched(perched: boolean): void {
        this.perched = perched;
        if (perched) this.asked = null;
        this.settle();
    }

    /**
     * 对方碰了她。
     *
     * @param kind - 碰了身上哪一处，或 `rub`（摸头）、`lift`（拎起来）、`drop`（放下）。
     */
    touch(kind: string): void {
        const now = this.now();
        const alone = now - this.attended;
        this.attend();
        const again = kind === this.streak.kind && alone < STREAK_GAP;
        this.streak = { kind, count: again ? this.streak.count + 1 : 1 };
        if (kind === 'lift') {
            this.asked = null;
            this.hidden = false;
            this.perched = false;
            this.getUp();
            this.restAt = now + REST_APART;
            // 先变成能拎的样子
            this.settle();
            this.lifted = true;
            this.carriedAloud = now - this.carriedAt > CARRY_APART;
            if (this.carriedAloud) this.say('lift');
            return;
        }
        if (kind === 'drop') {
            this.lifted = false;
            this.settle();
            if (this.carriedAloud) {
                this.carriedAt = now;
                this.say(this.perched ? 'moved' : 'drop');
            }
            return;
        }
        if (this.hidden) {
            this.hidden = false;
            this.settle();
            this.say('called');
        } else if (this.asleep) {
            this.stirs += 1;
            if (this.stirs < STIRS_TO_WAKE) this.say('disturb');
            else this.wake();
        } else {
            const tired =
                this.streak.count >= STREAK && this.say(kind === 'face' ? 'poked' : 'teased');
            if (!tired) this.say(alone > MISSED_AFTER ? 'missed' : kind);
        }
    }

    /** 对方要她换个姿势；`peek` 是躲起来，`sleep` 是去睡。 */
    ask(posture: string): void {
        if (!this.options.can(posture) || this.playing) return;
        this.attend();
        this.getUp();
        this.hidden = posture === 'peek';
        this.asked = posture === 'peek' || posture === 'sleep' ? null : posture;
        if (posture === 'sleep') {
            this.say('goodnight');
            this.fallAsleep();
        }
        this.settle();
    }

    /**
     * 对方点着说了一句话。
     *
     * @param path - 每一层选了第几个。
     */
    topic(path: readonly number[]): void {
        let topics: readonly AppTopic[] | undefined = this.options.told().topics;
        let topic: AppTopic | undefined;
        const above: AppTopic[] = [];
        for (const index of path) {
            topic = topics?.[index];
            if (!topic) return;
            above.push(topic);
            topics = topic.topics;
        }
        if (!topic?.replies) return;
        this.reply(topic.text, topic.replies);
        const effects = above.map(({ effect }) => effect);
        // 明天见面时会问起。
        for (const mood of ['happy', 'down'] as const) {
            if (effects.includes(mood)) this.mark(mood);
        }
        if (effects.includes('quiet')) this.quietUntil = this.now() + QUIET_FOR;
        if (effects.includes('hide')) this.hideAfterLine = true;
        if (effects.includes('mood') && this.now() - this.moodAt >= MOOD_APART) {
            this.moodAt = this.now();
            const feeling = above
                .slice(1)
                .map(({ text }) => text)
                .join('，');
            this.options.onMoment({ kind: 'mood', feeling });
        }
    }

    /** 对方选了她那句话后面的第几个回答。 */
    answer(id: number, index: number): void {
        const { saying } = this.options.mouth;
        const choice = saying?.id === id ? saying.choices?.[index] : undefined;
        if (choice) this.reply(choice.text, choice.replies);
    }

    /** 对方对 Bot 说话了。 */
    talk(): void {
        this.talkedAt = this.now();
        this.hidden = false;
        this.attend();
        this.rouse();
    }

    /** 有真话要说：睡着的话先醒过来。人不在时攒着，不用醒。 */
    rouse(): void {
        if (this.asleep && !this.around.away) this.asleep = false;
        this.settle();
    }

    /** 一句话说完了。 */
    onSpoken(): void {
        if (this.hideAfterLine && !this.options.mouth.busy) {
            this.hideAfterLine = false;
            this.hidden = true;
        }
        this.settle();
    }

    /** 现在该是什么姿势。 */
    private wanted(): string {
        if (this.hidden) return 'peek';
        if (this.playing) return 'stand';
        if (this.asleep) return 'sleep';
        if (this.asked) return this.asked;
        if (this.perched) return 'sit';
        if (this.resting) return this.night() ? 'lie' : 'sofa';
        return this.night() ? 'pajamas' : 'stand';
    }

    /** 让姿势和攒不攒话都合乎现在的情况。拎在手里时不换。 */
    private settle(): void {
        const answering = this.now() - this.talkedAt < ANSWERING;
        // 玩游戏时常用手柄、开语音，这两样都不说明不方便
        const meeting = !this.playing && this.around.meeting && !answering;
        const inconvenient = meeting || (!this.playing && this.around.away);
        const released = this.options.mouth.hold(!this.shown || inconvenient);
        this.options.onDiscreet(meeting);
        if (released) this.asleep = false;
        if (this.lifted) return;
        const wanted = this.wanted();
        // 还没画出来时不知道做不做得到，先照该有的来：夜里一出来就穿着睡衣，不当着面换
        const posture = !this.shown || this.options.can(wanted) ? wanted : 'stand';
        if (posture === this.posture) return;
        this.posture = posture;
        this.options.pose(posture);
    }

    /** 理了她：闲聊从头开始算。 */
    private attend(): void {
        this.attended = this.now();
        this.idleAt = this.attended;
        this.idleGap = IDLE_FIRST;
    }

    private getUp(): void {
        this.asleep = false;
        this.resting = false;
    }

    private fallAsleep(): void {
        this.asleep = true;
        this.stirs = 0;
        this.resting = false;
        this.idleAt = this.now();
    }

    private wake(): void {
        this.asleep = false;
        this.attend();
        this.settle();
        this.say('wake');
    }

    /** 对方回来了。 */
    private back(gone: number): void {
        this.awaySince = null;
        if (gone < SLEEP_AWAY || this.playing) return;
        this.presentSince = this.now();
        this.sittings = 0;
        this.getUp();
        this.attend();
        // 先打招呼，攒着的话跟在后面。
        if (!this.hidden) this.greet(gone);
        if (gone >= NIGHT_AWAY) this.morning();
    }

    /** 打招呼：看隔了多久、是不是今天第一次见、昨天过得怎么样，挑最贴切的一类话。 */
    private greet(gone: number): void {
        const { days } = this.options;
        const first = days.met !== this.day();
        this.mark('met');
        const yesterday = this.day(DAY);
        const kinds = [
            GONE.find(([least]) => gone >= least)?.[1],
            first && days.down === yesterday && 'was_down',
            first && days.happy === yesterday && 'was_happy',
            first && days.late === yesterday && 'stayed_up',
            !first && gone >= MISSED_AFTER && 'missed',
            'greet',
        ];
        kinds.some((kind) => kind && this.say(kind));
    }

    /** 早上第一次见到对方。 */
    private morning(): void {
        const hour = this.hour();
        if (hour < 5 || hour >= 12 || this.playing) return;
        this.once('morning', () => {
            this.options.onMoment({ kind: 'morning' });
            return true;
        });
    }

    private reply(said: string, replies: readonly AppTold[]): void {
        this.attend();
        const line = this.quip(replies);
        if (line) this.options.onExchange(said, line.text ?? '');
    }

    /** 随口说一句这个场合的话；没有合适的，或者正在说真话时不说。`look` 是台词没写样子时用的。 */
    private say(occasion: string, look?: AppLook): boolean {
        return this.quip(this.options.told().lines[occasion] ?? NOTHING, look) !== null;
    }

    private quip(lines: readonly AppTold[], look?: AppLook): AppTold | null {
        const { mouth } = this.options;
        if (!this.shown || (mouth.saying && mouth.saying.from !== 'skin')) return null;
        const line: AppTold | null = this.bag.pick(lines, new Date(this.now()));
        const looks = line && (line.act || line.face) ? {} : look;
        // 开会时配音会被对面听见。
        if (!line || !mouth.quip({ ...looks, ...line }, this.around.meeting)) return null;
        this.spokeAt = this.now();
        return line;
    }

    /** 主动开口：每次最多一句，先说有由头的，都没有才闲聊。 */
    private chat(): void {
        const now = this.now();
        const { away, meeting, activity, music } = this.around;
        const busy = this.playing || !this.shown || this.hidden || this.lifted || away || meeting;
        if (
            busy ||
            now < this.quietUntil ||
            now - this.spokeAt < TALK_APART ||
            this.options.mouth.busy
        ) {
            return;
        }
        if (this.asleep) {
            if (now - Math.max(this.idleAt, this.spokeAt) >= DREAM_APART) this.say('dream');
            return;
        }
        const date = new Date(now);
        const hour = this.hour();
        const late = hour >= 0.5 && hour < 5;
        if (
            hour >= 2 &&
            late &&
            this.once('small-hours', () => {
                this.options.onMoment({ kind: 'small-hours' });
                return true;
            })
        ) {
            this.spokeAt = now;
            return;
        }
        if (late && this.once('late', () => this.say('late'))) return;
        if (
            [0, 6].includes(date.getDay()) &&
            hour >= 8 &&
            this.once('weekend', () => this.say('weekend'))
        ) {
            return;
        }
        if (now - this.presentSince >= LONG_SITTING * (this.sittings + 1)) {
            this.sittings += 1;
            if (this.say('long')) return;
        }
        if (!this.remarked && activity && now - this.activitySince >= REMARK_AFTER) {
            this.remarked = true;
            const deep = activity === 'coding' && (hour >= NIGHT[0] || hour < 6);
            if (this.remark(deep ? 'coding_late' : activity)) return;
        }
        if (music && this.remark('music')) return;
        if (date.getMinutes() < 2 && now - this.spokeAt >= HOUR_SILENCE && this.say('hour')) return;
        if (now - this.idleAt >= this.idleGap && this.say('idle')) {
            this.idleAt = now;
            this.idleGap = Math.min(2 * this.idleGap, IDLE_LONGEST);
        }
    }

    /** 提一句对方在做什么；刚提过时不提。 */
    private remark(kind: string): boolean {
        const now = this.now();
        const last = Math.max(-Infinity, ...this.remarkedAt.values());
        if (
            now - last < REMARK_ANY ||
            now - (this.remarkedAt.get(kind) ?? -Infinity) < REMARK_SAME
        ) {
            return false;
        }
        if (!this.say(kind)) return false;
        this.remarkedAt.set(kind, now);
        return true;
    }

    /** 一天只做一次的事。 */
    private once(what: string, act: () => boolean): boolean {
        if (this.options.days[what] === this.day() || !act()) return false;
        this.mark(what);
        return true;
    }

    /** 记下今天做过这件事。 */
    private mark(what: string): void {
        this.options.days[what] = this.day();
        this.options.saveDays();
    }

    /** 哪一天；过了早上六点才算新的一天。 */
    private day(ago = 0): string {
        return new Date(this.now() - 6 * HOUR - ago).toDateString();
    }

    private hour(): number {
        const date = new Date(this.now());
        return date.getHours() + date.getMinutes() / 60;
    }

    private night(): boolean {
        return this.hour() >= NIGHT[0] || this.hour() < NIGHT[1];
    }
}

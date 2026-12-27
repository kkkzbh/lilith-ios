/**
 * 她正在做什么，和什么时候从输入框后面探出头来：先冒出头顶看看，再扒着边站起来；回了话就挥挥手再走，出错了、
 * 被停下就直接缩回去。规则和网页一样，见 Bot 的 `peek.ts`，样子见 `peek-figure.tsx`。
 */
import { type Accessor, computed, effect, linkedSignal, signal, untracked } from 'nsh';
import type { AppPeek } from '../../../src/host/app/contract';
import { agent, connected, now, revealing, rows } from '../bot/chat';
import { picture } from '../bot/downloads';

export type Act = keyof AppPeek['acts'];
/** 不在、冒出头顶、站着、告别。 */
export type Stage = 'gone' | 'ears' | 'up' | 'bye';

/** 冒出头顶之后多久站起来，告别多久之后缩回去（毫秒）。 */
const [EARS_MS, BYE_MS] = [300, 520];
/** 同一件事做了这么久，算等久了（毫秒）。 */
const TIRED_MS = 20_000;
/** 一句至少停这么久（毫秒），换得太快看不清。 */
const LEAST_MS = 1_000;
/** 缩回去要这么久（毫秒），之后才能不画。 */
const LEAVE_MS = 320;
/** 她头顶和对话之间至少留的空；皮肤没带她时，星芒和一行字要多高。 */
const [HEAD_ROOM, LINE_ROOM] = [6, 34];

interface Doing {
    readonly text: string;
    readonly thinking: boolean;
}

export interface Peek {
    readonly stage: Accessor<Stage>;
    readonly act: Accessor<Act>;
    /** 旁边写的一句；走的时候还是最后那句。 */
    readonly said: Accessor<string>;
    /** 图都下载好的她；没有时为 null，只放一个星芒。 */
    readonly figure: Accessor<AppPeek | null>;
    /** 要不要画：缩回去的路上还要。 */
    readonly present: Accessor<boolean>;
    /** 对话要让出多高，她只待在这一条里，所以盖不住字。 */
    readonly room: Accessor<number>;
}

/** 显示着的一句，和从什么时候开始显示的。 */
interface Shown {
    readonly doing: Doing | null;
    readonly since: number;
}

/** 跟着 `next` 变，但每一句至少停 {@link LEAST_MS}；做完了马上没有。 */
function steady(next: Accessor<Doing | null>): Accessor<Doing | null> {
    /** 等够了、可以换上的一句。 */
    const due = signal<Doing | null>(null);
    const shown = computed<Shown>((before = { doing: null, since: 0 }) => {
        const doing = next();
        if (doing?.text === before.doing?.text) return before;
        const early = Date.now() < before.since + LEAST_MS;
        if (doing && before.doing && early && due() !== doing) return before;
        return { doing, since: Date.now() };
    });
    effect(() => {
        const doing = next();
        const { doing: current, since } = shown();
        if (doing?.text === current?.text) return;
        const timer = setTimeout(() => due.set(doing), since + LEAST_MS - Date.now());
        return () => clearTimeout(timer);
    });
    return computed(() => shown().doing);
}

/** 图已经在手机上的她；没下载过的开始下载，地址换成本机的。 */
const drawn = computed<AppPeek | null>(() => {
    const peek = agent()?.peek;
    if (!peek) return null;
    const [sheet, paw] = [peek.sheet, peek.paw.image].map((url) => picture(connected(), url)());
    return sheet && paw ? { ...peek, sheet, paw: { ...peek.paw, image: paw } } : null;
});

/** 在对话页里用一次。 */
export function usePeek(): Peek {
    // 话说完了、还有几句没轮到显示时，还算在做刚才那件事
    const doing = steady(
        computed<Doing | null>((before) => {
            const { doing: text, thinking } = now();
            if (text !== null) return { text, thinking };
            return revealing() ? (before ?? null) : null;
        }),
    );
    const wanted = computed(() => doing() !== null);
    const stage = signal<Stage>('gone');
    /** 做了很久的那一件。 */
    const tired = signal<Doing | null>(null);
    // 走的时候还是最后那个动作、最后那句
    const act = computed<Act>((before = 'thinking') => {
        if (stage() === 'bye') return 'bye';
        const current = doing();
        if (!current) return before;
        if (tired() === current) return 'waiting';
        return current.thinking ? 'thinking' : 'working';
    });
    const said = computed<string>((before = '') => doing()?.text ?? before);
    const figure = signal<AppPeek | null>(null);
    /** 缩回去的路走完了；换了一步就重新算。 */
    const left = linkedSignal(() => {
        stage();
        return false;
    });
    const present = computed<boolean>(
        (before = false) => stage() !== 'gone' || (before && !left()),
    );

    effect(() => {
        const wants = wanted();
        return untracked(() => {
            const then = (next: Stage, delay: number) => {
                const timer = setTimeout(() => stage.set(next), delay);
                return () => clearTimeout(timer);
            };
            if (wants) {
                if (stage() !== 'gone') return stage.set('up');
                // 图在她出来的半路上才下载好时，等下一次再换
                if (!present()) figure.set(drawn());
                stage.set('ears');
                return then('up', EARS_MS);
            }
            if (stage() === 'up' && rows().at(-1)?.item.side === 'theirs') {
                stage.set('bye');
                return then('gone', BYE_MS);
            }
            return stage.set('gone');
        });
    });
    effect(() => {
        const current = doing();
        if (!current) return;
        const timer = setTimeout(() => tired.set(current), TIRED_MS);
        return () => clearTimeout(timer);
    });
    effect(() => {
        if (stage() !== 'gone') return;
        const timer = setTimeout(() => left.set(true), LEAVE_MS);
        return () => clearTimeout(timer);
    });
    // 先下载好，第一次探头就是她
    effect(() => void drawn());

    const room = computed(() => {
        if (stage() === 'gone') return 0;
        const her = figure();
        return her ? her.shown + HEAD_ROOM : LINE_ROOM;
    });
    return { stage, act, said, figure, present, room };
}

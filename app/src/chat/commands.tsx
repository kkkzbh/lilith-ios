/** 输入 `/` 时列在输入框上面的命令，怎么找和网页是同一份。 */
import {
    computed,
    effect,
    linkedSignal,
    platform,
    Scroll,
    signal,
    Text,
    untracked,
    type ViewRef,
} from 'nsh';
import type { AppCommands, AppFeature } from '../../../src/host/app/contract';
import {
    commandChoices,
    type CommandChoice,
    isTyped,
} from '../../../src/host/web/client/src/command-list';
import { boot, connected } from '../bot/chat';
import { draft } from '../bot/draft';
import { POINTED } from '../ui/hover';
import { Press } from '../ui/press';

/** 问到的命令，记着是 Bot 哪一次启动时的：更新以后重新启动，会多出新的。 */
const known = signal<{ readonly boot: string; readonly features: readonly AppFeature[] } | null>(
    null,
);
let asking: string | null = null;

/** 对方要打字了，先把命令问来，打出 `/` 时马上有得列。问过的不再问，没问到的下次再问。 */
export async function learnCommands(): Promise<void> {
    const now = boot();
    if (now === null || asking === now || known()?.boot === now) return;
    asking = now;
    try {
        const { features } = await connected().get<AppCommands>('/commands');
        if (boot() === now) known.set({ boot: now, features });
    } catch (error) {
        console.warn(`没问到有哪些命令：${String(error)}`);
    } finally {
        if (asking === now) asking = null;
    }
}

/** 按 Esc 关掉了列表；接着打字又打开。 */
const dismissed = linkedSignal(() => {
    draft();
    return false;
});
/** 正在输命令名时要列出的；不是在输命令时为空。 */
const choices = computed(() => {
    const typed = draft();
    // 平常说话不用找
    if (!typed.startsWith('/') || dismissed()) return [];
    return commandChoices(known()?.features ?? [], typed);
});
/** 用键盘挑到了第几项。电脑上一开始就在第一项，手机上用手指点，不标。 */
const active = linkedSignal<number>(() => {
    draft();
    return platform.desktop ? 0 : -1;
});
/** 上下键挪过几次；列表跟着滚到挑中的那一项。 */
const steps = signal(0);

/** 列表开着；它正好盖在探头的她那里，开着时她先隐去。 */
export const listing = computed(() => choices().length > 0);

/** 上下键换一项，到头了从另一头接着。 */
export function step(by: 1 | -1): void {
    const count = choices().length;
    active.set((active() + by + count) % count);
    steps.update((times) => times + 1);
}

/** 挑中的那一项。 */
export const chosen = () => choices()[active()];
/** 已经打全了的一条，按回车就是发出去，不用再挑。 */
export const typedOut = () => choices().some((choice) => isTyped(draft(), choice));
export const dismiss = () => dismissed.set(true);

/** 列表，盖在输入框上面。 */
export function CommandList(props: { onChoose: (choice: CommandChoice) => void }) {
    return (
        <If when={listing()}>
            <Scroll
                accessibilityLabel="命令"
                keyboardShouldPersistTaps="handled"
                class="absolute right-0 bottom-full left-0 mb-2 max-h-[320px] rounded-[16px] border-[1.5px] border-line bg-card"
                contentStyle={{ padding: 5 }}
            >
                <Each of={choices()} key={({ command }) => command}>
                    {(choice, index) => (
                        <Line
                            choice={choice()}
                            active={index() === active()}
                            onPoint={() => active.set(index())}
                            onPress={() => props.onChoose(choice())}
                        />
                    )}
                </Each>
            </Scroll>
        </If>
    );
}

function Line(props: {
    choice: CommandChoice;
    active: boolean;
    /** 鼠标指着它。 */
    onPoint: () => void;
    onPress: () => void;
}) {
    let view: ViewRef | undefined;
    const before = untracked(steps);
    effect(() => {
        if (steps() !== before && untracked(() => props.active)) {
            view?.reveal({ vertical: 'nearest', animated: false });
        }
    });
    return (
        <Press
            inset
            ref={(one: ViewRef) => (view = one)}
            accessibilityState={{ selected: props.active }}
            onMouseEnter={props.onPoint}
            onPress={props.onPress}
            class={`flex-row items-baseline gap-3 rounded-[10px] px-[10px] py-[10px] active:bg-muted ${props.active ? POINTED : ''}`}
        >
            <Text
                class="shrink-0 text-[14px] leading-[21px] font-semibold text-foreground"
                style={{ numberOfLines: 1 }}
            >
                {props.choice.label}
            </Text>
            <Text
                class="flex-1 text-right text-[14px] leading-[21px] text-secondary-foreground"
                style={{ numberOfLines: 1 }}
            >
                {props.choice.description}
            </Text>
        </Press>
    );
}

/** 回复一条：输入框上面和气泡里写着回复的是哪一条，点了到那里。 */
import { createMotion, signal, Text, untracked, View } from 'nsh';
import type { AppItem, AppQuoted } from '../../../src/host/app/contract';
import { agent, loadBackTo, rows } from '../bot/chat';
import { quoting } from '../bot/draft';
import { noticeOf } from '../../../src/host/app/notices';
import { Icon } from '../ui/icon';
import { HOVER } from '../ui/hover';
import { GLOW, GLOW_MS } from '../ui/motion';
import { Press } from '../ui/press';

/** 去哪一条。每去一次都是新的对象。 */
const wanted = signal<{ readonly id: string } | null>(null);
export const visited = () => wanted();
let fading: ReturnType<typeof setTimeout> | undefined;

/** 到回复的那一条去，还没载入的先往前翻。 */
async function visit({ seq }: AppQuoted): Promise<void> {
    if (!(await loadBackTo(seq))) return;
    const row = untracked(rows).find(({ item }) => item.seq === seq);
    if (!row) return;
    wanted.set({ id: row.item.id });
    clearTimeout(fading);
    fading = setTimeout(() => wanted.set(null), GLOW_MS);
}

/** 接下来发的是回复这一条的。 */
export function replyTo(item: AppItem): void {
    const { seq, side } = item;
    if (side === 'middle') return;
    const text = noticeOf(item).replace(/\s+/g, ' ').trim();
    // 只画一行；末尾切成半个的表情去掉
    quoting.set({ seq, side, text: text.slice(0, 200).replace(/[\ud800-\udbff]$/, '') });
}

/** 刚跳到的那一条亮一下，盖在它上面。 */
export function Glow(props: { item: () => AppItem }) {
    return <If when={wanted()?.id === props.item().id && wanted()}>{() => <Glowing />}</If>;
}

function Glowing() {
    const motion = createMotion({ enter: GLOW });
    return (
        <View
            testID="glow"
            class="absolute inset-0 rounded-[16px] bg-primary/30"
            style={{ pointerEvents: 'none', ...motion.style }}
        />
    );
}

const whoseOf = ({ side }: AppQuoted) => (side === 'mine' ? '我' : (agent()?.name ?? 'Lilith'));

/** 气泡里、正文上面的一块。 */
export function Quote(props: { of: AppQuoted; mine: boolean }) {
    const ink = () => (props.mine ? 'text-mine-foreground' : 'text-theirs-foreground');
    return (
        <Press
            inset
            accessibilityLabel={`回复${whoseOf(props.of)}：${props.of.text}`}
            onPress={() => void visit(props.of)}
            class={`mb-[5px] max-w-[360px] cursor-pointer flex-row gap-2 self-start rounded-[6px] pr-2 active:opacity-70 ${HOVER}`}
        >
            <View
                class={`w-[3px] rounded-full ${props.mine ? 'bg-mine-line' : 'bg-theirs-line'}`}
            />
            <Lines of={props.of} ink={ink()} />
        </Press>
    );
}

/** 输入框里、写字的地方上面的一条，右边能取消。 */
export function Quoting(props: { of: AppQuoted }) {
    return (
        <View testID="quoting" class="flex-row items-center gap-2 pb-2">
            <View class="w-[3px] self-stretch rounded-full bg-primary" />
            <View class="min-w-0 flex-1">
                <Lines of={props.of} ink="text-foreground" lead="回复 " />
            </View>
            <Press
                accessibilityLabel="取消回复"
                hitSlop={8}
                onPress={() => quoting.set(null)}
                class={`h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] active:opacity-70 ${HOVER}`}
            >
                <Icon name="close" size={16} class="tint-muted-foreground" />
            </Press>
        </View>
    );
}

function Lines(props: { of: AppQuoted; ink: string; lead?: string }) {
    return (
        <View class="min-w-0 shrink select-none">
            <Text class={`text-[12px] leading-[17px] font-semibold ${props.ink}`}>
                {`${props.lead ?? ''}${whoseOf(props.of)}`}
            </Text>
            <Text
                class={`text-[13px] leading-[18px] opacity-75 ${props.ink}`}
                style={{ numberOfLines: 1 }}
            >
                {props.of.text}
            </Text>
        </View>
    );
}

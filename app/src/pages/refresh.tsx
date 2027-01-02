/** 里面的数是什么时候查的，和再查一次。查得太勤会被限流，还不能查的时候点不了。 */
import { effect, signal, Text, untracked } from 'nsh';
import type { AppRefresh } from '../../../src/host/app/contract';
import type { BlockHost } from '../blocks/desk';
import { botNow } from '../bot/clock';
import { tell } from '../ui/ask';
import { hint } from '../ui/hint';
import { HOVER } from '../ui/hover';
import { Icon } from '../ui/icon';
import { Press } from '../ui/press';
import { Spinner } from '../ui/quota';

/** 计时器最长能等多久（毫秒）。 */
const LONGEST_MS = 2 ** 31 - 1;

export function Refresh(props: {
    refresh: AppRefresh;
    host: BlockHost;
    /** 放在系统的标题栏里：外面有它画的底，图标不用往右靠着页边。 */
    framed?: boolean;
}) {
    /** 到时候变一次，按钮就能点了。 */
    const ticks = signal(0);
    const wait = () => {
        ticks();
        return Math.max(0, props.refresh.readyAt - untracked(botNow));
    };
    effect(() => {
        const ms = wait();
        if (ms === 0) return;
        const timer = setTimeout(
            () => ticks.update((count) => count + 1),
            Math.min(ms + 50, LONGEST_MS),
        );
        return () => clearTimeout(timer);
    });
    const label = () =>
        props.refresh.busy
            ? '正在查询'
            : wait() > 0
              ? `${Math.ceil(wait() / 60_000)} 分钟后可用`
              : '刷新';
    const again = async () => {
        try {
            await props.host.act(props.refresh.act, []);
        } catch (error) {
            await tell((error as Error).message);
        }
    };
    return (
        <Press
            accessibilityLabel={[props.refresh.at, label()].filter(Boolean).join('，')}
            tooltip={hint(label)}
            disabled={props.refresh.busy === true || wait() > 0}
            onPress={() => void again()}
            hitSlop={6}
            class={`${props.framed ? '' : '-mr-2'} h-8 flex-row items-center gap-[6px] rounded-[10px] px-2 active:bg-line/10 ${HOVER}`}
        >
            <Text
                class="text-[12px] leading-[18px] text-secondary-foreground"
                style={{ fontVariant: ['tabular-nums'] }}
            >
                {props.refresh.at}
            </Text>
            <If when={props.refresh.busy} else={<Idle dim={wait() > 0} />}>
                <Spinner size={14} />
            </If>
        </Press>
    );
}

function Idle(props: { dim: boolean }) {
    return (
        <Icon
            name="again"
            size={14}
            class={`tint-secondary-foreground ${props.dim ? 'opacity-35' : ''}`}
        />
    );
}

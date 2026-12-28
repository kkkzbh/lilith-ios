/** 现在是几点：Bot 的钟和这台设备的不一定一样；开着的时候日子会变。 */
import { effect, lifecycle, signal, untracked, wakeCount } from 'nsh';

/** 最近一次听到 Bot 那里是几点，和那时开着多久了：改了这台设备的时间也不影响。 */
const heard = signal<{ readonly at: number; readonly since: number } | null>(null);

/** 收到 Bot 那里的时刻。 */
export const setBotClock = (at: number): void => heard.set({ at, since: performance.now() });

/** Bot 那里现在的时刻，Bot 给的到期时刻和它比；还没听到过时按这台设备的。 */
export function botNow(): number {
    const last = heard();
    return last ? last.at + performance.now() - last.since : Date.now();
}

/** 最久多久看一眼日子变了没有：改了系统的时间也跟得上（毫秒）。 */
const LOOK_MS = 3_600_000;

const day = signal(new Date());
/** 今天；过了半夜就变，写着“昨天”的跟着变。 */
export const today = day;

/** 从打开 App 起一直跟着走。 */
export function followDays(): void {
    effect(() => {
        // 睡着时计时器停着不走：电脑睡醒了、手机上回到 App 时马上看
        wakeCount();
        lifecycle();
        let timer: ReturnType<typeof setTimeout>;
        const look = () => {
            const now = new Date();
            if (now.toDateString() !== untracked(day).toDateString()) day.set(now);
            const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
            timer = setTimeout(look, Math.min(LOOK_MS, midnight.getTime() - now.getTime() + 50));
        };
        look();
        return () => clearTimeout(timer);
    });
}

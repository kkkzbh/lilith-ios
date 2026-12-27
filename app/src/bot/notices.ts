/**
 * 电脑上没在看这个窗口时，新到的话和到点的提醒发系统通知。
 *
 * 她站在桌面上时由她自己说，不发通知。
 *
 * 只占一条通知：又来了就换成新的，写着没看到的最后几句；回到窗口就收走。对方已经在别处看到的不再提醒，见 `unseen.ts`。
 */
import { effect, lifecycle, Notifications, platform } from 'nsh';
import { out } from '../figure/desktop';
import { backToChat } from '../routes';
import { account } from './account';
import { agent, onNews } from './chat';
import { unseenOnes } from './unseen';
import { noticeOf } from './words';

const NOTICE = 'chat';
/** 通知里最多写这么多句。 */
const LINES = 4;

/** 从打开 App 起一直跟着新到的话走。在界面的入口里叫一次。 */
export function startNotices(): void {
    // 手机上看不见时不连着，收不到新的
    if (!platform.desktop) return;
    const watching = () => lifecycle() === 'active';
    let unseen: readonly string[] = [];
    const unseenIn = unseenOnes();
    onNews((items) => {
        const missed = unseenIn(items).map(noticeOf);
        if (watching() || out() || missed.length === 0) return;
        unseen = [...unseen, ...missed].slice(-LINES);
        void show(unseen.join('\n'));
    });
    effect(() => {
        if (!watching() && !out() && account() !== null) return;
        unseen = [];
        void Notifications.close(NOTICE).catch(() => {});
    });
    Notifications.on('press', backToChat);
    // 有的系统要先问过对方
    void Notifications.requestPermission().catch(() => {});
}

async function show(body: string): Promise<void> {
    try {
        await Notifications.show({ id: NOTICE, title: agent()?.name ?? 'Bot', body });
    } catch (error) {
        console.warn(`没提醒成：${String(error)}`);
    }
}

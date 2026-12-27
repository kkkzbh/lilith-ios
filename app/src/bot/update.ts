/**
 * iPhone 上的新版本：Bot 说有就写在首页上，点一下交给 SideStore 下载、签名、装上。别的系统用自己的办法更新；调试用的外壳
 * 界面从电脑上来，不用更新。
 */
import { appInfo, computed, effect, lifecycle, openUrl, platform, signal, untracked } from 'nsh';
import type { AppRelease } from '../../../src/host/app/contract';
import { attempt } from '../ui/take-out';
import { connected, link } from './chat';

const { development, version: current } = appInfo();
const mine = development ? null : current;
const newest = signal<string | null>(null);

/** 比现在这一版新的版本号；没有时为 null。 */
export const newer = computed(() => {
    const version = newest();
    return version !== null && mine !== null && isAfter(version, mine) ? version : null;
});

/** 从打开 App 起，每次连上、回到 App 时问一次。在界面的入口里叫一次。 */
export function startUpdates(): void {
    if (platform.os !== 'ios' || mine === null) return;
    effect(() => {
        if (link() !== 'online' || lifecycle() !== 'active') return;
        untracked(() =>
            ask().then(
                ({ version }) => newest.set(version),
                () => {},
            ),
        );
    });
}

/** 装上新的一版。地址过一会儿就作废，所以现要一个。 */
export const update = (): Promise<unknown> =>
    attempt('没更新成', async () => {
        const { url } = await ask();
        if (!url) throw new Error('Bot 那里没有安装包了');
        await openUrl(`sidestore://install?url=${encodeURIComponent(connected().url(url))}`);
    });

const ask = () => connected().get<AppRelease>('/update');

/** 按每一段的数字比。 */
function isAfter(one: string, other: string): boolean {
    const [a, b] = [one, other].map((version) => version.split('.').map(Number));
    const at = a!.findIndex((part, index) => part !== (b![index] ?? 0));
    return at >= 0 && a![at]! > (b![at] ?? 0);
}

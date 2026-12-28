/**
 * 连着的 Bot 从哪些地址能连到：它自己说的，对方填过的，加上现在找到的。密钥和现在用的地址在钥匙串里，见 `account.ts`；
 * 这里的不是秘密，丢了也只是少几个能试的地址。
 */
import { computed, signal, Storage, untracked } from 'nsh';
import type { AppServer } from '../../../src/host/app/contract';
import { account } from './account';
import { routeOf } from './client';
import { recall } from './kept';
import { nearby } from './nearby';

const STORED = 'server';
/** 对方填过的最多留几个。 */
const OWN = 3;

interface Places {
    /** Bot 说的。 */
    readonly told: AppServer;
    /** 对方填的，Bot 自己不知道，例如没有写在它设置里的反向代理。后填的在前。 */
    readonly own: readonly string[];
}

const places = signal<Places | null>(null);

/** 现在知道的；还没连上过时为 null。 */
export const server = computed<AppServer | null>(() => {
    const known = places();
    if (!known) return null;
    const { told, own } = known;
    const heard = nearby().find(({ id }) => id === told.id)?.addresses ?? [];
    return { id: told.id, addresses: [...new Set([...told.addresses, ...own, ...heard])] };
});

/** 有没有局域网里的地址；有的话，电脑换了 IP 能从广播里再找到它。 */
export const isLocal = () =>
    places()?.told.addresses.some((one) => one.startsWith('http:')) ?? false;

/** 看不见 App 以后从哪里问：出了门局域网就不通了，有外面也通的就用它，没有就用现在的。连着时才有。 */
export function abroad(): string {
    const { base } = account()!;
    const known = [base, ...(server()?.addresses ?? [])];
    return known.find((one) => routeOf(one) === 'outside') ?? base;
}

/** 打开 App 时读上次存着的。 */
export const recallServer = (): Promise<void> =>
    recall<Places>(STORED, (kept) => {
        if (kept && !(Array.isArray(kept.told?.addresses) && Array.isArray(kept.own))) {
            throw new Error('形状不对');
        }
        // 读的工夫里已经连上了的，听它的
        if (places() === null) places.set(kept);
    });

/** Bot 说了现在的地址；为 null 时是不再连着它。 */
export function remember(told: AppServer | null): void {
    store(told && { told, own: untracked(places)?.own ?? [] });
}

/** 不再从 `base` 连了。它不是 Bot 说的，就是对方填的：留着，换个地方也许只有它连得上。 */
export function leave(base: string): void {
    const known = untracked(places);
    if (!known || untracked(server)!.addresses.includes(base)) return;
    store({ ...known, own: [base, ...known.own].slice(0, OWN) });
}

function store(next: Places | null): void {
    places.set(next);
    const stored = next
        ? Storage.setItem(STORED, JSON.stringify(next))
        : Storage.removeItem(STORED);
    void stored.catch((error: unknown) => console.warn(`地址没存下来：${String(error)}`));
}

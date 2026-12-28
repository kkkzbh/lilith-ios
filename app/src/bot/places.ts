/**
 * 连着的 Bot 从哪些地址能连到：它自己说的，加上局域网里听到的。密钥和现在用的地址在钥匙串里，见 `account.ts`；这里的不
 * 是秘密，丢了也只是少几个能试的地址。
 */
import { computed, signal, Storage } from 'nsh';
import type { AppServer } from '../../../src/host/app/contract';
import { recall } from './kept';
import { nearby } from './nearby';

const STORED = 'server';

const told = signal<AppServer | null>(null);

/** 现在知道的；还没连上过时为 null。 */
export const server = computed<AppServer | null>(() => {
    const known = told();
    if (!known) return null;
    const heard = nearby().find(({ id }) => id === known.id)?.addresses ?? [];
    return { id: known.id, addresses: [...new Set([...known.addresses, ...heard])] };
});

/** 有没有局域网里的地址；有的话，电脑换了 IP 能从广播里再找到它。 */
export const isLocal = () => told()?.addresses.some((one) => one.startsWith('http:')) ?? false;

/** 打开 App 时读上次存着的。 */
export const recallServer = (): Promise<void> =>
    recall<AppServer>(STORED, (kept) => {
        if (kept && !Array.isArray(kept.addresses)) throw new Error('形状不对');
        // 读的工夫里已经连上了的，听它的
        if (told() === null) told.set(kept);
    });

/** Bot 说了现在的地址；为 null 时是不再连着它。 */
export function remember(next: AppServer | null): void {
    told.set(next);
    const stored = next
        ? Storage.setItem(STORED, JSON.stringify(next))
        : Storage.removeItem(STORED);
    void stored.catch((error: unknown) => console.warn(`地址没存下来：${String(error)}`));
}

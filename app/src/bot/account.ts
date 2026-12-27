/** 连着哪个 Bot。密钥放在系统的钥匙串里，不进普通存储。 */
import { batch, signal } from 'nsh';
import { Vault } from 'lilith-native';
import type { Account } from './client';

const NAME = 'account';

const current = signal<Account | null>(null);
const unreadable = signal<string | null>(null);
readAgain();

/** 连着的 Bot；还没连过，或者被断开时为 null。 */
export const account = () => current();

/**
 * 钥匙串现在读不出来的原因，例如电脑的密钥环还没解锁；读得出来时为 null。这时不知道连没连过，不能当作没连过：重新配对会
 * 多出一台设备，原来的密钥却还好好地存着。
 */
export const locked = () => unreadable();

/** 读不出来的先不管，当作没连过。存着的不动，连上新的才换掉：没连成的话，解了锁再打开 App 还能接着用。 */
export const setAside = (): void => unreadable.set(null);

/** 再读一次钥匙串。 */
export function readAgain(): void {
    let saved: Account | null = null;
    let problem: string | null = null;
    try {
        const text = Vault.read(NAME);
        saved = text ? (JSON.parse(text) as Account) : null;
    } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
        console.warn(`钥匙串读不出来：${problem}`);
    }
    batch(() => {
        current.set(saved);
        unreadable.set(problem);
    });
}

/** 连上了，或者 Bot 换了地址。没存下来时抛出，原来的不变。 */
export function signIn(next: Account): void {
    Vault.write(NAME, JSON.stringify(next));
    current.set(next);
}

/** 不再连着：密钥已经没用了。 */
export function signOut(): void {
    Vault.remove(NAME);
    current.set(null);
}

/** 连着哪个 Bot。密钥放在系统的钥匙串里，不进普通存储；电脑上它是另一个程序，也许要等对方解锁，都不等着它才画界面。 */
import { batch, computed, platform, signal } from 'nsh';
import { createHash } from 'crypto';
import { Vault } from 'lilith-native';
import type { Account } from './client';
import { visit } from './visit';

const NAME = 'account';

const current = signal<Account | null>(null);
const unreadable = signal<string | null>(null);
const asking = signal(true);
const joinedNow = signal(false);

/** 连着的 Bot；还没连过，或者被断开时为 null，正在读钥匙串时也是，见 {@link reading}。 */
export const account = () => current();
/** 连着的那个 Bot 给这台设备的密钥，换了地址也不变；没连着时没有。 */
export const keyNow = computed(() => current()?.key);
/** 认得出是哪一次配对的记号，推不回密钥，可以写在普通存储里。 */
export const pairingOf = (key: string): string =>
    createHash('sha256').update(`pairing ${key}`).digest('hex').slice(0, 16);
/** 正在读钥匙串，还不知道连没连过。 */
export const reading = () => asking();
/** 连着的是这次打开以后才连上的，不是存着的。 */
export const joined = () => joinedNow();

/**
 * 钥匙串现在读不出来的原因，例如电脑的密钥环还没解锁；读得出来时为 null。这时不知道连没连过，不能当作没连过：重新配对会
 * 多出一台设备，原来的密钥却还好好地存着。
 */
export const locked = () => unreadable();

/** 读不出来的先不管，当作没连过。存着的不动，连上新的才换掉：没连成的话，解了锁再打开 App 还能接着用。 */
export const setAside = (): void => unreadable.set(null);

/** 读、存、删一件做完再做下一件：后来的不会先做完。 */
let turn: Promise<unknown> = Promise.resolve();
function queued<T>(work: () => Promise<T>): Promise<T> {
    const mine = turn.then(work);
    turn = mine.catch(() => {});
    return mine;
}

/** 正在读，或者最近读的那一次；读不出来也算读完，原因在 {@link locked}。 */
let latest: Promise<void> = Promise.resolve();
void readAgain();
export const settled = (): Promise<void> => latest;

/** 再读一次钥匙串。 */
export function readAgain(): Promise<void> {
    asking.set(true);
    latest = queued(async () => {
        let saved: Account | null = null;
        let problem: string | null = null;
        try {
            if (platform.os === 'web') {
                const { origin, paired } = await visit();
                saved = paired ? { base: origin, key: '' } : null;
            } else {
                const text = await Vault.read(NAME);
                saved = text ? readable(text) : null;
            }
        } catch (error) {
            problem = error instanceof Error ? error.message : String(error);
            console.warn(`钥匙串读不出来：${problem}`);
        }
        batch(() => {
            current.set(saved);
            joinedNow.set(false);
            unreadable.set(problem);
            asking.set(false);
        });
    });
    return latest;
}

function readable(text: string): Account {
    try {
        const { base, key } = JSON.parse(text) as Partial<Account>;
        if (typeof base === 'string' && typeof key === 'string') return { base, key };
    } catch {
        // 不是 JSON，和形状不对一样
    }
    throw new Error('密钥已损坏，请重新连接');
}

/** 存下连着的是哪一个：刚连上，或者 Bot 换了地址。没存下来时抛出，原来的不变。 */
export const keep = (next: Account): Promise<void> =>
    queued(() => Vault.write(NAME, JSON.stringify(next)));

/** 从现在起连着 `next`，已经 {@link keep} 过了。 */
export function signIn(next: Account): void {
    joinedNow.set(true);
    current.set(next);
}

/** 还是连着的那一个，只是改从别的地址连。 */
export const moveTo = (next: Account): void => current.set(next);

/** 不再连着：密钥已经没用了。 */
export function signOut(): void {
    current.set(null);
    queued(() => Vault.remove(NAME)).catch((error: unknown) =>
        console.warn(`没用了的密钥没删掉：${String(error)}`),
    );
}

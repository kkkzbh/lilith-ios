/**
 * 连到一个 Bot：扫到的二维码、网页上点开的链接里带着一次性的码，拿它就连上；填的、局域网里挑的只有服务器地址，就申请，
 * 显示配对码，等对方在已经连着的设备上批准。网页上还能用密码。
 */
import { signal } from 'nsh';
import { account } from './account';
import { enter, relocate } from './chat';
import {
    type Account,
    type Address,
    answered,
    apply,
    BotError,
    hostOf,
    logIn,
    pair,
    type Password,
    reachable,
    unpair,
    UNREACHABLE,
    vouch,
    withdraw,
} from './client';
import { deviceName } from './device';

/** 没连上的原因。 */
export interface Trouble {
    readonly text: string;
    /** 没到 Bot 那里，二维码还没用掉，再试一次也许就好。 */
    readonly again?: boolean;
}

/** 正在连的那一次。 */
interface Attempt {
    readonly address: Address;
    readonly stop: AbortController;
}

/** 申请了，等着批准。 */
export interface Waiting {
    readonly base: string;
    /** 六位的配对码。 */
    readonly code: string;
    /** 写着配对码的二维码，SVG。 */
    readonly qr: string;
}

const goingNow = signal<Attempt | null>(null);
const waitingNow = signal<Waiting | null>(null);
const troubleNow = signal<Trouble | null>(null);
/** 等批准的时候连不上了，隔多久再问（毫秒）。 */
const ASK_AGAIN_MS = 1_500;

/** 正在连哪里；没在连时为 null。 */
export const going = () => goingNow()?.address.base ?? null;
/** 正在等着批准；没在等时为 null。 */
export const waiting = () => waitingNow();
/** 上一次没连上的原因；没有时为 null。 */
export const trouble = () => troubleNow();
export const complain = (next: Trouble): void => troubleNow.set(next);

/** 正在用这个配对码连这里。 */
export function isJoining({ base, code }: Address): boolean {
    const now = goingNow()?.address;
    return now?.base === base && now.code === code;
}

/**
 * 连上，或者申请连上。已经连着另一个时换过去；没连上的话，原来的照旧。正在连别处时以后来的为准，前一次不要了；二维码里的
 * 码只能用一次，正在用同一个时接着等。
 *
 * @returns 没连上的原因，也在 {@link trouble} 里；连上了，或者不用等这一次的结果了时为 null。
 */
export async function join(address: Address, name = deviceName()): Promise<Trouble | null> {
    const { code } = address;
    if (isJoining(address)) return null;
    return attempt(address, (mine, base) =>
        code === null ? allowed(mine, base, name) : pair(base, code, name),
    );
}

/** 网页上定下密码，或者用密码登录，其余同 {@link join}。 */
export const joinWith = (base: string, name: string, how: Password): Promise<Trouble | null> =>
    attempt({ base, code: null, others: [] }, () => logIn(base, name, how));

/** `get` 从连得上的那个地址拿到密钥。 */
async function attempt(
    address: Address,
    get: (mine: Attempt, base: string) => Promise<Account>,
): Promise<Trouble | null> {
    giveUp();
    const mine: Attempt = { address, stop: new AbortController() };
    goingNow.set(mine);
    troubleNow.set(null);
    const problem = await enterWith(mine, get);
    if (goingNow() !== mine) return null;
    goingNow.set(null);
    waitingNow.set(null);
    troubleNow.set(problem);
    return problem;
}

/** 不等正在连的那一次了；已经配好对、正在存密钥的，存完就连上。 */
export function giveUp(): void {
    goingNow()?.stop.abort();
    goingNow.set(null);
    waitingNow.set(null);
}

const NOT_WANTED: Trouble = { text: '不连了' };

/** 不等了、密钥存不下来的，让那边把刚加上的这台设备去掉。 */
async function enterWith(
    mine: Attempt,
    get: (mine: Attempt, base: string) => Promise<Account>,
): Promise<Trouble | null> {
    const { base: first, others } = mine.address;
    let base = first;
    let next: Account;
    try {
        base = await reachable([first, ...others], mine.stop.signal);
        next = await get(mine, base);
    } catch (error) {
        return { text: whyNot(error, base), again: !(error instanceof BotError) };
    }
    const problem = goingNow() === mine ? await kept(() => enter(next)) : NOT_WANTED;
    if (problem) void unpair(next);
    return problem;
}

/** 申请，等到批准为止；等的时候断了网就接着问，到期由 Bot 说。 */
async function allowed(mine: Attempt, base: string, name: string): Promise<Account> {
    const stop = mine.stop.signal;
    const { ticket, code, qr } = await apply(base, name, stop);
    stop.addEventListener('abort', () => withdraw(base, ticket));
    // 申请的工夫里已经不要了
    if (stop.aborted) withdraw(base, ticket);
    else waitingNow.set({ base, code, qr });
    for (;;) {
        stop.throwIfAborted();
        try {
            const account = await answered(base, ticket, stop);
            if (account) return account;
        } catch (error) {
            if (error instanceof BotError && error.code !== UNREACHABLE) throw error;
            await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
        }
    }
}

/**
 * Bot 搬了家：换成 `base`，不用重新配对。先确认那里就是原来的才换，不是时原来的照旧。
 *
 * @returns 没换成的原因；换成了，或者问的工夫里已经连上了别的 Bot 时为 null。
 */
export async function move(base: string): Promise<Trouble | null> {
    const before = account()!;
    try {
        await vouch(base, before.key);
    } catch (error) {
        const strange = error instanceof BotError && error.code === 'unpaired';
        return {
            text: strange
                ? `${hostOf(base)} 不是原来的 Lilith，需要重新添加设备`
                : whyNot(error, base),
        };
    }
    return account() === before ? kept(() => relocate({ ...before, base })) : null;
}

/** 把连着哪个 Bot 存下来。 */
async function kept(store: () => Promise<void>): Promise<Trouble | null> {
    try {
        await store();
        return null;
    } catch (error) {
        return { text: `密钥保存失败：${(error as Error).message}` };
    }
}

function whyNot(error: unknown, base: string): string {
    if (error instanceof BotError) return error.message;
    return `无法连接 ${hostOf(base)}`;
}

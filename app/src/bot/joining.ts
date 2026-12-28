/**
 * 连到一个 Bot。只认“地址加授权”：地址是对方给的，授权是 Bot 发的一次性配对码，不去猜 Bot 在哪台电脑上。连接页上填的、
 * 扫到的二维码、网页上点开的链接都走这里。
 */
import { signal } from 'nsh';
import { account } from './account';
import { enter, relocate } from './chat';
import { type Account, type Address, BotError, hostOf, moved, pair, unpair } from './client';
import { deviceName } from './device';

/** 没连上的原因。 */
export interface Trouble {
    readonly text: string;
    /** 填的只是网址时，去哪里拿配对码。 */
    readonly page?: string;
    /** 没到 Bot 那里，配对码还没用掉，再试一次也许就好。 */
    readonly again?: boolean;
}

/** 正在连的那一次。 */
interface Attempt {
    readonly address: Address;
}

const goingNow = signal<Attempt | null>(null);
const troubleNow = signal<Trouble | null>(null);

/** 正在连哪里；没在连时为 null。 */
export const going = () => goingNow()?.address.base ?? null;
/** 上一次没连上的原因；没有时为 null。 */
export const trouble = () => troubleNow();
export const complain = (next: Trouble): void => troubleNow.set(next);

/** 正在用这个配对码连这里。 */
export function isJoining({ base, code }: Address): boolean {
    const now = goingNow()?.address;
    return now?.base === base && now.code === code;
}

/**
 * 用配对码连上。已经连着另一个时换过去；没连上的话，原来的照旧。正在连别处时以后来的为准，前一次不要了；配对码只能用一次，
 * 正在用同一个时接着等。
 *
 * @returns 没连上的原因，也在 {@link trouble} 里；连上了，或者不用等这一次的结果了时为 null。
 */
export async function join(address: Address): Promise<Trouble | null> {
    if (isJoining(address)) return null;
    if (address.code === null) {
        const problem = {
            text: '这个地址里没有配对码。打开这个网页，在设置的“设备”里点“添加设备”，再复制新的地址',
            page: `${address.base}/agent/#settings`,
        };
        troubleNow.set(problem);
        return problem;
    }
    const mine: Attempt = { address };
    goingNow.set(mine);
    troubleNow.set(null);
    const problem = await enterWith(address.base, address.code, () => goingNow() === mine);
    if (goingNow() !== mine) return null;
    goingNow.set(null);
    troubleNow.set(problem);
    return problem;
}

/** 不等正在连的那一次了；已经配好对、正在存密钥的，存完就连上。 */
export function giveUp(): void {
    goingNow.set(null);
}

const NOT_WANTED: Trouble = { text: '不连了' };

/** `wanted` 是还等不等这一次。不等了、密钥存不下来的，让那边把刚加上的这台设备去掉。 */
async function enterWith(
    base: string,
    code: string,
    wanted: () => boolean,
): Promise<Trouble | null> {
    let next: Account;
    try {
        next = await pair(base, code, deviceName());
    } catch (error) {
        return { text: whyNot(error, base), again: !(error instanceof BotError) };
    }
    const problem = wanted() ? await kept(() => enter(next)) : NOT_WANTED;
    if (problem) void unpair(next);
    return problem;
}

/**
 * Bot 搬了家：换成 `base`，不用重新配对。通了才换，不通时原来的照旧。
 *
 * @returns 没换成的原因；换成了，或者问的工夫里已经连上了别的 Bot 时为 null。
 */
export async function move(base: string): Promise<Trouble | null> {
    const before = account()!;
    let next: Account;
    try {
        next = await moved(before, base);
    } catch (error) {
        const stranger = error instanceof BotError && error.code === 'unpaired';
        return {
            text: stranger
                ? `${hostOf(base)} 上的 Lilith 不认识这台设备，不是原来的那个。要连它，在它的设置里点“添加设备”，再把新的地址填到这里`
                : whyNot(error, base),
        };
    }
    return account() === before ? kept(() => relocate(next)) : null;
}

/** 把连着哪个 Bot 存下来。 */
async function kept(store: () => Promise<void>): Promise<Trouble | null> {
    try {
        await store();
        return null;
    } catch (error) {
        return { text: `密钥没存下来：${(error as Error).message}` };
    }
}

function whyNot(error: unknown, base: string): string {
    if (error instanceof BotError) return error.message;
    return `连不上 ${hostOf(base)}，看看地址对不对、那边的 Lilith 开着没有`;
}

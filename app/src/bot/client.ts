/** 和 Bot 说话：扫码连上、发请求、收推送。接口的约定见 Bot 的 `src/host/app/contract.ts`。 */
import type { AppActed, AppCommands, AppPaired, AppUpdate } from '../../../src/host/app/contract';

const API = '/api/app/v1';
/** 心跳每 25 秒一次，这么久（毫秒）什么都没收到就是断了。 */
const SILENCE_MS = 40_000;
/**
 * 推送隔多久没连上就再连一次，一共最多等多久（毫秒）。新开的连接常有几分之一根本不通，重开一条往往马上就好；两条谁先有
 * 回答就用谁的。
 */
const [AGAIN_MS, OPEN_TIMEOUT_MS] = [2_500, 15_000];
/** 各种请求最多等多久（毫秒）。换了网络以后，旧连接上的请求等不到回答，系统要很久才报错。 */
const [READ_TIMEOUT_MS, SEND_TIMEOUT_MS] = [15_000, 30_000];
/** 做一件事，每问一次最多等多久（毫秒）；Bot 十几秒还没做完会先回一声。 */
const ACT_TIMEOUT_MS = 25_000;
/** 回答的不是 Bot，是中间的代理；Bot 收没收到不知道。 */
export const UNREACHABLE = 'unreachable';

/** Bot 拒绝了请求；`code` 见约定，`message` 可以直接给人看。 */
export class BotError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
    ) {
        super(message);
    }
}

/** 没做成、没读到的原因，可以直接给人看；没收到 Bot 的回答就是连不上。 */
export function reasonOf(error: unknown): string {
    return error instanceof BotError ? error.message : '现在连不上 Lilith';
}

/** 等这么久（毫秒）还没有回答，或者 `stop` 中断时，请求就断开。 */
function within(ms: number, stop?: AbortSignal): AbortSignal {
    const late = AbortSignal.timeout(ms);
    return stop ? AbortSignal.any([late, stop]) : late;
}

/** 请 Bot 做一件事，见约定的 `POST /act`。 */
export interface Deed {
    readonly id: string;
    readonly act: string;
    readonly values: readonly string[];
    readonly page?: string;
    /** 再问时才带。 */
    readonly boot?: string;
}

/** 连着的 Bot：在哪里，和这台设备的密钥。 */
export interface Account {
    /** 服务的地址，例如 `https://bot.example.com`，末尾没有 `/`。 */
    readonly base: string;
    readonly key: string;
}

/** 对方扫到或者填的连接地址。 */
export interface Address {
    /** Bot 在哪里，写法见 {@link Account.base}。 */
    readonly base: string;
    /** 添加设备时生成的配对码；填的只是 Bot 的网址时为 null。 */
    readonly code: string | null;
}

/** 填的地址用不了，`message` 可以直接给人看。 */
export class AddressError extends Error {}

/**
 * 读出二维码里的内容，或者对方填的地址。来的都不可信：网页、别的程序和贴错的内容都会到这里。
 *
 * @param text - 例如 `https://bot.example.com/agent/pair#<配对码>`；没写 `https://` 也认。
 * @returns 连到哪里。
 * @throws {@link AddressError} 不是能连的地址。
 */
export function readAddress(text: string): Address {
    const url = asUrl(text.trim());
    if (!url?.hostname || !/^https?:$/.test(url.protocol)) {
        throw new AddressError('这不是 Lilith 的连接地址');
    }
    if (url.protocol === 'http:' && !isPrivate(url.hostname)) {
        throw new AddressError('这个地址没有加密，要用 https:// 开头的');
    }
    const code = url.hash.slice(1);
    const pairing = url.pathname === '/agent/pair';
    if (pairing && !/^[\w-]{20,200}$/.test(code)) {
        throw new AddressError('这个连接地址不完整，请重新复制一次');
    }
    return { base: url.origin, code: pairing ? code : null };
}

function asUrl(text: string): URL | null {
    try {
        if (/^[a-z][a-z\d+.-]*:\/\//i.test(text)) return new URL(text);
        const url = new URL(`https://${text}`);
        if (isPrivate(url.hostname)) return new URL(`http://${text}`);
        // 随便一个词也能当成主机名，只认看着像网址的
        return /[.:]/.test(url.host) ? url : null;
    } catch {
        return null;
    }
}

/** 不经过公网的地方：本机和 Tailscale。只有这里不加密也不会把密钥露出去。 */
function isPrivate(host: string): boolean {
    if (['localhost', '127.0.0.1', '[::1]'].includes(host) || host.endsWith('.ts.net')) return true;
    const [first, second] = host.split('.').map(Number);
    return first === 100 && second! >= 64 && second! < 128;
}

/** 地址里给人看的那一段，例如 `bot.example.com`。 */
export const hostOf = (base: string): string => base.replace(/^https?:\/\//, '');

/**
 * 用配对码连上，得到这台设备自己的密钥。
 *
 * @param base - Bot 在哪里。
 * @param code - 连接地址里的配对码。
 * @param name - 这台设备叫什么，显示在 Bot 的设置里。
 * @param stop - 不连了时中断。
 * @returns 连着的 Bot。
 * @throws {@link BotError} 码不能用了，或者那里不是 Bot。
 */
export async function pair(base: string, code: string, name: string): Promise<Account> {
    const { key } = await ask<AppPaired>(base, '/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, name }),
        signal: within(READ_TIMEOUT_MS),
    });
    if (typeof key !== 'string') throw notBot(base);
    return { base, key };
}

/** 刚配对好又不用了：让 Bot 把这台设备从列表里去掉。那里没收到也只是多留一台。 */
export async function unpair({ base, key }: Account): Promise<void> {
    const headers = { Authorization: `Bearer ${key}` };
    await call(base, '/device', {
        method: 'DELETE',
        headers,
        signal: within(READ_TIMEOUT_MS),
    }).catch((error: unknown) => console.warn(`没能从 Bot 那里去掉这台设备：${String(error)}`));
}

/**
 * Bot 换了地址：带着原来的密钥去新的地址问一声。只在对方亲手填了这个地址以后叫，密钥会发到那里。
 *
 * @param account - 现在连着的。
 * @param base - 新的地址。
 * @returns 换了地址的同一个 Bot。
 * @throws {@link BotError} 那里不是原来的 Bot，或者不是 Bot。
 */
export async function moved({ key }: Account, base: string): Promise<Account> {
    const headers = { Authorization: `Bearer ${key}` };
    const { features } = await ask<AppCommands>(base, '/commands', {
        headers,
        signal: within(READ_TIMEOUT_MS),
    });
    if (!Array.isArray(features)) throw notBot(base);
    return { base, key };
}

/** 第一次去一个地址问：那里不一定是 Bot。 */
async function ask<T>(base: string, route: string, init: RequestInit): Promise<T> {
    let answer: unknown;
    try {
        const response = await call(base, route, init);
        answer = await response.json();
    } catch (error) {
        if (error instanceof SyntaxError) throw notBot(base);
        // 5xx 是代理在、Bot 没开着；别的不是 Bot 答的，那里就没有 Bot
        if (error instanceof BotError && error.code === UNREACHABLE && error.status < 500) {
            throw notBot(base);
        }
        throw error;
    }
    if (typeof answer !== 'object' || answer === null) throw notBot(base);
    return answer as T;
}

const notBot = (base: string) =>
    new BotError(404, UNREACHABLE, `${hostOf(base)} 上没有 Lilith，看看地址对不对`);

/**
 * 发请求、收推送，都带着密钥。到了时限，或者 `stop` 中断时，请求真的断开，不再占着连接。
 *
 * 一把密钥就是一个：Bot 搬了家只换 `account`，开着的页面、没下载完的图片手上还是这一个，都跟着去新的地址。
 */
export class Bot {
    /** 推送以外的请求有了 Bot 的回答时叫一声：断了以后不必等到下次重连，就知道又连得上了。 */
    onAnswer: (() => void) | null = null;

    constructor(public account: Account) {}

    /** 约定里给的地址（从 `/` 开始）对应的完整地址。 */
    url(path: string): string {
        return this.account.base + path;
    }

    async get<T>(route: string, stop?: AbortSignal): Promise<T> {
        return read<T>(await this.request(route, { signal: within(READ_TIMEOUT_MS, stop) }));
    }

    /** 约定里给的一个文件拿不拿得到，只要它的第一个字节。拿不到时抛出原因。 */
    async reach(path: string, stop: AbortSignal): Promise<void> {
        const response = await fetch(this.url(path), {
            headers: { Range: 'bytes=0-0', ...this.authorization() },
            signal: within(READ_TIMEOUT_MS, stop),
        });
        if (!response.ok) throw await failureOf(response);
    }

    async post<T>(route: string, body: unknown, stop?: AbortSignal): Promise<T> {
        return read<T>(await this.send(route, body, within(SEND_TIMEOUT_MS, stop)));
    }

    /** 做一件事，或者拿同一个编号再问做完没有。还没做完时为 null。 */
    async act(deed: Deed): Promise<AppActed | null> {
        const response = await this.send('/act', deed, within(ACT_TIMEOUT_MS));
        return response.status === 202 ? null : read<AppActed>(response);
    }

    /** 上传一个文件，由 `send` 带着密钥传到给它的地址，内容不经过这里。 */
    async upload<T>(
        send: (url: string, key: string) => Promise<{ status: number; body: string }>,
    ): Promise<T> {
        const { status, body } = await send(this.url(API), this.account.key);
        const response = new Response(body || null, { status });
        if (!response.ok) throw await failureOf(response);
        this.onAnswer?.();
        return read<T>(response);
    }

    /**
     * 接着上次的位置收推送，一直到断开。
     *
     * @param cursor - 上次收到哪里；第一次连接时为 null。
     * @param signal - 不再需要时中断。
     * @throws 断开、太久没有动静，或 Bot 拒绝时抛出。
     */
    async *updates(cursor: string | null, signal: AbortSignal): AsyncGenerator<AppUpdate> {
        const quiet = new AbortController();
        const stop = () => quiet.abort(new Error('连接断开了'));
        signal.addEventListener('abort', stop);
        let timer = setTimeout(stop, OPEN_TIMEOUT_MS);
        try {
            const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
            const response = await sooner(
                (one) =>
                    fetch(this.url(`${API}/stream${query}`), {
                        headers: { Accept: 'text/event-stream', ...this.authorization() },
                        signal: one,
                        cache: 'no-store',
                    }),
                quiet.signal,
            );
            if (!response.ok) throw await failureOf(response);
            const decoder = new TextDecoder();
            let rest = '';
            for await (const chunk of response.body!) {
                clearTimeout(timer);
                timer = setTimeout(stop, SILENCE_MS);
                const blocks = (rest + decoder.decode(chunk, { stream: true })).split('\n\n');
                rest = blocks.pop()!;
                for (const block of blocks) {
                    if (block.startsWith('data: ')) yield JSON.parse(block.slice(6)) as AppUpdate;
                }
            }
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', stop);
            quiet.abort();
        }
    }

    private send(route: string, body: unknown, signal: AbortSignal): Promise<Response> {
        return this.request(route, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal,
        });
    }

    private async request(route: string, init: RequestInit): Promise<Response> {
        const headers = { ...(init.headers as Record<string, string>), ...this.authorization() };
        const response = await call(this.account.base, route, { ...init, headers });
        this.onAnswer?.();
        return response;
    }

    private authorization(): Record<string, string> {
        return { Authorization: `Bearer ${this.account.key}` };
    }
}

/** 开两次，第二次晚一点，用先有回答的那一个，另一个断开。第一次马上就失败的话，不再开第二次。 */
async function sooner(
    open: (signal: AbortSignal) => Promise<Response>,
    signal: AbortSignal,
): Promise<Response> {
    const tries = [new AbortController(), new AbortController()];
    const start = (index: number) => {
        const one = tries[index]!;
        return open(AbortSignal.any([signal, one.signal])).then((response) => {
            tries[1 - index]!.abort();
            return response;
        });
    };
    const first = start(0);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const second = new Promise<Response>((resolve, reject) => {
        timer = setTimeout(() => {
            if (tries[1]!.signal.aborted) return;
            start(1).then(resolve, reject);
        }, AGAIN_MS);
    });
    // 第二次没成不要紧，还有第一次
    second.catch(() => {});
    try {
        return await Promise.race([first, second.catch(() => first)]);
    } finally {
        clearTimeout(timer);
    }
}

async function call(base: string, route: string, init: RequestInit): Promise<Response> {
    // 密钥只给 Bot，不跟着转到别处
    const response = await fetch(`${base}${API}${route}`, { ...init, redirect: 'error' });
    if (!response.ok) throw await failureOf(response);
    return response;
}

const read = async <T>(response: Response) => (await response.json()) as T;

async function failureOf(response: Response): Promise<BotError> {
    try {
        const { error } = (await response.json()) as { error: { code: string; message: string } };
        return new BotError(response.status, error.code, error.message);
    } catch {
        // 不是 Bot 回的：中间的代理，或者 Bot 没开着
        if (response.status === 413) {
            return new BotError(413, 'file_too_large', '文件太大，Lilith 前面的代理不收');
        }
        return new BotError(
            response.status,
            UNREACHABLE,
            `现在连不上 Lilith（${response.status}）`,
        );
    }
}

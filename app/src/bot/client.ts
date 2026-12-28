/** 和 Bot 说话：配对、发请求、收推送。接口的约定见 Bot 的 `src/host/app/contract.ts`。 */
import { createHash, createHmac, randomBytes } from 'crypto';
import { platform } from 'nsh';
import { isExposed, isPrivateHost, isTailnet, readUrl } from '../../../src/host/app/address';
import type {
    AppAbout,
    AppActed,
    AppApplied,
    AppEntry,
    AppPaired,
    AppServer,
    AppUpdate,
    AppVouched,
} from '../../../src/host/app/contract';

const API = '/api/app/v1';
const BROWSER = platform.os === 'web';
/** 心跳每 25 秒一次，这么久（毫秒）什么都没收到就是断了。 */
const SILENCE_MS = 40_000;
/**
 * 推送隔多久没连上就再连一次，一共最多等多久（毫秒）。新开的连接常有几分之一根本不通，重开一条往往马上就好；两条谁先有
 * 回答就用谁的。
 */
const [AGAIN_MS, OPEN_TIMEOUT_MS] = [2_500, 15_000];
/** 好的一类地址比下一类早开始多久（毫秒）：通的话来得及先连上，不通也不耽误。取 RFC 8305 给几个地址挨个试定的间隔。 */
const HEAD_START_MS = 250;
/** 各种请求最多等多久（毫秒）。换了网络以后，旧连接上的请求等不到回答，系统要很久才报错。 */
const [READ_TIMEOUT_MS, SEND_TIMEOUT_MS] = [15_000, 30_000];
/** 做一件事，每问一次最多等多久（毫秒）；Bot 十几秒还没做完会先回一声。 */
const ACT_TIMEOUT_MS = 25_000;
/** 问批准了没有，每问一次最多等多久（毫秒）；Bot 十几秒还没有结果会先回一声。 */
const ANSWER_TIMEOUT_MS = 30_000;
/** 问一台电脑上有没有开着服务端，最多等多久（毫秒）；Tailscale 里两台设备第一次说话要先花一两秒找路。 */
const ABOUT_TIMEOUT_MS = 5_000;
/** 通行证用这么久就换一张（毫秒），离作废还早。 */
const PASS_MS = 30 * 60_000;
/** 回答的不是 Bot，是中间的代理；Bot 收没收到不知道。 */
export const UNREACHABLE = 'unreachable';

/** Bot 拒绝了请求；`code` 见约定，`message` 可以直接给人看。 */
export class BotError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        /** 拒绝的是哪个服务端，只有认身份时说。 */
        readonly server?: string,
    ) {
        super(message);
    }
}

/** 没做成、没读到的原因，可以直接给人看；没收到 Bot 的回答就是连不上。 */
export function reasonOf(error: unknown): string {
    return error instanceof BotError ? error.message : '无法连接 Lilith';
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
    /** 网页上是空的：密钥在脚本读不到的 Cookie 里，请求由浏览器带上。 */
    readonly key: string;
}

/** 对方扫到、点到或者填的地址。 */
export interface Address {
    /** Bot 在哪里，写法见 {@link Account.base}。 */
    readonly base: string;
    /** 二维码里一次性的码；只是服务器地址时为 null，要申请。 */
    readonly code: string | null;
    /** 同一个 Bot 别的能试的地址。 */
    readonly others: readonly string[];
}

/** 填的地址用不了，`message` 可以直接给人看。 */
export class AddressError extends Error {}

/**
 * 读出二维码里的内容，或者对方填的地址。来的都不可信：网页、别的程序和贴错的内容都会到这里。
 *
 * @param text - 服务器地址，例如 `192.168.1.5:5145`；或者配对链接，例如
 *   `https://bot.example.com/agent/pair#<码>&http://192.168.1.5:5145`。
 * @returns 连到哪里。
 * @throws {@link AddressError} 不是能连的地址。
 */
export function readAddress(text: string): Address {
    const url = readUrl(text);
    if (!url) throw new AddressError('服务器地址不正确');
    if (isExposed(url)) throw new AddressError('公网地址只能用 https');
    if (url.pathname !== '/agent/pair') return { base: url.origin, code: null, others: [] };
    const [code = '', ...more] = url.hash.slice(1).split('&');
    if (!/^[\w-]{20,200}$/.test(code)) throw new AddressError('配对链接不完整');
    const others = more.flatMap((one) => {
        const other = readUrl(one);
        return other && !isExposed(other) && other.origin !== url.origin ? [other.origin] : [];
    });
    return { base: url.origin, code, others };
}

/** 地址里给人看的那一段，例如 `bot.example.com`。 */
export const hostOf = (base: string): string => base.replace(/^https?:\/\//, '');

/**
 * 一个地址走哪条路，好的在前：
 *
 * - `tailnet`：Tailscale。有加密，在家在外都通，离得近时两台设备也是直接连。
 * - `local`：局域网。快，但没有加密，出了门就不通。
 * - `outside`：别的，要绕到外面，在哪里都通。
 */
export const ROUTES = ['tailnet', 'local', 'outside'] as const;
export type Route = (typeof ROUTES)[number];
export function routeOf(base: string): Route {
    const host = new URL(base).hostname.replace(/^\[|\]$/g, '');
    if (isTailnet(host) || host.endsWith('.ts.net')) return 'tailnet';
    return isPrivateHost(host) ? 'local' : 'outside';
}

const posting = (body: unknown, signal: AbortSignal): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
});

/**
 * 用二维码里的码连上，得到这台设备自己的密钥。
 *
 * @param base - Bot 在哪里。
 * @param code - 二维码里的码。
 * @param name - 这台设备叫什么，显示在 Bot 的设置里。
 * @returns 连着的 Bot。
 * @throws {@link BotError} 码不能用了，或者那里不是 Bot。
 */
export async function pair(base: string, code: string, name: string): Promise<Account> {
    const asked = posting({ code, name, browser: BROWSER }, within(READ_TIMEOUT_MS));
    return received(base, await ask<AppPaired>(base, '/pair', asked));
}

function received(base: string, { key }: AppPaired): Account {
    if (BROWSER) return { base, key: '' };
    if (typeof key !== 'string') throw notBot(base);
    return { base, key };
}

/** 网页还没连上时能怎么进去。 */
export const entryOf = (base: string): Promise<AppEntry> =>
    ask<AppEntry>(base, '/entry', { signal: within(READ_TIMEOUT_MS), cache: 'no-store' });

/** 网页上输的密码。 */
export interface Password {
    readonly password: string;
    /** 还没有人设置过，这就是定下的密码：设置链接里的码，不用它时为 null；是登录时不写。 */
    readonly setup?: string | null;
}

/** 网页上定下密码，或者用密码登录。 */
export async function logIn(
    base: string,
    name: string,
    { password, setup }: Password,
): Promise<Account> {
    const [route, more] =
        setup === undefined ? ['/login', {}] : ['/claim', setup && { code: setup }];
    const asked = posting({ name, password, ...more }, within(READ_TIMEOUT_MS));
    return received(base, await ask<AppPaired>(base, route, asked));
}

/** 申请连接，等对方在已经连着的设备上批准。 */
export async function apply(base: string, name: string, stop: AbortSignal): Promise<AppApplied> {
    const applied = await ask<AppApplied>(
        base,
        '/apply',
        posting({ name }, within(READ_TIMEOUT_MS, stop)),
    );
    if (typeof applied.ticket !== 'string' || typeof applied.code !== 'string') throw notBot(base);
    return applied;
}

/** 问批准了没有；十几秒还没有人决定时为 null。 */
export async function answered(
    base: string,
    ticket: string,
    stop: AbortSignal,
): Promise<Account | null> {
    const asked = posting({ ticket, browser: BROWSER }, within(ANSWER_TIMEOUT_MS, stop));
    const response = await call(base, '/apply/wait', asked);
    return response.status === 202 ? null : received(base, await read<AppPaired>(response));
}

/** 不等批准了。那里没收到的话，过一会儿自己也会过期。 */
export function withdraw(base: string, ticket: string): void {
    call(base, '/apply/cancel', posting({ ticket }, within(READ_TIMEOUT_MS))).catch(
        (error: unknown) => console.warn(`没能取消申请：${String(error)}`),
    );
}

const signed = (key: string, use: 'device' | 'server' | 'pass', content: string) =>
    createHmac('sha256', createHash('sha256').update(key).digest('hex'))
        .update(`${use} ${content}`)
        .digest('hex');

/** 请求里带的：加密的地址上是密钥；`http` 地址上是一小时内用密钥签的通行证，密钥本身不在线路上出现。 */
function secretOf({ base, key }: Account): string {
    if (key === '') return '';
    if (base.startsWith('https:')) return key;
    const at = String(Math.floor(Date.now() / PASS_MS) * PASS_MS);
    return `pass.${at}.${signed(key, 'pass', at)}`;
}

function authorization(account: Account): Record<string, string> {
    const secret = secretOf(account);
    return secret ? { Authorization: `Bearer ${secret}` } : {};
}

/**
 * 确认这个地址上就是配对过的那个 Bot：两边各证明自己有这把密钥，密钥不发出去。
 *
 * @throws {@link BotError} 那里不是 Bot、不是原来的那个，或者不认识这台设备。
 */
export async function vouch(base: string, key: string, stop?: AbortSignal): Promise<void> {
    const nonce = randomBytes(24).toString('hex');
    const { proof } = await ask<AppVouched>(
        base,
        '/hello',
        posting({ nonce, proof: signed(key, 'device', nonce) }, within(READ_TIMEOUT_MS, stop)),
    );
    if (proof !== signed(key, 'server', nonce)) throw stranger(base);
}

/** 那里开着的是别的服务端，对原来连着的那个来说就是没连上。 */
const stranger = (base: string) =>
    new BotError(401, UNREACHABLE, `${hostOf(base)} 不是原来的 Lilith，需要重新添加设备`);

/** 刚配对好又不用了：让 Bot 把这台设备从列表里去掉。那里没收到也只是多留一台。 */
export async function unpair(account: Account): Promise<void> {
    await call(account.base, '/device', {
        method: 'DELETE',
        headers: authorization(account),
        signal: within(READ_TIMEOUT_MS),
    }).catch((error: unknown) => console.warn(`没能从 Bot 那里去掉这台设备：${String(error)}`));
}

/**
 * 同一个 Bot 的几个地址里，哪一个现在连得上。前面的先试，隔一会儿没有回答再一起试后面的。
 *
 * @throws 都连不上时抛出第一个的原因。
 */
export async function reachable(
    [first, ...rest]: readonly [string, ...string[]],
    stop: AbortSignal,
): Promise<string> {
    if (rest.length === 0) return first;
    const knock = (base: string) => async (signal: AbortSignal) => {
        try {
            await ask(base, '/hello', posting({}, signal));
        } catch (error) {
            // 是 Lilith 回答的就行，说的什么不要紧
            if (!(error instanceof BotError) || error.code === UNREACHABLE) throw error;
        }
        return base;
    };
    // 二维码里的码会交给先回答的，所以对方给的那个地址先来，不按哪条路好
    return race([[knock(first)], rest.map(knock)], AGAIN_MS, within(READ_TIMEOUT_MS, stop));
}

/** 问那里开着的是哪个服务端。没有回答，或者不是 Bot 时抛出。 */
export async function about(base: string, stop: AbortSignal): Promise<AppAbout> {
    const { id, name } = await ask<AppAbout>(base, '/about', {
        signal: within(ABOUT_TIMEOUT_MS, stop),
    });
    if (typeof id !== 'string' || typeof name !== 'string') throw notBot(base);
    return { id, name };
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

const notBot = (base: string) => new BotError(404, UNREACHABLE, `${hostOf(base)} 上没有 Lilith`);

/**
 * 发请求、收推送，都证明自己是哪台设备。到了时限，或者 `stop` 中断时，请求真的断开，不再占着连接。
 *
 * 一把密钥就是一个：Bot 搬了家只换 `account`，开着的页面、没下载完的图片手上还是这一个，都跟着去新的地址。
 */
export class Bot {
    /** 推送以外的请求有了 Bot 的回答时叫一声：断了以后不必等到下次重连，就知道又连得上了。 */
    onAnswer: (() => void) | null = null;
    /** 这个 Bot 的编号，和知道的能连到它的地址；还不知道时为 null。 */
    server: () => AppServer | null = () => null;
    /** 改从别的地址连上了时叫，正收着的推送不受影响。 */
    onMove: (base: string) => void = () => {};

    constructor(public account: Account) {}

    /** 请求里带的，见 {@link secretOf}。交给原生部分去发的请求也用它。 */
    get secret(): string {
        return secretOf(this.account);
    }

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
            headers: { Range: 'bytes=0-0', ...authorization(this.account) },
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

    /** 上传一个文件，由 `send` 带着 {@link secret} 传到给它的地址，内容不经过这里。 */
    async upload<T>(
        send: (url: string, secret: string) => Promise<{ status: number; body: string }>,
    ): Promise<T> {
        const { status, body } = await send(this.url(API), this.secret);
        const response = new Response(body || null, { status });
        if (!response.ok) throw await this.judged(await failureOf(response));
        this.onAnswer?.();
        return read<T>(response);
    }

    /**
     * 接着上次的位置收推送，一直到断开。每次都把知道的地址按 {@link ROUTES} 重新试一遍，用最先连上的；不是原来那个时
     * 叫 {@link onMove}。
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
            const known = new Set([this.account.base, ...this.addresses()]);
            const turns = ROUTES.map((route) =>
                [...known]
                    .filter((one) => routeOf(one) === route)
                    .map((one) => this.dial(one, cursor)),
            ).filter((turn) => turn.length > 0);
            const { from, response } = await race(turns, HEAD_START_MS, quiet.signal);
            if (from !== this.account.base) this.onMove(from);
            const heard = () => {
                clearTimeout(timer);
                timer = setTimeout(stop, SILENCE_MS);
            };
            for await (const { data } of eventsIn(response, heard)) yield data as AppUpdate;
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', stop);
            quiet.abort();
        }
    }

    /** 知道的能连到它的地址；网页只能用自己的，Cookie 不跟着去别的。 */
    private addresses(): readonly string[] {
        return this.account.key ? (this.server()?.addresses ?? []) : [];
    }

    /** 现在用的地址走哪条路。 */
    get route(): Route {
        return routeOf(this.account.base);
    }

    /** 知道的地址里，有没有走更好的路、又连得上的。 */
    async better(stop: AbortSignal): Promise<boolean> {
        const now = ROUTES.indexOf(this.route);
        const nicer = this.addresses().filter((one) => ROUTES.indexOf(routeOf(one)) < now);
        return Promise.any(nicer.map((one) => vouch(one, this.account.key, stop))).then(
            () => true,
            () => false,
        );
    }

    /** 从一个地址打开推送。别的地址、没有加密的地址上也许是别人，先确认是原来的 Bot 才拿得出通行证或者密钥。 */
    private dial(from: string, cursor: string | null) {
        return async (signal: AbortSignal) => {
            const account = { ...this.account, base: from };
            try {
                if (account.key && (from !== this.account.base || !from.startsWith('https:'))) {
                    await vouch(from, account.key, signal);
                }
                const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
                const response = await fetch(`${from}${API}/stream${query}`, {
                    headers: { Accept: 'text/event-stream', ...authorization(account) },
                    signal,
                    cache: 'no-store',
                });
                if (!response.ok) throw await failureOf(response);
                return { from, response };
            } catch (error) {
                throw await this.judged(error, account);
            }
        };
    }

    /**
     * 说不认识这台设备的，也许是原来的 Bot 断开了它，也许是这个地址现在归了别的 Bot：看编号。只有前一种还是
     * `unpaired`，对话会因此清掉；后一种当作没连上。
     */
    private async judged(error: unknown, { base, key }: Account = this.account): Promise<unknown> {
        const { id } = this.server() ?? {};
        if (!key || id === undefined) return error;
        if (!(error instanceof BotError) || error.code !== 'unpaired') return error;
        const from =
            error.server ??
            (await vouch(base, key).then(
                () => null,
                (why: unknown) => (why instanceof BotError ? why.server : null),
            ));
        return from === id ? error : stranger(base);
    }

    /** 收约定里的另一路推送，一直到那一头断开，或者 `stop` 中断。 */
    async *events(route: string, stop: AbortSignal): AsyncGenerator<ServerEvent> {
        const opening = new AbortController();
        const timer = setTimeout(() => opening.abort(), OPEN_TIMEOUT_MS);
        try {
            const signal = AbortSignal.any([stop, opening.signal]);
            const response = await this.request(route, { signal, cache: 'no-store' });
            clearTimeout(timer);
            yield* eventsIn(response);
        } finally {
            clearTimeout(timer);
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
        const { account } = this;
        const headers = {
            ...(init.headers as Record<string, string>),
            ...authorization(this.account),
        };
        try {
            const response = await call(account.base, route, { ...init, headers });
            this.onAnswer?.();
            return response;
        } catch (error) {
            throw await this.judged(error, account);
        }
    }
}

/** Bot 明确拒绝了，再试别的地址也没有用。局域网里什么都可能答话，别的错都不算。 */
const FINAL = ['unpaired', 'clock', 'unsupported_version'];
const isFinal = (error: unknown) => error instanceof BotError && FINAL.includes(error.code);

/**
 * 几批里最先成的那一个，其余的断开。一批一批开始：前一批开始 `gap` 毫秒以后，或者前面的都没成时，轮到后一批。过一会儿
 * 还没有结果的各再试一次；有一个得到 Bot 明确的拒绝就到此为止。
 *
 * @throws 都没成时抛出最先没成的那个的原因。
 */
async function race<T>(
    turns: readonly (readonly ((signal: AbortSignal) => Promise<T>)[])[],
    gap: number,
    signal: AbortSignal,
): Promise<T> {
    /** 还没有结果的。 */
    const tries = new Map<AbortController, (signal: AbortSignal) => Promise<T>>();
    let next: ReturnType<typeof setTimeout> | undefined;
    let again: ReturnType<typeof setTimeout> | undefined;
    try {
        return await new Promise<T>((resolve, reject) => {
            const left = [...turns];
            let reason: unknown;
            const start = (one: (signal: AbortSignal) => Promise<T>) => {
                const mine = new AbortController();
                tries.set(mine, one);
                one(AbortSignal.any([signal, mine.signal])).then(
                    (result) => {
                        tries.delete(mine);
                        resolve(result);
                    },
                    (error: unknown) => {
                        tries.delete(mine);
                        reason ??= error;
                        if (isFinal(error)) reject(error);
                        else if (tries.size === 0) advance();
                    },
                );
            };
            const advance = () => {
                clearTimeout(next);
                const turn = signal.aborted ? undefined : left.shift();
                if (!turn) return tries.size === 0 && reject(reason);
                if (left.length > 0) next = setTimeout(advance, gap);
                turn.forEach(start);
            };
            again = setTimeout(() => [...tries.values()].forEach(start), AGAIN_MS);
            advance();
        });
    } finally {
        clearTimeout(next);
        clearTimeout(again);
        for (const one of tries.keys()) one.abort();
    }
}

/** 推送里的一件，没写名字的是 `message`。 */
export interface ServerEvent {
    readonly event: string;
    readonly data: unknown;
}

/** 从回答里一件一件读出推送；每收到一段叫一声 `heard`，只有心跳的也算。 */
async function* eventsIn(response: Response, heard = () => {}): AsyncGenerator<ServerEvent> {
    const decoder = new TextDecoder();
    let rest = '';
    let atEnd = false;
    for await (const chunk of response.body!) {
        heard();
        const text = decoder.decode(chunk, { stream: true });
        rest += text;
        const whole = text.includes('\n\n') || (atEnd && text.startsWith('\n'));
        atEnd = text.endsWith('\n');
        // 一帧画面分很多段来，没收完时不必每段都从头找一遍
        if (!whole) continue;
        const blocks = rest.split('\n\n');
        rest = blocks.pop()!;
        for (const block of blocks) {
            const [, event = 'message', data] = /^(?:event: (.+)\n)?data: (.*)$/.exec(block) ?? [];
            if (data !== undefined) yield { event, data: JSON.parse(data) };
        }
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
        const { error } = (await response.json()) as {
            error: { code: string; message: string; server?: string };
        };
        return new BotError(response.status, error.code, error.message, error.server);
    } catch {
        // 不是 Bot 回的：中间的代理，或者 Bot 没开着
        if (response.status === 413) {
            return new BotError(413, 'file_too_large', '文件过大，被服务器前的代理拒绝');
        }
        return new BotError(response.status, UNREACHABLE, `无法连接 Lilith（${response.status}）`);
    }
}

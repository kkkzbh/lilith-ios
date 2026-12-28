/** 连上一个 Bot 的各种路：填地址、粘贴、网页上点开的链接，和 Bot 搬家以后换地址。 */
import { type App, expect, open, type OpenOptions, test } from 'nsh/test';
import { createHash, createHmac } from 'crypto';
import { API, BASE, CODE, dial, FIRST, forgotten, frame, type Network, paired } from './testing';

const DESKTOP = { platform: 'linux', width: 1000, height: 760 } as const;
/** 另一个 Bot，或者同一个 Bot 搬去的地方。 */
const OTHER = 'https://new.example.com';
const THERE = `${OTHER}/api/app/v1`;

const link = (base: string, code = CODE) =>
    `lilith://pair?to=${encodeURIComponent(`${base}/agent/pair#${code}`)}`;
const answers = (api: string, key: string): Network => ({
    [`POST ${api}/pair`]: { status: 201, body: { device: { id: 'd', name: '电脑' }, key } },
    [`GET ${api}/stream*`]: { body: frame(FIRST), open: true },
    [`GET ${api}/commands`]: { body: { features: [] } },
});
const error = (status: number, code: string, message: string, more: object = {}) => ({
    status,
    body: { error: { code, message, ...more } },
});
/** 申请以后服务端给的。 */
const ASKED = {
    ticket: 't-1',
    code: '482913',
    qr: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    expiresAt: 0,
};
/** 局域网里听到一个服务端，从这几个地址能连到。 */
const hear = (app: App, addresses: readonly string[]) =>
    app.fake('nearby', 'set', [[{ name: '莉莉丝', host: '书房', id: 's-1', addresses }]]);

const signed = (key: string, use: string, content: string) =>
    createHmac('sha256', createHash('sha256').update(key).digest('hex'))
        .update(`${use} ${content}`)
        .digest('hex');
/** 有这把密钥的服务端：对方证明了自己，它才证明自己。 */
const vouching = (api: string, key: string): Network => ({
    [`POST ${api}/hello`]: ({ body }) => {
        const { nonce, proof } = JSON.parse(body!) as { nonce: string; proof: string };
        return proof === signed(key, 'device', nonce)
            ? { body: { proof: signed(key, 'server', nonce) } }
            : error(401, 'unpaired', '这台设备还没有配对', { server: 's-2' });
    },
});
const start = (network: Network = {}, options: Partial<OpenOptions> = {}) =>
    open('./App.tsx', { ...DESKTOP, ...options, network: { ...answers(API, 'k-1'), ...network } });
const kept = (app: App) =>
    app.fake('vault', 'read', ['account']).then((text) => JSON.parse(text as string) as object);
/** 发给那里的请求里带过的密钥。 */
const keysGiven = (app: App, base: string) =>
    app
        .requests()
        .filter(({ url }) => url.startsWith(base))
        .map(({ headers }) => new Headers(headers).get('authorization'));

test('电脑上打字填好连接地址，回车就连上', async () => {
    const app = await start();
    await dial(app, `bot.example.com/agent/pair#${CODE}`);
    await app.waitFor('text:在呢');
    const { code, name } = JSON.parse(app.requests()[0]!.body!) as { code: string; name: string };
    expect(code).toBe(CODE);
    // 这台电脑的主机名，不是都叫一个名字
    expect(name).not.toBe('电脑');
    expect(name.length).toBeGreaterThan(0);
});

test('只填电脑名也行，端口用缺省的', async () => {
    const nas = 'http://nas:5145';
    const app = await start({
        [`POST ${nas}/api/app/v1/apply`]: { status: 201, body: ASKED },
        [`POST ${nas}/api/app/v1/apply/wait`]: { status: 202, delay: 60_000 },
    });
    await dial(app, 'nas');
    await app.waitFor('text:nas:5145');
});

test('只填了服务器地址时申请，批准了就连上', async () => {
    const waits = [{ status: 202 }, { status: 201, body: { key: 'k-1' }, delay: 300 }];
    const app = await start({
        [`POST ${API}/apply`]: { status: 201, body: ASKED },
        [`POST ${API}/apply/wait`]: () => waits.shift()!,
    });
    await dial(app, 'bot.example.com');
    await app.waitFor('text:等待批准');
    expect(app.shows('text:482 913')).toBe(true);
    expect(app.shows('id:approval')).toBe(true);
    await app.waitFor('text:在呢');
    expect(await kept(app)).toEqual({ base: BASE, key: 'k-1' });
});

test('申请被拒绝时回到连接页说原因；取消了告诉那边', async () => {
    const waits: Network[string][] = [
        { error: 'refused' },
        error(403, 'refused', '连接被拒绝'),
        { status: 202, delay: 60_000 },
    ];
    const app = await start({
        [`POST ${API}/apply`]: { status: 201, body: ASKED },
        [`POST ${API}/apply/wait`]: () => waits.shift()! as object,
        [`POST ${API}/apply/cancel`]: { status: 204 },
    } as Network);
    await dial(app, 'bot.example.com');
    // 等的时候断了一下网，接着等
    await app.waitFor('text:连接被拒绝');
    await app.press('text:连接');
    await app.waitFor('text:等待批准');
    await app.press('text:取消');
    await app.waitFor('text:连接 Lilith');
    await app.waitUntil(() => app.requests().some(({ url }) => url.endsWith('/apply/cancel')));
    expect(app.shows('text:连接被拒绝')).toBe(false);
});

test('局域网里听到的列出来，点一下就申请；一个地址不通就用另一个', async () => {
    const [far, near] = ['http://172.16.0.9:5145', 'http://192.168.1.5:5145'];
    const app = await start({
        [`POST ${far}/api/app/v1/hello`]: { error: 'refused' },
        [`POST ${near}/api/app/v1/hello`]: error(400, 'invalid_request', '请求不对'),
        [`POST ${near}/api/app/v1/apply`]: { status: 201, body: ASKED },
        [`POST ${near}/api/app/v1/apply/wait`]: { status: 202, delay: 60_000 },
    });
    expect(app.shows('text:服务端')).toBe(false);
    await hear(app, [far, near]);
    await app.waitFor('text:书房 · 局域网');
    await app.press('label:连接 莉莉丝，书房');
    await app.waitFor('text:等待批准');
    expect(app.shows('text:192.168.1.5:5145')).toBe(true);
});

test('电脑上装着 Tailscale 时，把自己名下的设备问一遍，和局域网里听到的合在一起', async () => {
    const at = (last: number) => `http://100.64.0.${last}:5145`;
    const about = (id: string, name: string) => ({ body: { id, name } });
    const app = await start({
        [`GET ${at(2)}/api/app/v1/about`]: about('s-1', '莉莉丝'),
        [`GET ${at(3)}/api/app/v1/about`]: about('s-2', '小助手'),
        [`GET ${at(4)}/api/app/v1/about`]: { status: 200, body: '<h1>路由器</h1>' },
        [`GET ${at(5)}/api/app/v1/about`]: { error: 'refused' },
        [`POST ${at(2)}/api/app/v1/hello`]: error(400, 'invalid_request', '请求不对'),
        [`POST ${at(2)}/api/app/v1/apply`]: { status: 201, body: ASKED },
        [`POST ${at(2)}/api/app/v1/apply/wait`]: { status: 202, delay: 60_000 },
    });
    await hear(app, ['http://192.168.1.5:5145']);
    await app.waitFor('text:书房 · 局域网');
    const names = ['nas', 'desk', 'router', 'off'];
    const machines = names.map((name, index) => ({ name, address: `100.64.0.${index + 2}` }));
    await app.fake('tailnet', 'set', [machines]);
    await app.waitFor('text:desk · Tailscale', { timeout: 8_000 });
    // 两边都找到的只列一条
    await app.waitFor('text:书房 · Tailscale');
    expect(app.shows('text:/nas|router|off/')).toBe(false);
    await app.press('label:连接 莉莉丝，书房');
    await app.waitFor('text:等待批准');
    expect(app.shows('text:100.64.0.2:5145')).toBe(true);
});

test('正在连哪里、为什么没连上，各说各的', async () => {
    const attempts: Network[string][] = [
        { ...error(403, 'invalid_code', '这个连接地址已经用过了'), delay: 300 },
        { error: 'refused' },
        { status: 502, body: '<h1>Bad gateway</h1>' },
        { status: 200, body: '<h1>路由器</h1>' },
        { status: 404, body: 'Not found' },
        error(404, 'unsupported_version', 'App 版本过旧，请更新'),
    ];
    const app = await start({
        [`POST ${API}/pair`]: (request) => {
            const next = attempts.shift()!;
            return typeof next === 'function' ? next(request) : next;
        },
    } as Network);
    await dial(app, `${BASE}/agent/pair#${CODE}`);
    await app.waitFor('text:正在连接 bot.example.com…');
    await app.waitFor('text:这个连接地址已经用过了');
    for (const why of [
        '无法连接 bot.example.com',
        '无法连接 Lilith（502）',
        'bot.example.com 上没有 Lilith',
        'bot.example.com 上没有 Lilith',
        'App 版本过旧，请更新',
    ]) {
        await app.press('text:连接');
        await app.waitFor(`text:${why}`);
    }
});

test('连上以后，对话画好了连接页才撤', async () => {
    const app = await start({
        [`GET ${API}/stream*`]: { body: frame(FIRST), delay: 600, open: true },
    });
    await dial(app, `${BASE}/agent/pair#${CODE}`);
    await app.waitUntil(() => app.requests().some(({ url }) => url.includes('/stream')));
    await app.wait(300);
    expect(app.shows('text:正在连接 bot.example.com…')).toBe(true);
    await app.waitUntil(() => !app.shows('text:连接 Lilith'));
    expect(app.shows('text:在呢')).toBe(true);
});

test('没连过时，网页上点开的链接直接连上', async () => {
    const app = await start({}, { urlScheme: link(BASE) });
    await app.waitFor('text:在呢');
    expect(await kept(app)).toEqual({ base: BASE, key: 'k-1' });
    // 又点了一次同一个 Bot 的，窗口提到前面就够了
    const asked = app.requests().length;
    await app.openWithUrl(link(BASE));
    expect(app.requests()).toHaveLength(asked);
    expect(app.dialogs()).toEqual([]);
});

test('链接里不是能连的地址，就不去连', async () => {
    const app = await start();
    for (const bad of [
        'lilith://pair',
        'lilith://pair?to=javascript%3Aalert(1)',
        link('http://bot.example.com'),
        link(BASE, 'abc'),
    ]) {
        await app.openWithUrl(bad);
        expect(app.requests()).toEqual([]);
        expect(app.shows('text:连接 Lilith')).toBe(true);
    }
    expect(app.shows('text:/不完整/')).toBe(true);
});

test('已经连着一个时先问，答应了才换，原来的密钥不给新的', async () => {
    const app = await paired(answers(THERE, 'k-2'), DESKTOP);
    let answer = '取消';
    app.onDialog(() => answer);
    await app.openWithUrl(link(OTHER));
    expect(app.dialogs().at(-1)).toMatchObject({
        title: '改连 new.example.com？',
        message: '当前连接 bot.example.com',
    });
    expect(keysGiven(app, OTHER)).toEqual([]);
    expect(await kept(app)).toEqual({ base: BASE, key: 'k-1' });

    answer = '改连';
    await app.openWithUrl(link(OTHER));
    await app.waitUntil(() => keysGiven(app, OTHER).length >= 2);
    const [pairing, ...after] = keysGiven(app, OTHER);
    expect(pairing).toBeNull();
    expect(new Set(after)).toEqual(new Set(['Bearer k-2']));
    expect(await kept(app)).toEqual({ base: OTHER, key: 'k-2' });
    await app.waitFor('text:在呢');
});

test('换过去没连上时，原来的照旧', async () => {
    const app = await paired(
        { [`POST ${THERE}/pair`]: error(403, 'invalid_code', '这个连接地址过期了') },
        DESKTOP,
    );
    app.onDialog(({ buttons }) => (buttons.length > 1 ? '改连' : '好'));
    await app.openWithUrl(link(OTHER));
    await app.waitUntil(() => app.dialogs().at(-1)?.title === '这个连接地址过期了');
    expect(app.shows('text:在呢')).toBe(true);
    expect(await kept(app)).toEqual({ base: BASE, key: 'k-1' });
});

test('正在连时又点开一个新的链接，改连新的，前一次的回答不算', async () => {
    const slow = answers(API, 'k-1')[`POST ${API}/pair`] as object;
    const app = await start({
        [`POST ${API}/pair`]: { ...slow, delay: 2_000 },
        ...answers(THERE, 'k-2'),
    });
    await dial(app, `${BASE}/agent/pair#${CODE}`);
    await app.waitFor('text:正在连接 bot.example.com…');
    // 同一个又点了一下：配对码只能用一次，接着等前一次
    await app.openWithUrl(link(BASE));
    expect(app.requests()).toHaveLength(1);

    await app.openWithUrl(link(OTHER));
    await app.waitFor('text:在呢');
    await app.wait(2_500);
    expect(await kept(app)).toEqual({ base: OTHER, key: 'k-2' });
    expect(keysGiven(app, BASE)).toEqual([null, 'Bearer k-1']);
});

/** 连着的 Bot 断开了，打开改地址的一页。 */
async function lost(network: Network): Promise<App> {
    let times = 0;
    const app = await paired(
        {
            [`GET ${API}/stream*`]: () =>
                times++ === 0 ? { body: frame(FIRST) } : { error: 'refused' },
            [`GET ${API}/screens/home`]: { body: { title: '', blocks: [] } },
            ...network,
        },
        DESKTOP,
    );
    await app.press('label:/打开任务和设置/');
    await app.waitFor('text:bot.example.com 连接断开，正在重连');
    await app.press('label:更改服务器地址');
    await app.waitUntil(() => app.value('label:地址') === BASE);
    await app.clear('label:地址');
    await app.type('label:地址', OTHER);
    return app;
}

test('Bot 搬了家，换个地址接着用，不用重新配对', async () => {
    const app = await lost({
        [`GET ${API}/screens/home`]: { error: 'refused' },
        ...vouching(THERE, 'k-1'),
        [`GET ${THERE}/stream*`]: { body: frame(FIRST), open: true },
        [`GET ${THERE}/screens/home`]: {
            body: { title: '', blocks: [{ kind: 'text', text: '搬过来的首页' }] },
        },
    });
    // 先问清那里就是原来的 Bot，密钥才过去
    expect(keysGiven(app, OTHER)).toEqual([]);
    await app.press('text:连接');
    await app.waitUntil(() => keysGiven(app, OTHER).length >= 2);
    expect(keysGiven(app, OTHER).slice(0, 2)).toEqual([null, 'Bearer k-1']);
    expect(await kept(app)).toEqual({ base: OTHER, key: 'k-1' });
    expect(app.shows('label:地址')).toBe(false);
    // 对话接着聊，不从头来
    expect(app.shows('text:在呢')).toBe(true);
    const resumed = app.requests().find(({ url }) => url.startsWith(`${THERE}/stream`));
    expect(resumed!.url).toContain('cursor=e.1');
    // 垫在下面一直开着的首页，也去新地址要内容
    await app.waitFor('text:搬过来的首页');
    expect(app.shows('text:/无法连接 Lilith/')).toBe(false);
});

test('改地址还没问到结果，又点链接改连了别处，就以后来的为准', async () => {
    const third = 'https://third.example.com';
    const app = await lost({
        [`POST ${THERE}/hello`]: { body: { proof: '' }, delay: 2_000 },
        [`GET ${THERE}/stream*`]: { body: frame(FIRST), open: true },
        ...answers(`${third}/api/app/v1`, 'k-3'),
    });
    app.onDialog(() => '改连');
    await app.press('text:连接');
    await app.openWithUrl(link(third));
    await app.waitUntil(() => keysGiven(app, third).includes('Bearer k-3'));
    await app.wait(2_500);
    expect(await kept(app)).toEqual({ base: third, key: 'k-3' });
});

test('新地址上不是原来的 Bot，或者连不上，都说清楚，原来的照旧', async () => {
    const attempts = [
        error(401, 'unpaired', '这台设备还没有配对，或者已经被断开，请扫码连接'),
        { error: 'refused' as const },
        { status: 200, body: { hello: 'world' } },
        { status: 200, body: '<h1>路由器</h1>' },
    ];
    const app = await lost({ [`POST ${THERE}/hello`]: () => attempts.shift()! });
    for (const why of [
        'text:/new.example.com 不是原来的 Lilith/',
        'text:/无法连接 new.example.com/',
        'text:/new.example.com 不是原来的 Lilith/',
        'text:/new.example.com 上没有 Lilith/',
    ]) {
        await app.press('text:连接');
        await app.waitFor(why);
        expect(await kept(app)).toEqual({ base: BASE, key: 'k-1' });
        expect(keysGiven(app, OTHER).every((key) => key === null)).toBe(true);
    }
});

test('还没存下对话就连不上时，也看得到连的是哪里、能改', async () => {
    const lost = { [`GET ${API}/stream*`]: { error: 'refused' } };
    const app = await start(lost);
    await dial(app, `${BASE}/agent/pair#${CODE}`);
    await app.waitFor('text:bot.example.com 连接断开，正在重连');
    await app.press('label:更改服务器地址');
    await app.waitFor('label:地址');
});

test('连不上的时候被断开了，再连上时回到连接页', async () => {
    const answers = [
        { error: 'refused' },
        error(401, 'unpaired', '这台设备已经断开'),
    ] as Network[string][];
    const app = await start({
        [`GET ${API}/stream*`]: () => (answers.length > 1 ? answers.shift()! : answers[0]!),
    } as Network);
    await dial(app, `${BASE}/agent/pair#${CODE}`);
    await app.waitFor('text:bot.example.com 连接断开，正在重连');
    await app.waitFor('text:连接 Lilith');
    await forgotten(app);
});

test('那里一直不回答时，可以不等了', async () => {
    const app = await start({
        [`POST ${API}/pair`]: { ...error(403, 'invalid_code', '晚到的'), delay: 3_000 },
    } as Network);
    await dial(app, `${BASE}/agent/pair#${CODE}`);
    await app.waitFor('text:正在连接 bot.example.com…');
    await app.press('text:取消');
    await app.waitFor('text:连接');
    expect(app.shows('text:正在连接 bot.example.com…')).toBe(false);
});

test('被断开时写了没发出去的留着，说清原因，再连上接着发', async () => {
    const streams: Network[string][] = [
        { body: frame(FIRST), parts: [{ delay: 1_000, body: '' }] },
        error(401, 'unpaired', '这台设备已经断开'),
        { body: frame(FIRST), open: true },
    ];
    const app = await start({
        [`GET ${API}/stream*`]: () => streams.shift()!,
        [`POST ${API}/messages`]: { error: 'refused' },
    } as Network);
    await dial(app, `${BASE}/agent/pair#${CODE}`);
    await app.waitFor('text:在呢');
    await app.type('label:消息', '明天提醒我交作业');
    await app.waitFor('text:这台设备已被断开，未发送的内容已保留');

    // 没连上就关了，下次打开也还在
    const again = await start(answers(API, 'k-2'), { storage: app.storage() });
    await again.waitFor('text:这台设备已被断开，未发送的内容已保留');
    await dial(again, `${BASE}/agent/pair#${CODE}`);
    await again.waitFor('text:在呢');
    expect(again.value('label:消息')).toBe('明天提醒我交作业');
});

/** 手机的扫码页上，相机认出了一个码。 */
async function scan(app: App, text: string): Promise<void> {
    for (let id = 1; id < 400; id += 1) {
        let name;
        try {
            name = app.nativeProps(`view:${id}`)?.name;
        } catch {
            continue; // 是 App 自己画的
        }
        if (name === 'lilith.scanner') return app.nativeEvent(`view:${id}`, 'code', { text });
    }
    throw new Error('没有在扫码');
}
/** iPhone 18 Pro Max 竖着拿。 */
const PHONE = {
    platform: 'ios',
    width: 440,
    height: 956,
    safeArea: { top: 62, bottom: 34 },
} as const;

test('手机上扫了码、Bot 一直不回答时能取消；码移开再对准才又连', async () => {
    const asked: string[] = [];
    const app = await start(
        {
            [`POST ${API}/pair`]: (request) => {
                asked.push(request.url);
                return { status: 201, body: {}, delay: 60_000 };
            },
        },
        { ...PHONE, clock: {} },
    );
    const code = `${BASE}/agent/pair#${CODE}`;
    await scan(app, code);
    await app.clock!.runFor(1_000);
    await app.press('text:取消');
    expect(app.shows('text:/正在连接/')).toBe(false);
    // 还对着它：相机每次认出都说一声
    for (let spent = 0; spent < 3_000; spent += 500) {
        await scan(app, code);
        await app.clock!.runFor(500);
    }
    expect(asked).toHaveLength(1);
    await app.clock!.runFor(1_500);
    await scan(app, code);
    await app.clock!.runFor(100);
    expect(asked).toHaveLength(2);
    expect(app.shows('text:取消')).toBe(true);
});

test('手机上填地址，键盘升起来时整页都在；这时才听局域网', async () => {
    const app = await start({}, { ...PHONE, keyboardHeight: 336 });
    await hear(app, ['http://192.168.1.5:5145']);
    expect(app.shows('text:服务端')).toBe(false);
    await app.press('text:输入服务器地址');
    await app.waitFor('text:服务端');
    const top = app.layout('role:header[连接 Lilith]')!.y;
    expect(top).toBeGreaterThan(PHONE.safeArea.top);
    await app.fake('nearby', 'deny', [true]);
    await app.waitFor('text:没有允许使用本地网络');
    await app.press('text:扫描二维码');
    await app.waitFor('text:输入服务器地址');
});

/** 连着域名的 App，服务端说过它在局域网里也有一个地址；域名后来连不上了。 */
const LAN = 'http://192.168.1.5:5145';
const known = (addresses: readonly string[]) => ({ ...FIRST, server: { id: 's-1', addresses } });
async function away(network: Network, addresses = [BASE, LAN]): Promise<App> {
    let times = 0;
    return paired(
        {
            [`GET ${API}/stream*`]: () =>
                times++ === 0 ? { body: frame(known(addresses)) } : { error: 'refused' },
            ...network,
        },
        DESKTOP,
    );
}
const there = (api: string, addresses: readonly string[]): Network => ({
    ...vouching(api, 'k-1'),
    [`GET ${api}/stream*`]: { body: frame(known(addresses)), open: true },
});

const TAILNET = 'http://100.64.0.5:5145';
const EVERY = [BASE, LAN, TAILNET];
/** 从哪些地址开过推送，按先后。 */
const streams = (app: App) =>
    app
        .requests()
        .filter(({ url }) => url.includes('/stream'))
        .map(({ url }) => new URL(url).origin);

test('原来的地址不通时换到局域网的，密钥不在没有加密的线路上出现', async () => {
    const app = await away(there(`${LAN}/api/app/v1`, [BASE, LAN]));
    await app.waitUntil(() => keysGiven(app, LAN).some((key) => key !== null));
    const passes = keysGiven(app, LAN).filter((key) => key !== null);
    for (const pass of passes) {
        const [, at, proof] = /^Bearer pass\.(\d+)\.(\w+)$/.exec(pass)!;
        expect(proof).toBe(signed('k-1', 'pass', at!));
    }
    await app.waitUntil(() => streams(app).includes(LAN));
    await app.wait(300);
    expect(await kept(app)).toEqual({ base: LAN, key: 'k-1' });
    expect(app.shows('text:在呢')).toBe(true);
    const resumed = app.requests().find(({ url }) => url.startsWith(`${LAN}/api/app/v1/stream`));
    expect(resumed!.url).toContain('cursor=e.1');
});

test('填域名连上以后，Tailscale 通就马上换过去，不算断开', async () => {
    const app = await paired(
        {
            [`GET ${API}/stream*`]: { body: frame(known(EVERY)), open: true },
            ...there(`${LAN}/api/app/v1`, EVERY),
            ...there(`${TAILNET}/api/app/v1`, EVERY),
        },
        DESKTOP,
    );
    await app.waitUntil(() => streams(app).includes(TAILNET));
    await app.wait(1_000);
    expect(streams(app)).toEqual([BASE, TAILNET]);
    expect(await kept(app)).toEqual({ base: TAILNET, key: 'k-1' });
    expect(app.shows('text:在呢')).toBe(true);
});

test('更好的路看着通、却换不过去时，接着用原来的，不来回重连', async () => {
    const api = `${TAILNET}/api/app/v1`;
    const app = await paired(
        {
            [`GET ${API}/stream*`]: { body: frame(known([BASE, TAILNET])), open: true },
            ...vouching(API, 'k-1'),
            ...vouching(api, 'k-1'),
            [`GET ${api}/stream*`]: { error: 'refused' },
        },
        DESKTOP,
    );
    await app.waitUntil(() => streams(app).filter((one) => one === BASE).length === 2);
    await app.wait(1_500);
    expect(streams(app)).toEqual([BASE, TAILNET, BASE]);
    expect(await kept(app)).toEqual({ base: BASE, key: 'k-1' });
    expect(app.shows('text:在呢')).toBe(true);
});

test('Tailscale 没有回答时，隔一会儿就试局域网的，再是域名', async () => {
    const silent: Network = {
        [`POST ${TAILNET}/api/app/v1/hello`]: { body: {}, delay: 60_000 },
    };
    const app = await away({ ...silent, ...there(`${LAN}/api/app/v1`, EVERY) }, EVERY);
    await app.waitUntil(() => streams(app).includes(LAN));
    const asked = app.requests().map(({ url }) => new URL(url).origin);
    expect(asked.indexOf(TAILNET)).toBeGreaterThan(0);
    expect(asked.indexOf(TAILNET)).toBeLessThan(asked.indexOf(LAN));
    await app.wait(300);
    expect(await kept(app)).toEqual({ base: LAN, key: 'k-1' });
});

test('局域网的地址上是别的程序，答得再快也不耽误连域名', async () => {
    let times = 0;
    const app = await paired(
        {
            ...vouching(API, 'k-1'),
            [`GET ${API}/stream*`]: () =>
                times++ === 0
                    ? { body: frame(known([BASE, LAN])) }
                    : { body: frame(known([BASE, LAN])), open: true },
            [`POST ${LAN}/api/app/v1/hello`]: error(400, 'no_such_thing', '别的程序'),
        },
        DESKTOP,
    );
    await app.waitUntil(() => times === 2);
    await app.wait(300);
    expect(await kept(app)).toEqual({ base: BASE, key: 'k-1' });
    expect(app.shows('text:在呢')).toBe(true);
});

test('填过的地址服务端自己不知道，换走以后也留着，别的不通时再用', async () => {
    let home = true;
    const vouched = vouching(`${LAN}/api/app/v1`, 'k-1')[`POST ${LAN}/api/app/v1/hello`]!;
    let times = 0;
    const app = await paired(
        {
            ...vouching(API, 'k-1'),
            [`GET ${API}/stream*`]: () =>
                times++ === 0
                    ? { body: frame(known([LAN])) }
                    : { body: frame(known([LAN])), open: true },
            [`POST ${LAN}/api/app/v1/hello`]: (request) =>
                home ? (vouched as (one: typeof request) => object)(request) : { error: 'refused' },
            [`GET ${LAN}/api/app/v1/stream*`]: {
                body: frame(known([LAN])),
                parts: [{ delay: 1_500, body: '' }],
            },
        } as Network,
        DESKTOP,
    );
    await app.waitUntil(() => streams(app).includes(LAN));
    await app.wait(300);
    expect(await kept(app)).toEqual({ base: LAN, key: 'k-1' });
    home = false;
    await app.waitUntil(() => streams(app).filter((one) => one === BASE).length === 2);
    await app.wait(300);
    expect(await kept(app)).toEqual({ base: BASE, key: 'k-1' });
});

test('手机离开以后去哪里都通的地址问，不去局域网和 Tailscale 的', async () => {
    const asked: string[] = [];
    const app = await paired(
        {
            ...vouching(API, 'k-1'),
            [`GET ${API}/stream*`]: { body: frame(known(EVERY)) },
            ...there(`${TAILNET}/api/app/v1`, EVERY),
        },
        {
            ...PHONE,
            modules: {
                'lilith-native': {
                    'Away.know': ({ base }: { base: string }) => void asked.push(base),
                },
            },
        },
    );
    await app.waitUntil(() => streams(app).includes(TAILNET));
    await app.wait(300);
    expect(await kept(app)).toEqual({ base: TAILNET, key: 'k-1' });
    expect(asked.length).toBeGreaterThan(0);
    expect(new Set(asked)).toEqual(new Set([BASE]));
});

test('电脑换了 IP，从广播里再找到它', async () => {
    const moved = 'http://192.168.1.77:5145';
    const app = await away({
        [`POST ${LAN}/api/app/v1/hello`]: { error: 'refused' },
        ...there(`${moved}/api/app/v1`, [moved]),
    });
    await hear(app, [moved]);
    await app.waitUntil(() => streams(app).includes(moved));
    await app.wait(300);
    expect(await kept(app)).toEqual({ base: moved, key: 'k-1' });
    expect(app.shows('text:在呢')).toBe(true);
});

test('局域网的地址归了别的服务端，什么都不给它，对话也留着', async () => {
    const app = await away(vouching(`${LAN}/api/app/v1`, 'k-other'));
    await app.waitUntil(() => keysGiven(app, LAN).length >= 2);
    await app.wait(300);
    expect(keysGiven(app, LAN).every((key) => key === null)).toBe(true);
    expect(await kept(app)).toEqual({ base: BASE, key: 'k-1' });
    expect(app.shows('text:在呢')).toBe(true);
});

test('原来的服务端说断开了，就回到连接页', async () => {
    const app = await away({
        [`POST ${LAN}/api/app/v1/hello`]: error(401, 'unpaired', '已经断开', { server: 's-1' }),
    });
    await app.waitFor('text:这台设备已被断开');
    await forgotten(app);
});

test('点开批准新设备的链接，打开那台设备的一页', async () => {
    const asked: string[] = [];
    const page = 'settings/applicant/a-1';
    const app = await paired(
        {
            [`POST ${API}/act`]: ({ body }) => {
                asked.push(body!);
                return asked.length > 1
                    ? error(409, 'failed', '没有这个配对码')
                    : { body: { next: { title: '允许连接', page, blocks: [] } } };
            },
            [`GET ${API}/screens/${page}`]: { body: { title: '允许连接', page, blocks: [] } },
        },
        DESKTOP,
    );
    await app.openWithUrl('lilith://approve?code=482913');
    await app.waitFor('text:允许连接');
    expect(JSON.parse(asked[0]!)).toMatchObject({
        act: 'settings/applicant',
        values: ['482913'],
    });
    app.onDialog(() => '好');
    await app.openWithUrl('lilith://approve?code=000000');
    await app.waitUntil(() => app.dialogs().at(-1)?.title === '没有这个配对码');
});

test('手机上添加设备时扫新设备的二维码，扫到的直接交', async () => {
    const asked: { act: string; values: string[] }[] = [];
    const page = 'settings/invitation/i-1';
    const screen = {
        title: '添加设备',
        page,
        blocks: [
            {
                kind: 'form',
                label: '继续',
                act: 'settings/applicant',
                fields: [{ label: '配对码', kind: 'code', scan: true }],
            },
        ],
    };
    const app = await paired(
        {
            [`POST ${API}/act`]: ({ body }) => {
                asked.push(JSON.parse(body!) as (typeof asked)[number]);
                return { body: asked.length > 1 ? {} : { next: screen } };
            },
            [`GET ${API}/screens/${page}`]: { body: screen },
        },
        PHONE,
    );
    await app.openWithUrl('lilith://approve?code=482913');
    await app.press('text:扫描');
    const link = `${BASE}/agent/approve#482913`;
    await scan(app, link);
    await app.waitUntil(() => asked.length === 2);
    expect(asked[1]).toMatchObject({ act: 'settings/applicant', values: [link] });
});

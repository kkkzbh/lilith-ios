/** 连上一个 Bot 的各种路：填地址、粘贴、网页上点开的链接，和 Bot 搬家以后换地址。 */
import { type App, expect, open, type OpenOptions, test } from 'nsh/test';
import { API, BASE, CODE, FIRST, frame, type Network, paired } from './testing';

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
const error = (status: number, code: string, message: string) => ({
    status,
    body: { error: { code, message } },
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
    await app.type('label:连接地址', `bot.example.com/agent/pair#${CODE}`);
    await app.submit('label:连接地址');
    await app.waitFor('text:在呢');
    const { code, name } = JSON.parse(app.requests()[0]!.body!) as { code: string; name: string };
    expect(code).toBe(CODE);
    // 这台电脑的主机名，不是都叫一个名字
    expect(name).not.toBe('电脑');
    expect(name.length).toBeGreaterThan(0);
});

test('只填了网址时说清还缺什么，能打开那个网页去拿', async () => {
    const app = await start();
    await app.type('label:连接地址', 'bot.example.com');
    await app.press('text:连接');
    await app.waitFor('text:/没有配对码/');
    expect(app.requests()).toEqual([]);
    await app.press('text:打开这个网页');
    expect(app.openedUrls()).toEqual([`${BASE}/agent/#settings`]);
});

test('正在连哪里、为什么没连上，各说各的', async () => {
    const attempts: Network[string][] = [
        { ...error(403, 'invalid_code', '这个连接地址已经用过了'), delay: 300 },
        { error: 'refused' },
        { status: 502, body: '<h1>Bad gateway</h1>' },
        { status: 200, body: '<h1>路由器</h1>' },
        { status: 404, body: 'Not found' },
        error(404, 'unsupported_version', '这个 App 太旧了，请更新 App'),
    ];
    const app = await start({
        [`POST ${API}/pair`]: (request) => {
            const next = attempts.shift()!;
            return typeof next === 'function' ? next(request) : next;
        },
    } as Network);
    await app.type('label:连接地址', `${BASE}/agent/pair#${CODE}`);
    await app.press('text:连接');
    await app.waitFor('text:正在连接 bot.example.com…');
    await app.waitFor('text:这个连接地址已经用过了');
    for (const why of [
        '连不上 bot.example.com，看看地址对不对、那边的 Lilith 开着没有',
        '现在连不上 Lilith（502）',
        'bot.example.com 上没有 Lilith，看看地址对不对',
        'bot.example.com 上没有 Lilith，看看地址对不对',
        '这个 App 太旧了，请更新 App',
    ]) {
        await app.press('text:连接');
        await app.waitFor(`text:${why}`);
    }
});

test('连上以后，对话画好了连接页才撤', async () => {
    const app = await start({
        [`GET ${API}/stream*`]: { body: frame(FIRST), delay: 600, open: true },
    });
    await app.type('label:连接地址', `${BASE}/agent/pair#${CODE}`);
    await app.press('text:连接');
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
        message: '现在连着 bot.example.com。',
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
    await app.type('label:连接地址', `${BASE}/agent/pair#${CODE}`);
    await app.press('text:连接');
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
    await app.waitFor('text:连不上 bot.example.com，正在重连');
    await app.press('label:换个地址连接');
    await app.waitUntil(() => app.value('label:Lilith 的地址') === BASE);
    await app.clear('label:Lilith 的地址');
    await app.type('label:Lilith 的地址', OTHER);
    return app;
}

test('Bot 搬了家，换个地址接着用，不用重新配对', async () => {
    const app = await lost({
        [`GET ${API}/screens/home`]: { error: 'refused' },
        [`GET ${THERE}/commands`]: { body: { features: [] } },
        [`GET ${THERE}/stream*`]: { body: frame(FIRST), open: true },
        [`GET ${THERE}/screens/home`]: {
            body: { title: '', blocks: [{ kind: 'text', text: '搬过来的首页' }] },
        },
    });
    // 打字的时候密钥哪儿也没去，按了连接才发
    expect(keysGiven(app, OTHER)).toEqual([]);
    await app.press('text:连接');
    await app.waitUntil(() => keysGiven(app, OTHER).length >= 2);
    expect(new Set(keysGiven(app, OTHER))).toEqual(new Set(['Bearer k-1']));
    expect(await kept(app)).toEqual({ base: OTHER, key: 'k-1' });
    expect(app.shows('label:Lilith 的地址')).toBe(false);
    // 对话接着聊，不从头来
    expect(app.shows('text:在呢')).toBe(true);
    const resumed = app.requests().find(({ url }) => url.startsWith(`${THERE}/stream`));
    expect(resumed!.url).toContain('cursor=e.1');
    // 垫在下面一直开着的首页，也去新地址要内容
    await app.waitFor('text:搬过来的首页');
    expect(app.shows('text:/现在连不上 Lilith/')).toBe(false);
});

test('改地址还没问到结果，又点链接改连了别处，就以后来的为准', async () => {
    const third = 'https://third.example.com';
    const app = await lost({
        [`GET ${THERE}/commands`]: { body: { features: [] }, delay: 2_000 },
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
    ];
    const app = await lost({ [`GET ${THERE}/commands`]: () => attempts.shift()! });
    for (const why of [
        'text:/不认识这台设备，不是原来的那个/',
        'text:/连不上 new.example.com/',
        'text:/new.example.com 上没有 Lilith/',
    ]) {
        await app.press('text:连接');
        await app.waitFor(why);
        expect(await kept(app)).toEqual({ base: BASE, key: 'k-1' });
    }
});

test('还没存下对话就连不上时，也看得到连的是哪里、能改', async () => {
    const lost = { [`GET ${API}/stream*`]: { error: 'refused' } };
    const app = await start(lost);
    await app.type('label:连接地址', `${BASE}/agent/pair#${CODE}`);
    await app.submit('label:连接地址');
    await app.waitFor('text:连不上 bot.example.com，正在重连');
    await app.press('label:换个地址连接');
    await app.waitFor('label:Lilith 的地址');
});

test('连不上的时候被断开了，再连上时回到连接页', async () => {
    const answers = [
        { error: 'refused' },
        error(401, 'unpaired', '这台设备已经断开'),
    ] as Network[string][];
    const app = await start({
        [`GET ${API}/stream*`]: () => (answers.length > 1 ? answers.shift()! : answers[0]!),
    } as Network);
    await app.type('label:连接地址', `${BASE}/agent/pair#${CODE}`);
    await app.submit('label:连接地址');
    await app.waitFor('text:连不上 bot.example.com，正在重连');
    await app.waitFor('text:连接 Lilith');
    expect(await app.fake('vault', 'read', ['account'])).toBe(null);
});

test('那里一直不回答时，可以不等了', async () => {
    const app = await start({
        [`POST ${API}/pair`]: { ...error(403, 'invalid_code', '晚到的'), delay: 3_000 },
    } as Network);
    await app.type('label:连接地址', `${BASE}/agent/pair#${CODE}`);
    await app.press('text:连接');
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
    await app.type('label:连接地址', `${BASE}/agent/pair#${CODE}`);
    await app.submit('label:连接地址');
    await app.waitFor('text:在呢');
    await app.type('label:消息', '明天提醒我交作业');
    await app.waitFor('text:Lilith 那里断开了这台设备，没发出去的在输入框里留着');

    // 没连上就关了，下次打开也还在
    const again = await start(answers(API, 'k-2'), { storage: app.storage() });
    await again.waitFor('text:Lilith 那里断开了这台设备，没发出去的在输入框里留着');
    await again.type('label:连接地址', `${BASE}/agent/pair#${CODE}`);
    await again.submit('label:连接地址');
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

test('手机上打字填地址，键盘升起来时整页都在，按钮一按就算', async () => {
    const app = await start({}, { ...PHONE, keyboardHeight: 336, clipboard: '' });
    await app.press('text:输入地址');
    const top = app.layout('role:header[连接 Lilith]')!.y;
    await app.wheel('role:header[连接 Lilith]', { y: 300 });
    expect(app.layout('role:header[连接 Lilith]')!.y).toBe(top);
    expect(top).toBeGreaterThan(PHONE.safeArea.top);
    await app.press('text:粘贴连接地址');
    await app.waitFor('text:剪贴板里没有地址');
});

test('iPhone 上没有允许粘贴时说一声', async () => {
    const app = await start(
        {},
        {
            ...PHONE,
            modules: {
                nsh: {
                    'Clipboard.readText': () => {
                        throw new Error('the person did not allow the paste');
                    },
                },
            },
        },
    );
    await app.press('text:粘贴连接地址');
    await app.waitFor('text:没有允许粘贴');
});

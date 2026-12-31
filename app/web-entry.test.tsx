/** 网页上还没连上时的各种进法，进来以后密钥在 Cookie 里，请求由浏览器带上。 */
import { type App, expect, open, type OpenOptions, test } from 'nsh/test';
import type { AppEntry } from '../src/host/app/contract';
import type { Visit } from './src/bot/visit';
import { API, BASE, FIRST, frame, item, type Network } from './testing';

const PASSWORD = '很长很长的一个密码';
const PAIRED = { status: 201, body: { device: { id: 'd1', name: '电脑' } } };
const refused = (status: number, code: string, message: string) => ({
    status,
    body: { error: { code, message } },
});

/** 在浏览器里打开，`entry` 是服务端说能怎么进去，`page` 和 `code` 是打开的链接。 */
function start(
    entry: AppEntry,
    network: Network = {},
    here: Partial<Visit> = {},
    options: Partial<OpenOptions> = {},
): Promise<App> {
    const visit: Visit = {
        ...{ origin: BASE, paired: false, page: null, code: null },
        agent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36',
        ...here,
    };
    return open('./App.tsx', {
        ...{ platform: 'web', width: 1000, height: 760 },
        host: { handlers: { 'page.visit': visit, 'page.leave': null } },
        ...options,
        network: {
            [`GET ${API}/entry`]: { body: entry },
            [`GET ${API}/stream*`]: { body: frame(FIRST), open: true },
            [`GET ${API}/commands`]: { body: { features: [] } },
            ...network,
        },
    });
}

/** 发到那里的请求体，按先后。 */
const sent = (app: App, route: string) =>
    app
        .requests()
        .filter(({ method, url }) => method === 'POST' && url === `${API}${route}`)
        .map(({ body }) => JSON.parse(body!) as object);

test('第一次打开时定下密码，两遍要一样', async () => {
    const app = await start({ setup: 'open', password: false }, { [`POST ${API}/claim`]: PAIRED });
    await app.waitFor('text:设置 Lilith');
    await app.type('label:密码', PASSWORD);
    await app.type('label:确认密码', '另一个密码');
    await app.press('text:完成设置');
    await app.waitFor('text:两次输入的密码不一样');
    expect(sent(app, '/claim')).toEqual([]);

    await app.clear('label:确认密码');
    await app.type('label:确认密码', PASSWORD);
    await app.submit('label:确认密码');
    await app.waitFor('text:在呢');
    expect(sent(app, '/claim')).toEqual([{ name: 'Linux · Chrome', password: PASSWORD }]);
    // 密钥脚本读不到，也就不由它带
    const headers = app.requests().map((request) => new Headers(request.headers));
    expect(headers.some((one) => one.has('authorization'))).toBe(false);
});

test('用设置链接打开的把码一起交上去；别人先设置好了，就改成登录', async () => {
    const entries: AppEntry[] = [
        { setup: 'link', password: false },
        { setup: null, password: true },
    ];
    const app = await start(
        entries[0]!,
        {
            [`GET ${API}/entry`]: () => ({
                body: entries.length > 1 ? entries.shift() : entries[0],
            }),
            [`POST ${API}/claim`]: refused(409, 'claimed', '已经设置过，请登录'),
        },
        { page: 'setup', code: 's-code' },
    );
    await app.waitFor('text:完成设置');
    for (const label of ['密码', '确认密码']) await app.type(`label:${label}`, PASSWORD);
    await app.press('text:完成设置');
    await app.waitFor('text:登录 Lilith');
    expect(sent(app, '/claim')).toMatchObject([{ code: 's-code' }]);
    expect(app.shows('text:已经设置过，请登录')).toBe(true);
    expect(app.shows('label:确认密码')).toBe(false);
});

test('不能直接设置的，说清去哪里拿设置链接', async () => {
    const app = await start({ setup: 'link', password: false });
    await app.waitFor('text:lilith link');
    expect(app.shows('label:密码')).toBe(false);
});

test('用密码登录，输错了说一声，再输就进得去', async () => {
    const answers = [refused(403, 'wrong_password', '密码不正确'), PAIRED];
    const app = await start(
        { setup: null, password: true },
        { [`POST ${API}/login`]: () => answers.shift()! },
    );
    await app.waitFor('text:登录 Lilith');
    await app.type('label:密码', '猜一个');
    await app.submit('label:密码');
    await app.waitFor('text:密码不正确');
    await app.clear('label:密码');
    await app.type('label:密码', PASSWORD);
    await app.press('text:登录');
    await app.waitFor('text:在呢');
    expect(sent(app, '/login')[1]).toEqual({ name: 'Linux · Chrome', password: PASSWORD });
});

test('不用密码，等别的设备批准；取消了回到登录', async () => {
    const waits: { status: number; body?: object; delay?: number }[] = [
        { status: 202, delay: 60_000 },
    ];
    const app = await start(
        { setup: null, password: true },
        {
            [`POST ${API}/apply`]: {
                status: 201,
                body: { ticket: 't-1', code: '482913', qr: '<svg/>', expiresAt: 0 },
            },
            [`POST ${API}/apply/wait`]: () => waits[0]!,
            [`POST ${API}/apply/cancel`]: { body: {} },
        },
    );
    await app.waitFor('text:用其他设备批准');
    await app.press('text:用其他设备批准');
    await app.waitFor('text:482 913');
    await app.press('text:取消');
    await app.waitFor('text:登录 Lilith');

    waits[0] = PAIRED;
    await app.press('text:用其他设备批准');
    await app.waitFor('text:在呢');
    expect(sent(app, '/apply/wait').at(-1)).toEqual({ ticket: 't-1', browser: true });
});

test('没设过密码的只能申请', async () => {
    const app = await start({ setup: null, password: false });
    await app.waitFor('text:连接 Lilith');
    expect(app.shows('label:密码')).toBe(false);
    expect(app.shows('text:连接')).toBe(true);
});

test('扫了添加设备的二维码：在浏览器里连，或者交给装好的 App', async () => {
    const app = await start(
        { setup: null, password: true },
        { [`POST ${API}/pair`]: PAIRED },
        { page: 'pair', code: 'p-code' },
    );
    await app.waitFor('text:在浏览器中连接');
    await app.press('text:打开 Lilith');
    const link = `lilith://pair?to=${encodeURIComponent(`${BASE}/agent/pair#p-code`)}`;
    expect(app.host.calls()).toContainEqual({ name: 'page.leave', data: { url: link } });
    // 码只能用一次，没说在这里连就不用掉
    expect(sent(app, '/pair')).toEqual([]);

    await app.press('text:在浏览器中连接');
    await app.waitFor('text:在呢');
    expect(sent(app, '/pair')).toEqual([{ code: 'p-code', name: 'Linux · Chrome', browser: true }]);
});

test('扫了新设备上的二维码：没连着的浏览器批准不了，交给 App', async () => {
    const app = await start(
        { setup: null, password: true },
        {},
        { page: 'approve', code: '482913' },
    );
    await app.waitFor('text:批准新设备');
    expect(app.shows('label:设备名称')).toBe(false);
    await app.press('text:打开 Lilith');
    expect(app.host.calls()).toContainEqual({
        name: 'page.leave',
        data: { url: 'lilith://approve?code=482913' },
    });
});

test('连着的浏览器扫了新设备上的二维码，直接问让不让它连', async () => {
    const page = 'settings/applicant/a-1';
    const app = await start(
        { setup: null, password: true },
        {
            [`POST ${API}/act`]: {
                body: {
                    next: {
                        page,
                        title: 'ThinkPad',
                        blocks: [{ kind: 'text', text: '192.168.1.7' }],
                    },
                },
            },
            [`GET ${API}/pages/*`]: { body: { page, title: 'ThinkPad', blocks: [] } },
        },
        { paired: true, page: 'approve', code: '482913' },
    );
    await app.waitFor('text:ThinkPad');
    expect(sent(app, '/act')).toMatchObject([{ act: 'settings/applicant', values: ['482913'] }]);
});

test('问不到能怎么进去时说原因，能再试', async () => {
    let down = true;
    const app = await start(
        { setup: null, password: true },
        {
            [`GET ${API}/entry`]: () =>
                down
                    ? refused(500, 'internal_error', '服务内部错误')
                    : { body: { setup: null, password: true } },
        },
    );
    await app.waitFor('text:重试');
    expect(app.shows('text:服务内部错误')).toBe(true);
    down = false;
    await app.press('text:重试');
    await app.waitFor('text:登录 Lilith');
});

test('这个浏览器被断开以后，回到登录，写着没发出去的还在', async () => {
    let known = true;
    const app = await start(
        { setup: null, password: true },
        {
            [`GET ${API}/stream*`]: () =>
                known
                    ? { body: frame({ ...FIRST, items: [item(1, { text: '在呢' })] }), delay: 100 }
                    : refused(401, 'unpaired', '这台设备还没有配对'),
        },
        { paired: true },
    );
    await app.waitFor('text:在呢');
    known = false;
    await app.waitFor('text:登录 Lilith');
    expect(app.shows('text:这台设备已被断开')).toBe(true);
});

test('网页只连自己的地址，服务端说的别的地址一个也不试', async () => {
    const addresses = [BASE, 'http://192.168.1.5:5145', 'http://100.64.0.5:5145'];
    const told = { ...FIRST, server: { id: 's-1', addresses } };
    let times = 0;
    const app = await start(
        { setup: null, password: true },
        {
            [`GET ${API}/stream*`]: () =>
                times++ === 0 ? { body: frame(told) } : { body: frame(told), open: true },
        },
        { paired: true },
    );
    await app.waitUntil(() => times === 2);
    await app.wait(500);
    expect(new Set(app.requests().map(({ url }) => new URL(url).origin))).toEqual(new Set([BASE]));
});

test('浏览器没有系统菜单，自己画一张来挑', async () => {
    const menu = item(3, {
        ...{ side: 'theirs', kind: 'card', text: '' },
        card: {
            ...{ kind: 'panel', from: '异环', title: '' },
            blocks: [
                {
                    ...{ kind: 'pick', label: '哪一个', act: 'one', style: 'menu' },
                    options: [
                        { value: 'a', label: '标准' },
                        { value: 'b', label: '详细', note: '多写几句' },
                    ],
                    picked: ['a'],
                },
            ],
        },
    });
    const app = await start(
        { setup: null, password: true },
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, items: [...FIRST.items!, menu] }),
                open: true,
            },
            [`POST ${API}/act`]: { body: { items: [] } },
        },
        { paired: true },
    );
    await app.press('text:标准');
    await app.waitFor('text:多写几句');
    await app.press('text:详细');
    await app.waitUntil(() => sent(app, '/act').length === 1);
    expect(sent(app, '/act')).toMatchObject([{ act: 'one', values: ['b'] }]);
});

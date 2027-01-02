/** 余额和额度写在哪里；连接在原处展开，改一项就存一项，密钥点错了也不会丢。 */
import { type App, expect, test } from 'nsh/test';
import type {
    AppActed,
    AppBlock,
    AppEdit,
    AppModels,
    AppQuota,
    AppRefresh,
    AppRow,
    AppScreen,
} from '../src/host/app/contract';
import { API, FIRST, frame, type Network, paired } from './testing';

const WIDE = { platform: 'linux', width: 1200, height: 900 } as const;
const BALANCE: AppQuota = { kind: 'balance', text: '¥7.23' };
const PLAN: AppQuota = { kind: 'plan', text: '62%', left: 62 };
const again = (over: Partial<AppRefresh> = {}): AppRefresh => ({
    at: '19:05',
    act: 'settings/quota',
    readyAt: 0,
    ...over,
});

const menuOf = (quota?: AppModels['quota']): AppModels => ({
    kind: 'models',
    uses: [{ name: '主模型', act: 'models/main', picked: 'a', label: 'glm-5', short: ['a'] }],
    options: [{ value: 'a', label: 'glm-5' }],
    marks: {},
    typed: [],
    ...(quota ? { quota } : {}),
    quotas: { label: '全部额度', page: 'settings/connections' },
    add: { label: '添加连接', page: 'settings/connections' },
});
const homeOf = (menu: AppModels): AppScreen => ({
    title: '小助手',
    blocks: [
        {
            kind: 'tiles',
            style: 'bar',
            tiles: [{ title: '设置', page: 'settings', icon: 'settings', lines: [] }],
        },
        menu,
    ],
});
const SETTINGS: AppScreen = {
    title: '设置',
    blocks: [
        {
            kind: 'tiles',
            style: 'list',
            tiles: [{ title: '连接', page: 'settings/connections', icon: 'server', lines: [] }],
        },
    ],
};
const row = (id: string, over: Partial<AppRow> = {}): AppRow => ({
    id,
    title: id,
    page: `settings/connection/${id}`,
    fold: 'shut',
    ...over,
});
const connectionsOf = (rows: readonly AppRow[], refresh?: AppRefresh): AppScreen => ({
    title: '连接',
    ...(refresh ? { refresh } : {}),
    blocks: [{ kind: 'rows', single: true, rows }],
});
const keyOf = (version: number, over: Partial<AppEdit> = {}): AppEdit => ({
    label: '密钥',
    act: `key/${version}`,
    secret: { filled: true, tail: 'a1b2' },
    ...over,
});
const detail = (...fields: readonly AppEdit[]): AppScreen => ({
    title: '甲',
    blocks: [{ kind: 'edits', fields }],
});
const network = (
    connections: AppScreen,
    details: Readonly<Record<string, AppScreen>> = {},
    more: Network = {},
    menu = menuOf(),
): Network => ({
    [`GET ${API}/screens/home`]: { body: homeOf(menu) },
    [`GET ${API}/screens/settings`]: { body: SETTINGS },
    [`GET ${API}/screens/settings/connections`]: { body: connections },
    ...Object.fromEntries(
        Object.entries(details).map(([id, body]) => [
            `GET ${API}/screens/settings/connection/${encodeURIComponent(id)}`,
            { body },
        ]),
    ),
    ...more,
});
const done = (screen: AppScreen) => ({ body: { screen } satisfies AppActed });
/** 设置变了，Bot 一直在说。 */
const pushing: Network = {
    [`GET ${API}/stream*`]: {
        body: frame(FIRST),
        parts: Array.from({ length: 200 }, (_, at) => ({
            delay: 300,
            body: frame({ cursor: `e.${at + 2}`, changed: ['settings'] }),
        })),
        open: true,
    },
};
const refused = (code: string, message: string) => ({
    status: 409,
    body: { error: { code, message } },
});
const acted = (app: App) =>
    app
        .requests()
        .filter(({ url }) => url === `${API}/act`)
        .map(({ body }) => {
            const { act, values } = JSON.parse(body!) as { act: string; values: string[] };
            return { act, values };
        });

const openHome = async (app: App) => {
    await app.press('label:小助手，打开任务和设置');
    await app.waitFor('label:主模型，glm-5');
    await app.wait(1_000);
};
const openConnections = async (app: App) => {
    await openHome(app);
    await app.press('role:button[/^设置/]');
    await app.press('role:tab[连接]');
    await app.wait(600);
};
/** 展开甲的那一行。 */
const unfold = async (app: App) => {
    await openConnections(app);
    await app.press('text:甲');
    await app.waitFor('text:密钥');
    await app.wait(600);
};

test('模型名下面写着余额，点了打开同一张菜单，里面有查询时刻，能再查一次', async () => {
    const block = menuOf({ now: BALANCE, refresh: again() });
    const app = await paired(
        network(connectionsOf([]), {}, { [`POST ${API}/act`]: done(homeOf(block)) }, block),
        WIDE,
    );
    await openHome(app);
    const [name, number] = [app.layout('label:主模型，glm-5')!, app.layout('text:¥7.23')!];
    expect(number.y).toBeGreaterThan(name.y + name.height - 1);
    await app.press('label:额度，余额 ¥7.23');
    await app.waitFor('role:radio');
    expect(app.count('text:¥7.23')).toBe(2);
    await app.press('label:19:05，刷新');
    expect(acted(app)).toEqual([{ act: 'settings/quota', values: [] }]);
    await app.press('label:全部额度');
    await app.waitFor('role:header[连接]');
});

test('套餐在菜单里列出三个窗口各还剩多少、什么时候重置', async () => {
    const meters = [
        { label: '5h', left: 62, resets: '21:40' },
        { label: '周', left: 81, resets: '周一 08:00' },
        { label: '月', left: 74, resets: '1/28' },
    ];
    const app = await paired(
        network(connectionsOf([]), {}, {}, menuOf({ now: PLAN, meters, refresh: again() })),
        WIDE,
    );
    await openHome(app);
    await app.press('label:额度，剩余 62%');
    await app.waitFor('text:周一 08:00');
    expect(
        app
            .texts()
            .filter((text) => text.endsWith('%'))
            .slice(-3),
    ).toEqual(['62%', '81%', '74%']);
    expect(app.shows('label:周 剩余 81%')).toBe(true);
    expect(app.shows('label:重置时间 1/28')).toBe(true);
});

test('每种状态都念得出来', async () => {
    const rows = [
        row('甲', { quota: { ...BALANCE, busy: true } }),
        row('乙', {
            quota: { ...PLAN, text: '0%', left: 0, low: true, state: 'spent', at: '21:40' },
        }),
        row('丙', { quota: { ...BALANCE, state: 'failed', at: '18:20' } }),
        row('丁', { quota: { ...PLAN, state: 'limited', at: '19:20' } }),
        row('戊', { quota: { kind: 'balance', text: '', state: 'invalid' } }),
        row('己', { quota: { kind: 'used', text: '', used: { read: '1.1M', wrote: '31k' } } }),
    ];
    const app = await paired(network(connectionsOf(rows)), WIDE);
    await openConnections(app);
    for (const label of [
        '余额 ¥7.23，正在查询',
        '剩余 0%，重置时间 21:40',
        '余额 ¥7.23，查询失败，数据时间 18:20',
        '剩余 62%，限流，下次查询 19:20',
        '密钥无效',
        '本月 读 1.1M 写 31k',
    ]) {
        expect(app.shows(`label:${label}`)).toBe(true);
    }
});

test('刚查过的还不能再查，到了时候就能点', async () => {
    const refresh = again({ readyAt: Date.now() + 8_000 });
    const app = await paired(network(connectionsOf([row('甲')], refresh)), WIDE);
    await openConnections(app);
    expect(app.enabled('label:19:05，1 分钟后可用')).toBe(false);
    await app.wait(8_000);
    await app.waitFor('label:19:05，刷新');
    expect(app.enabled('label:19:05，刷新')).toBe(true);
});

test('连接在原处展开，同时只开一个', async () => {
    const app = await paired(
        network(connectionsOf([row('甲'), row('乙')]), {
            甲: detail(keyOf(1)),
            乙: detail(keyOf(1, { secret: { filled: true, tail: 'zzzz' } })),
        }),
        WIDE,
    );
    await unfold(app);
    expect(app.shows('text:a1b2')).toBe(true);
    await app.press('text:乙');
    await app.waitFor('text:zzzz');
    await app.waitFor('text:a1b2', { state: 'gone' });
    await app.press('text:乙');
    await app.waitFor('text:zzzz', { state: 'gone' });
});

test('误点密钥，空着离开或者按 Esc，什么都没变也不发请求', async () => {
    const app = await paired(network(connectionsOf([row('甲')]), { 甲: detail(keyOf(1)) }), WIDE);
    await unfold(app);
    await app.press('label:更换密钥，末四位 a1b2');
    await app.submit('label:新密钥');
    await app.waitFor('text:a1b2');
    await app.press('label:更换密钥，末四位 a1b2');
    await app.type('label:新密钥', 'sk-half');
    await app.keyboard.press('Escape');
    await app.waitFor('text:a1b2');
    expect(acted(app)).toEqual([]);
});

test('新密钥通过了才换，能撤销；无效和连不上写得不一样，原来的都还在', async () => {
    let [tries, version] = [0, 1];
    const fields = () =>
        keyOf(version, {
            secret: { filled: true, tail: version === 2 ? 'c3d4' : 'a1b2' },
            ...(version === 2 ? { undo: 'undo/2' } : {}),
        });
    const app = await paired(
        network(
            connectionsOf([row('甲')]),
            {},
            {
                ...pushing,
                [`GET ${API}/screens/settings/connection/${encodeURIComponent('甲')}`]: () => ({
                    body: detail(fields()),
                }),
                [`POST ${API}/act`]: ({ body }) => {
                    tries += 1;
                    if (tries === 1) return refused('invalid_key', '新密钥无效');
                    if (tries === 2) return refused('unverified', '无法连接服务');
                    version = body!.includes('undo') ? 3 : 2;
                    return done(connectionsOf([row('甲')]));
                },
            },
        ),
        WIDE,
    );
    await unfold(app);
    const change = async (key: string) => {
        await app.press('label:更换密钥，末四位 a1b2');
        await app.type('label:新密钥', key);
        await app.submit('label:新密钥');
    };
    await change('sk-bad');
    await app.waitFor('text:新密钥无效');
    expect(app.shows('text:a1b2')).toBe(true);
    await change('sk-far');
    await app.waitFor('text:无法连接服务');
    expect(app.shows('text:新密钥无效')).toBe(false);
    expect(app.shows('text:a1b2')).toBe(true);
    await change('sk-good');
    await app.waitFor('text:c3d4');
    expect(app.shows('label:已更换')).toBe(true);
    await app.press('label:撤销');
    await app.waitFor('text:a1b2');
    expect(app.shows('label:撤销')).toBe(false);
    expect(acted(app)).toEqual([
        { act: 'key/1', values: ['sk-bad'] },
        { act: 'key/1', values: ['sk-far'] },
        { act: 'key/1', values: ['sk-good'] },
        { act: 'undo/2', values: [] },
    ]);
});

test('输入法组字的时候按回车，不算填好', async () => {
    const app = await paired(
        network(connectionsOf([row('甲')]), {
            甲: detail({ label: '名称', text: '甲', act: 'label/1' }, keyOf(1)),
        }),
        WIDE,
    );
    await unfold(app);
    await app.compose('label:名称', 'ni');
    await app.keyboard.press('Enter');
    await app.wait(500);
    expect(acted(app)).toEqual([]);
});

test('名称改了才存，没改的、按 Esc 的不发；没改成时写着原来的和原因', async () => {
    let name = '甲';
    let tries = 0;
    const fields = () => detail({ label: '名称', text: name, act: `label/${name}` }, keyOf(1));
    const app = await paired(
        network(
            connectionsOf([row('甲')]),
            {},
            {
                ...pushing,
                [`GET ${API}/screens/settings/connection/${encodeURIComponent('甲')}`]: () => ({
                    body: fields(),
                }),
                [`POST ${API}/act`]: ({ body }) => {
                    tries += 1;
                    if (tries === 1) return refused('changed', '刚在别处改过，现在是最新的');
                    name = (JSON.parse(body!) as { values: string[] }).values[0]!;
                    return done(connectionsOf([row('甲')]));
                },
            },
        ),
        WIDE,
    );
    await unfold(app);
    await app.submit('label:名称');
    await app.type('label:名称', '别的');
    await app.keyboard.press('Escape');
    expect(app.value('label:名称')).toBe('甲');
    expect(acted(app)).toEqual([]);

    await app.clear('label:名称');
    await app.type('label:名称', '乙');
    await app.submit('label:名称');
    await app.waitFor('text:刚在别处改过，现在是最新的');
    expect(app.value('label:名称')).toBe('甲');

    await app.clear('label:名称');
    await app.type('label:名称', '乙');
    await app.submit('label:名称');
    await app.waitFor('label:已保存');
    expect(app.value('label:名称')).toBe('乙');
    expect(acted(app).map(({ values }) => values[0])).toEqual(['乙', '乙']);
});

test('格式在地址右端挑，删除要点两下，离开就变回去', async () => {
    const options = ['Chat', 'Responses', 'Messages'].map((label) => ({ label, value: label }));
    const address: AppEdit = {
        label: '地址',
        text: 'http://localhost:11434/v1',
        act: 'address/1',
        format: { label: '格式', act: 'protocol/1', options, picked: 'Chat' },
    };
    const remove = { act: 'remove', label: '删除连接', word: '删除', icon: 'trash' as const };
    const blocks: readonly AppBlock[] = [
        { kind: 'edits', fields: [address, keyOf(1, { remove })] },
    ];
    const app = await paired(
        network(
            connectionsOf([row('甲')]),
            { 甲: { title: '甲', blocks } },
            { [`POST ${API}/act`]: done(connectionsOf([row('甲')])) },
        ),
        WIDE,
    );
    await unfold(app);
    await app.press('label:格式，Chat');
    await app.press('role:radio[Messages]');
    await app.waitUntil(() => acted(app).length === 1);
    expect(acted(app)).toEqual([{ act: 'protocol/1', values: ['Messages'] }]);

    await app.press('label:删除连接');
    await app.waitFor('text:删除');
    await app.wait(7_000);
    expect(app.shows('text:删除')).toBe(false);
    await app.press('label:删除连接');
    await app.press('label:格式，Chat');
    await app.waitFor('text:删除', { state: 'gone' });
    await app.press('label:删除连接');
    await app.press('text:删除');
    await app.waitUntil(() => acted(app).length === 2);
    expect(acted(app)[1]).toEqual({ act: 'remove', values: [] });
});

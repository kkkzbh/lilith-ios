/** 宽窗口分成两栏、窄窗口一页盖着一页：窗口变了，开着的页、返回的顺序和填到一半的都还在。 */
import { type App, expect, open, test } from 'nsh/test';
import type { AppScreen } from '../src/host/app/contract';
import { API, FIRST, frame, item, type Network, paired } from './testing';

const HOME: AppScreen = {
    title: '小助手',
    blocks: [
        {
            kind: 'tiles',
            style: 'bar',
            tiles: [
                { title: '记忆', page: 'memory', icon: 'memory', lines: [] },
                { title: '设置', page: 'settings', icon: 'settings', lines: [] },
            ],
        },
        { kind: 'text', text: '喜欢喝水' },
    ],
};
const MEMORY: AppScreen = {
    title: '记忆',
    blocks: [
        {
            kind: 'form',
            label: '记下',
            act: 'memory/add',
            fields: [{ label: '记什么', kind: 'text' }],
        },
    ],
};
const SETTINGS: AppScreen = {
    title: '设置',
    blocks: [
        {
            kind: 'tiles',
            style: 'list',
            tiles: [
                {
                    title: '连接',
                    page: 'settings/connections',
                    icon: 'server',
                    lines: [],
                    note: 'DeepSeek',
                },
                { title: '设备与安全', page: 'settings/security', icon: 'password', lines: [] },
            ],
        },
    ],
};
const CONNECTIONS: AppScreen = {
    title: '连接',
    blocks: [{ kind: 'rows', rows: [{ id: 'add', title: '添加连接', act: 'settings/add' }] }],
};
const SECURITY: AppScreen = { title: '设备与安全', blocks: [{ kind: 'text', text: '登录密码' }] };
const DUE: AppScreen = { title: '喝水', blocks: [{ kind: 'text', text: '每天 9:00' }] };
const SCREENS: Network = {
    [`GET ${API}/stream*`]: {
        body: frame({
            ...FIRST,
            items: [
                ...FIRST.items!,
                item(9, {
                    side: 'middle',
                    kind: 'reminder',
                    text: '该喝水了',
                    page: 'schedules/s_1',
                }),
            ],
        }),
        open: true,
    },
    [`GET ${API}/screens/home`]: { body: HOME },
    [`GET ${API}/screens/memory`]: { body: MEMORY },
    [`GET ${API}/screens/settings`]: { body: SETTINGS },
    [`GET ${API}/screens/settings/connections`]: { body: CONNECTIONS },
    [`GET ${API}/screens/settings/security`]: { body: SECURITY },
    [`GET ${API}/screens/schedules/s_1`]: { body: DUE },
};
const WIDE = { platform: 'linux', width: 1200, height: 900 } as const;

const enter = (app: App) => app.press('label:小助手，打开任务和设置');
/** 展开、收起的动作走完。 */
const settle = (app: App) => app.wait(1_000);
/** 对话这一块多宽。 */
const talk = (app: App) => app.layout('id:messages')!.width;

test('窄窗口开着的几页，变宽以后排在右边一栏，填到一半的和返回的顺序都还在', async () => {
    const app = await paired(SCREENS, { platform: 'linux' });
    await enter(app);
    await app.press('role:button[/^记忆/]');
    await app.type('label:记什么', '周五交作');
    expect(app.shows('text:在呢')).toBe(false);

    await app.setViewport(1200, 900);
    await app.waitFor('text:在呢');
    expect(talk(app)).toBe(1200 - 420);
    expect(app.layout('label:记什么')!.x).toBeGreaterThan(1200 - 420);
    expect(app.value('label:记什么')).toBe('周五交作');

    await app.setViewport(390, 844);
    await app.waitUntil(() => !app.shows('text:在呢'));
    expect(app.value('label:记什么')).toBe('周五交作');
    await app.press('label:返回');
    await app.waitFor('text:喜欢喝水');
    await app.press('label:返回');
    await app.waitFor('text:在呢');
});

test('用键盘换了页，焦点跟到标题栏上，回车就能退回来', async () => {
    const app = await paired(SCREENS, WIDE);
    const press = async (...keys: string[]) => {
        for (const key of keys) await app.keyboard.press(key);
        await settle(app);
    };
    // 从输入框往后：发送、两句话和各自旁边的一小条、对话里的提醒、头像
    for (let stop = 0; stop < 7; stop += 1) await press('Tab');
    await press('Enter');
    expect(app.shows('text:喜欢喝水')).toBe(true);
    await press('Enter');
    expect(talk(app)).toBe(1200);

    await enter(app);
    await app.press('role:button[/^记忆/]');
    await app.waitFor('label:记什么');
    await press('Escape');
    expect(app.shows('text:喜欢喝水')).toBe(true);
    await press('Enter');
    expect(talk(app)).toBe(1200);
});

test('宽窗口里先退右边一栏，退到头是收起，对话一直在', async () => {
    const app = await paired(SCREENS, WIDE);
    expect(talk(app)).toBe(1200);
    await enter(app);
    await settle(app);
    expect(talk(app)).toBe(1200 - 420);
    await app.press('role:button[/^记忆/]');
    await app.waitFor('label:记什么');
    expect(app.shows('text:在呢')).toBe(true);
    await app.back();
    await app.waitFor('text:喜欢喝水');
    expect(app.shows('label:返回')).toBe(false);
    await app.back();
    await settle(app);
    expect(app.shows('text:喜欢喝水')).toBe(false);
    expect(talk(app)).toBe(1200);
});

test('宽窗口里开着别的页也能一下收起，再点头像又从首页开始', async () => {
    const app = await paired(SCREENS, WIDE);
    await app.press('text:该喝水了');
    await app.waitFor('text:每天 9:00');
    await app.press('label:收起');
    await settle(app);
    expect(app.shows('text:每天 9:00')).toBe(false);
    await enter(app);
    await app.waitFor('text:喜欢喝水');
    await app.press('text:该喝水了');
    await app.waitFor('text:每天 9:00');
    await app.press('label:返回');
    await app.waitFor('text:喜欢喝水');
});

test('收起到一半又点开，还是那一页', async () => {
    const app = await paired(SCREENS, WIDE);
    await enter(app);
    await settle(app);
    await app.press('label:收起');
    await app.wait(100);
    await enter(app);
    await settle(app);
    expect(app.shows('text:喜欢喝水')).toBe(true);
    expect(talk(app)).toBe(1200 - 420);
});

test('放大的图片盖住整个窗口，关掉后右边一栏还在', async () => {
    const photo = {
        id: 'f1',
        name: '湖边.webp',
        mime: 'image/webp',
        size: 9,
        url: `${API.slice(API.indexOf('/api'))}/files/f1`,
        preview: { url: '/api/app/v1/files/f1/preview', width: 300, height: 200 },
    };
    const app = await paired(
        {
            ...SCREENS,
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, items: [...FIRST.items!, item(9, { files: [photo] })] }),
                open: true,
            },
            [`GET ${API}/files/*`]: { body: 'picture' },
        },
        WIDE,
    );
    await enter(app);
    await settle(app);
    await app.press('label:湖边.webp');
    await app.waitFor('label:关闭');
    expect(app.shows('text:喜欢喝水')).toBe(false);
    await app.back();
    await app.waitFor('text:喜欢喝水');
    expect(app.shows('text:在呢')).toBe(true);
});

test('平板上首页从状态栏底下开始，最上面一排是收起和几个图标', async () => {
    const app = await paired(SCREENS, {
        platform: 'android',
        width: 960,
        height: 640,
        safeArea: { top: 24, bottom: 0 },
    });
    await enter(app);
    await settle(app);
    const [fold, memory] = [app.layout('label:收起')!, app.layout('label:记忆')!];
    expect(fold.y).toBeGreaterThan(24);
    expect(fold.y).toBeLessThan(24 + 44);
    expect(memory.y).toBe(fold.y);
    expect(app.layout('id:screen')!.y).toBe(24 + 44);
});

test('窗口按钮所在的一条也是侧栏的底色，里面的东西从它下面开始', async () => {
    // 不画界面的测试里没有窗口按钮，用同样算法的状态栏代替
    const app = await paired(SCREENS, { ...WIDE, safeArea: { top: 34, bottom: 0 } });
    await enter(app);
    await settle(app);
    await app.press('label:设置');
    await app.waitFor('id:categories');
    const [column, back] = [app.layout('id:categories')!, app.layout('label:返回')!];
    expect([column.y, column.height]).toEqual([0, 900]);
    expect(back.y).toBeGreaterThanOrEqual(34);
    // 右边的标题和内容都在窗口按钮那一条下面
    const [top, title] = [app.layout('id:settings-top')!, app.layout('role:header[通用]')!];
    expect([top.y, top.height]).toEqual([0, 34]);
    expect(title.y).toBeGreaterThanOrEqual(top.height);
});

test('手机横过来仍是一栏', async () => {
    const app = await paired(SCREENS, { width: 844, height: 390 });
    await enter(app);
    await app.waitFor('text:喜欢喝水');
    expect(app.shows('id:messages')).toBe(false);
    expect(app.shows('label:收起')).toBe(false);
});

test('拖过的宽度记得住，给对话至少留 400；每次打开都是收起的', async () => {
    const app = await paired(SCREENS, WIDE);
    await enter(app);
    await settle(app);
    await app.drag('id:grip', { x: -100, y: 0 });
    await app.wait(200);
    const width = 1200 - talk(app);
    expect(width).toBeGreaterThan(500);
    expect(width).toBeLessThan(540);
    await app.drag('id:grip', { x: -600, y: 0 });
    await app.wait(200);
    expect(talk(app)).toBe(400);
    await app.drag('id:grip', { x: 700, y: 0 });
    await app.wait(200);
    expect(talk(app)).toBe(1200 - 340);

    const again = await open('./App.tsx', {
        ...WIDE,
        storage: app.storage(),
        network: SCREENS,
    });
    await again.waitFor('text:在呢');
    expect(talk(again)).toBe(1200);
    await enter(again);
    await settle(again);
    expect(talk(again)).toBe(1200 - 340);
});

test('宽窗口里右边开着时，对话照常收发', async () => {
    const app = await paired(
        {
            ...SCREENS,
            [`POST ${API}/messages`]: (request) => {
                const { id, text } = JSON.parse(request.body!) as { id: string; text: string };
                return { status: 202, body: { item: item(20, { id, text, side: 'mine' }) } };
            },
        },
        WIDE,
    );
    await enter(app);
    await settle(app);
    await app.type('label:消息', '帮我记一下');
    await app.press('label:发送');
    await app.waitFor('text:帮我记一下');
    expect(app.shows('text:喜欢喝水')).toBe(true);
});

test('宽窗口里设置占满整个窗口，左边挑一类，里面打开的一层层退，最后回到原来那里', async () => {
    const app = await paired(
        {
            ...SCREENS,
            [`POST ${API}/act`]: {
                body: { next: { title: '添加连接', blocks: [{ kind: 'text', text: '填密钥' }] } },
            },
        },
        WIDE,
    );
    await enter(app);
    await settle(app);
    await app.press('label:设置');
    await app.waitFor('role:tab[连接]');
    await settle(app);
    // 先是只管这台设备的几样
    expect(app.shows('role:radiogroup[字号]')).toBe(true);

    await app.press('role:tab[连接]');
    await app.press('text:添加连接');
    await app.waitFor('text:填密钥');
    expect(app.shows('role:tab[设备与安全]')).toBe(true);
    await app.back();
    await app.waitFor('text:填密钥', { state: 'gone' });
    await app.press('role:tab[设备与安全]');
    await app.waitFor('text:登录密码');
    await app.back();
    await settle(app);
    expect(app.shows('role:tab[连接]')).toBe(false);
    expect(app.shows('text:喜欢喝水')).toBe(true);
    expect(talk(app)).toBe(1200 - 420);
});

test('设置收回去的路上再点图标，折返展开', async () => {
    const app = await paired(SCREENS, WIDE);
    await enter(app);
    await settle(app);
    await app.press('label:设置');
    await settle(app);
    await app.press('label:返回');
    await app.wait(150);
    await app.press('label:设置');
    await app.wait(1_500);
    expect(app.shows('role:tab[连接]')).toBe(true);
});

test('设置开着时窗口变窄变宽，还在挑中的那一类', async () => {
    const app = await paired(SCREENS, WIDE);
    await enter(app);
    await app.press('label:设置');
    await app.press('role:tab[设备与安全]');
    await app.waitFor('text:登录密码');
    await app.setViewport(390, 844);
    await app.waitUntil(() => !app.shows('role:tab[连接]'));
    expect(app.shows('text:登录密码')).toBe(true);
    await app.press('id:settings >> label:返回');
    await app.waitFor('text:DeepSeek');
    await app.press('text:通用');
    await app.waitFor('role:radiogroup[字号]');
    await app.setViewport(1200, 900);
    await app.waitFor('role:tab[连接]');
    expect(app.shows('role:radiogroup[字号]')).toBe(true);
});

test('手机上设置圆着展开、收回去时，底下的首页一直在', async () => {
    const app = await paired(SCREENS);
    await enter(app);
    await app.waitFor('text:喜欢喝水');
    await app.press('label:设置');
    await app.waitFor('text:DeepSeek');
    expect(app.layout('text:喜欢喝水')).not.toBeNull();
    await app.press('id:settings >> text:连接');
    await app.waitFor('text:添加连接');
    await app.back();
    await app.waitFor('text:添加连接', { state: 'gone' });
    expect(app.shows('id:settings')).toBe(true);
    await app.back();
    await app.waitFor('id:settings', { state: 'gone' });
    expect(app.shows('text:喜欢喝水')).toBe(true);
});

test('主题、亮暗和字号记在这台设备上，下次打开还是', async () => {
    const app = await paired(SCREENS, WIDE);
    await enter(app);
    await app.press('label:设置');
    await app.press('role:radio[绯红]');
    await app.press('role:radio[暗]');
    await app.press('role:radio[110%]');
    await settle(app);
    const picked = (from: App) =>
        ['role:radio[绯红]', 'role:radio[暗]', 'role:radio[110%]'].map(
            (one) => from.accessibility(one)?.checked === 'true',
        );
    expect(picked(app)).toEqual([true, true, true]);

    const again = await open('./App.tsx', { ...WIDE, storage: app.storage(), network: SCREENS });
    await again.waitFor('text:在呢');
    await enter(again);
    await again.press('label:设置');
    await again.waitFor('role:radio[暗]');
    expect(picked(again)).toEqual([true, true, true]);
});

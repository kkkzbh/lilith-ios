/** 对话以外的页面：从头像进去，看、翻、做事，内容变了自己换新。 */
import { type App, expect, open, test } from 'nsh/test';
import type {
    AppActed,
    AppButton,
    AppItem,
    AppRow,
    AppScreen,
    AppUpdate,
} from '../src/host/app/contract';
import {
    API,
    BASE,
    CODE,
    dial,
    FIRST,
    forgotten,
    frame,
    item,
    type Network,
    paired,
} from './testing';

type Reply = Network[string];

const HOME: AppScreen = {
    title: '小助手',
    blocks: [
        {
            kind: 'cell',
            title: '定时',
            icon: 'minding',
            page: 'schedules',
            blocks: [{ kind: 'text', text: '喝水' }],
        },
        { kind: 'cell', title: '任务', icon: 'tasks', page: 'tasks', blocks: [] },
    ],
};
const DUE: AppScreen = { title: '喝水', blocks: [{ kind: 'text', text: '每天 9:00' }] };

const row = (id: string, over: Partial<AppRow> = {}): AppRow => ({ id, title: id, ...over });
const list = (title: string, rows: readonly AppRow[], more?: string): AppScreen => ({
    title,
    blocks: [{ kind: 'rows', rows }],
    ...(more ? { more } : {}),
});

/** 连上以后，隔一阵推来几帧。 */
const pushing = (...parts: readonly { delay: number; update: AppUpdate }[]): Reply => ({
    body: frame(FIRST),
    parts: parts.map(({ delay, update }) => ({ delay, body: frame(update) })),
    open: true,
});

/** 请求过哪几页，按先后。 */
const asked = (app: App) =>
    app
        .requests()
        .filter(({ url }) => url.startsWith(`${API}/screens/`))
        .map(({ url }) => url.slice(`${API}/screens/`.length));

/** 请 Bot 做过的事，按先后。 */
const deeds = (app: App) =>
    app
        .requests()
        .filter(({ url }) => url === `${API}/act`)
        .map(({ body }) => JSON.parse(body!) as Record<string, unknown>);

/** 只有一件能做的事的首页。 */
const able = (...buttons: readonly AppButton[]): AppScreen => ({
    ...HOME,
    blocks: [{ kind: 'buttons', buttons }],
});
const ONE = able({ label: '导入', act: 'skills/add' });
const DONE = able({ label: '移除', act: 'skills/remove' });
const offline: Reply = { error: '网络断了' };
/** 依次给出几种回答，最后一种一直用。 */
const inTurn = (...replies: readonly Exclude<Reply, Function>[]): Reply => {
    let asked = 0;
    return () => replies[Math.min(asked++, replies.length - 1)]!;
};

const enter = (app: App) => app.press('label:小助手，打开任务和设置');

test('点头像进首页，再点进各页，一路返回', async () => {
    const app = await paired({
        [`GET ${API}/screens/home`]: { body: HOME },
        [`GET ${API}/screens/schedules`]: {
            body: list('定时', [row('喝水', { page: 'schedules/s_1' })]),
        },
        [`GET ${API}/screens/schedules/s_1`]: { body: DUE },
    });
    await enter(app);
    await app.press('role:button[/^定时/]');
    await app.press('text:喝水');
    await app.waitFor('text:每天 9:00');
    await app.back();
    await app.waitFor('text:喝水');
    expect(app.shows('text:每天 9:00')).toBe(false);
    await app.back();
    await app.back();
    await app.waitFor('text:在呢');
    expect(asked(app).slice(0, 3)).toEqual(['home', 'schedules', 'schedules/s_1']);
});

test('点到点的提醒，打开那一条定时', async () => {
    const reminder = {
        ...FIRST.items![0]!,
        id: 'r',
        seq: 9,
        side: 'middle',
        kind: 'reminder',
        text: '该喝水了',
    };
    const app = await paired({
        [`GET ${API}/stream*`]: {
            body: frame({
                ...FIRST,
                items: [...FIRST.items!, { ...reminder, page: 'schedules/s_1' }],
            } as AppUpdate),
            open: true,
        },
        [`GET ${API}/screens/schedules/s_1`]: { body: DUE },
    });
    await app.press('text:该喝水了');
    await app.waitFor('text:每天 9:00');
});

test('看过的一页再打开，先显示上次的，再换成新的', async () => {
    let read = 0;
    const app = await paired({
        [`GET ${API}/screens/home`]: () => ({
            body: { ...HOME, blocks: [{ kind: 'text', text: `第 ${(read += 1)} 次` }] },
            delay: 500,
        }),
    });
    await enter(app);
    await app.waitFor('text:第 1 次');
    await app.back();
    await enter(app);
    expect(app.shows('text:第 1 次')).toBe(true);
    await app.waitFor('text:第 2 次');
});

test('正看着的一页变了就重新读，读的工夫里又变了只再读一次', async () => {
    const versions = ['旧', '中', '新'];
    let read = 0;
    const app = await paired(
        {
            [`GET ${API}/stream*`]: pushing(
                { delay: 3_000, update: { cursor: 'e.2', changed: ['tasks'] } },
                { delay: 100, update: { cursor: 'e.3', changed: ['memory'] } },
                { delay: 100, update: { cursor: 'e.4', changed: ['tasks'] } },
                { delay: 100, update: { cursor: 'e.5', changed: ['tasks', 'home'] } },
            ),
            [`GET ${API}/screens/home`]: { body: HOME },
            [`GET ${API}/screens/tasks`]: () => ({
                body: list('任务', [row(versions[(read += 1) - 1]!)]),
                delay: 600,
            }),
        },
        { clock: {} },
    );
    await enter(app);
    await app.press('role:button[/^任务/]');
    await app.waitFor('text:旧');
    await app.waitFor('text:中');
    await app.waitFor('text:新');
    await app.wait(2_000);
    // 首页被盖着，变了也先不读
    expect(asked(app)).toEqual(['home', 'tasks', 'tasks', 'tasks']);
    await app.back();
    await app.waitUntil(() => asked(app).at(-1) === 'home');
});

test('做一件事带上正开着的那一页，照返回的样子换', async () => {
    const sent: unknown[] = [];
    const answer = (paused: boolean): AppScreen => ({
        ...list('定时', [row('喝水')]),
        steps: [
            {
                label: paused ? '恢复全部' : '暂停全部',
                icon: paused ? 'play' : 'pause',
                act: `schedules/pause/${!paused}`,
            },
        ],
    });
    const app = await paired({
        [`GET ${API}/screens/home`]: { body: HOME },
        [`GET ${API}/screens/schedules`]: { body: answer(false) },
        [`POST ${API}/act`]: (request) => {
            sent.push(JSON.parse(request.body!));
            return { body: { screen: answer(true) } satisfies AppActed };
        },
    });
    await enter(app);
    await app.press('role:button[/^定时/]');
    await app.press('label:暂停全部');
    await app.waitFor('label:恢复全部');
    expect(app.shows('text:恢复全部')).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ act: 'schedules/pause/true', values: [], page: 'schedules' });
});

test('标题写在卡里的一页，图标跟在卡里的标题后面', async () => {
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: { body: HOME },
            [`GET ${API}/screens/schedules`]: {
                body: {
                    title: '惦记着',
                    blocks: [
                        {
                            kind: 'cell',
                            title: '惦记着',
                            icon: 'minding',
                            page: 'schedules',
                            blocks: [{ kind: 'rows', rows: [row('喝水')] }],
                        },
                    ],
                    steps: [{ label: '暂停全部', icon: 'pause', act: 'schedules/pause' }],
                } satisfies AppScreen,
            },
        },
        { platform: 'linux', width: 1200, height: 900 },
    );
    await enter(app);
    await app.press('role:button[/^定时/]');
    await app.waitFor('label:暂停全部');
    const [title, pause] = [app.layout('role:header[惦记着]')!, app.layout('label:暂停全部')!];
    const gap = pause.x - title.x - title.width;
    expect([gap >= 0, gap < 12]).toEqual([true, true]);
    expect(Math.abs(pause.y + pause.height / 2 - title.y - title.height / 2)).toBeLessThan(1);
});

test('没做成时说明原因，页面不变', async () => {
    const app = await paired({
        [`GET ${API}/screens/home`]: { body: HOME },
        [`GET ${API}/screens/schedules`]: {
            body: { ...DUE, steps: [{ label: '暂停全部', act: 'schedules/pause/true' }] },
        },
        [`POST ${API}/act`]: {
            status: 400,
            body: { error: { code: 'rejected', message: '现在停不了' } },
        },
    });
    app.onDialog(({ buttons }) => buttons[0]!);
    await enter(app);
    await app.press('role:button[/^定时/]');
    await app.press('text:暂停全部');
    await app.waitUntil(() => app.dialogs().length > 0);
    expect(app.dialogs()[0]!.title).toBe('现在停不了');
    expect(app.shows('text:暂停全部')).toBe(true);
});

test('要做很久的事，拿同一个编号一直问到做完', async () => {
    const waiting = { status: 202, body: {}, delay: 15_000 };
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: { body: ONE },
            [`POST ${API}/act`]: inTurn(...Array.from({ length: 8 }, () => waiting), {
                body: { screen: DONE } satisfies AppActed,
            }),
        },
        { clock: {} },
    );
    await enter(app);
    await app.press('text:导入');
    await app.wait(120_000);
    expect(app.shows('text:移除')).toBe(false);
    await app.wait(20_000);
    expect(app.shows('text:移除')).toBe(true);
    expect(app.dialogs()).toEqual([]);
    const [first, ...later] = deeds(app);
    expect(first!.boot).toBe(undefined);
    expect(later).toHaveLength(8);
    for (const again of later) expect(again).toEqual({ ...first, boot: 'b1' });
});

for (const { name, broken } of [
    { name: '断线', broken: offline },
    { name: '一直没有回应', broken: { delay: 600_000 } },
    { name: '中间的代理报错', broken: { status: 502, body: 'Bad Gateway' } },
])
    test(`做的时候${name}，拿同一个编号再问，不当成没做成`, async () => {
        const app = await paired(
            {
                [`GET ${API}/screens/home`]: { body: ONE },
                [`POST ${API}/act`]: inTurn(broken, { body: { screen: DONE } satisfies AppActed }),
            },
            { clock: {} },
        );
        await enter(app);
        await app.press('text:导入');
        await app.wait(30_000);
        expect(app.shows('text:移除')).toBe(true);
        expect(app.dialogs()).toEqual([]);
        const [first, again] = deeds(app);
        expect(again).toEqual({ ...first, boot: 'b1' });
    });

test('一直问不到才报错，原样再点沿用编号，做成以后再点是新的一件', async () => {
    let up = false;
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: { body: ONE },
            [`POST ${API}/act`]: () =>
                up ? { body: { screen: ONE } satisfies AppActed } : { error: '网络断了' },
        },
        { clock: {} },
    );
    await enter(app);
    await app.press('text:导入');
    await app.wait(60_000);
    expect(app.shows('text:无法连接 Lilith')).toBe(true);
    const lost = deeds(app);

    up = true;
    await app.press('text:导入');
    await app.wait(1_000);
    expect(deeds(app).at(-1)).toEqual({ ...lost[0], boot: 'b1' });
    await app.press('text:导入');
    await app.wait(1_000);
    const next = deeds(app).at(-1)!;
    expect(next.id === lost[0]!.id).toBe(false);
    expect(next.boot).toBe(undefined);
});

test('Bot 也不知道做成没有时照它说的写，再点是新的一件', async () => {
    const unsure = {
        status: 409,
        body: { error: { code: 'unsure', message: '不知道做成没有' } },
    };
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: { body: ONE },
            [`POST ${API}/act`]: inTurn({ error: '网络断了' }, unsure, {
                body: { screen: DONE } satisfies AppActed,
            }),
        },
        { clock: {} },
    );
    await enter(app);
    await app.press('text:导入');
    await app.wait(5_000);
    expect(app.shows('text:不知道做成没有')).toBe(true);
    await app.press('text:导入');
    await app.wait(1_000);
    const [first, , last] = deeds(app);
    expect(last!.id === first!.id).toBe(false);
    expect(last!.boot).toBe(undefined);
});

test('关掉那一页以后，正在做的事照样做完，没做成就说一声', async () => {
    const app: App = await paired(
        {
            [`GET ${API}/screens/home`]: { body: HOME },
            [`GET ${API}/screens/schedules`]: {
                body: { ...DUE, steps: [{ label: '导入', act: 'skills/add' }] },
            },
            [`POST ${API}/act`]: () =>
                deeds(app).length < 6
                    ? { status: 202, body: {}, delay: 1_000 }
                    : { status: 400, body: { error: { code: 'x', message: '没导入成' } } },
        },
        { clock: {} },
    );
    app.onDialog(() => '好');
    await enter(app);
    await app.press('role:button[/^定时/]');
    await app.waitFor('text:每天 9:00');
    await app.press('text:导入');
    await app.wait(3_000);
    const before = deeds(app).length;
    expect(before).toBeGreaterThan(1);
    await app.back();
    await app.wait(60_000);
    expect(deeds(app)).toHaveLength(6);
    expect(before).toBeLessThan(6);
    expect(app.dialogs()).toMatchObject([{ title: '“喝水”操作失败', message: '没导入成' }]);
    expect(app.shows('text:任务')).toBe(true);
});

test('断开的就是这台设备时，直接回到扫码，不说没做成', async () => {
    const app = await paired({
        [`GET ${API}/screens/home`]: { body: ONE },
        [`POST ${API}/act`]: {
            status: 401,
            body: { error: { code: 'unpaired', message: '这台设备已经断开' } },
        },
    });
    await enter(app);
    await app.press('text:导入');
    await app.waitFor('text:连接 Lilith');
    expect(app.dialogs()).toEqual([]);
    await forgotten(app);
});

test('先问一次，答应了才做；这一页没了就回上一页', async () => {
    let acted = 0;
    const app = await paired({
        [`GET ${API}/screens/home`]: { body: HOME },
        [`GET ${API}/screens/schedules`]: {
            body: {
                ...DUE,
                steps: [{ label: '删除', act: 'x', confirm: '删掉喝水？', tone: 'danger' }],
            },
        },
        [`POST ${API}/act`]: () => {
            acted += 1;
            return { body: { screen: null } satisfies AppActed };
        },
    });
    await enter(app);
    await app.press('role:button[/^定时/]');
    await app.waitFor('text:每天 9:00');
    app.onDialog(() => '取消');
    await app.press('text:删除');
    expect(acted).toBe(0);
    app.onDialog(({ title }) => (title === '删掉喝水？' ? '确认删除' : null));
    await app.press('text:删除');
    await app.waitFor('text:定时');
    expect(acted).toBe(1);
    expect(app.shows('text:每天 9:00')).toBe(false);
});

/** 改一条记忆的那一页，写着 `value`。 */
const form = (value: string): AppScreen => ({
    title: '记忆',
    blocks: [
        {
            kind: 'form',
            label: '保存',
            act: 'memory/1',
            fields: [
                { label: '内容', kind: 'long', value },
                { label: '口令', kind: 'password', optional: true },
            ],
        },
    ],
});

for (const { saved, name } of [
    { saved: false, name: '还在保存就把页面关了、又没存成，写的字还在' },
    { saved: true, name: '还在保存就把页面关了，存成了就不再留着' },
])
    test(name, async () => {
        const failed = { status: 500, body: { error: { code: 'x', message: '磁盘满了' } } };
        const app = await paired({
            [`GET ${API}/screens/home`]: { body: form('爱喝茶') },
            [`POST ${API}/act`]: { delay: 500, ...(saved ? { body: {} } : failed) },
        });
        app.onDialog(() => '好');
        await enter(app);
        await app.waitFor('label:内容');
        await app.type('label:内容', '，不加糖');
        await app.press('text:保存');
        await app.waitUntil(() => deeds(app).length === 1);
        await app.back();
        await app.waitFor('label:内容', { state: 'gone' });
        await app.wait(1_000);
        expect(app.dialogs().map(({ title }) => title)).toEqual(saved ? [] : ['“记忆”操作失败']);
        await enter(app);
        await app.waitFor('label:内容');
        expect(app.value('label:内容')).toBe(saved ? '爱喝茶' : '爱喝茶，不加糖');
    });

test('填到一半退出去，再打开接着填；交上去了、原来的字变了就不留', async () => {
    let value = '爱喝茶';
    const app = await paired({
        [`GET ${API}/screens/home`]: () => ({ body: form(value) }),
        [`POST ${API}/act`]: () => {
            value = '爱喝茶，不加糖';
            return { body: { screen: form(value) } };
        },
    });
    const reenter = async () => {
        await app.back();
        await app.waitFor('label:内容', { state: 'gone' });
        await enter(app);
        await app.waitFor('label:内容');
    };
    await enter(app);
    await app.waitFor('label:内容');
    await app.type('label:内容', '，不加');
    await app.type('label:口令', '1234');
    await reenter();
    expect(app.value('label:内容')).toBe('爱喝茶，不加');
    expect(app.value('label:口令')).toBe('');
    // 别处改过了：照着旧的改的不再用
    value = '爱喝咖啡';
    await reenter();
    await app.waitUntil(() => app.value('label:内容') === '爱喝咖啡');
    value = '爱喝茶';
    await reenter();
    await app.waitUntil(() => app.value('label:内容') === '爱喝茶，不加');
    await app.type('label:内容', '糖');
    await app.press('text:保存');
    await app.waitUntil(() => deeds(app).length === 1);
    value = '爱喝茶';
    await reenter();
    await app.waitUntil(() => app.value('label:内容') === '爱喝茶');
});

test('改的时候别处也改过：写着的还在，照原来那一版交；没存上的关掉也还在', async () => {
    let [version, text] = [1, '爱喝茶'];
    const memory = (value = text): AppScreen => ({
        title: '记忆',
        blocks: [
            {
                kind: 'form',
                label: '保存',
                act: `memory/${version}`,
                fields: [{ label: '内容', kind: 'long', value }],
                keep: 'memory',
                ...(value !== text && { unsaved: true }),
            },
        ],
    });
    const app = await paired({
        [`GET ${API}/screens/home`]: () => ({ body: memory() }),
        [`POST ${API}/act`]: ({ body }) => {
            const { act, values } = JSON.parse(body!) as { act: string; values: string[] };
            if (act !== `memory/${version}`) return { body: { screen: memory(values[0]) } };
            [version, text] = [version + 1, values[0]!];
            return { body: { screen: memory() } };
        },
    });
    const reenter = async () => {
        await app.back();
        await app.waitFor('label:内容', { state: 'gone' });
        await enter(app);
        await app.waitFor('label:内容');
    };
    await enter(app);
    await app.waitFor('label:内容');
    await app.type('label:内容', '，不加糖');
    [version, text] = [2, '爱喝咖啡'];
    await reenter();
    await app.waitUntil(() => app.value('label:内容') === '爱喝茶，不加糖');
    await app.press('text:保存');
    await app.waitUntil(() => deeds(app).length === 1);
    expect(deeds(app)[0]!.act).toBe('memory/1');
    await reenter();
    expect(app.value('label:内容')).toBe('爱喝茶，不加糖');
    await app.press('text:保存');
    await app.waitUntil(() => version === 3);
    expect([deeds(app)[1]!.act, text]).toEqual(['memory/2', '爱喝茶，不加糖']);
    text = '爱喝水';
    version = 4;
    await reenter();
    await app.waitUntil(() => app.value('label:内容') === '爱喝水');
});

test('标题旁边的铅笔就地改这一页：勾是保存，叉是不改了，写着的留着', async () => {
    let text = '爱喝茶';
    const memory = (): AppScreen => ({
        title: '记忆',
        blocks: [{ kind: 'text', text }],
        steps: [
            {
                label: '编辑',
                icon: 'edit',
                open: [
                    {
                        kind: 'form',
                        label: '保存',
                        act: 'memory/1',
                        fields: [{ label: '内容', kind: 'long', value: text }],
                        keep: 'memory',
                    },
                ],
            },
        ],
    });
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: {
                body: {
                    title: '小助手',
                    blocks: [{ kind: 'rows', rows: [{ id: 'a', title: '记忆', page: 'memory' }] }],
                } satisfies AppScreen,
            },
            [`GET ${API}/screens/memory`]: () => ({ body: memory() }),
            [`POST ${API}/act`]: ({ body }) => {
                [text] = (JSON.parse(body!) as { values: [string] }).values;
                return { body: { screen: memory() } satisfies AppActed };
            },
        },
        { platform: 'linux', width: 1200, height: 900 },
    );
    await enter(app);
    await app.press('text:记忆');
    await app.waitFor('text:爱喝茶');
    expect(app.shows('text:编辑')).toBe(false);
    const [title, pencil] = [app.layout('role:header[记忆]')!, app.layout('label:编辑')!];
    expect(pencil.x - title.x - title.width).toBeLessThan(12);
    await app.press('label:编辑');
    expect(app.shows('text:保存')).toBe(false);
    expect(app.layout('role:header[记忆]')).toEqual(title);
    await app.type('label:内容', '，不加糖');
    await app.press('label:取消');
    await app.waitFor('text:爱喝茶');
    await app.press('label:编辑');
    expect(app.value('label:内容')).toBe('爱喝茶，不加糖');
    // 返回先退出编辑，不离开这一页
    await app.press('label:返回');
    await app.waitFor('label:编辑');
    await app.press('label:编辑');
    await app.press('label:保存');
    await app.waitFor('text:爱喝茶，不加糖');
    expect(app.shows('label:编辑')).toBe(true);
    expect(deeds(app)[0]!.act).toBe('memory/1');
});

test('就地打开的内容做成了就关掉，还要决定的接着打开', async () => {
    const sent: unknown[] = [];
    const memory = (text: string): AppScreen => ({
        title: '记忆',
        blocks: [
            { kind: 'text', text },
            {
                kind: 'buttons',
                buttons: [
                    {
                        label: '编辑',
                        open: [
                            { kind: 'text', text: '改成什么' },
                            { kind: 'buttons', buttons: [{ label: '保存', act: 'memory/save' }] },
                        ],
                    },
                ],
            },
        ],
    });
    const app = await paired({
        [`GET ${API}/screens/home`]: { body: memory('以前的') },
        [`POST ${API}/act`]: (request) => {
            const body = JSON.parse(request.body!) as { act: string };
            sent.push(body);
            const sure: AppScreen = {
                title: '确认',
                blocks: [{ kind: 'buttons', buttons: [{ label: '就这样', act: 'memory/sure' }] }],
            };
            return {
                body: (body.act === 'memory/save'
                    ? { next: sure }
                    : { screen: memory('改过的') }) satisfies AppActed,
            };
        },
    });
    await enter(app);
    await app.press('text:编辑');
    await app.press('text:保存');
    await app.press('text:就这样');
    await app.waitFor('text:改过的');
    expect(app.shows('text:就这样')).toBe(false);
    expect(app.shows('text:改成什么')).toBe(false);
    expect(sent).toMatchObject([
        { act: 'memory/save', values: [], page: 'home' },
        { act: 'memory/sure', values: [], page: 'home' },
    ]);
});

test('做的工夫里打开了接管窗口，做成后窗口留着，填过的那一层关掉', async () => {
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: {
                body: able({
                    label: '添加连接',
                    open: [
                        { kind: 'buttons', buttons: [{ label: '添加', act: 'add' }] },
                        { kind: 'takeover', label: '打开接管窗口', ask: '3', act: 'done' },
                    ],
                }),
            },
            [`POST ${API}/act`]: { body: { screen: DONE } satisfies AppActed, delay: 5_000 },
            [`GET ${API}/takeover/pages?ask=3`]: { body: { pages: [] } },
        },
        { clock: {} },
    );
    await enter(app);
    await app.press('text:添加连接');
    await app.press('text:添加');
    await app.press('text:打开接管窗口');
    await app.waitFor('text:我操作完了');
    await app.wait(6_000);
    expect(app.shows('text:我操作完了')).toBe(true);
    await app.back();
    await app.waitFor('text:移除');
    expect(app.shows('text:打开接管窗口')).toBe(false);
});

test('做完一件事带来的网页交给浏览器，页面停在能看到进展的那一页', async () => {
    const app = await paired({
        [`GET ${API}/screens/home`]: {
            body: able({ label: '登录', act: 'sign-in' }),
        },
        [`GET ${API}/screens/account`]: { body: { title: '账号', blocks: [] } },
        [`POST ${API}/act`]: {
            body: {
                next: {
                    title: '账号',
                    page: 'account',
                    outside: 'https://auth.example.com/authorize',
                    blocks: [{ kind: 'text', text: '在浏览器里完成登录' }],
                },
            } satisfies AppActed,
        },
    });
    await enter(app);
    await app.press('text:登录');
    await app.waitFor('text:账号');
    expect(app.openedUrls()).toEqual(['https://auth.example.com/authorize']);
});

test('读到一半换了网络，马上重新读', async () => {
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: inTurn({ body: HOME, delay: 600_000 }, { body: HOME }),
        },
        { clock: {} },
    );
    await enter(app);
    await app.wait(1_000);
    expect(app.shows('text:定时')).toBe(false);
    await app.setNetworkState({ kind: 'cellular' });
    await app.wait(1_000);
    expect(app.shows('text:定时')).toBe(true);
    expect(asked(app)).toHaveLength(2);
});

test('首页也说明没读到的原因，能再试；太久没有回应也算没读到', async () => {
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: inTurn(
                // 连上以后提前读的那一次；还没打开，不用说
                { status: 502, body: 'Bad Gateway' },
                { status: 502, body: 'Bad Gateway' },
                { body: HOME, delay: 600_000 },
                { body: HOME },
            ),
        },
        { clock: {} },
    );
    await enter(app);
    await app.waitFor('text:无法连接 Lilith（502）');
    await app.press('text:重试');
    await app.wait(16_000);
    expect(app.shows('text:无法连接 Lilith')).toBe(true);
    await app.press('text:重试');
    await app.waitFor('text:定时');
    expect(app.shows('text:重试')).toBe(false);
});

test('读不到时说明原因，能再试；页面已经不在了就回去', async () => {
    let read = 0;
    const app = await paired({
        [`GET ${API}/screens/home`]: { body: HOME },
        [`GET ${API}/screens/schedules`]: () =>
            (read += 1) === 1
                ? { status: 500, body: { error: { code: 'internal', message: '出错了' } } }
                : { body: DUE },
        [`GET ${API}/screens/tasks`]: {
            status: 404,
            body: { error: { code: 'not_found', message: '这一页已经不在了' } },
        },
    });
    await enter(app);
    await app.press('role:button[/^定时/]');
    await app.waitFor('text:出错了');
    await app.press('text:重试');
    await app.waitFor('text:每天 9:00');
    await app.back();
    await app.press('role:button[/^任务/]');
    await app.waitUntil(() => asked(app).at(-1) === 'tasks');
    // 回到了首页，点得到别的格子
    await app.press('role:button[/^定时/]');
    await app.waitFor('text:每天 9:00');
});

const forty = (from: number) =>
    Array.from({ length: 40 }, (_, index) => row(`第 ${from + index} 件`));

test('拉到底接着读更早的', async () => {
    const app = await paired({
        [`GET ${API}/screens/home`]: { body: list('活动记录', forty(1), 'activities//a%201') },
        [`GET ${API}/screens/activities//a%201`]: { body: list('活动记录', forty(41)) },
    });
    await enter(app);
    await app.waitFor('text:第 1 件');
    expect(asked(app)).toEqual(['home']);
    await app.scroll('id:screen', 5_000);
    await app.waitFor('text:第 41 件');
    // 只画露出来的，接上以后再翻下去才看得到
    await app.scroll('id:screen', 5_000);
    await app.waitFor('text:第 80 件');
    expect(asked(app)).toEqual(['home', 'activities//a%201']);
});

test('更早的没读到，停在底部也会自己再读', async () => {
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: { body: list('活动记录', forty(1), 'activities/2') },
            [`GET ${API}/screens/activities/2`]: inTurn(offline, {
                body: list('活动记录', forty(41)),
            }),
        },
        { clock: {} },
    );
    await enter(app);
    await app.waitFor('text:第 1 件');
    await app.scroll('id:screen', 5_000);
    await app.wait(5_000);
    expect(asked(app)).toEqual(['home', 'activities/2', 'activities/2']);
    expect(app.shows('text:重试')).toBe(false);
});

test('更早的连着没读到就说明原因，重试接着读', async () => {
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: { body: list('活动记录', forty(1), 'activities/2') },
            [`GET ${API}/screens/activities/2`]: inTurn(offline, offline, {
                body: list('活动记录', forty(41)),
            }),
        },
        { clock: {} },
    );
    await enter(app);
    await app.waitFor('text:第 1 件');
    await app.scroll('id:screen', 5_000);
    await app.wait(30_000);
    expect(app.shows('text:无法连接 Lilith')).toBe(true);
    expect(asked(app)).toHaveLength(3);
    await app.press('text:重试');
    await app.wait(1_000);
    expect(app.shows('text:重试')).toBe(false);
    await app.scroll('id:screen', 5_000);
    expect(app.shows('text:第 80 件')).toBe(true);
});

test('读更早的时候前面的换过了，照新的接着读', async () => {
    const app = await paired(
        {
            [`GET ${API}/stream*`]: pushing({
                delay: 10_000,
                update: { cursor: 'e.2', changed: ['home'] },
            }),
            [`GET ${API}/screens/home`]: inTurn(
                { body: list('活动记录', forty(1), 'activities/2') },
                { body: list('活动记录', forty(1), 'activities/3') },
            ),
            [`GET ${API}/screens/activities/2`]: {
                body: list('活动记录', forty(41)),
                delay: 14_000,
            },
            [`GET ${API}/screens/activities/3`]: { body: list('活动记录', forty(81)) },
        },
        { clock: {} },
    );
    await enter(app);
    await app.waitFor('text:第 1 件');
    await app.scroll('id:screen', 5_000);
    await app.wait(20_000);
    expect(asked(app)).toEqual(['home', 'activities/2', 'home', 'activities/3']);
    expect(app.count('text:第 41 件')).toBe(0);
    await app.scroll('id:screen', 5_000);
    expect(app.shows('text:第 120 件')).toBe(true);
});

test('翻过很多页以后，压在下面的列表还会换新', async () => {
    const many = Array.from({ length: 41 }, (_, index) =>
        row(`第 ${index} 次`, { page: `activities/${index}` }),
    );
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: inTurn(
                {
                    body: {
                        title: '活动记录',
                        blocks: [
                            { kind: 'rows', rows: many.slice(0, 21) },
                            { kind: 'rows', rows: many.slice(21) },
                        ],
                    },
                },
                { body: list('活动记录', [row('换新了')]) },
            ),
            [`GET ${API}/screens/activities/*`]: { body: DUE },
        },
        { clock: {} },
    );
    await enter(app);
    for (const { title } of many) {
        await app.press(`text:${title}`);
        await app.waitFor('text:每天 9:00');
        await app.back();
    }
    await app.setNetworkState({ kind: 'cellular' });
    await app.wait(1_000);
    expect(app.shows('text:换新了')).toBe(true);
});

test('打开一页和换标题时，标题旁边的按钮只建一次', async () => {
    const app = await open('./frame-probe.tsx');
    await app.press('text:换标题');
    await app.press('text:换标题');
    await app.press('text:数一数');
    await app.waitFor('text:建过 1 次');
});

/** 有会动的她的 Bot。`version`：下载过的会留给后面的用例，台词不同时换一版。 */
function lively(lines: Record<string, unknown> = {}, version = 'p1'): Network {
    const skin = `/api/app/v1/portrait/${version}/app/`;
    const portrait = {
        figure: `${skin}figure.bin`,
        desktop: null,
        dressed: null,
        life: null,
        script: `${skin}script.json`,
    };
    return {
        [`GET ${API}/stream*`]: {
            body: frame({ ...FIRST, agent: { ...FIRST.agent!, portrait } }),
            open: true,
        },
        [`GET ${BASE}${skin}figure.bin`]: { body: 'FIG2' },
        [`GET ${BASE}${skin}script.json`]: { body: { looks: {}, lines } },
        [`GET ${API}/screens/home`]: { body: HOME },
        [`GET ${API}/screens/schedules`]: { body: DUE },
    };
}

test('首页上的她能静音，点一下有回应', async () => {
    const app = await paired(lively({ touch: [{ text: '怎么啦' }] }));
    await enter(app);
    await app.press('label:静音');
    await app.waitFor('label:打开声音');
    await app.press('role:button[小助手]');
    await app.waitFor('text:怎么啦');
});

test('首页上名字、模型和她说的话都在她右边，声音开关不被盖住', async () => {
    const app = await paired(lively({ touch: [{ text: '怎么啦' }] }));
    await enter(app);
    await app.press('role:button[小助手]');
    await app.waitFor('text:怎么啦');
    const at = (one: string) => app.layout(one)!;
    const [her, words, sound] = [at('role:button[小助手]'), at('text:怎么啦'), at('label:静音')];
    expect(words.x).toBeGreaterThan(her.x + her.width);
    expect(words.y + words.height).toBeLessThan(her.y + her.height + 8);
    expect(sound.x).toBeGreaterThan(words.x + words.width);
});

test('开着接管窗口时办完的事，回来她再说', async () => {
    const network = lively({ done: [{ text: '办好啦' }] }, 'p2');
    const { body } = network[`GET ${API}/stream*`] as { body: string };
    const page: AppScreen = {
        ...HOME,
        blocks: [{ kind: 'takeover', label: '打开接管窗口', ask: '3', act: 'done' }],
    };
    const app = await paired({
        ...network,
        [`GET ${API}/stream*`]: {
            body,
            parts: [{ delay: 2_000, body: frame({ cursor: 'e.2', happened: ['done'] }) }],
            open: true,
        },
        [`GET ${API}/screens/home`]: { body: page },
        [`GET ${API}/takeover/pages?ask=3`]: { body: { pages: [] } },
    });
    await enter(app);
    await app.press('text:打开接管窗口');
    await app.waitFor('text:我操作完了');
    await app.wait(2_500);
    expect(app.shows('text:办好啦')).toBe(false);
    await app.back();
    await app.waitFor('text:办好啦');
});

test('对方不在电脑跟前时她不说话，办完的事等他回来再说，到点的提醒照说', async () => {
    const network = lively({ done: [{ text: '办好啦' }], due: [{ text: '到点啦' }] }, 'p3');
    const { body } = network[`GET ${API}/stream*`] as { body: string };
    const app = await paired({
        ...network,
        [`GET ${API}/stream*`]: {
            body,
            parts: [
                { delay: 2_000, body: frame({ cursor: 'e.2', happened: ['done'] }) },
                { delay: 2_000, body: frame({ cursor: 'e.3', happened: ['due'] }) },
            ],
            open: true,
        },
    });
    await app.fake('presence', 'set', ['away']);
    await app.waitFor('text:到点啦');
    expect(app.shows('text:办好啦')).toBe(false);
    await app.waitUntil(() => !app.shows('text:到点啦'));
    await app.fake('presence', 'set', ['here']);
    await app.waitFor('text:办好啦');
});

test('不在时办完的事，隔了半小时回来就不提了', async () => {
    const network = lively({ done: [{ text: '办好啦' }], greet: [{ text: '回来啦' }] }, 'p4');
    const { body } = network[`GET ${API}/stream*`] as { body: string };
    let streams = 0;
    const app = await paired(
        {
            ...network,
            // 等得久会重连，办完的事只推一次
            [`GET ${API}/stream*`]: () => ({
                body,
                parts:
                    (streams += 1) === 1
                        ? [{ delay: 2_000, body: frame({ cursor: 'e.2', happened: ['done'] }) }]
                        : [],
                open: true,
            }),
        },
        { clock: {} },
    );
    await app.fake('presence', 'set', ['away']);
    await app.wait(3_000);
    await app.clock!.fastForward(31 * 60_000);
    await app.fake('presence', 'set', ['here']);
    // 说过的话几秒就收走，得一路看着
    for (let i = 0; i < 20; i += 1) {
        await app.wait(250);
        expect(app.shows('text:办好啦')).toBe(false);
    }
    // 隔得更久才算又来了，打个招呼
    await app.fake('presence', 'set', ['away']);
    await app.clock!.fastForward(5 * 60 * 60_000);
    await app.fake('presence', 'set', ['here']);
    await app.waitFor('text:回来啦');
});

test('首页开着时只在那里画她', async () => {
    const app = await paired(lively());
    await app.waitUntil(() => app.count('id:figure') === 1);
    await enter(app);
    expect(app.count('id:figure')).toBe(1);
    await app.back();
    await app.waitUntil(() => app.count('id:figure') === 1);
});

test('窗口露着就画她，看不见时停下', async () => {
    const app = await open('./figure-probe.tsx');
    expect(app.texts()).toEqual(['在画']);
    await app.setLifecycle('inactive');
    expect(app.texts()).toEqual(['在画']);
    await app.setLifecycle('background');
    expect(app.texts()).toEqual(['停住']);
    await app.setLifecycle('active');
    expect(app.texts()).toEqual(['在画']);
});

/** 电脑上的 App，记着发过的通知；在窗口外面时收走了几次也记着。 */
async function noticed(network: Network) {
    const notices: { title: string; body: string }[] = [];
    let closed = 0;
    const app = await paired(network, {
        platform: 'linux',
        clock: {},
        modules: {
            nsh: {
                'Notifications.requestPermission': () => 'granted',
                'Notifications.show': (notice: { title: string; body: string }) => {
                    notices.push({ title: notice.title, body: notice.body });
                    return true;
                },
                'Notifications.close': () => void (closed += 1),
            },
        },
    });
    return { app, notices, closed: () => closed };
}

test('电脑上没在看窗口时，新到的话和提醒发通知，回来就收走', async () => {
    const come = (delay: number, ...items: readonly AppItem[]) => ({
        delay,
        update: { cursor: `e.${items[0]!.seq}`, items },
    });
    const { app, notices, closed } = await noticed({
        [`GET ${API}/stream*`]: pushing(
            come(2_000, item(3, { text: '正看着呢' })),
            come(4_000, item(4, { side: 'middle', kind: 'reminder', text: '「喝水」到点了' })),
            come(1_000, item(5, { text: '**喝水**啦，看[这里](https://a.b)' })),
            // 改了一条旧的，和只发到 QQ 的
            come(1_000, item(5, { text: '喝水啦' })),
            come(1_000, item(6, { text: 'QQ 上说的', via: 'qq' })),
            come(6_000, item(7, { side: 'mine', text: '在手机上问的' }), item(8)),
            come(1_000, item(9, { side: 'middle', kind: 'reminder', text: '「睡觉」到点了' })),
        ),
    });
    await app.wait(3_000);
    await app.setLifecycle('inactive');
    await app.wait(500);
    await app.setLifecycle('background');
    await app.wait(8_000);
    expect(notices).toEqual([
        { title: '小助手', body: '「喝水」到点了' },
        { title: '小助手', body: '「喝水」到点了\n喝水啦，看这里' },
    ]);
    // 最小化时没有断开过
    expect(app.requests().filter(({ url }) => url.includes('/stream'))).toHaveLength(1);

    const before = closed();
    await app.setLifecycle('active');
    expect(closed()).toBe(before + 1);
    await app.setLifecycle('inactive');
    await app.wait(8_000);
    // 在别处说着话时，回话就在那边看；到点的提醒照发，看过的不再带上
    expect(notices.slice(2)).toEqual([{ title: '小助手', body: '「睡觉」到点了' }]);
});

test('在别处说过话，又回到这里说了一句，之后的回话照样提醒', async () => {
    const { app, notices } = await noticed({
        [`GET ${API}/stream*`]: pushing(
            {
                delay: 1_000,
                update: { cursor: 'e.3', items: [item(3, { side: 'mine', text: '在手机上问的' })] },
            },
            { delay: 5_000, update: { cursor: 'e.5', items: [item(5, { text: '想好了' })] } },
        ),
        [`POST ${API}/messages`]: ({ body }) => {
            const { id } = JSON.parse(String(body)) as { id: string };
            return { status: 202, body: { item: item(4, { id, side: 'mine', text: '在吗' }) } };
        },
    });
    await app.wait(2_000);
    await app.type('label:消息', '在吗');
    await app.press('label:发送');
    await app.wait(500);
    await app.setLifecycle('inactive');
    await app.wait(5_000);
    expect(notices).toEqual([{ title: '小助手', body: '想好了' }]);
});

test('断开时错过的话，连上以后提醒一次，以前的不提醒', async () => {
    const { app, notices } = await noticed({
        [`GET ${API}/stream*`]: inTurn(
            { body: frame(FIRST), parts: [{ delay: 5_000, body: '' }] },
            {
                body: frame({ ...FIRST, boot: 'b2', items: [...FIRST.items!, item(3)] }),
                open: true,
            },
        ),
    });
    await app.setLifecycle('inactive');
    await app.wait(10_000);
    expect(notices).toEqual([{ title: '小助手', body: '第 3 句' }]);
});

test('断线时说的话送到了，就马上重连', async () => {
    const down: Reply = { error: '网络断了' };
    let up = false;
    const app = await paired({
        [`GET ${API}/stream*`]: inTurn(
            { body: frame(FIRST), parts: [{ delay: 100, body: '' }] },
            ...Array.from({ length: 4 }, () => down),
            { body: frame({ ...FIRST, items: [...FIRST.items!, item(3)] }), open: true },
        ),
        [`POST ${API}/messages`]: () =>
            up ? { status: 202, body: { item: item(3, { side: 'mine' }) } } : down,
    });
    const streams = () => app.requests().filter(({ url }) => url.includes('/stream')).length;
    // 连不上四次以后，下一次重连要等 15 秒
    await app.wait(16_000);
    expect(streams()).toBe(5);
    up = true;
    await app.type('label:消息', '在吗');
    await app.press('label:发送');
    await app.wait(500);
    expect(streams()).toBe(6);
});

test('手机上看不见时断开，不发通知', async () => {
    const app = await paired({});
    const streams = () => app.requests().filter(({ url }) => url.includes('/stream')).length;
    await app.setLifecycle('background');
    await app.setLifecycle('active');
    await app.waitUntil(() => streams() === 2);
});

const ZIP = { id: 'z1', name: '周末 计划.zip', mime: 'application/zip', size: 5, url: '/files/z1' };
const withFile: Network = {
    [`GET ${API}/stream*`]: {
        body: frame({ ...FIRST, items: [...FIRST.items!, item(3, { text: '', files: [ZIP] })] }),
        open: true,
    },
    [`GET ${BASE}${ZIP.url}`]: { body: '12345' },
};

test('电脑上文件点右键能另存到挑好的地方', async () => {
    // 第一次没挑，第二次挑了写不进去的地方
    const places = [null, '/nowhere/a.zip', '/dev/null'];
    const names: string[] = [];
    const app = await paired(withFile, {
        platform: 'linux',
        modules: {
            'nsh/desktop': {
                'FileDialog.saveFile': ({ fileName }: { fileName: string }) =>
                    places[names.push(fileName) - 1],
            },
        },
    });
    app.onDialog(() => '好');
    const saveAs = async (times: number, failed: number) => {
        await app.rightClick('text:周末 计划.zip');
        await app.press('text:另存为…');
        await app.waitUntil(() => names.length === times && app.dialogs().length === failed);
        return app.dialogs().map(({ title }) => title);
    };
    expect(await saveAs(1, 0)).toEqual([]);
    expect(await saveAs(2, 1)).toEqual(['保存失败']);
    expect(await saveAs(3, 1)).toEqual(['保存失败']);
    expect(names).toEqual([ZIP.name, ZIP.name, ZIP.name]);
});

test('安卓上文件页还是用系统的标题栏和分享菜单', async () => {
    const app = await paired(withFile, { platform: 'android' });
    await app.press('text:周末 计划.zip');
    await app.waitFor('label:存储或分享');
    expect(app.shows('label:返回')).toBe(false);
});

test('开着别的页时被断开了，重新连上后从对话开始', async () => {
    let connected = 0;
    const app = await paired({
        [`GET ${API}/stream*`]: () => {
            connected += 1;
            if (connected === 1) return { body: frame(FIRST), parts: [{ delay: 1_500, body: '' }] };
            if (connected === 3) return { body: frame(FIRST), open: true };
            return {
                status: 401,
                body: { error: { code: 'unpaired', message: '这台设备已经断开' } },
            };
        },
        [`GET ${API}/screens/home`]: { body: HOME },
    });
    await enter(app);
    await app.waitFor('text:定时');
    await app.waitFor('text:连接 Lilith');
    await dial(app, `${BASE}/agent/pair#${CODE}`);
    await app.waitFor('text:在呢');
    expect(app.shows('text:定时')).toBe(false);
});

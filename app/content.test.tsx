/** 页面里长的、成格的和要挑的内容：群、表情包、模型读到的、长的记忆。都从首页那一页走。 */
import { fileURLToPath } from 'url';
import { type App, expect, test } from 'nsh/test';
import type { AppBlock, AppRow, AppScreen } from '../src/host/app/contract';
import { API, BASE, choosing, fileOf, FIRST, frame, type Network, paired } from './testing';

const DESKTOP = { platform: 'linux' as const, width: 1280, height: 900 };
const page = (...blocks: readonly AppBlock[]): AppScreen => ({ title: '小助手', blocks });
const home = (screen: AppScreen): Network => ({
    [`GET ${API}/screens/home`]: { body: screen },
});

/** 连上 Bot，打开首页。 */
async function enter(
    network: Network,
    options: Parameters<typeof paired>[1] = DESKTOP,
): Promise<App> {
    const app = await paired(network, options);
    await app.press('label:小助手，打开任务和设置');
    return app;
}

/** 交回去的每一件事。 */
const acted = (app: App) =>
    app
        .requests()
        .filter(({ url }) => url === `${API}/act`)
        .map(({ body }) => {
            const { act, values } = JSON.parse(body!) as { act: string; values: string[] };
            return { act, values };
        });

const OPTIONS = [
    { value: 'auto', label: '自动参与' },
    { value: 'mention', label: '仅 @ 和引用' },
    { value: 'none', label: '不接收' },
];
const group = (id: string, title: string): AppRow => ({
    id,
    title,
    line: id,
    note: '仅 @ 和引用',
    round: true,
    picture: `/api/app/v1/groups/${id}/avatar`,
    menu: { act: `group/${id}`, options: OPTIONS, picked: 'mention' },
});

test('群排成头像，按群名或群号检索，点一个就能改参与方式', async () => {
    const [first, second] = [group('1001', '排练群'), group('1002', '阿猫群')];
    const others = Array.from({ length: 200 }, (_, index) =>
        group(`${20_000 + index}`, `群 ${index}`),
    );
    const listed = (...rows: readonly AppRow[]) =>
        page({ kind: 'rows', rows, grid: true, search: '按群名或群号检索' });
    // 不接收的，Bot 排到最后
    const after = listed(first, ...others, { ...second, note: '不接收' });
    const network = {
        ...home(listed(first, second, ...others)),
        [`POST ${API}/act`]: ({ body }) =>
            (JSON.parse(body!) as { act: string }).act === 'group/1001'
                ? { status: 409, body: { error: { code: 'rejected', message: '群不见了' } } }
                : { body: { screen: after } },
    } satisfies Network;
    const app = await enter(network);
    await app.waitFor('text:排练群');
    // 几个一排，只画露出来的
    expect(app.layout('text:阿猫群')!.y).toBe(app.layout('text:排练群')!.y);
    expect(app.count('text:/^群 \\d+$/')).toBeLessThan(80);

    await app.type('label:按群名或群号检索', '20150');
    await app.waitFor('text:群 150');
    expect(app.shows('text:排练群')).toBe(false);
    await app.clear('label:按群名或群号检索');

    const before = app.layout('text:阿猫群')!;
    await app.press('text:阿猫群');
    expect(app.menu()!.map(({ label }) => label)).toEqual(OPTIONS.map(({ label }) => label));
    await app.chooseMenuItem('不接收');
    await app.waitFor('text:不接收');
    expect(acted(app)).toEqual([{ act: 'group/1002', values: ['none'] }]);
    // 改过的留在原处，不跟着重排，改错了能马上改回来
    await app.wait(300);
    expect(app.layout('text:阿猫群')).toEqual(before);

    // 没改成的，原因写在那一个下面
    await app.press('text:排练群');
    await app.chooseMenuItem('自动参与');
    await app.waitFor('text:群不见了');
    await app.type('label:按群名或群号检索', '没有的群');
    await app.waitFor('text:没有匹配的');
});

test('一次选好几张图，一张一张交，没做成的各写各的原因', async () => {
    const file = (id: string) => ({
        file: { id, name: `${id}.png`, mime: 'image/png', size: 3, url: `/${id}` },
    });
    const shelf = (...names: string[]) =>
        page(
            {
                kind: 'form',
                label: '添加',
                act: 'stickers/add',
                fields: [{ label: '图片', kind: 'picture', several: true }],
            },
            {
                kind: 'rows',
                grid: true,
                rows: names.map((name) => ({ id: name, title: name, picture: `/${name}` })),
            },
        );
    let uploads = 0;
    const kept: string[] = [];
    const app = await enter({
        ...home(shelf()),
        [`POST ${API}/files`]: () => {
            uploads += 1;
            return { status: 201, body: file(`f${uploads}`) };
        },
        [`POST ${API}/act`]: ({ body }) => {
            const [id] = (JSON.parse(body!) as { values: string[] }).values;
            if (id === 'f2') {
                return {
                    status: 409,
                    delay: 800,
                    body: { error: { code: 'rejected', message: '库里已经有这张' } },
                };
            }
            kept.push(id!);
            return { delay: 800, body: { screen: shelf(...kept) } };
        },
    });
    const picture = fileURLToPath(new URL('./testing.png', import.meta.url));
    choosing(picture, picture, await fileOf(app, '说明.txt', '怎么用'), picture);
    await app.press('text:添加');
    await app.waitFor('text:还剩 4 张');
    // 做成一张就多一张，名字停着才看得到
    await app.waitFor('label:f1');
    await app.waitFor('label:f3');
    await app.waitFor('text:testing.png：库里已经有这张\n说明.txt：这个文件不是图片');
    expect(acted(app).map(({ values }) => values)).toEqual([['f1'], ['f2'], ['f3']]);
    expect(app.shows('text:f1')).toBe(false);
    await app.hover('label:f1');
    await app.waitFor('text:f1');
    expect(app.shows('text:添加')).toBe(true);
});

test('很长的一串和很长的一段字，都只画露出来的', async () => {
    const words = Array.from({ length: 4_000 }, (_, index) => `第 ${index} 行的内容`).join('\n');
    const app = await enter(
        home(
            page(
                {
                    kind: 'rows',
                    rows: Array.from({ length: 300 }, (_, index) => ({
                        id: `${index}`,
                        title: `第 ${index} 件`,
                    })),
                },
                { kind: 'text', text: words },
            ),
        ),
    );
    await app.waitFor('text:第 0 件');
    expect(app.count('text:/^第 \\d+ 件$/')).toBeLessThan(80);
    await app.scroll('id:screen', 14_000);
    await app.waitFor('text:/^第 0 行的内容/');
    expect(app.shows('text:第 0 件')).toBe(false);
    const drawn = app.texts().join('\n');
    expect(drawn.length).toBeLessThan(words.length / 2);
    expect(drawn).not.toContain('第 3999 行的内容');
});

test('展开的一行滚出去再回来，还是展开着', async () => {
    const app = await enter({
        ...home(
            page({
                kind: 'rows',
                rows: Array.from({ length: 200 }, (_, index) => ({
                    id: `${index}`,
                    title: `第 ${index} 件`,
                    page: `steps/${index}`,
                    fold: 'shut' as const,
                })),
            }),
        ),
        [`GET ${API}/screens/steps/2`]: { body: page({ kind: 'text', text: '第二件的经过' }) },
        [`GET ${API}/screens/steps/*`]: { body: page({ kind: 'text', text: '别的' }) },
    });
    await app.press('text:第 2 件');
    await app.waitFor('text:第二件的经过');
    await app.scroll('id:screen', 6_000);
    expect(app.shows('text:第二件的经过')).toBe(false);
    expect(app.shows('text:别的')).toBe(false);
    await app.scroll('id:screen', -6_000);
    await app.waitFor('text:第二件的经过');
});

test('按钮点了会怎样，鼠标停着时说', async () => {
    const app = await enter(
        home(
            page({
                kind: 'buttons',
                buttons: [{ label: '签到', act: 'sign', note: '领今天的奖励' }],
            }),
        ),
    );
    await app.waitFor('text:签到');
    expect(app.shows('text:领今天的奖励')).toBe(false);
    await app.hover('text:签到');
    await app.waitFor('text:领今天的奖励');
});

test('标题和点不开的一行能选中复制', async () => {
    const app = await enter(
        home(
            page(
                { kind: 'head', title: '周末去看展', facts: [] },
                { kind: 'rows', rows: [{ id: 'a', title: '小红说好', line: '群友' }] },
            ),
        ),
    );
    for (const words of ['周末去看展', '小红说好']) {
        await app.drag(`text:${words}`, { x: -200 }, { hold: 0 });
        await app.keyboard.press('mod+c');
        expect(words).toContain(app.clipboard()!);
        expect(app.clipboard()!.length).toBeGreaterThan(0);
    }
});

test('电脑上长的一份记忆，编辑框占满一栏，保存一直露着', async () => {
    const value = Array.from({ length: 90 }, () => '一行').join('\n');
    const fields = [{ label: '内容', kind: 'long' as const, value }];
    const app = await enter({
        ...home(page({ kind: 'rows', rows: [{ id: 'a', title: '记忆', page: 'memory' }] })),
        [`GET ${API}/screens/memory`]: {
            body: page({ kind: 'form', label: '保存', act: 'save', fields }),
        },
    });
    await app.press('text:记忆');
    await app.waitFor('label:内容');
    const shown = app.layout('id:screen')!;
    await app.waitUntil(() => app.layout('label:内容')!.height > shown.height * 0.8);
    const save = app.layout('text:保存')!;
    expect(save.y + save.height).toBeLessThan(shown.y + shown.height);
});

test('一周七天排在一行里', async () => {
    const marks = [...'一二三四五六日'].map((label) => ({ label, on: label === '一' }));
    const app = await enter(
        home(
            page({
                kind: 'tiles',
                tiles: [
                    { title: '下次', page: '', icon: 'schedules', big: '09:30', lines: ['明天'] },
                    { title: '重复', page: '', icon: '', lines: ['每周 09:30'], marks },
                ],
            }),
        ),
    );
    await app.waitFor('text:日');
    expect(app.layout('text:日')!.y).toBe(app.layout('text:一')!.y);
});

test('添加设备的那一页，新设备连上后自己收起', async () => {
    const invited: AppScreen = {
        ...page({ kind: 'code', text: 'https://bot.example.com/agent/pair#x', copy: true }),
        title: '添加设备',
        page: 'settings/invitation/1',
    };
    let used = false;
    const app = await enter(
        {
            [`GET ${API}/stream*`]: {
                body: frame(FIRST),
                parts: [{ delay: 20_000, body: frame({ cursor: 'e.2', changed: ['settings'] }) }],
                open: true,
            },
            ...home(page({ kind: 'buttons', buttons: [{ label: '添加设备', act: 'invite' }] })),
            [`POST ${API}/act`]: { body: { next: invited } },
            [`GET ${API}/screens/settings/invitation/1`]: () =>
                used
                    ? { status: 404, body: { error: { code: 'not_found', message: '没有这一页' } } }
                    : { body: invited },
        },
        { ...DESKTOP, clock: {} },
    );
    await app.press('text:添加设备');
    await app.waitFor('text:https://bot.example.com/agent/pair#x');
    used = true;
    await app.wait(20_000);
    expect(app.shows('text:https://bot.example.com/agent/pair#x')).toBe(false);
    expect(app.shows('text:添加设备')).toBe(true);
});

test('鼠标移到她身上就先叫醒耳机，静音时不叫', async () => {
    const skin = '/api/app/v1/portrait/p9/';
    const portrait = {
        figure: `${skin}figure.bin`,
        desktop: null,
        dressed: null,
        life: null,
        script: `${skin}script.json`,
    };
    const agent = { ...FIRST.agent!, portrait };
    const app = await enter({
        [`GET ${API}/stream*`]: { body: frame({ ...FIRST, agent }), open: true },
        [`GET ${BASE}${skin}figure.bin`]: { body: 'FIG2' },
        [`GET ${BASE}${skin}script.json`]: { body: { looks: {}, lines: {} } },
        ...home(page({ kind: 'text', text: '首页' })),
    });
    const woken = () => app.fake('ears', 'woken');
    await app.waitFor('text:首页');
    const before = (await woken()) as number;
    await app.hover('role:button[小助手]');
    expect(await woken()).toBe(before + 1);

    await app.press('label:静音');
    await app.hover('role:button[小助手]');
    expect(await woken()).toBe(before + 1);
});

test('轮到她出声了就叫醒耳机；Bot 答得慢时不干等，照常说', async () => {
    const skin = '/api/app/v1/portrait/p8/';
    const line = { text: '时间到啦', voice: 'voice/due.m4a', face: 'smile' };
    const portrait = {
        figure: `${skin}figure.bin`,
        desktop: null,
        dressed: null,
        life: null,
        script: `${skin}script.json`,
    };
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, agent: { ...FIRST.agent!, portrait } }),
                parts: [{ delay: 1_500, body: frame({ cursor: 'e.2', happened: ['due'] }) }],
                open: true,
            },
            [`GET ${BASE}${skin}figure.bin`]: { body: 'FIG2' },
            [`GET ${BASE}${skin}script.json`]: { body: { looks: {}, lines: { due: [line] } } },
            [`GET ${BASE}${skin}voice/due.m4a`]: { body: 'sound' },
            [`POST ${API}/voice`]: { body: { wait: 0 }, delay: 3_000 },
        },
        DESKTOP,
    );
    await app.waitUntil(() => app.requests().some(({ url }) => url === `${API}/voice`));
    await app.wait(1_500);
    expect(app.shows('text:时间到啦')).toBe(true);
    expect(await app.fake('ears', 'woken')).toBe(1);
});

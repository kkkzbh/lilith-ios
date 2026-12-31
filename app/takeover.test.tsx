/** 接管 Bot 的浏览器：看画面，点击、拖动、滚动和打字都送过去。 */
import { type App, expect, type OpenOptions, test } from 'nsh/test';
import type { TakeoverInput } from '../src/host/view/takeover';
import { API, FIRST, frame, item, type Network, paired } from './testing';

const TABS = [
    { id: 't1', title: '登录', url: 'https://example.com/' },
    { id: 't2', title: '', url: 'https://example.com/help' },
];
/** 1×1 的 JPEG，页面大小另外写着。 */
const PIXEL =
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';
const SHOWN = `: ok\n\nevent: frame\ndata: ${JSON.stringify({ data: PIXEL, width: 800, height: 600 })}\n\n`;

/** 她请对方接管，送过去的都记进 `sent`。 */
async function asked(
    sent: TakeoverInput[],
    more: Network = {},
    platform: OpenOptions['platform'] = 'ios',
): Promise<App> {
    const card = item(3, {
        text: '',
        kind: 'card',
        card: {
            kind: 'ask',
            title: '过一下滑块',
            blocks: [{ kind: 'takeover', label: '打开接管窗口', ask: '3', act: 'ask/3/done' }],
            until: Date.now() + 600_000,
        },
    });
    const network: Network = {
        [`GET ${API}/stream*`]: {
            body: frame({ ...FIRST, items: [...FIRST.items!, card] }),
            open: true,
        },
        [`GET ${API}/takeover/pages?ask=3`]: { body: { pages: TABS } },
        [`GET ${API}/takeover/stream*`]: { body: SHOWN, open: true },
        [`POST ${API}/takeover/input`]: ({ body }) => {
            sent.push(...(JSON.parse(body!) as { inputs: TakeoverInput[] }).inputs);
            return { body: {} };
        },
        ...more,
    };
    const app = await paired(network, { platform });
    await app.press('text:打开接管窗口');
    return app;
}

test('画面上的点击和拖动换成页面里的位置，按先后送过去', async () => {
    const sent: TakeoverInput[] = [];
    const app = await asked(sent);
    await app.waitFor('id:takeover');
    const { width, height } = app.layout('id:takeover')!;
    expect(Math.abs(width / height - 800 / 600)).toBeLessThan(0.01);
    await app.drag('id:takeover', { x: 60, y: 0 });
    const isUp = (one?: TakeoverInput) => one?.type === 'mouse' && one.action === 'up';
    await app.waitUntil(() => isUp(sent.at(-1)));
    const [down, up] = [sent[0]!, sent.at(-1)!];
    if (down.type !== 'mouse' || up.type !== 'mouse') throw new Error('不是鼠标');
    expect(down.action).toBe('down');
    expect([Math.round(down.x / 10), Math.round(down.y / 10)]).toEqual([40, 30]);
    expect(Math.abs(up.x - down.x - (60 * 800) / width)).toBeLessThan(2);
});

test('滚轮和按键送到页面里，要输入法的字在框里打好再送', async () => {
    const sent: TakeoverInput[] = [];
    const app = await asked(sent, {}, 'linux');
    await app.waitFor('id:takeover');
    // 点一下画面，键盘就归它
    await app.drag('id:takeover', { x: 0, y: 0 });
    await app.waitUntil(() => sent.length >= 2);
    sent.length = 0;
    await app.wheel('id:takeover', { y: 50 });
    for (const key of ['a', 'enter', 'tab', 'left']) await app.keyboard.press(key);
    await app.type('label:要输入的文字', '验证码');
    await app.press('label:送过去');
    await app.waitUntil(() => sent.length === 6);
    expect(
        sent.map((one) => ('key' in one ? one.key : 'text' in one ? one.text : one.type)),
    ).toEqual(['wheel', 'a', 'Enter', 'Tab', 'ArrowLeft', '验证码']);
});

test('操作完了交给任务，回到对话；没交上去时说原因、不关窗口', async () => {
    let refused = true;
    const app = await asked([], {
        [`POST ${API}/act`]: () => {
            if (!refused) return { body: {} };
            refused = false;
            const error = { code: 'rejected', message: '这张卡片已经过期了' };
            return { status: 409, body: { error } };
        },
    });
    app.onDialog(({ buttons }) => buttons[0]!);
    await app.waitFor('id:takeover');
    await app.press('text:我操作完了');
    await app.waitUntil(() => app.dialogs().at(-1)?.title === '这张卡片已经过期了');
    expect(app.shows('id:takeover')).toBe(true);
    await app.press('text:我操作完了');
    await app.waitFor('text:打开接管窗口');
});

test('看不了时说原因，能换一个标签页看', async () => {
    const network: Network = {
        [`GET ${API}/takeover/stream*`]: ({ url }) =>
            url.endsWith('page=t1')
                ? { body: 'event: failed\ndata: "这个标签页已经不在了"\n\n' }
                : { body: SHOWN, open: true },
    };
    const app = await asked([], network, 'linux');
    await app.waitFor('text:这个标签页已经不在了');
    await app.press('text:登录');
    await app.chooseMenuItem('https://example.com/help');
    await app.waitFor('id:takeover');
});

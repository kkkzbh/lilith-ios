/** 她站到桌面上：站在哪、什么姿势，和对话窗口怎么分工。怎么算见 `src/figure/ground.test.ts`。 */
import { type App, expect, open, test } from 'nsh/test';
import { API, BASE, FIRST, frame, type Network, paired } from './testing';

const DESKTOP = { platform: 'linux', width: 900, height: 700 } as const;
const back = { id: 'back', x: 100, y: 500, width: 600, height: 300, full: false };

const at = (app: App, id: string) => app.texts(`id:${id}`)[0];

test('放在窗口的上沿就坐上去，窗口动了跟着走，关了就站起来', async () => {
    const app = await open('./standing-probe.tsx', DESKTOP);
    await app.press('text:画好了');
    await app.fake('desk', 'windows', [[back]]);
    await app.press('text:拎起来');
    await app.press('text:放在 300,505');
    expect([at(app, 'foot'), at(app, 'seat')]).toEqual(['300,500 600', '坐着']);

    await app.fake('desk', 'windows', [[{ ...back, x: 150, y: 460 }]]);
    await app.waitFor('text:350,460 600');
    await app.fake('desk', 'windows', [[]]);
    await app.waitFor('text:站着');
    expect(at(app, 'foot')).toBe('350,460 600');
});

test('坐着的窗口最大化了，先站到屏幕下边，还原了再坐回去', async () => {
    const app = await open('./standing-probe.tsx', DESKTOP);
    await app.press('text:画好了');
    await app.fake('desk', 'windows', [[back]]);
    await app.press('text:拎起来');
    await app.press('text:放在 300,505');
    await app.press('text:坐下');
    await app.press('text:换好了');
    expect([at(app, 'foot'), at(app, 'seat')]).toEqual(['300,500 600', '坐着']);
    await app.fake('desk', 'windows', [[{ ...back, x: 0, y: 0, width: 900, height: 700 }]]);
    await app.waitFor('text:300,1056 600');
    expect(at(app, 'seat')).toBe('站着');
    await app.fake('desk', 'windows', [[back]]);
    await app.waitFor('text:300,500 600');
    expect(at(app, 'seat')).toBe('坐着');
});

test('窗口顶着屏幕上边，坐不下，放上去就站在那里，头露在屏幕里', async () => {
    const app = await open('./standing-probe.tsx', DESKTOP);
    await app.press('text:画好了');
    await app.fake('desk', 'windows', [[{ ...back, y: 60 }]]);
    await app.press('text:拎起来');
    await app.press('text:放在 300,60');
    expect([at(app, 'foot'), at(app, 'seat')]).toEqual(['300,450 600', '站着']);
});

test('重新打开时还坐在那个窗口上，窗口挪过也跟得上；没了就站起来', async () => {
    const app = await open('./standing-probe.tsx', DESKTOP);
    await app.press('text:画好了');
    await app.fake('desk', 'windows', [[back]]);
    await app.press('text:拎起来');
    await app.press('text:放在 300,505');

    const again = await open('./standing-probe.tsx', { ...DESKTOP, storage: app.storage() });
    await again.press('text:画好了');
    expect(at(again, 'seat')).toBe('坐着');
    await again.fake('desk', 'windows', [[{ ...back, x: 150 }]]);
    await again.waitFor('text:350,500 600');
    expect(at(again, 'seat')).toBe('坐着');
    await again.fake('desk', 'windows', [[]]);
    await again.waitFor('text:站着');
});

test('存着的位置坏了，就当作没放过，站到屏幕的右下角', async () => {
    const app = await open('./standing-probe.tsx', DESKTOP);
    await app.press('text:画好了');
    const fresh = at(app, 'foot');
    for (const kept of ['{"out":tr', '{"out":true}']) {
        const storage = { ...app.storage(), figure: kept };
        const again = await open('./standing-probe.tsx', { ...DESKTOP, storage });
        await again.press('text:画好了');
        expect(at(again, 'foot')).toBe(fresh);
        expect(again.storage()['figure-broken']).toBe(kept);
    }
});

test('拎在手里时滚轮不改大小，窗口不会从手里跳开', async () => {
    const app = await open('./standing-probe.tsx', DESKTOP);
    await app.press('text:画好了');
    await app.press('text:拎起来');
    const before = at(app, 'foot');
    await app.press('text:变大');
    expect(at(app, 'foot')).toBe(before);
    await app.press('text:放在 300,505');
    // 变大了头要出屏幕的，往下挪一点
    await app.press('text:变大');
    expect(at(app, 'foot')).toBe('300,612 1080');
});

test('看不见了才躲到屏幕边上，回来时还在原来的地方', async () => {
    const app = await open('./standing-probe.tsx', DESKTOP);
    await app.press('text:画好了');
    await app.press('text:拎起来');
    await app.press('text:放在 300,505');
    await app.press('text:躲起来');
    expect([at(app, 'foot'), at(app, 'posture')]).toEqual(['300,505 600', 'peek']);
    await app.press('text:看不见了');
    expect(at(app, 'foot')).toBe('0,505 600');
    await app.press('text:坐沙发');
    await app.press('text:看不见了');
    expect(at(app, 'foot')).toBe('300,505 600');
});

test('躲着的时候不跟着原来那个窗口动，回来时才在它上面', async () => {
    const app = await open('./standing-probe.tsx', DESKTOP);
    await app.press('text:画好了');
    await app.fake('desk', 'windows', [[back]]);
    await app.press('text:拎起来');
    await app.press('text:放在 300,505');
    await app.press('text:躲起来');
    await app.press('text:看不见了');
    expect(at(app, 'foot')).toBe('0,500 600');
    await app.fake('desk', 'windows', [[{ ...back, x: -300, y: 620 }]]);
    await app.press('text:坐沙发');
    expect(at(app, 'foot')).toBe('0,500 600');
    await app.press('text:看不见了');
    // 那个窗口有一半在屏幕外面，她拉回来一点
    expect(at(app, 'foot')).toBe('30,620 600');
});

test('拖出屏幕的拉回来一点，下次打开还在那里、还是那么大', async () => {
    const app = await open('./standing-probe.tsx', DESKTOP);
    await app.press('text:画好了');
    await app.press('text:拎起来');
    await app.press('text:放在 -900,505');
    expect(at(app, 'foot')).toBe('30,505 600');
    // 比原大还大时，窗口一次放到最大
    await app.press('text:变大');
    expect(at(app, 'foot')).toBe('30,612 1080');

    const again = await open('./standing-probe.tsx', { ...DESKTOP, storage: app.storage() });
    await again.press('text:画好了');
    expect(at(again, 'foot')).toBe('30,612 1080');
});

const skin = '/api/app/v1/portrait/v1/app/';
const LIFE = { looks: {}, lines: {}, topics: [], trinkets: {} };
const portrait = {
    figure: `${skin}figure.bin`,
    desktop: `${skin}desktop.bin`,
    dressed: null,
    script: `${skin}script.json`,
    life: `${skin}life.json`,
};
const first = { ...FIRST, agent: { ...FIRST.agent!, portrait } };
const NETWORK: Network = {
    [`GET ${API}/stream*`]: { body: frame(first), open: true },
    [`GET ${API}/screen?at=home`]: { body: { title: '', sections: [] } },
    [`GET ${BASE}${skin}figure.bin`]: { body: 'FIG2' },
    [`GET ${BASE}${skin}desktop.bin`]: { body: 'FIG2' },
    [`GET ${BASE}${skin}script.json`]: { body: { looks: {}, lines: {} } },
    [`GET ${BASE}${skin}life.json`]: { body: LIFE },
};

/** 她已经站到桌面上的 App；`stream` 是 Bot 接着说的。 */
async function outside(stream?: Network[string]): Promise<App> {
    const app = await paired(
        { ...NETWORK, ...(stream && { [`GET ${API}/stream*`]: stream }) },
        stream === undefined ? DESKTOP : { ...DESKTOP, clock: {} },
    );
    await app.press('label:/打开任务和设置/');
    await app.waitFor('label:到桌面上');
    await app.press('label:到桌面上');
    await app.waitFor('text:叫她回来');
    expect(visible(app, 'figure')).toBe(true);
    return app;
}
/** 关掉再打开。 */
const again = (app: App) =>
    open('./App.tsx', { ...DESKTOP, storage: app.storage(), network: NETWORK });
const visible = (app: App, id: string) => app.window(id).state()?.visible ?? false;

test('只留着她时，Bot 换成了没有她的皮肤，对话窗口自己打开，她回来了也还开着', async () => {
    const [without, back] = [FIRST.agent, first.agent].map((agent, turn) => ({
        delay: 5_000,
        body: frame({ cursor: `e.${turn + 2}`, agent }),
    }));
    const app = await outside({ body: frame(first), parts: [without!, back!], open: true });
    await app.window('main').pressClose();
    expect(visible(app, 'main')).toBe(false);
    await app.clock!.fastForward(5_000);
    await app.waitUntil(() => visible(app, 'main'));
    expect([app.quit(), visible(app, 'figure')]).toEqual([false, false]);
    await app.clock!.fastForward(5_000);
    await app.waitUntil(() => visible(app, 'figure'));
    expect(visible(app, 'main')).toBe(true);
});

test('只留着她时，这台设备被断开了，对话窗口自己打开，等着重新连接', async () => {
    let asked = 0;
    const app = await outside(() =>
        asked++ === 0
            ? { body: frame(first), parts: [{ delay: 5_000, body: '' }] }
            : { status: 401, body: { error: { code: 'unpaired', message: '这台设备已经断开' } } },
    );
    await app.window('main').pressClose();
    await app.clock!.fastForward(9_000);
    await app.waitFor('text:连接 Lilith');
    expect([visible(app, 'main'), visible(app, 'figure')]).toEqual([true, false]);
});

test('她一直画不出来，就当作没有站出来', async () => {
    const app = await outside({ body: frame(first), open: true });
    await app.window('main').pressClose();
    await app.clock!.fastForward(11_000);
    await app.waitUntil(() => visible(app, 'main'));
    expect(visible(app, 'figure')).toBe(false);
});

test('她在桌面上时关掉对话窗口不算退出，再打开还是那么大、还是那样排', async () => {
    const app = await outside();
    const before = app.window('main').state()!.bounds.size;
    const back = app.layout('text:叫她回来')!;
    await app.window('main').pressClose();
    expect(app.quit()).toBe(false);
    await app.reopen();
    expect(app.window('main').state()?.bounds.size).toEqual(before);
    await app.waitFor('text:叫她回来');
    expect(app.layout('text:叫她回来')).toEqual(back);
});

test('叫她回来以后关掉 App，下次打开她还在窗口里；没叫回来的还在桌面上', async () => {
    const app = await outside();
    const second = await again(app);
    await second.waitUntil(() => visible(second, 'figure'));
    // 只有她出来，对话窗口要再点一次图标才打开
    expect(visible(second, 'main')).toBe(false);
    await second.reopen();
    await second.press('label:/打开任务和设置/');
    await second.waitFor('text:叫她回来');
    await second.press('text:叫她回来');
    await second.waitFor('label:到桌面上');
    const last = await again(second);
    await last.press('label:/打开任务和设置/');
    await last.waitFor('label:到桌面上');
    expect(visible(last, 'figure')).toBe(false);
});

test('她去了桌面，窗口里不给她留位子：侧栏里换成叫她回来，收起后顶上只写名字；回来又是头像', async () => {
    const app = await outside();
    await app.wait(1_000);
    expect(app.shows('role:button[小助手]')).toBe(false);
    expect(app.texts().join()).not.toContain('在桌面上');
    await app.press('label:收起');
    await app.wait(1_000);
    const strip = app.layout('label:/打开任务和设置/')!;
    expect(strip.height).toBe(44);
    expect(app.shows('text:小助手')).toBe(true);
    await app.press('label:/打开任务和设置/');
    await app.press('text:叫她回来');
    await app.wait(1_000);
    expect(app.shows('role:button[小助手]')).toBe(true);
    await app.press('label:收起');
    await app.wait(1_000);
    expect(app.layout('label:/打开任务和设置/')!.height).toBe(80);
});

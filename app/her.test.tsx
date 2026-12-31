/** 她站在桌面上时说话：什么出气泡，什么出声，什么时候只出字。什么时候开口的规则见 `src/figure/life.test.ts`。 */
import { type App, expect, open, test } from 'nsh/test';
import { asked, beside, first, opened, says, speech, standing, told } from './standing';
import { API, frame, item, taking } from './testing';

/** 录好的声音真的要从盘上读，假的时钟管不到它：等到她开口。 */
const heardFromDisk = (app: App) => app.waitUntil(() => told(app) !== '');

test('Bot 说了一句，她念出来，气泡里的字跟着出，念完再留一会儿', async () => {
    const app = await standing([says(9, '**论文**下好了')]);
    await app.window('main').pressClose();
    await app.clock!.runFor(6_000);
    expect(asked(app, '/speech')).toEqual([{ seq: 9, mood: 'calm' }]);
    expect(opened(app)).toEqual([speech]);
    expect(told(app)).toBe('论文下好了');

    await app.endAudio();
    await app.clock!.runFor(2_000);
    expect(asked(app, '/voice').at(-1)).toMatchObject({ ms: 0 });
    expect(told(app)).toBe('论文下好了');
    await app.clock!.runFor(5_000);
    expect(told(app)).toBe('');
});

test('也发到了 QQ 的不再说一遍；放不下的只说发来了什么', async () => {
    const picture = { id: 'f', name: 'a.png', mime: 'image/png', size: 9, url: '/f/a.png' };
    const app = await standing([
        says(9, '推到 QQ 了', { via: 'qq' }),
        says(10, '', {
            files: [{ ...picture, preview: { url: '/f/p.png', width: 9, height: 9 } }],
        }),
    ]);
    await app.window('main').pressClose();
    await app.clock!.runFor(7_000);
    expect(told(app)).toBe('发来一张图片，点击查看');
    expect(asked(app, '/speech')).toEqual([]);
});

test('刚在对话里打过字，回答就在那里看，她不出声', async () => {
    const app = await standing([says(9, '在的')], taking([]));
    await app.type('label:消息', '在吗');
    await app.press('label:发送');
    await app.clock!.runFor(6_000);
    expect(asked(app, '/speech')).toEqual([]);
});

test('在看视频时只出字，不出声', async () => {
    const app = await standing([says(9, '论文下好了')]);
    await app.window('main').pressClose();
    await app.fake('desk', 'doing', [
        { activity: 'video', music: false, watching: true, meeting: false },
    ]);
    await app.clock!.runFor(6_500);
    expect(told(app)).toBe('论文下好了');
    expect(opened(app)).toEqual([]);
});

test('碰她的头，她用录好的声音回一句', async () => {
    const app = await standing();
    await app.press('id:her', { position: { x: 60, y: 20 } });
    await heardFromDisk(app);
    expect(told(app)).toBe('别摸头');
    expect(opened(app)).toHaveLength(1);
    expect(asked(app, '/voice')[0]).toMatchObject({ ms: 3_900 });
});

test('有件事做完了，由站在桌面上的她说', async () => {
    const app = await standing([{ happened: ['done'] }]);
    await app.window('main').pressClose();
    await app.clock!.runFor(6_000);
    expect(told(app)).toBe('做好了哦');
    expect(app.texts('text:做好了哦')).toHaveLength(1);
});

test('声音一直没准备好就先出字，不干等', async () => {
    const app = await standing([says(9, '论文下好了')], {
        [`POST ${API}/speech`]: { body: { src: '/api/app/v1/sounds/t1' }, delay: 60_000 },
    });
    await app.window('main').pressClose();
    await app.clock!.runFor(15_000);
    expect(told(app)).toBe('');
    await app.clock!.runFor(12_000);
    expect(told(app)).toBe('论文下好了');
    expect(opened(app)).toEqual([]);
});

test('脚下的窗口换了，她的姿势跟着换', async () => {
    const app = await standing();
    expect(app.texts('id:pose')).toEqual(['stand']);
    await app.fake('desk', 'windows', [
        [{ id: 'back', x: 100, y: 500, width: 600, height: 300, full: false }],
    ]);
    await app.press('text:拎起来');
    await app.press('text:放到窗口上');
    await app.clock!.runFor(100);
    expect(app.texts('id:pose')).toEqual(['sit']);
    await app.fake('desk', 'windows', [[]]);
    await app.clock!.runFor(100);
    expect(app.texts('id:pose')).toEqual(['stand']);
});

test('只有几句话的卡片也念出来，不说发来一张卡片', async () => {
    const card = {
        kind: 'panel' as const,
        from: '异环',
        title: '签到',
        blocks: [{ kind: 'markdown' as const, text: '签到成功，**连续 3 天**' }],
    };
    const app = await standing([says(9, '', { kind: 'card', card })]);
    await app.window('main').pressClose();
    await app.clock!.runFor(6_500);
    expect(told(app)).toBe('签到成功，连续 3 天');
    expect(asked(app, '/speech')).toEqual([{ seq: 9, mood: 'calm' }]);
});

const DUE = [
    { happened: ['due' as const] },
    says(9, '「喝水」到点了', { side: 'middle', kind: 'reminder' }),
];
test('到点的提醒：说一声，写着是什么', async () => {
    const app = await standing(DUE);
    await app.window('main').pressClose();
    await app.clock!.runFor(6_500);
    await heardFromDisk(app);
    expect(told(app)).toBe('叮咚\n「喝水」到点了');
    expect(opened(app)).toHaveLength(1);
});

test('开会时到点了也马上写出来，只是不出声', async () => {
    const app = await standing(DUE);
    await app.window('main').pressClose();
    await app.fake('desk', 'doing', [
        { activity: null, music: false, watching: false, meeting: true },
    ]);
    await app.clock!.runFor(6_500);
    await heardFromDisk(app);
    expect(told(app)).toBe('叮咚\n「喝水」到点了');
    expect(opened(app)).toEqual([]);
});

test('开会时来的话她先收着，发一条通知；开完会她说，通知收走', async () => {
    const [shown, open]: [string[], Set<string>] = [[], new Set()];
    const app = await standing(
        [says(9, '论文下好了')],
        {},
        {
            nsh: {
                'Notifications.requestPermission': () => 'granted',
                'Notifications.show': ({ id, body }: { id: string; body: string }) => {
                    shown.push(body);
                    open.add(id);
                    return true;
                },
                'Notifications.close': (id: string) => void open.delete(id),
            },
        },
    );
    await app.window('main').pressClose();
    await app.setLifecycle('inactive');
    const doing = (meeting: boolean) =>
        app.fake('desk', 'doing', [{ activity: null, music: false, watching: false, meeting }]);
    await doing(true);
    await app.clock!.runFor(7_000);
    expect(told(app)).toBe('');
    expect(shown).toEqual(['论文下好了']);
    expect(open.size).toBe(1);

    await doing(false);
    await app.clock!.runFor(3_000);
    expect(told(app)).toBe('论文下好了');
    expect(open.size).toBe(0);
    expect(shown).toHaveLength(1);
});

test('断开期间错过的，连上以后只出字，也不从头一句句说', async () => {
    const missed = Array.from({ length: 7 }, (_, turn) => item(10 + turn));
    let turn = 0;
    const app = await standing([], {
        [`GET ${API}/stream*`]: () =>
            (turn += 1) === 1
                ? { body: frame(first), parts: [{ delay: 5_000, body: '' }] }
                : { body: frame({ ...first, items: [...first.items!, ...missed] }), open: true },
    });
    await app.window('main').pressClose();
    const said = new Set<string>();
    for (let half = 0; half < 60; half += 1) {
        await app.clock!.runFor(500);
        said.add(told(app));
    }
    // 对话没开着，才请对方去看；字是一个个出来的，只看写完的
    expect([...said].filter((text) => /^第 \d+ 句$|查看$/.test(text))).toEqual([
        '前面还有 2 句，点击查看',
        ...missed.slice(2).map(({ text }) => text),
    ]);
    expect(asked(app, '/speech')).toEqual([]);
});

test('还在等声音时关掉声音，马上只出字', async () => {
    const app = await standing([says(9, '论文下好了')], {
        [`POST ${API}/speech`]: { body: { src: '/api/app/v1/sounds/t1' }, delay: 10_000 },
    });
    await app.window('main').pressClose();
    await app.clock!.runFor(6_000);
    expect(told(app)).toBe('');
    await app.rightClick('id:her');
    await app.chooseMenuItem('静音');
    await app.clock!.runFor(1_000);
    expect(told(app)).toBe('论文下好了');
    await app.clock!.runFor(15_000);
    expect(opened(app)).toEqual([]);
});

test('断开期间到点的提醒，连上以后补一句', async () => {
    const due = item(9, { side: 'middle', kind: 'reminder', text: '「喝水」到点了' });
    let turn = 0;
    const app = await standing([], {
        [`GET ${API}/stream*`]: () =>
            (turn += 1) === 1
                ? { body: frame(first), parts: [{ delay: 5_000, body: '' }] }
                : { body: frame({ ...first, items: [...first.items!, due] }), open: true },
    });
    await app.window('main').pressClose();
    await app.clock!.runFor(8_000);
    expect(told(app)).toBe('「喝水」到点了');
    expect(opened(app)).toEqual([]);
});

test('刚轮到她出声就回去了，机会马上让出来', async () => {
    const app = await standing([], {
        [`POST ${API}/voice`]: { body: { wait: 0 }, delay: 500 },
    });
    await app.press('id:her', { position: { x: 60, y: 20 } });
    await app.clock!.runFor(200);
    await app.press('text:叫她回来');
    await app.clock!.runFor(2_000);
    expect(opened(app)).toEqual([]);
    expect(asked(app, '/voice')).toMatchObject([{ ms: 3_900 }, { ms: 0 }]);
});

test('接连碰了她很多下，接着说的话照样送得到', async () => {
    const app = await standing([], taking([]));
    await app.window('main').pressClose();
    for (let times = 0; times < 25; times += 1) {
        await app.press('id:her', { position: { x: 60, y: 20 } });
        await app.clock!.runFor(1_000);
    }
    await app.hover('id:her');
    await app.type('label:对小助手说', '哈哈');
    await app.submit('label:对小助手说');
    await app.clock!.runFor(500);
    const [{ said }] = asked(app, '/messages') as [{ said: string[] }];
    // 接口一次最多收 20 句
    expect(said.length).toBeGreaterThan(10);
    expect(said.length).toBeLessThanOrEqual(20);
});

test('对话被设置盖住时，她说的话照样出气泡，点一下回到对话', async () => {
    const app = await standing([says(9, '论文下好了')]);
    await app.window('main').pressClose();
    await beside(app);
    await app.rightClick('id:her');
    await app.chooseMenuItem('任务和设置');
    await app.clock!.runFor(6_000);
    expect(told(app)).toBe('论文下好了');
    await app.press('id:told');
    await app.clock!.runFor(1_000);
    expect(told(app)).toBe('');
    expect(app.shows('label:消息')).toBe(true);
});

test('拖到她身上的没都带上，她说为什么', async () => {
    const app = await standing();
    await app.window('main').pressClose();
    await app.dropFiles('id:her', [new URL('./src', import.meta.url).href]);
    await app.clock!.runFor(1_000);
    expect(told(app)).toContain('文件夹');
});

test('坐着沙发回到窗口里，再出来时站着', async () => {
    const app = await standing();
    await app.rightClick('id:her');
    await app.chooseMenuItem('换个姿势 > 坐沙发');
    await app.clock!.runFor(100);
    expect(app.texts('id:pose')).toEqual(['sofa']);
    await app.press('text:叫她回来');
    await app.press('label:到桌面上');
    await app.clock!.runFor(1_000);
    expect(app.texts('id:pose')).toEqual(['stand']);
});

test('在桌面上戴的帽子和眼镜，回到窗口里还戴着，重新打开也是', async () => {
    const app = await standing();
    const stills = () =>
        app
            .requests()
            .filter(({ url }) => url.includes('/dressed/'))
            .map(({ url }) => decodeURIComponent(url.split('/').at(-1)!));
    for (const item of ['打扮 > 贝雷帽', '打扮 > 墨镜']) {
        await app.rightClick('id:her');
        await app.chooseMenuItem(item);
    }
    // 会动的她还没画好时先看到的那张，趁她还在桌面上就下载好
    await app.waitUntil(() => stills().length === 2);
    expect(stills()).toEqual(['贝雷帽.png', '墨镜+贝雷帽.png']);
    await app.press('text:叫她回来');
    await app.waitUntil(() => app.texts('id:worn')[0] === '贝雷帽,墨镜');

    const again = await open('./her-probe.tsx', {
        platform: 'linux',
        storage: app.storage(),
        network: { [`GET ${API}/stream*`]: { body: frame(first), open: true } },
    });
    await again.press('label:/打开任务和设置/');
    await again.waitUntil(() => again.texts('id:worn')[0] === '贝雷帽,墨镜');
});

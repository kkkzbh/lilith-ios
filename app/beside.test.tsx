/** 在她旁边展开的对话，和她身上的小输入框：开在哪里、什么时候收、键盘还给谁。 */
import { type App, expect, test } from 'nsh/test';
import { asked, beside, first, says, standing, told, visible } from './standing';
import { API, frame, receiving, taking } from './testing';

const given = (app: App) => app.fake('desk', 'given') as Promise<number>;
const page = 'label:消息';
const whisper = 'label:对小助手说';

/** 桌面上只剩她，鼠标移到她身上，点小输入框上的按钮展开对话。 */
async function unfold(app: App): Promise<App> {
    await app.window('main').pressClose();
    await app.hover('id:her');
    await app.press('label:展开对话');
    await app.waitFor(page);
    await app.clock!.runFor(1_000);
    return app;
}

test('对话只开在一处：打开自己的窗口，她旁边的就收起', async () => {
    const app = await unfold(await standing());
    expect([visible(app, 'main'), visible(app, 'beside')]).toEqual([false, true]);
    await app.reopen();
    await app.clock!.runFor(1_000);
    expect([visible(app, 'main'), visible(app, 'beside')]).toEqual([true, false]);
});

test('转到同一块屏幕上的别的窗口就收起，不去抢回键盘', async () => {
    const app = await unfold(await standing());
    await beside(app);
    await app.fake('desk', 'turned', [{ times: 1, x: 200, y: 200 }]);
    await app.clock!.runFor(1_000);
    expect(visible(app, 'beside')).toBe(false);
});

test('拎着她走时对话藏起来，放下又展开', async () => {
    const app = await unfold(await standing());
    await beside(app);
    await app.press('text:拎起来');
    await app.clock!.runFor(500);
    expect(visible(app, 'beside')).toBe(false);
    // 对话藏起来了，系统把键盘给了别的窗口
    await app.fake('desk', 'turned', [{ times: 1, x: 200, y: 200 }]);
    await app.press('text:放到窗口上');
    await app.clock!.runFor(1_000);
    expect(visible(app, 'beside')).toBe(true);
});

test('写了没发的，展开和收起都接着写', async () => {
    const app = await standing();
    await app.window('main').pressClose();
    await app.hover('id:her');
    await app.type(whisper, '明天');
    await app.press('label:展开对话');
    await app.waitFor(page);
    expect(app.value(page)).toBe('明天');
});

test('从小输入框说一句：发出去，键盘还回去，她念出回答', async () => {
    const sent: string[] = [];
    const app = await standing([says(9, '好呀')], taking(sent));
    await app.window('main').pressClose();
    await app.hover('id:her');
    await app.type(whisper, '一起玩吗');
    const before = await given(app);
    await app.submit(whisper);
    await app.clock!.runFor(500);
    expect(sent).toEqual(['一起玩吗']);
    expect(await given(app)).toBe(before + 1);
    await app.clock!.runFor(6_000);
    expect(asked(app, '/speech')).toEqual([{ seq: 9, mood: 'calm' }]);
});

test('在小输入框里按 Esc：框收起来，键盘还回去；再指到她身上，写了的还在', async () => {
    const app = await standing();
    await app.window('main').pressClose();
    await app.hover('id:her');
    await app.type(whisper, '明天');
    await app.hover(whisper);
    const before = await given(app);
    await app.keyboard.press('escape');
    await app.clock!.runFor(500);
    expect(await given(app)).toBe(before + 1);
    expect(await app.count(whisper)).toBe(0);
    await app.hover('id:her');
    expect(app.value(whisper)).toBe('明天');
});

test('在小输入框里写得太长，也变成文本文件发出去', async () => {
    const [uploaded, sent]: string[][] = [[], []];
    const app = await standing([], { ...receiving(uploaded), ...taking(sent) });
    await app.window('main').pressClose();
    await app.hover('id:her');
    await app.type(whisper, '长'.repeat(8_001));
    await app.submit(whisper);
    await app.clock!.runFor(2_000);
    expect([uploaded.length, sent]).toEqual([1, ['']]);
});

test('全屏的程序上，展开不拿键盘，没人用就过一会儿收起', async () => {
    const app = await standing();
    await beside(app, true);
    await unfold(app);
    expect(app.window('beside').state()?.focused).toBe(false);
    await app.hover('id:her');
    await app.clock!.runFor(8_000);
    expect(visible(app, 'beside')).toBe(true);
    await app.clock!.runFor(4_000);
    expect(visible(app, 'beside')).toBe(false);
});

test('在对话窗口里打过字，之后在全屏的程序上展开，照样不拿键盘', async () => {
    const app = await standing();
    await app.type(page, '明天');
    await beside(app, true);
    await unfold(app);
    expect(app.window('beside').state()?.focused).toBe(false);
});

test('全屏的程序上打开设置，也要点了输入框才拿键盘', async () => {
    const app = await standing();
    await app.window('main').pressClose();
    await beside(app, true);
    await app.rightClick('id:her');
    await app.chooseMenuItem('任务和设置');
    await app.clock!.runFor(1_000);
    expect(visible(app, 'beside')).toBe(true);
    await app.press('text:喝水');
    expect(app.window('beside').state()?.focused).toBe(false);
});

test('打着字点了气泡展开对话，收起以后不去抢键盘', async () => {
    const app = await standing([says(9, '好呀')]);
    await app.window('main').pressClose();
    await app.clock!.runFor(6_000);
    await app.hover('id:her');
    await app.type(whisper, '明天');
    await app.press('id:told');
    await app.waitFor(page);
    await app.clock!.runFor(1_000);
    await beside(app);
    await app.fake('desk', 'turned', [{ times: 1, x: 200, y: 200 }]);
    await app.clock!.runFor(1_000);
    expect(visible(app, 'beside')).toBe(false);
    expect(app.window('figure').state()?.focused).toBe(false);
});

test('点了气泡去对话里看，那一句就算看过了', async () => {
    const app = await standing([says(9, '好呀')]);
    await app.window('main').pressClose();
    await app.clock!.runFor(6_000);
    await app.endAudio();
    await app.hover('id:told');
    await app.press('id:told');
    await app.waitFor(page);
    await app.clock!.runFor(15_000);
    await beside(app);
    await app.fake('desk', 'turned', [{ times: 1, x: 200, y: 200 }]);
    await app.clock!.runFor(1_000);
    expect(visible(app, 'beside')).toBe(false);
    expect(told(app)).toBe('');
});

test('断线时不当作还在等她回答，浮着的对话照样收起', async () => {
    let turn = 0;
    const thinking = { ...first, now: { doing: '在想', thinking: true, tasks: [] } };
    const app = await standing([], {
        [`GET ${API}/stream*`]: () =>
            (turn += 1) === 1
                ? { body: frame(thinking), parts: [{ delay: 8_000, body: '' }] }
                : { error: '网络断了' },
    });
    await beside(app, true);
    await unfold(app);
    await app.hover('id:her');
    await app.clock!.runFor(4_000);
    expect(visible(app, 'beside')).toBe(true);
    await app.clock!.runFor(20_000);
    expect(visible(app, 'beside')).toBe(false);
});

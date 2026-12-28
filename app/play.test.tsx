/** 她站在桌面上和对方一起玩游戏：看到的交给 Bot，它想说的由她趁空当说出来。取舍的规则见 `src/play/`。 */
import type { App } from 'nsh/test';
import { expect, test } from 'nsh/test';
import type { AppWatched } from '../src/host/app/contract';
import { asked, opened, says, speech, standing, told } from './standing';
import { API, type Network, taking } from './testing';

const GAME = { name: '狼人岛', pid: 7, screen: 3 };
/** 看到的一段。 */
const seen = (index: number, reason = 'line') => ({
    type: 'segment',
    index,
    start: index * 10,
    end: index * 10 + 10,
    reason,
    picture: { mime: 'image/jpeg', base64: 'AAAA', views: 1 },
    before: null,
    texts: [`第 ${index} 句台词`],
});
const LINE = '他手里那把钥匙哪来的？';
const OFFER = { mood: 'suspicious', offer: { id: 'o1', text: LINE }, problem: null };
const WATCHING: Network = {
    [`POST ${API}/watch/looks`]: { body: OFFER },
    [`POST ${API}/watch/said`]: { body: {} },
    [`POST ${API}/watch/marks`]: { body: {} },
    [`POST ${API}/watch/end`]: { body: {} },
};
/** 她站在桌面上，对方打开了游戏。 */
async function playing(...[then, more]: Parameters<typeof standing>): Promise<App> {
    const app = await standing(then, { ...WATCHING, ...more });
    await app.window('main').pressClose();
    await app.fake('desk', 'game', [GAME]);
    await app.clock!.runFor(1_000);
    return app;
}
const tell = (app: App, ...events: object[]) =>
    Promise.all(events.map((event) => app.fake('senses', 'tell', [event])));
const orders = (app: App) => app.fake('senses', 'asked', []) as Promise<readonly string[]>;
/** 等她把正在说的话说完、气泡收起来。 */
const quiet = (app: App) => app.clock!.runFor(12_000);

test('认出游戏就一起玩：看到的交给 Bot，想说的先念好，趁空当说出来，说的时候压低游戏的声音', async () => {
    const app = await playing();
    expect(told(app)).toBe('一起玩《狼人岛》');
    await quiet(app);
    await tell(app, seen(1));
    await app.clock!.runFor(500);
    const [look, ...more] = asked(app, '/watch/looks') as AppWatched[];
    expect(more).toEqual([]);
    expect({ ...look, play: '' }).toEqual({
        subject: { kind: 'game', name: '狼人岛' },
        play: '',
        ...{ start: 10, end: 20, reason: 'line', before: null },
        picture: { mime: 'image/jpeg', base64: 'AAAA', views: 1 },
        texts: ['第 1 句台词'],
    });
    expect(asked(app, '/speech')).toEqual([{ offer: 'o1', mood: 'suspicious' }]);
    // 游戏里还在说话
    expect(told(app)).toBe('');
    expect(asked(app, '/watch/said')).toEqual([]);

    await tell(app, { type: 'opening', open: true });
    await app.clock!.runFor(1_500);
    expect(told(app)).toBe(LINE);
    expect(opened(app)).toEqual([speech]);
    expect(asked(app, '/speech')).toHaveLength(1);
    expect(asked(app, '/watch/said')).toEqual([{ offer: 'o1' }]);
    expect((await orders(app)).at(-1)).toBe('duck');
    await app.endAudio();
    await app.clock!.runFor(100);
    expect((await orders(app)).at(-1)).toBe('unduck');
});

test('插的话能说好还是烦；菜单里能说刚才该说话', async () => {
    const app = await playing();
    await quiet(app);
    await tell(app, { type: 'opening', open: true }, seen(1));
    await app.clock!.runFor(300);
    await app.hover('id:told');
    expect(told(app)).not.toBe(LINE);
    await app.press('label:烦');
    // 接着往外出字，选了的还在
    await app.clock!.runFor(1_500);
    expect(asked(app, '/watch/marks')).toEqual([{ offer: 'o1', mark: 'bad' }]);
    expect(app.accessibility('label:烦')).toMatchObject({ selected: true });

    await app.rightClick('id:her');
    await app.chooseMenuItem('刚才该说话');
    expect(asked(app, '/watch/marks').at(-1)).toEqual({ offer: null, mark: 'missed' });
});

test('玩着的时候对她说话：想插的话作废，点开输入框那时的画面一起交，她出声回', async () => {
    const app = await playing([], taking([]));
    await quiet(app);
    await tell(app, seen(1));
    await app.clock!.runFor(500);
    await app.hover('id:her');
    await app.touch([
        { id: 1, actions: [{ type: 'down', target: 'label:对小助手说' }, { type: 'up' }] },
    ]);
    await app.type('label:对小助手说', '那把钥匙是哪的');
    await app.submit('label:对小助手说');
    await tell(app, { type: 'opening', open: true });
    await app.clock!.runFor(1_000);
    expect(told(app)).toBe('');
    expect(await orders(app)).toContain('keep');
});

test('Bot 要看一眼时马上交一段；关掉游戏就告诉它，她接着过日子', async () => {
    const app = await playing([{ picture: true }]);
    await app.clock!.runFor(6_000);
    expect(await orders(app)).toContain('ask');
    await app.fake('desk', 'game', [null]);
    await app.clock!.runFor(100);
    const [ended] = asked(app, '/watch/end') as { play: string }[];
    expect(ended!.play).not.toBe('');
});

test('看着看着断了，过一会儿接着看；一直断就说为什么，不再试', async () => {
    const app = await playing();
    await quiet(app);
    const ends = () => asked(app, '/watch/end').length;
    await app.fake('senses', 'fail', ['看游戏的程序自己停了']);
    await app.clock!.runFor(1_000);
    expect(ends()).toBe(1);
    await app.clock!.runFor(2_000);
    // 没有再说一遍一起玩，看到的照样交给 Bot
    expect(told(app)).toBe('');
    await tell(app, seen(1));
    await app.clock!.runFor(1_000);
    expect(asked(app, '/watch/looks')).toHaveLength(1);

    await quiet(app);
    for (let time = 2; time <= 3; time += 1) {
        await app.fake('senses', 'fail', ['看游戏的程序自己停了']);
        await app.clock!.runFor(4_000);
        expect(ends()).toBe(time);
    }
    expect(told(app)).toBe('看不到游戏了：看游戏的程序自己停了');
});

test('她看着游戏说的，对话里也有，不再念一遍', async () => {
    const app = await standing([says(9, LINE, { spoken: true })]);
    await app.window('main').pressClose();
    await app.clock!.runFor(6_500);
    expect(told(app)).toBe('');
    expect(asked(app, '/speech')).toEqual([]);
});

import { describe, expect, test } from 'nsh/test';
import type { AppMoment, AppTold, AppTopic } from '../../../src/host/app/contract';
import { type Around, type Days, Life } from './life';
import { Mouth, type Spoken } from './mouth';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const OCCASIONS = [
    'idle head face body lift drop greet missed weekend hour dream wake disturb late called goodnight',
    'coding coding_late music long moved bedtime stayed_up poked teased was_down gone_week done due startled',
].flatMap((names) => names.split(' '));

const POSTURES = ['stand', 'pajamas', 'sit', 'sofa', 'lie', 'sleep', 'peek'];

const TOPICS: AppTopic[] = [
    {
        text: '我现在的心情',
        effect: 'mood',
        topics: [{ text: '好累啊', effect: 'down', replies: [{ text: '辛苦了' }] }],
    },
    { text: '不说话也没关系', effect: 'quiet', replies: [{ text: '嗯' }] },
    { text: '我希望你消失', effect: 'hide', replies: [{ text: '好吧' }] },
];

/**
 * 一段可以快进的日子。每句话的文字就是它的场合，说出来立刻算说完。
 *
 * @param start - 从什么时候开始。
 * @param days - 以前记下的日子。
 */
function appearing(start: string, days: Days = {}) {
    let now = new Date(start).getTime();
    const said: string[] = [];
    const spoken: Spoken[] = [];
    const postures: string[] = [];
    const moments: AppMoment[] = [];
    const exchanges: string[][] = [];
    let discreet = false;
    let around: Around = { away: false, activity: null, music: false, meeting: false };
    const mouth: Mouth = new Mouth(
        (speech) => {
            spoken.push(speech);
            said.push(speech.text ?? '');
        },
        () => now,
    );
    const lines: Record<string, AppTold[]> = Object.fromEntries(
        OCCASIONS.map((name) => [name, [{ text: name, voice: `${name}.ogg` }]]),
    );
    const life = new Life({
        mouth,
        can: (posture) => POSTURES.includes(posture),
        told: () => ({ looks: { done: { act: 'nod', face: 'smile' } }, lines, topics: TOPICS }),
        pose: (posture) => postures.push(posture),
        act: () => undefined,
        onDiscreet: (on) => (discreet = on),
        onExchange: (...exchange) => exchanges.push(exchange),
        onMoment: (moment) => moments.push(moment),
        days,
        saveDays: () => undefined,
        now: () => now,
        random: () => 0,
    });
    const finish = () => {
        for (let last = spoken.at(-1); mouth.busy && last; last = spoken.at(-1)) {
            mouth.spoken(last.id);
            life.onSpoken();
        }
    };
    return {
        life,
        mouth,
        said,
        spoken,
        postures,
        moments,
        exchanges,
        days,
        finish,
        lines,
        discreet: () => discreet,
        /** 过了这么久，期间照常每隔一会儿看一次。 */
        pass(duration: number) {
            for (const until = now + duration; now < until; ) {
                now = Math.min(until, now + 15_000);
                life.tick();
                finish();
            }
        },
        see(change: Partial<Around>) {
            around = { ...around, ...change };
            life.onAround(around);
        },
    };
}

/** 已经站出来一阵，打过招呼的。 */
function living(start: string) {
    const she = appearing(start);
    she.life.begin(0);
    she.finish();
    for (const list of [she.said, she.spoken, she.postures]) list.length = 0;
    return she;
}

describe('她平时怎么过', () => {
    test('夜里换上睡衣，没人理就去睡', () => {
        const { life, pass, postures } = appearing('2026-12-23T22:57');
        life.begin(0);

        pass(5 * MINUTE);
        expect(postures).toContain('pajamas');
        pass(30 * MINUTE);

        expect(postures.at(-1)).toBe('sleep');
    });

    test('白天到沙发上歇一会儿，再起来', () => {
        const { pass, postures } = living('2026-12-23T14:00');

        pass(32 * MINUTE);

        expect(postures.slice(0, 2)).toEqual(['sofa', 'stand']);
    });

    test('睡着时碰她会嘟囔，碰第三下就醒', () => {
        const { life, said, postures, finish } = living('2026-12-23T14:00');
        life.ask('sleep');
        finish();
        said.length = 0;

        for (const _ of [1, 2, 3]) {
            life.touch('head');
            finish();
        }

        expect(said).toEqual(['disturb', 'disturb', 'wake']);
        expect(postures.at(-1)).toBe('stand');
    });

    test('放在窗口上就坐下，窗口没了就站起来', () => {
        const { life, postures, said, finish } = living('2026-12-23T14:00');
        life.touch('lift');
        finish();
        life.setPerched(true);
        expect(postures).toEqual([]);

        life.touch('drop');
        life.setPerched(false);

        expect(postures).toEqual(['sit', 'stand']);
        expect(said).toEqual(['lift', 'moved']);
    });

    test('没人理时话越来越少', () => {
        const { said, pass } = living('2026-12-23T14:05');

        pass(50 * MINUTE);

        expect(said.filter((line) => line === 'idle')).toHaveLength(3);
    });

    test('对方做一件事做了一会儿，才提一句', () => {
        const { said, pass, see } = living('2026-12-23T14:05');
        see({ activity: 'coding' });

        pass(MINUTE);
        expect(said).toEqual([]);
        pass(4 * MINUTE);

        expect(said).toEqual(['coding']);
    });

    test('对方不在时把话攒着，回来先打招呼再说', () => {
        const { life, mouth, said, pass, see, finish, postures } = appearing('2026-12-23T14:05');
        life.begin(0);
        finish();
        see({ away: true });
        pass(30 * MINUTE);
        said.length = 0;
        life.rouse();
        mouth.tell({ from: 'bot', text: '论文下好了' });
        expect(said).toEqual([]);
        expect(postures.at(-1)).toBe('sleep');

        see({ away: false });
        finish();

        expect(said).toEqual(['greet', '论文下好了']);
        expect(postures.at(-1)).toBe('stand');
    });

    test('开会时不主动说，刚问的照样答', () => {
        const { life, mouth, said, pass, see, finish, discreet } = appearing('2026-12-23T14:05');
        life.begin(0);
        finish();
        said.length = 0;
        see({ meeting: true });
        mouth.tell({ from: 'bot', text: '提醒' });
        expect(said).toEqual([]);
        expect(discreet()).toBe(true);

        life.talk();
        finish();
        expect(said).toEqual(['提醒']);
        expect(discreet()).toBe(false);
        pass(3 * MINUTE);
        expect(discreet()).toBe(true);
        mouth.tell({ from: 'bot', text: '又一条' });

        expect(said).toEqual(['提醒']);
    });

    test('开会时不出声', () => {
        const { life, spoken, see } = living('2026-12-23T14:05');
        see({ meeting: true });

        life.touch('head');

        expect(spoken).toMatchObject([{ text: 'head', silent: true }]);
    });

    test('让她安静，就安静一个小时', () => {
        const { life, said, pass, finish } = living('2026-12-23T14:05');
        life.topic([1]);
        finish();

        pass(55 * MINUTE);

        expect(said).toEqual(['嗯']);
    });

    test('让她消失，应一声才躲，碰一下就回来', () => {
        const { life, said, postures, finish } = living('2026-12-23T14:05');
        life.topic([2]);
        expect(postures).toEqual([]);
        finish();
        expect(postures).toEqual(['peek']);

        life.touch('body');

        expect(postures).toEqual(['peek', 'stand']);
        expect(said).toEqual(['好吧', 'called']);
    });

    test('点了心情就告诉 Bot，第二天还惦记着', () => {
        const { life, moments, exchanges, days, said } = living('2026-12-23T14:05');
        life.topic([0, 0]);

        expect(exchanges).toEqual([['好累啊', '辛苦了']]);
        expect(moments).toEqual([{ kind: 'mood', feeling: '好累啊' }]);
        expect(said).toEqual(['辛苦了']);
        const tomorrow = appearing('2026-12-24T13:00', days);
        tomorrow.life.begin(20 * HOUR);
        expect(tomorrow.said).toEqual(['was_down']);
    });

    test('隔了多久，打不一样的招呼', () => {
        const { life, said } = appearing('2026-12-23T14:05');

        life.begin(8 * 24 * HOUR);

        expect(said).toEqual(['gone_week']);
    });

    test('早上第一次见，让 Bot 也有机会说一句，只一次', () => {
        const days: Days = {};
        const { life, moments } = appearing('2026-12-23T08:30', days);
        life.begin(9 * HOUR);
        appearing('2026-12-23T10:00', days).life.begin(HOUR);

        expect(moments).toHaveLength(1);
    });

    test('选了哪个回答，就接着说那一句', () => {
        const { life, lines, said, exchanges, spoken } = living('2026-12-23T14:05');
        lines.head = [
            { text: '梦到你了', choices: [{ text: '我不信', replies: [{ text: '好啦好啦' }] }] },
        ];
        life.touch('head');

        life.answer(spoken.at(-1)!.id, 0);

        expect(said).toEqual(['梦到你了', '好啦好啦']);
        expect(exchanges).toEqual([['我不信', '好啦好啦']]);
    });

    test('一起玩游戏时不主动找话，也不去歇着', () => {
        const { life, said, pass, see, postures } = living('2026-12-23T14:05');
        life.setPlaying(true);
        see({ activity: 'coding' });
        see({ away: true });

        pass(2 * HOUR);

        expect(said).toEqual([]);
        expect(postures).toEqual([]);
    });

    test('游戏里突然一声巨响会吓她一跳，刚叫过就不再叫', () => {
        const { life, said, pass } = living('2026-12-01T15:00');
        life.setPlaying(true);

        life.startle();
        life.startle();
        pass(4 * MINUTE);
        life.startle();

        expect(said).toEqual(['startled', 'startled']);
    });

    test('还没画出来时，要说的先留着', () => {
        const { life, mouth, spoken, finish } = appearing('2026-12-01T15:00');
        mouth.tell({ from: 'notice', text: '现在连不上，连上了就发过去' });
        expect(spoken).toEqual([]);

        life.begin(0);
        finish();

        expect(spoken.map(({ text }) => text)).toContain('现在连不上，连上了就发过去');
    });

    test('每次站出来都先说好是什么姿势', () => {
        const { life, postures } = appearing('2026-12-23T14:05');
        life.begin(0);
        expect(postures).toEqual(['stand']);
    });

    test('换皮肤时一时画不出来：话攒着，回来还躲在那里，不再打招呼', () => {
        const { life, mouth, said, postures, finish } = living('2026-12-23T14:05');
        life.ask('peek');
        life.vanish();
        mouth.tell({ from: 'bot', text: '论文下好了' });
        expect(life.happen('done')).toBe(false);
        expect(said).toEqual([]);

        life.begin(HOUR);
        finish();

        expect(said).toEqual(['论文下好了']);
        expect(postures).toEqual(['peek']);
    });

    test('到点的提醒不等开完会，一句话里说清是什么', () => {
        const { life, spoken, see } = living('2026-12-23T14:05');
        see({ meeting: true });
        life.remind('「喝水」到点了');
        expect(spoken).toMatchObject([
            { from: 'bot', text: 'due\n「喝水」到点了', voice: 'due.ogg' },
        ]);
    });

    test('台词没写样子时，用这个场合的', () => {
        const { life, lines, spoken } = living('2026-12-23T14:05');
        life.happen('done');
        lines.done = [{ text: '好了', act: 'jump' }];
        life.happen('done');
        expect(spoken.map(({ act, face }) => [act, face])).toEqual([
            ['nod', 'smile'],
            ['jump', undefined],
        ]);
    });

    test('有件事刚做完，睡着了也醒过来说；没有合适的话就算了', () => {
        const { life, said, postures, finish } = living('2026-12-23T14:05');
        life.ask('sleep');
        finish();
        said.length = 0;

        expect(life.happen('done')).toBe(true);
        expect(said).toEqual(['done']);
        expect(postures.at(-1)).toBe('stand');
        expect(life.happen('failed')).toBe(false);
    });

    test('让她坐沙发，拎起来就不坐了，放下也还站着', () => {
        const { life, postures } = living('2026-12-23T14:05');
        life.ask('sofa');
        life.touch('lift');
        life.touch('drop');
        expect(postures).toEqual(['sofa', 'stand']);
    });

    test('不会的姿势不做', () => {
        const { life, postures } = living('2026-12-23T14:05');
        life.ask('handstand');
        expect(postures).toEqual([]);
    });
});

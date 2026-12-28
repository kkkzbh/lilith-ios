import { describe, expect, test } from 'nsh/test';
import { fits, hideout, keepSeen, nextTo, ride, settle, stepDown } from './ground';

const SCREENS = [
    { x: 0, y: 0, width: 1920, height: 1080 },
    { x: 1920, y: 200, width: 1280, height: 800 },
];
const BODY = { x: -60, y: -450, width: 130, height: 450 };
const back = { id: 'back', x: 100, y: 500, width: 800, height: 500 };
const front = { id: 'front', x: 600, y: 300, width: 600, height: 400 };

describe('站到窗口上', () => {
    test('放下时脚边正好是窗口的上沿，就站上去', () => {
        expect(settle({ x: 300, y: 520 }, [back])).toEqual({
            foot: { x: 300, y: 500 },
            seat: back,
        });
        expect(settle({ x: 300, y: 530 }, [back]).seat).toBe(null);
    });

    test('窗口的角上站不住', () => {
        expect(settle({ x: 110, y: 500 }, [back]).seat).toBe(null);
        expect(settle({ x: 890, y: 500 }, [back]).seat).toBe(null);
    });

    test('上沿被别的窗口盖住的地方不能站，盖在上面的那个可以', () => {
        expect(settle({ x: 700, y: 500 }, [back, front]).seat).toBe(null);
        expect(settle({ x: 700, y: 500 }, [front, back]).seat).toBe(back);
        expect(settle({ x: 700, y: 310 }, [back, front]).seat).toBe(front);
    });
});

describe('窗口动了', () => {
    const standing = settle({ x: 300, y: 500 }, [back]);

    test('跟着窗口走', () => {
        const moved = { ...back, x: 250, y: 420 };
        expect(ride(standing, [moved])).toEqual({ foot: { x: 450, y: 420 }, seat: moved });
    });

    test('窗口拉窄了，往里挪一点，不会掉下来', () => {
        const narrow = { ...back, width: 150 };
        expect(ride(standing, [narrow])).toEqual({ foot: { x: 220, y: 500 }, seat: narrow });
        const wider = { ...back, x: 50, width: 850 };
        expect(ride(standing, [wider]).foot).toEqual({ x: 300, y: 500 });
    });

    test('窗口关了或者被盖住，留在原处', () => {
        const alone = { foot: { x: 300, y: 500 }, seat: null };
        expect(ride(standing, [])).toEqual(alone);
        expect(ride(standing, [back, { ...front, x: 200 }])).toEqual(alone);
    });

    test('没站在窗口上时不管', () => {
        const alone = { foot: { x: 300, y: 500 }, seat: null };
        expect(ride(alone, [back])).toEqual(alone);
    });
});

describe('不会找不回来', () => {
    test('拖出屏幕的拉回来一点', () => {
        expect(keepSeen({ x: -200, y: 1000 }, BODY, SCREENS)).toEqual({ x: 30, y: 1000 });
        expect(keepSeen({ x: 800, y: 3000 }, BODY, SCREENS)).toEqual({ x: 800, y: 1430 });
    });

    test('露得够多的不动，在两块屏幕中间也一样', () => {
        for (const foot of [
            { x: 960, y: 1080 },
            { x: 1920, y: 900 },
        ]) {
            expect(keepSeen(foot, BODY, SCREENS)).toEqual(foot);
        }
    });

    test('头到了屏幕上边外面的往下挪，露出整个头', () => {
        expect(keepSeen({ x: 800, y: 300 }, BODY, SCREENS)).toEqual({ x: 800, y: 450 });
        // 右边那块矮一截，头还在左边那块里的不动
        expect(keepSeen({ x: 2100, y: 600 }, BODY, SCREENS)).toEqual({ x: 2100, y: 650 });
        expect(keepSeen({ x: 1800, y: 600 }, BODY, SCREENS)).toEqual({ x: 1800, y: 600 });
    });

    test('没有屏幕时留在原处', () => {
        expect(keepSeen({ x: 5, y: 6 }, BODY, [])).toEqual({ x: 5, y: 6 });
    });
});

test('窗口的上沿离屏幕上边够她坐着才坐得下，不够就站到那块屏幕的下边', () => {
    expect(fits({ x: 300, y: 300 }, 300, SCREENS)).toBe(true);
    expect(fits({ x: 300, y: 299 }, 300, SCREENS)).toBe(false);
    expect(fits({ x: 2000, y: 450 }, 300, SCREENS)).toBe(false);
    expect(fits({ x: 300, y: 0 }, 300, [])).toBe(true);
    expect(stepDown({ x: 300, y: 0 }, 24, SCREENS)).toEqual({ x: 300, y: 1056 });
    expect(stepDown({ x: 2000, y: 210 }, 24, SCREENS)).toEqual({ x: 2000, y: 976 });
});

test('躲到最左边的屏幕边上，整个身子都在屏幕的高度里', () => {
    expect(hideout(900, 450, SCREENS)).toEqual({ x: 0, y: 900 });
    expect(hideout(200, 450, SCREENS)).toEqual({ x: 0, y: 450 });
});

describe('挨着她放', () => {
    const screen = SCREENS[0]!;
    const around = { x: -130, y: -450, width: 280, height: 460 };
    const page = { width: 440, height: 640 };
    const at = (x: number, last: 'left' | 'right' = 'left', y = 1000) =>
        nextTo({ x, y }, around, page, screen, last);

    test('平时在左边，边上垫在她身后一点，下边和她的脚齐平', () => {
        expect(at(1200)).toEqual({ side: 'left', x: 1200 - 130 + 24 - 440, y: 360 });
    });
    test('左边放不下就换到右边，两边都放得下时不换', () => {
        expect(at(300)).toEqual({ side: 'right', x: 300 + 150 - 24, y: 360 });
        expect(at(900, 'right').side).toBe('right');
    });
    test('不出屏幕', () => {
        expect(at(1200, 'left', 300).y).toBe(0);
        expect(at(1200, 'left', 1200).y).toBe(440);
    });
});

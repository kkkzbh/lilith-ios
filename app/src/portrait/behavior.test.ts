import { describe, expect, test } from 'nsh/test';
import { gazeAt, LineBag, Manners, RubGesture } from './behavior';

const at = (time: string) => new Date(`2026-12-23T${time}:00`);

describe('picking what the portrait says', () => {
    test('goes through every line before repeating one', () => {
        const bag = new LineBag();
        const lines = [{ text: 'a' }, { text: 'b' }, { text: 'c' }];
        const round = () => lines.map(() => bag.pick(lines, at('12:00'))!.text).sort();
        expect([round(), round()]).toEqual([
            ['a', 'b', 'c'],
            ['a', 'b', 'c'],
        ]);
    });

    for (const [time, expected] of [
        ['07:30', 'morning'],
        ['23:30', 'night'],
        ['00:30', 'night'],
        ['12:00', undefined],
    ] as const) {
        test(`only says at ${time} what belongs to that hour`, () => {
            const lines = [
                { text: 'morning', hours: ['06:00', '09:00'] },
                { text: 'night', hours: ['22:00', '01:00'] },
            ] as const;
            expect(new LineBag().pick(lines, at(time))?.text).toBe(expected);
        });
    }
});

describe('deciding whether the portrait speaks', () => {
    const SECOND = 1_000;
    const MINUTE = 60 * SECOND;

    test('stays quiet when nobody is there, except for a reminder that is due', () => {
        const manners = new Manners();
        expect(manners.allow('take', 0, false)).toBe(false);
        expect(manners.allow('done', 0, false)).toBe(false);
        expect(manners.allow('due', 0, false)).toBe(true);
    });

    test('takes a breath between remarks but lets results and touches cut in', () => {
        const manners = new Manners();
        expect(manners.allow('take', 0, true)).toBe(true);
        expect(manners.allow('agreed', 2 * SECOND, true)).toBe(false);
        expect(manners.allow('done', 3 * SECOND, true)).toBe(true);
        expect(manners.allow('touch', 4 * SECOND, true)).toBe(true);
        expect(manners.allow('agreed', 20 * SECOND, true)).toBe(true);
    });

    test('does not repeat itself when many tasks start or finish together', () => {
        const manners = new Manners();
        const allowed = (occasion: 'take' | 'done', ...times: number[]) =>
            times.map((time) => manners.allow(occasion, time, true));
        expect(allowed('take', 0, 20 * SECOND, 4 * MINUTE)).toEqual([true, false, true]);
        expect(allowed('done', 5 * MINUTE, 5 * MINUTE + SECOND, 6 * MINUTE)).toEqual([
            true,
            false,
            true,
        ]);
    });
});

describe('where the portrait looks', () => {
    const eyes = { x: 500, y: 100 };

    test('turns toward the point, further away means further round, never past the limit', () => {
        const [near] = gazeAt(eyes, { x: 560, y: 100 });
        const [far] = gazeAt(eyes, { x: 900, y: 100 });
        const [, down] = gazeAt(eyes, { x: 500, y: 9000 });
        expect(near).toBeGreaterThan(0);
        expect(far).toBeGreaterThan(near);
        expect(far).toBeLessThanOrEqual(1);
        expect(down).toBeCloseTo(-1);
    });

    test('looks straight ahead when the point is on its face', () => {
        expect(gazeAt(eyes, eyes)).toEqual([0, 0]);
    });
});

describe('noticing a head rub', () => {
    const rubs = (...path: number[]) => {
        const gesture = new RubGesture();
        return path.filter((x) => gesture.move(x)).length;
    };

    test('takes back and forth strokes', () => {
        expect(rubs(0.2, 0.4, 0.6, 0.4, 0.2, 0.4, 0.6)).toBe(1);
    });

    for (const [how, path] of [
        ['passing over', [0, 0.2, 0.4, 0.6, 0.8, 1]],
        ['a trembling hand', [0.5, 0.52, 0.5, 0.52, 0.5, 0.52, 0.5, 0.52]],
    ] as const) {
        test(`ignores ${how}`, () => {
            expect(rubs(...path)).toBe(0);
        });
    }
});

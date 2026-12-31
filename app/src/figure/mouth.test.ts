import { describe, expect, test } from 'nsh/test';
import { Mouth, type Spoken } from './mouth';

function speaking() {
    let now = 0;
    const shown: Spoken[] = [];
    const mouth = new Mouth(
        (speech) => shown.push(speech),
        () => now,
    );
    return {
        mouth,
        texts: () => shown.map(({ text }) => text),
        done: () => mouth.spoken(shown.at(-1)!.id),
        pass: (ms: number) => (now += ms),
    };
}

describe('开口的唯一关口', () => {
    test('真话一句接一句', () => {
        const { mouth, texts, done } = speaking();
        mouth.tell({ from: 'bot', text: '一' });
        mouth.tell({ from: 'bot', text: '二' });
        expect(texts()).toEqual(['一']);
        expect(mouth.following).toBe(true);

        done();

        expect(texts()).toEqual(['一', '二']);
        expect(mouth.following).toBe(false);
    });

    test('随口话给真话让路，反过来不行', () => {
        const { mouth, texts } = speaking();
        expect(mouth.quip({ text: '闲聊', next: { text: '接着闲聊' } })).toBe(true);
        mouth.tell({ from: 'bot', text: '正事' });

        expect(mouth.quip({ text: '又闲聊' })).toBe(false);
        expect(texts()).toEqual(['闲聊', '正事']);
    });

    test('随口话有下一句就接着说', () => {
        const { mouth, texts, done } = speaking();
        mouth.quip({ text: '莉莉丝要生气咯', next: { text: '骗你的啦' } });
        expect(mouth.following).toBe(true);

        done();
        expect(mouth.following).toBe(false);
        done();

        expect(texts()).toEqual(['莉莉丝要生气咯', '骗你的啦']);
        expect(mouth.busy).toBe(false);
    });

    test('等不得的不攒着', () => {
        const { mouth, texts } = speaking();
        mouth.hold(true);
        mouth.tell({ from: 'bot', text: '论文下好了' });
        mouth.tell({ from: 'bot', text: '到点了', urgent: true });
        expect(texts()).toEqual(['到点了']);
    });

    test('攒得太多时先说还有几句', () => {
        const { mouth, texts, done } = speaking();
        mouth.hold(true);
        for (const text of '一二三四五六七') mouth.tell({ from: 'bot', text });
        expect(texts()).toEqual([]);

        expect(mouth.hold(false)).toBe(true);
        for (let left = 5; left > 0; left -= 1) done();

        expect(texts()).toEqual(['前面还有 2 句，点击查看', ...'三四五六七']);
    });

    test('一直没说完也不会卡住', () => {
        const { mouth, pass } = speaking();
        mouth.tell({ from: 'bot', text: '在吗' });

        pass(60_000);

        expect(mouth.busy).toBe(false);
    });
});

import { describe, expect, test } from 'nsh/test';
import type { AppRemark, AppWatched } from '../../../src/host/app/contract';
import { type PlayOptions, startPlay } from './play';

/** 让已经能做的都做完。 */
const settle = async () => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};

/** 一场游戏：`feel` 是感官说的事，`answer` 是 Bot 对第几段的回答，`changes` 是和平常不一样的地方。 */
function playing(changes: Partial<PlayOptions> = {}) {
    const happened: string[] = [];
    const lines: (string | null)[] = [];
    let wake = () => {};
    const looks: { seen: AppWatched; answer: (reply: Partial<AppRemark> | Error) => void }[] = [];
    const play = startPlay({
        eyes: {
            next: async () => {
                while (lines.length === 0) await new Promise<void>((resolve) => (wake = resolve));
                return lines.shift()!;
            },
            ask: (order) => happened.push(order),
        },
        id: 'play-1',
        game: '狼人岛',
        look: (seen) =>
            new Promise((resolve, reject) => {
                const nothing = { mood: null, offer: null, problem: null };
                looks.push({
                    seen,
                    answer: (reply) =>
                        reply instanceof Error ? reject(reply) : resolve({ ...nothing, ...reply }),
                });
            }),
        end: async () => happened.push('告诉 Bot 不玩了'),
        free: () => true,
        onMood: (mood) => happened.push(mood),
        prepare: async () => {},
        onSay: ({ text }) => happened.push(`说 ${text}`),
        onBurst: () => happened.push('吓一跳'),
        onProblem: (problem) => happened.push(problem),
        ...changes,
    });
    let index = 0;
    return {
        play,
        happened,
        looks,
        feel: async (...events: object[]) => {
            lines.push(...events.map((event) => JSON.stringify(event)));
            wake();
            await settle();
        },
        over: async () => {
            lines.push(null);
            wake();
            await play.done;
        },
        segment: (words: string) => ({
            type: 'segment',
            index: (index += 1),
            start: index * 10,
            end: index * 10 + 10,
            reason: 'line',
            picture: { mime: 'image/jpeg', base64: 'AAAA', views: 2 },
            before: null,
            texts: [words],
        }),
    };
}
const line = (text: string) => ({ offer: { id: text, text } });
const OPEN = { type: 'opening', open: true };

describe('一起玩一次', () => {
    test('看到的交给 Bot，它想说的趁空当说出来', async () => {
        const { feel, over, segment, looks, happened } = playing();
        await feel(OPEN, segment('我什么都不知道。'));
        looks[0]!.answer({ mood: 'suspicious', ...line('他在说谎') });
        await settle();
        await over();
        expect(looks[0]!.seen).toEqual({
            subject: { kind: 'game', name: '狼人岛' },
            play: 'play-1',
            start: 10,
            end: 20,
            reason: 'line',
            texts: ['我什么都不知道。'],
            picture: { mime: 'image/jpeg', base64: 'AAAA', views: 2 },
            before: null,
        });
        expect(happened).toEqual(['suspicious', '说 他在说谎', '告诉 Bot 不玩了']);
    });

    for (const change of ['画面整个换了', '对方先开了口'] as const) {
        test(`${change}，之前想好的就不说了`, async () => {
            const { play, feel, over, segment, looks, happened } = playing();
            await feel(OPEN, segment('一'));
            if (change === '对方先开了口') play.spoke();
            else await feel({ type: 'scene' });
            await feel(segment('二'));
            looks[0]!.answer({ mood: 'happy', ...line('过时的话') });
            looks[1]!.answer({ mood: 'sad' });
            await settle();
            await over();
            expect(happened).toEqual(['happy', 'sad', '告诉 Bot 不玩了']);
        });
    }

    test('后看的先想完了，前面的不要了', async () => {
        const { feel, over, segment, looks, happened } = playing();
        await feel(OPEN, segment('一'), segment('二'));
        looks[1]!.answer({ mood: 'sad' });
        await settle();
        looks[0]!.answer({ mood: 'happy', ...line('过时的话') });
        await settle();
        await over();
        expect(happened).toEqual(['sad', '告诉 Bot 不玩了']);
    });

    test('又想到一句时，还在等空当的那句就不说了', async () => {
        const { feel, over, segment, looks, happened } = playing({
            prepare: ({ text }) => (text === '新的' ? new Promise(() => {}) : Promise.resolve()),
        });
        await feel(segment('一'), segment('二'));
        looks[0]!.answer(line('旧的'));
        await settle();
        looks[1]!.answer(line('新的'));
        await settle();
        await feel(OPEN);
        expect(happened).toEqual([]);
        void over();
    });

    test('这台设备刚被断开，没有 Bot 可说，也照样收尾', async () => {
        const { over, happened } = playing({
            end: () => {
                throw new TypeError('没有连着 Bot');
            },
        });
        await over();
        expect(happened).toEqual([]);
    });

    test('点开输入框时的画面，只跟着在那里打的话一起交', async () => {
        const { play, over, happened } = playing();
        play.setTyping(true);
        play.setTyping(false);
        play.show();
        play.setTyping(true);
        play.spoke();
        play.setTyping(false);
        play.show();
        play.show();
        expect(happened).toEqual(['keep', 'ask', 'keep', 'ask since', 'ask']);
        await over();
    });

    test('一直送不到 Bot 时说一次', async () => {
        const { feel, over, segment, looks, happened } = playing();
        for (let count = 0; count < 4; count += 1) {
            await feel(segment(`${count}`));
            looks[count]!.answer(new Error('连不上'));
            await settle();
        }
        await over();
        expect(happened).toEqual(['看到的一直送不到 Bot', '告诉 Bot 不玩了']);
    });
});

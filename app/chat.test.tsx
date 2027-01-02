/** 对话里的事：长的内容排得下，没送到的留得住也撤得掉，附件、图片和文件拿得到。 */
import { type App, expect, open, test } from 'nsh/test';
import type { AppFeature, AppFile, AppNow } from '../src/host/app/contract';
import {
    API,
    BASE,
    choosing,
    COMMANDS,
    FEATURES,
    fileOf,
    FIRST,
    frame,
    item,
    paired,
    receiving,
    taking,
    type Network,
} from './testing';

const stream = (items: Parameters<typeof item>[1][], now = FIRST.now): Network => ({
    [`GET ${API}/stream*`]: {
        body: frame({
            ...FIRST,
            now,
            items: [...FIRST.items!, ...items.map((over, index) => item(3 + index, over))],
        }),
        open: true,
    },
});

/** 关掉再打开，存着的都还在。 */
const reopen = (app: App, network: Network, platform: 'linux' | 'ios' = 'linux') =>
    open('./App.tsx', {
        platform,
        storage: app.storage(),
        network: { [`GET ${API}/stream*`]: { body: frame(FIRST), open: true }, ...network },
    });

const shelf = (app: App, place: 'outbox' | 'downloads') =>
    app.fake('disk', place) as Promise<string[]>;

/** 电脑上选一个文件。 */
async function choose(app: App, name: string, content: string | number): Promise<void> {
    choosing(await fileOf(app, name, content));
    await app.press('label:添加图片或文件');
}

for (const [platform, widths] of [
    ['linux', [1400, 480]],
    ['ios', [440]],
] as const) {
    test(`${platform} 上一长串字符自动折行，代码横着滚，气泡再窄也不超出它那一栏`, async () => {
        const long = 'x'.repeat(400);
        const app = await paired(
            stream([
                { side: 'mine', text: `我的${long}` },
                { side: 'mine', text: `/查 ${long}`, command: true },
                { text: `她的${long}` },
                { text: `**看** https://example.com/${long}` },
                { text: `\`\`\`sh\necho ${long}\n\`\`\`` },
            ]),
            { platform, width: widths[0], height: 4000 },
        );
        const inside = async (width: number) => {
            await app.setViewport(width, 4000);
            const column = Math.min(728, width - 32);
            const left = (width - column) / 2;
            const box = (text: string) => app.layout(`text:/^${text}/`)!;
            for (const text of ['我的', '\\/查', '她的', '看']) {
                const { x, width: wide } = box(text);
                expect([text, x > left, x + wide < left + column]).toEqual([text, true, true]);
            }
            // 自己的靠右，窄的窗口里多占一点；她的留出右边一截，有代码时少留一点
            const mine = width < 768 ? 0.92 : 0.85;
            expect(box('我的').width).toBeLessThan(Math.min(600, column * mine));
            expect(box('她的').width).toBeLessThan(column * 0.8);
            const code = app.layout('id:code')!;
            expect(code.width).toBeLessThan(column * 0.9);
            expect(box('echo').width).toBeGreaterThan(code.width);
        };
        for (const width of widths) await inside(width);
    });
}

const WIDE = { platform: 'linux', width: 1280, height: 900 } as const;
const TOOLS = 'id:tools';

test('电脑上鼠标指着哪条，哪条旁边有一小条；能复制整条，右键不弹菜单', async () => {
    const said = '**先**买票\n\n```sh\nnpm test\n```';
    const items = [{ text: said }, { side: 'mine' as const, text: '我说的' }];
    const app = await paired(stream(items), WIDE);
    await app.waitFor('text:我说的');
    expect(app.shows(TOOLS)).toBe(false);
    await app.rightClick('text:我说的');
    expect(app.shows('role:menuitem')).toBe(false);

    await app.hover('text:先买票');
    await app.waitFor(TOOLS);
    expect(app.count(TOOLS)).toBe(1);
    // 从消息挪到按钮上还在
    await app.hover('label:复制');
    await app.press('label:复制');
    expect(app.clipboard()).toBe(said);
    expect(app.shows('label:已复制')).toBe(true);
    await app.waitFor('label:复制');
});

test('那一小条她的在右边，自己的总在左边，底下的时间不超出气泡的底边', async () => {
    const long = '自己说的很长的一句话'.repeat(20);
    const app = await paired(
        stream([
            { side: 'mine', text: '我说的' },
            { side: 'mine', text: long },
        ]),
        WIDE,
    );
    await app.waitFor('text:我说的');
    const at = async (text: string) => {
        await app.hover('text:早');
        await app.hover(text);
        await app.waitFor(TOOLS);
        const [tools, words] = [app.layout(TOOLS)!, app.layout(text)!];
        return { tools, words };
    };
    const hers = await at('text:在呢');
    expect(hers.tools.x).toBeGreaterThan(hers.words.x + hers.words.width);
    const mine = await at('text:我说的');
    expect(mine.tools.x + mine.tools.width).toBeLessThan(mine.words.x);
    // 外面放不下时往气泡里挪一点，不出窗口
    await app.setViewport(420, 900);
    const narrow = await at('text:/^自己说的/');
    expect(narrow.tools.x).toBeGreaterThan(0);
    expect(narrow.tools.x).toBeLessThan(narrow.words.x);
});

test('贴表情在原地展开，点一个贴上，再点撤掉；没贴成改回来', async () => {
    const asked: unknown[] = [];
    const answers = [200, 200, 200, 500];
    const mine = { side: 'mine' as const, name: '主人' };
    let now: string[] = [];
    const app = await paired(
        {
            [`POST ${API}/reactions`]: (request) => {
                const { emoji, on } = JSON.parse(request.body!) as { emoji: string; on: boolean };
                asked.push([emoji, on]);
                const status = answers.shift()!;
                if (status !== 200) {
                    return { status, body: { error: { code: 'internal', message: '存不下' } } };
                }
                now = on ? [...now, emoji] : now.filter((one) => one !== emoji);
                return {
                    status,
                    body: {
                        item: {
                            ...FIRST.items![0]!,
                            reactions: now.map((one) => ({ emoji: one, by: [mine] })),
                        },
                    },
                };
            },
        },
        WIDE,
    );
    await app.waitFor('text:在呢');
    expect(app.shows('id:reactions')).toBe(false);
    const before = app.layout('text:早')!.y;
    await app.hover('text:在呢');
    await app.press('label:贴表情');
    await app.press('label:贴上 ❤️');
    await app.waitFor('id:reactions');
    // 气泡下面单独一行，不压着它
    expect(app.layout('id:reactions')!.y).toBeGreaterThan(app.layout('text:在呢')!.y + 20);
    expect(app.layout('text:早')!.y).toBe(before);

    // 后面的图标再贴一个，盖在原地，不推开别的
    await app.press('label:再贴一个表情');
    expect(app.shows('label:撤掉 ❤️ >> nth=1')).toBe(true);
    await app.press('label:贴上 🎉');
    await app.waitFor('text:🎉');
    await app.press('label:撤掉 ❤️');
    await app.waitFor('text:❤️', { state: 'gone' });

    await app.press('label:撤掉 🎉');
    await app.waitFor('text:表情没有撤掉：存不下');
    expect(app.shows('label:撤掉 🎉')).toBe(true);
    expect(asked).toEqual([
        ['❤️', true],
        ['🎉', true],
        ['❤️', false],
        ['🎉', false],
    ]);

    // 鼠标走了就收起
    await app.hover('text:在呢');
    await app.press('label:贴表情');
    await app.hover('text:早');
    await app.hover('text:在呢');
    await app.waitFor('label:贴表情');
    await app.hover('label:消息');
    await app.waitFor(TOOLS, { state: 'gone' });
});

test('两个人贴的同一种合成一个，写着 2，指着看得出是谁；只增减自己的', async () => {
    const hers = { side: 'theirs' as const, name: '小助手' };
    const mine = { side: 'mine' as const, name: '主人' };
    const asked: unknown[] = [];
    const reactions = [
        { emoji: '👍', by: [hers] },
        { emoji: '[吃瓜]', by: [hers] },
    ];
    const app = await paired(
        {
            ...stream([{ text: '贴着的', reactions }]),
            [`POST ${API}/reactions`]: (request) => {
                const { on } = JSON.parse(request.body!) as { on: boolean };
                asked.push(on);
                const by = on ? [hers, mine] : [hers];
                const now = [{ emoji: '👍', by }, reactions[1]!];
                return { body: { item: item(3, { text: '贴着的', reactions: now }) } };
            },
        },
        WIDE,
    );
    await app.waitFor('text:吃瓜');
    expect(app.shows('text:2')).toBe(false);
    await app.press('label:跟着贴 👍');
    await app.waitFor('text:2');
    await app.hover('label:撤掉 👍');
    await app.waitFor('text:小助手、我');
    await app.press('label:撤掉 👍');
    await app.waitFor('text:2', { state: 'gone' });
    expect(app.shows('label:跟着贴 👍')).toBe(true);
    expect(asked).toEqual([true, false]);
});

test('回复一条：输入框里写着回复哪一条，能取消，发出去带着它', async () => {
    const sent: string[] = [];
    const network: Network = {
        [`POST ${API}/messages`]: (request) => {
            sent.push(request.body!);
            const { id, text, quoted } = JSON.parse(request.body!) as {
                id: string;
                text: string;
                quoted?: number;
            };
            const more = quoted
                ? { quoted: { seq: quoted, side: 'theirs' as const, text: '在呢' } }
                : {};
            return {
                status: 202,
                body: { item: item(10 + sent.length, { id, text, side: 'mine', ...more }) },
            };
        },
    };
    const app = await paired(network, WIDE);
    await app.waitFor('text:在呢');
    const reply = async () => {
        await app.hover('text:在呢');
        await app.press('label:回复');
        await app.waitFor('id:quoting');
    };
    await reply();
    await app.press('label:取消回复');
    expect(app.shows('id:quoting')).toBe(false);
    await reply();
    await app.type('label:消息', '那走吧');
    await app.press('label:发送');
    await app.waitFor('text:那走吧');
    expect(app.shows('id:quoting')).toBe(false);
    expect(JSON.parse(sent[0]!)).toMatchObject({ text: '那走吧', quoted: FIRST.items![0]!.seq });
    expect(app.shows('label:回复小助手：在呢')).toBe(true);
    await app.type('label:消息', '再说一句');
    await app.press('label:发送');
    await app.waitFor('text:再说一句');
    expect('quoted' in (JSON.parse(sent[1]!) as object)).toBe(false);
});

test('点气泡里回复的那一条，翻到很早的原话', async () => {
    const lines = Array.from({ length: 60 }, (_, index) => ({ text: `第 ${index} 句` }));
    const quoted = { seq: 3, side: 'theirs' as const, text: '第 0 句' };
    const last = [{ side: 'mine' as const, text: '说的是它', quoted }, { text: '在呢' }];
    const app = await paired(stream([...lines, ...last]), WIDE);
    await app.waitFor('text:说的是它');
    // 气泡里引的那一行也写着这几个字
    expect(app.count('text:第 0 句')).toBe(1);
    await app.press('label:回复小助手：第 0 句');
    await app.waitUntil(() => app.shows('text:第 1 句'));
    expect(app.shows('text:第 0 句')).toBe(true);
});

test('代码块写着是什么语言，点一下整段复制', async () => {
    const app = await paired(stream([{ text: '这样写：\n```ts\nconst a = 1;\nlet b;\n```' }]), {
        platform: 'linux',
    });
    await app.waitFor('text:ts');
    await app.press('text:复制');
    expect(app.clipboard()).toBe('const a = 1;\nlet b;');
    expect(app.shows('text:已复制')).toBe(true);
    await app.waitFor('text:复制');
});

test('断着网发的附件，关掉再打开接着送，送到以后不留那一份', async () => {
    let online = false;
    const [uploaded, sent]: string[][] = [[], []];
    const files = receiving(uploaded)[`POST ${API}/files`] as Function;
    const network: Network = {
        ...taking(sent),
        [`POST ${API}/files`]: (request) => (online ? files(request) : { error: 'offline' }),
    };
    const app = await paired(network, { platform: 'linux' });
    await choose(app, '作业.txt', '第一题');
    await app.waitFor('text:作业.txt');
    await app.type('label:消息', '交作业');
    await app.press('label:发送');
    await app.waitFor('text:尚未送达：文件上传失败');
    expect(await shelf(app, 'outbox')).toHaveLength(1);

    online = true;
    const again = await reopen(app, network);
    await again.waitUntil(() => sent.length === 1);
    expect([uploaded, sent]).toEqual([['作业.txt：第一题'], ['交作业']]);
    await again.waitFor('text:交作业');
    await again.wait(50);
    expect(await shelf(again, 'outbox')).toEqual([]);
});

test('存不下的附件不带上，说清楚', async () => {
    const app = await paired({}, { platform: 'linux' });
    await app.fake('disk', 'fill', [true]);
    await choose(app, '作业.txt', '第一题');
    await app.waitFor('text:选择失败：作业.txt 存不下来：磁盘满了');
    expect(app.shows('label:拿掉')).toBe(false);
    await app.fake('disk', 'fill', [false]);
});

test('几十上百 MB 的文件分几次传，断了从断的地方接着；Bot 不收的那么大就先说', async () => {
    const [sent, parts]: string[][] = [[], []];
    const size = 70 * 1024 * 1024;
    let held = 0;
    const app = await paired(
        {
            ...taking(sent),
            [`GET ${API}/pieces/*`]: () => ({ body: { held } }),
            [`POST ${API}/pieces/*`]: ({ url }) => {
                const asked = new URL(url).searchParams;
                parts.push(`${asked.get('at')}/${asked.get('size')}`);
                if (parts.length === 2) return { error: 'offline' };
                held = Math.min(size, held + 64 * 1024 * 1024);
                if (held < size) return { body: { held } };
                const file = { id: 'f1', name: '大.bin', mime: 'application/octet-stream', size };
                return { body: { file: { ...file, url: '/api/app/v1/files/f1' } } };
            },
        },
        { platform: 'linux' },
    );
    await choose(app, '更大.bin', 512 * 1024 * 1024 + 1);
    await app.waitFor('text:选择失败：更大.bin 太大了，最多 512 MB');
    expect(await shelf(app, 'outbox')).toEqual([]);
    await choose(app, '大.bin', size);
    await app.waitFor('text:大.bin');
    await app.press('label:发送');
    await app.waitFor('text:/^尚未送达/');
    await app.waitUntil(() => sent.length === 1);
    expect(parts).toEqual([`0/${size}`, `67108864/${size}`, `67108864/${size}`]);
});

test('Bot 前面的代理嫌文件太大，马上停下说清楚', async () => {
    const app = await paired(
        { [`POST ${API}/files`]: { status: 413, body: '<html>413</html>' } },
        { platform: 'linux' },
    );
    await choose(app, '作业.txt', '第一题');
    await app.waitFor('text:作业.txt');
    await app.press('label:发送');
    await app.waitFor('text:发送失败：文件过大，被服务器前的代理拒绝');
});

test('文件传到一半能不发了，后面的接着发', async () => {
    const sent: string[] = [];
    const { [`POST ${API}/files`]: file } = receiving([]);
    const slow: Network = {
        [`POST ${API}/files`]: (request) => ({
            ...(file as (one: typeof request) => object)(request),
            delay: 60_000,
        }),
    };
    const app = await paired({ ...taking(sent), ...slow }, { platform: 'linux', clock: {} });
    await choose(app, '大.bin', '很大');
    await app.waitFor('text:大.bin');
    await app.press('label:发送');
    await app.waitFor('text:发送中');
    await app.type('label:消息', '算了');
    await app.press('label:发送');
    await app.press('text:不发了');
    await app.waitUntil(() => sent.length === 1);
    expect(sent).toEqual(['算了']);
    expect(app.shows('text:大.bin')).toBe(false);
    expect(await shelf(app, 'outbox')).toEqual([]);
});

test('拿掉的、不发了的，都不留那一份', async () => {
    const app = await paired(
        { [`POST ${API}/files`]: { error: 'offline' } },
        { platform: 'linux' },
    );
    await choose(app, '作业.txt', '第一题');
    await app.press('label:拿掉');
    expect(await shelf(app, 'outbox')).toEqual([]);
    await choose(app, '作业.txt', '第一题');
    await app.waitFor('text:作业.txt');
    await app.press('label:发送');
    await app.press('text:不发了');
    expect(app.shows('text:作业.txt')).toBe(false);
    expect(await shelf(app, 'outbox')).toEqual([]);
});

test('Bot 办不成的一条不挡住后面的，试过几次停下，能重发', async () => {
    const sent: string[] = [];
    let broken = true;
    const network = taking(sent);
    const accept = network[`POST ${API}/messages`] as Function;
    const app = await paired(
        {
            [`POST ${API}/messages`]: (request) =>
                broken && request.body!.includes('坏的')
                    ? { status: 500, body: { error: { code: 'internal', message: '存储出错' } } }
                    : accept(request),
        },
        { platform: 'linux', clock: {} },
    );
    await app.type('label:消息', '坏的');
    await app.keyboard.press('enter');
    await app.waitFor('text:尚未送达：存储出错');
    await app.type('label:消息', '好的');
    await app.keyboard.press('enter');
    await app.waitUntil(() => sent.length === 1);
    expect(sent).toEqual(['好的']);

    await app.clock!.runFor(50_000);
    await app.waitFor('text:发送失败：存储出错');
    broken = false;
    await app.press('text:重发');
    await app.waitUntil(() => sent.length === 2);
    expect(app.shows('text:/发送失败|尚未送达/')).toBe(false);
});

test('连不上时写明原因，撤得掉；又连上了马上接着送', async () => {
    let online = true;
    const sent: string[] = [];
    const network = taking(sent);
    const accept = network[`POST ${API}/messages`] as Function;
    const app = await paired(
        {
            [`GET ${API}/stream*`]: () =>
                online
                    ? { body: frame(FIRST), parts: [{ delay: 100, body: '' }] }
                    : { error: 'offline' },
            [`POST ${API}/messages`]: (request) =>
                online ? accept(request) : { error: 'offline' },
        },
        { platform: 'linux', clock: {} },
    );
    online = false;
    await app.clock!.fastForward(3_000);
    for (const text of ['第一条', '第二条']) {
        await app.type('label:消息', text);
        await app.keyboard.press('enter');
    }
    await app.waitUntil(() => app.count('text:尚未送达：无法连接 Lilith') === 2);
    await app.press('text:不发了 >> nth=0');
    expect(app.shows('text:第一条')).toBe(false);
    // 断多久都不算它的错
    await app.clock!.fastForward(600_000);
    expect(app.shows('text:尚未送达：无法连接 Lilith')).toBe(true);
    online = true;
    await app.clock!.fastForward(20_000);
    await app.waitUntil(() => sent.length === 1);
    expect(sent).toEqual(['第二条']);
});

test('开着过了半夜，今天的写成昨天的', async () => {
    const late = new Date();
    late.setHours(23, 58, 0, 0);
    const app = await paired(stream([]), { platform: 'linux', clock: { time: late } });
    await app.waitFor('text:/^\\d\\d:\\d\\d$/');
    await app.clock!.fastForward(180_000);
    await app.waitFor('text:/^昨天 /');
});

test('翻在上面时点了通知，回到刚说的那几句', async () => {
    const long = Array.from({ length: 40 }, (_, at) => ({ text: `第 ${at} 句` }));
    const app = await paired(stream(long), { platform: 'linux', width: 900, height: 4_000 });
    await app.setViewport(900, 700);
    await app.wheel('id:messages', { y: -2_000 });
    await app.waitFor('label:回到最新');
    await app.openWithUrl('lilith://chat');
    await app.waitUntil(() => !app.shows('label:回到最新'));
});

test('存着的对话坏了，就当作没存过，从 Bot 那里重新读', async () => {
    const app = await paired(stream([]), { platform: 'linux' });
    await app.waitFor('text:早');
    await app.wait(1_000);
    const [key, whole] = Object.entries(app.storage()).find(([, kept]) =>
        kept.includes('"conversation"'),
    )!;
    const { pairing } = JSON.parse(whole) as { pairing: string };
    for (const kept of ['{"pairing":"', JSON.stringify({ pairing, conversation: {} })]) {
        const again = await open('./App.tsx', {
            platform: 'linux',
            storage: { ...app.storage(), [key]: kept },
            network: { [`GET ${API}/stream*`]: { body: frame(FIRST), open: true } },
        });
        await again.waitFor('text:早');
        expect(again.storage()[`${key}-broken`]).toBe(kept);
    }
});

test('关掉再打开还是连不上，照样写明原因', async () => {
    const down: Network = {
        [`GET ${API}/stream*`]: { error: 'offline' },
        [`POST ${API}/messages`]: { error: 'offline' },
    };
    const app = await paired(
        { [`POST ${API}/messages`]: { error: 'offline' } },
        { platform: 'linux' },
    );
    await app.type('label:消息', '在吗');
    await app.keyboard.press('enter');
    await app.waitFor('text:/^尚未送达/');
    const again = await reopen(app, down);
    await again.waitFor('text:尚未送达：无法连接 Lilith');
    expect(again.shows('text:不发了')).toBe(true);
});

test('鼠标停在头像上，说清她在做什么', async () => {
    const task = { id: 't1', title: '查成绩', doing: '看网页', page: 'tasks/t1' };
    const becoming = (now: AppNow) => ({ delay: 1_000, body: frame({ cursor: 'e.2', now }) });
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame(FIRST),
                parts: [
                    becoming({ doing: '想着…', thinking: true, tasks: [] }),
                    becoming({ doing: null, thinking: false, tasks: [task] }),
                    becoming({
                        doing: null,
                        thinking: false,
                        tasks: [task, { ...task, id: 't2' }],
                    }),
                ],
                open: true,
            },
        },
        { platform: 'linux', width: 1280, height: 900, clock: {} },
    );
    await app.hover('label:/打开任务和设置$/');
    for (const note of ['在线', '正在回你', '正在做「查成绩」', '正在做 2 件事']) {
        await app.waitFor(`text:${note}`);
        await app.clock!.runFor(1_000);
    }
});

test('正在回话时按 Esc 停下，先收起命令列表，写着的字留着', async () => {
    let stopped = 0;
    const app = await paired(
        {
            ...stream([], { doing: '想着…', thinking: true, tasks: [] }),
            [`POST ${API}/stop`]: () => {
                stopped += 1;
                return { status: 200, body: {} };
            },
            ...COMMANDS,
        },
        { platform: 'linux' },
    );
    await app.type('label:消息', '/');
    await app.waitFor('text:目录');
    await app.keyboard.press('escape');
    expect([app.shows('text:目录'), stopped]).toEqual([false, 0]);
    await app.keyboard.press('escape');
    await app.waitUntil(() => stopped === 1);
    expect(app.value('label:消息')).toBe('/');
    await app.keyboard.press('a');
    expect(app.value('label:消息')).toBe('/a');
});

test('停不下来时写明原因，按 Esc 和点按钮都一样', async () => {
    let answer: Exclude<Network[string], Function> = { error: 'offline' };
    const app = await paired(
        {
            ...stream([], { doing: '想着…', thinking: true, tasks: [] }),
            [`POST ${API}/stop`]: () => answer,
        },
        { platform: 'linux' },
    );
    await app.press('label:停下');
    await app.waitFor('text:停止失败：无法连接 Lilith');
    answer = { status: 500, body: { error: { code: 'internal', message: '存储出错' } } };
    await app.keyboard.press('escape');
    await app.waitFor('text:停止失败：存储出错');
    answer = { status: 200, body: {} };
    await app.keyboard.press('escape');
    await app.waitUntil(() => !app.shows('text:/^没停下来/'));
});

test('Bot 更新后重新连上，打 / 就有新的命令', async () => {
    let started = 0;
    let updated = false;
    const [feature] = FEATURES as [AppFeature];
    const added = { name: '异环 抽卡', usage: '/异环 抽卡', description: '抽卡' };
    const app = await paired(
        {
            [`GET ${API}/stream*`]: () => ({
                body: frame({ ...FIRST, boot: `b${(started += 1)}` }),
                // 第一次连上一会儿就断
                ...(started === 1 ? { parts: [{ delay: 1_000, body: '' }] } : { open: true }),
            }),
            [`GET ${API}/commands`]: () => ({
                body: {
                    features: [
                        updated ? { ...feature, commands: [...feature.commands, added] } : feature,
                    ],
                },
            }),
        },
        { platform: 'linux', clock: {} },
    );
    await app.type('label:消息', '/签到');
    await app.waitFor('text:异环 › 签到');
    await app.clear('label:消息');
    await app.type('label:消息', '/抽卡');
    updated = true;
    expect(started).toBe(1);
    await app.clock!.runFor(5_000);
    await app.waitUntil(() => started > 1);
    await app.waitFor('text:异环 › 抽卡');
});

test('刚发出就断电，重开只有要送的那一条，输入框里没有它', async () => {
    const [uploaded, sent]: string[][] = [[], []];
    const app = await paired(
        { [`POST ${API}/files`]: { error: 'offline' } },
        { platform: 'linux' },
    );
    await choose(app, '作业.txt', '第一题');
    await app.type('label:消息', '交作业');
    // 草稿已经存过了
    await app.wait(1_000);
    await app.press('label:发送');
    const again = await reopen(app, { ...receiving(uploaded), ...taking(sent) });
    await again.waitUntil(() => sent.length === 1);
    expect([uploaded, sent]).toEqual([['作业.txt：第一题'], ['交作业']]);
    expect(again.value('label:消息')).toBe('');
    expect(again.shows('label:拿掉')).toBe(false);
});

test('前面的文件还没传完，后面的写明在等，不用等也撤得掉', async () => {
    const sent: string[] = [];
    const { [`POST ${API}/files`]: file } = receiving([]);
    const app = await paired(
        {
            ...taking(sent),
            [`POST ${API}/files`]: (request) => ({
                ...(file as (one: typeof request) => object)(request),
                delay: 20_000,
            }),
        },
        { platform: 'linux', clock: {} },
    );
    await choose(app, '大.bin', '很大');
    await app.waitFor('text:大.bin');
    await app.press('label:发送');
    await app.waitFor('text:发送中');
    for (const text of ['说明', '算了']) {
        await app.type('label:消息', text);
        await app.keyboard.press('enter');
    }
    await app.waitUntil(() => app.count('text:等前面的文件传完') === 2);
    await app.press('text:不发了 >> nth=2');
    expect(app.shows('text:算了')).toBe(false);
    await app.clock!.runFor(25_000);
    await app.waitUntil(() => sent.length === 2);
    expect(sent).toEqual(['', '说明']);
});

test('一条里有一个文件上传失败，别的接着传完，再送时不重传', async () => {
    const got: string[] = [];
    const sent: string[] = [];
    const { [`POST ${API}/files`]: file } = receiving([]);
    const app = await paired(
        {
            ...taking(sent),
            [`POST ${API}/files`]: (request) => {
                const name = decodeURIComponent(new Headers(request.headers).get('x-file-name')!);
                got.push(name);
                if (name === '坏.bin' && got.length <= 2) {
                    return {
                        status: 500,
                        body: { error: { code: 'internal', message: '出错了' } },
                    };
                }
                return {
                    ...(file as (one: typeof request) => object)(request),
                    delay: name === '大.bin' ? 10_000 : 0,
                };
            },
        },
        { platform: 'linux', clock: {} },
    );
    choosing(await fileOf(app, '坏.bin', '1'), await fileOf(app, '大.bin', '2'));
    await app.press('label:添加图片或文件');
    await app.waitFor('text:大.bin');
    await app.press('label:发送');
    await app.clock!.runFor(20_000);
    await app.waitUntil(() => sent.length === 1);
    expect(got.toSorted()).toEqual(['坏.bin', '坏.bin', '大.bin']);
});

test('文件抄得慢时先写出来，抄完才能发；等不及就拿掉', async () => {
    const [uploaded, sent]: string[][] = [[], []];
    const app = await paired({ ...receiving(uploaded), ...taking(sent) }, { platform: 'linux' });
    await app.fake('disk', 'slow', [true]);
    await choose(app, '不要了.bin', '一');
    await app.waitFor('text:不要了.bin');
    await app.press('label:拿掉');
    expect(app.shows('text:不要了.bin')).toBe(false);
    await choose(app, '大.bin', '二');
    await app.type('label:消息', '看这个');
    await app.waitFor('text:大.bin');
    await app.keyboard.press('enter');
    expect(app.enabled('label:发送')).toBe(false);
    expect([app.value('label:消息'), sent]).toEqual(['看这个', []]);

    await app.fake('disk', 'slow', [false]);
    await app.waitUntil(() => app.enabled('label:发送'));
    expect(await shelf(app, 'outbox')).toHaveLength(1);
    await app.keyboard.press('enter');
    await app.waitUntil(() => sent.length === 1);
    expect([uploaded, sent]).toEqual([['大.bin：二'], ['看这个']]);
});

test('没发出去的草稿和选好的文件，关掉再打开还在', async () => {
    const [uploaded, sent]: string[][] = [[], []];
    const network = { ...receiving(uploaded), ...taking(sent) };
    const app = await paired(network, { platform: 'linux' });
    await choose(app, '作业.txt', '第一题');
    await app.type('label:消息', '写到一半');
    await app.wait(1_000);
    const again = await reopen(app, network);
    await again.waitFor('text:作业.txt');
    expect(again.value('label:消息')).toBe('写到一半');
    await again.press('label:发送');
    await again.waitUntil(() => sent.length === 1);
    expect([uploaded, sent]).toEqual([['作业.txt：第一题'], ['写到一半']]);
    await again.wait(1_000);
    const last = await reopen(again, network);
    await last.waitFor('text:在呢');
    expect(last.value('label:消息')).toBe('');
});

test('写得比一条消息装得下的还长，变成文本文件发出去', async () => {
    const [uploaded, sent]: string[][] = [[], []];
    const app = await paired({ ...receiving(uploaded), ...taking(sent) }, { platform: 'linux' });
    await app.paste('label:消息', { text: '长'.repeat(8_001) });
    await app.press('label:发送');
    await app.waitUntil(() => sent.length === 1);
    expect(uploaded).toEqual([`长文.txt：${'长'.repeat(8_001)}`]);
    expect(sent).toEqual(['']);
    expect(app.value('label:消息')).toBe('');
    await app.paste('label:消息', { text: '长'.repeat(8_000) });
    await app.press('label:发送');
    await app.waitUntil(() => sent.length === 2);
    expect([uploaded.length, sent[1]!.length]).toEqual([1, 8_000]);
});

test('光标在输入框里也能一屏一屏翻对话，写长了归它自己', async () => {
    const items = Array.from({ length: 60 }, (_, index) => item(index, { text: `第 ${index} 句` }));
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, items: [...items, item(60, { text: '在呢' })] }),
                open: true,
            },
        },
        { platform: 'linux' },
    );
    const place = () => app.layout('text:在呢')?.y ?? Infinity;
    const start = place();
    await app.keyboard.press('pageup');
    await app.wait(600);
    expect(place() - start).toBeGreaterThan(500);
    await app.keyboard.press('pagedown');
    await app.wait(600);
    expect(place()).toBe(start);

    await app.type('label:消息', '很长的一段\n'.repeat(40));
    await app.wait(100);
    const now = place();
    await app.keyboard.press('pageup');
    await app.wait(600);
    expect(place()).toBe(now);
});

const FILES: readonly AppFile[] = [
    {
        id: 'p1',
        name: '计划.pdf',
        mime: 'application/pdf',
        size: 3_000,
        url: '/api/app/v1/files/p1',
    },
    {
        id: 'z1',
        name: '材料.zip',
        mime: 'application/zip',
        size: 3_000,
        url: '/api/app/v1/files/z1',
    },
];
const PICTURES: readonly AppFile[] = ['海.png', '山.png', '城.png'].map((name, index) => ({
    id: `i-${index}`,
    name,
    mime: 'image/png',
    size: 2_100_000,
    url: `/api/app/v1/files/i-${index}`,
    preview: { url: `/api/app/v1/files/i-${index}/preview`, width: 1200, height: 600 },
}));
const PIXEL = new Uint8Array([137, 80, 78, 71]);
const downloads: Network = { [`GET ${API}/files/*`]: { body: PIXEL } };

test('看不了的文件点一下就存进“下载”，看得了的点开，Esc 回来', async () => {
    const app = await paired(
        { ...stream([{ text: '', files: FILES }]), ...downloads },
        { platform: 'linux', width: 1280, height: 900 },
    );
    const before = (await shelf(app, 'downloads')).length;
    await app.press('text:材料.zip');
    await app.waitFor('text:已存到“下载”');
    await app.press('label:保存 计划.pdf');
    await app.waitUntil(() => app.count('text:已存到“下载”') === 2);
    const saved = await shelf(app, 'downloads');
    expect(saved).toHaveLength(before + 2);
    expect(saved.filter((name) => ['材料.zip', '计划.pdf'].includes(name))).toHaveLength(2);

    await app.press('text:计划.pdf');
    await app.waitFor('label:用默认程序打开');
    expect(app.shows('role:header[计划.pdf]')).toBe(true);
    expect(app.shows('label:返回')).toBe(true);
    await app.keyboard.press('escape');
    expect(app.shows('label:用默认程序打开')).toBe(false);
    await app.keyboard.press('a');
    expect(app.value('label:消息')).toBe('a');
});

test('图片点右键能复制、另存，没有能做的事不弹菜单', async () => {
    const app = await paired(
        {
            ...stream([
                { text: '', files: [PICTURES[0]!] },
                { text: '抱抱', kind: 'sticker', files: [PICTURES[1]!] },
            ]),
            ...downloads,
        },
        { platform: 'linux', width: 1280, height: 900 },
    );
    for (const name of ['海.png', '抱抱']) {
        await app.rightClick(`label:${name}`);
        await app.waitFor('text:复制图片');
        expect(app.shows('text:另存为…')).toBe(true);
        await app.keyboard.press('escape');
        expect(app.shows('text:另存为…')).toBe(false);
    }
});

test('看图：滚轮和双击放大，左右键换一张，Esc 关掉以后接着打字', async () => {
    const app = await paired(
        { ...stream([{ text: '', files: PICTURES }]), ...downloads },
        { platform: 'linux', width: 1000, height: 800 },
    );
    await app.press('label:海.png');
    await app.waitFor('text:/1 \\/ 3/');
    await app.hover('label:关闭');
    await app.waitFor('text:关闭（Esc）');
    await app.hover('label:下一张');
    await app.waitFor('text:下一张（→）');
    const width = () => Math.round(app.layout('id:shown')!.width);
    // 整张放进窗口，两边给换一张的按钮留 80
    expect(width()).toBe(840);
    await app.wheel('id:photo', { y: -200 });
    expect(width()).toBeGreaterThan(1_000);
    await app.keyboard.press('0');
    expect(width()).toBe(840);
    await app.keyboard.press('=');
    expect(width()).toBe(1_260);
    const left = () => Math.round(app.layout('id:shown')!.x);
    const before = left();
    await app.drag('id:photo', { x: -60, y: 0 });
    expect(left()).toBe(before - 60);
    await app.press('label:整图显示');
    expect(width()).toBe(840);
    for (const wide of [true, false]) {
        for (let click = 0; click < 2; click += 1) {
            await app.drag('id:photo', { x: 0, y: 0 }, { hold: 0 });
        }
        expect(width() > 840).toBe(wide);
    }

    await app.keyboard.press('left');
    await app.waitFor('text:/3 \\/ 3/');
    await app.keyboard.press('right');
    await app.waitFor('text:/1 \\/ 3/');
    await app.keyboard.press('escape');
    expect(app.shows('id:photo')).toBe(false);
    await app.keyboard.press('a');
    expect(app.value('label:消息')).toBe('a');
});

test('原图几次都没下载成，下次打开这张图再下载', async () => {
    let broken = true;
    const app = await paired(
        {
            ...stream([{ text: '', files: PICTURES }]),
            [`GET ${API}/files/i-0`]: () => (broken ? { status: 502 } : { body: PIXEL }),
            ...downloads,
        },
        { platform: 'linux', width: 1000, height: 800, clock: {} },
    );
    const asked = () => app.requests().filter(({ url }) => url === `${API}/files/i-0`).length;
    const look = async (until: number) => {
        await app.press('label:海.png');
        for (let step = 0; step < 60 && asked() < until; step += 1) await app.wait(5_000);
        await app.wait(1_000);
        await app.keyboard.press('escape');
        await app.wait(1_000);
        return asked();
    };
    // 隔一会儿再试，都不成就停下
    expect(await look(6)).toBe(6);
    broken = false;
    expect(await look(7)).toBe(7);
    expect(await look(7)).toBe(7);
});

test('图下载失败时写明，点一下马上再下载，好了点开就是放大', async () => {
    let broken = true;
    const app = await paired(
        {
            ...stream([{ text: '', files: [PICTURES[0]!] }]),
            [`GET ${API}/files/*`]: () => (broken ? { status: 502 } : { body: PIXEL }),
        },
        { platform: 'linux', width: 1000, height: 800, clock: {} },
    );
    await app.waitFor('text:下载失败');
    broken = false;
    await app.press('label:海.png');
    await app.waitUntil(() => !app.shows('text:下载失败'));
    expect(app.shows('id:photo')).toBe(false);
    await app.press('label:海.png');
    await app.waitFor('id:photo');
});

test('图在 Bot 那里也没有了就照实说，不叫人再试', async () => {
    const gone = {
        error: { code: 'file_gone', message: '这个文件已经不在 Lilith 所在的电脑上了' },
    };
    const app = await paired(
        {
            ...stream([{ text: '', files: [PICTURES[0]!] }]),
            [`GET ${API}/files/*`]: { status: 404, body: gone },
        },
        { platform: 'linux', width: 1000, height: 800 },
    );
    await app.waitFor('text:已失效');
    expect(app.shows('text:重试')).toBe(false);
});

test('点开的文件拿不到时说原因，不把 Bot 给程序看的那一行当成网页', async () => {
    let body: object | undefined = {
        error: { code: 'file_gone', message: '这个文件已经不在 Lilith 所在的电脑上了' },
    };
    const notes = { ...PICTURES[0]!, id: 'f9', name: '说明.pdf', mime: 'application/pdf' };
    const { preview: _, ...file } = { ...notes, url: `${API.replace(BASE, '')}/files/f9` };
    const app = await paired(
        {
            ...stream([{ text: '', files: [file] }]),
            [`GET ${API}/files/f9`]: () => (body ? { status: 404, body } : { status: 502 }),
        },
        { platform: 'linux', width: 1000, height: 800 },
    );
    await app.press('text:说明.pdf');
    await app.waitFor('text:这个文件已经不在 Lilith 所在的电脑上了');
    body = undefined;
    await app.press('text:重试');
    await app.waitFor('text:无法连接 Lilith（502）');
});

test('面板和提问在宽窗口里和网页一样宽，窄了占满一栏', async () => {
    const card = {
        title: '异环',
        kind: 'panel' as const,
        blocks: [{ kind: 'text' as const, text: '今天还没签到' }],
    };
    const app = await paired(
        stream([
            { kind: 'card', text: '异环', card },
            { kind: 'card', text: '登录', card: { ...card, kind: 'ask' as const } },
        ]),
        { platform: 'linux', width: 1280, height: 900 },
    );
    const widths = () => ['panel', 'ask'].map((id) => app.layout(`id:${id}`)!.width);
    expect(widths()).toEqual([600, 420]);
    await app.setViewport(400, 800);
    expect(widths()).toEqual([368, 368]);
});

test('找到的在代码里，长的行折下来，右边的也看得见', async () => {
    const text = `这样写：\n\`\`\`ts\nconst line = '${'字'.repeat(80)}晚饭';\n\`\`\``;
    const app = await paired(stream([{ text }]), { platform: 'linux', width: 1280, height: 900 });
    await app.waitFor('id:code');
    const { height } = app.layout('id:code')!;
    await app.keyboard.press('ctrl+f');
    await app.type('label:在对话里找', '晚饭');
    await app.waitFor('text:1 / 1');
    expect(app.layout('id:code')!.height).toBeGreaterThan(height);
    await app.keyboard.press('escape');
    expect(app.layout('id:code')!.height).toBe(height);
});

test('Ctrl+F 在对话里找，从最近的一处往回，Esc 收起接着打字', async () => {
    const items = Array.from({ length: 80 }, (_, index) =>
        item(index, { text: index % 30 === 5 ? `第 ${index} 句，说到**晚饭**` : `第 ${index} 句` }),
    );
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, items: [...items, item(80, { text: '在呢' })] }),
                open: true,
            },
        },
        { platform: 'linux', width: 1280, height: 900 },
    );
    await app.keyboard.press('ctrl+f');
    await app.type('label:在对话里找', '到晚饭');
    await app.waitFor('text:3 / 3');
    await app.waitFor('text:/第 65 句/');
    await app.keyboard.press('enter');
    await app.waitFor('text:2 / 3');
    await app.waitFor('text:/第 35 句/');
    expect(app.shows('text:/第 65 句/')).toBe(false);
    await app.press('label:下一处');
    await app.press('label:下一处');
    await app.waitFor('text:1 / 3');
    await app.waitFor('text:/第 5 句/');
    await app.clear('label:在对话里找');
    await app.type('label:在对话里找', '夜宵');
    await app.waitFor('text:无结果');
    await app.keyboard.press('escape');
    expect(app.shows('id:find')).toBe(false);
    await app.keyboard.press('a');
    expect(app.value('label:消息')).toBe('a');
});

test('还没载入的里面有，也算在一共几处里；看到那里时翻过去', async () => {
    // 从第 0 句到第 299 句，只载入了最后三十句；第 40、150、280 句说到晚饭
    const all = Array.from({ length: 300 }, (_, seq) =>
        item(seq + 1, { text: [40, 150, 280].includes(seq) ? `说到晚饭 ${seq}` : `第 ${seq} 句` }),
    ).with(-1, item(300, { text: '在呢' }));
    const words: (string | null)[] = [];
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, reset: { more: true }, items: all.slice(270) }),
                open: true,
            },
            [`GET ${API}/find*`]: ({ url }) => {
                words.push(new URL(url).searchParams.get('words'));
                return { body: { seqs: words.at(-1) === '晚饭' ? [151, 41] : [] }, delay: 200 };
            },
            [`GET ${API}/items*`]: ({ url }) => {
                const query = new URL(url).searchParams;
                const before = Number(query.get('before')) - 1;
                const from = Math.max(0, before - Number(query.get('limit') ?? 50));
                return { body: { items: all.slice(from, before), more: from > 0 } };
            },
        },
        { platform: 'linux', width: 1280, height: 900 },
    );
    await app.keyboard.press('ctrl+f');
    await app.type('label:在对话里找', '晚饭');
    await app.waitFor('text:3 / 3');
    expect(app.shows('text:说到晚饭 280')).toBe(true);
    await app.press('label:上一处');
    await app.waitFor('text:说到晚饭 150');
    await app.waitFor('text:2 / 3');
    await app.press('label:上一处');
    await app.waitFor('text:说到晚饭 40');
    await app.waitFor('text:1 / 3');
    // 一个字一个字打的，停下来才问；没有的说没找到
    await app.clear('label:在对话里找');
    await app.type('label:在对话里找', '夜宵');
    await app.waitFor('text:无结果');
    expect(words.filter((one) => one === '夜')).toEqual([]);
});

test('更早的没问成时不说没有，按回车再问', async () => {
    let down = true;
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, reset: { more: true } }),
                open: true,
            },
            [`GET ${API}/find*`]: () => (down ? { status: 502 } : { body: { seqs: [] } }),
        },
        { platform: 'linux', width: 1280, height: 900 },
    );
    await app.keyboard.press('ctrl+f');
    await app.type('label:在对话里找', '在呢');
    await app.waitFor('text:1 / 1+');
    await app.clear('label:在对话里找');
    await app.type('label:在对话里找', '晚饭');
    await app.waitFor('text:更早的消息读取失败');
    down = false;
    await app.keyboard.press('enter');
    await app.waitFor('text:无结果');
});

test('载入了的里面没有，直接翻到更早的那一处', async () => {
    const all = Array.from({ length: 200 }, (_, seq) =>
        item(seq + 1, { text: seq === 20 ? '那天说到晚饭' : `第 ${seq} 句` }),
    ).with(-1, item(200, { text: '在呢' }));
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, reset: { more: true }, items: all.slice(170) }),
                open: true,
            },
            [`GET ${API}/find*`]: { body: { seqs: [21] } },
            [`GET ${API}/items*`]: ({ url }) => {
                const before = Number(new URL(url).searchParams.get('before')) - 1;
                const from = Math.max(0, before - 100);
                return { body: { items: all.slice(from, before), more: from > 0 } };
            },
        },
        { platform: 'linux', width: 1280, height: 900 },
    );
    await app.keyboard.press('ctrl+f');
    await app.type('label:在对话里找', '晚饭');
    await app.waitFor('text:那天说到晚饭');
    await app.waitFor('text:1 / 1');
});

test('正在送的时候换了网络，马上走新的路再送，次序不乱', async () => {
    const bodies: string[] = [];
    const app = await paired(
        {
            [`GET ${API}/stream*`]: { body: frame(FIRST), open: true },
            [`POST ${API}/messages`]: ({ body }) => {
                const { id, text } = JSON.parse(String(body)) as { id: string; text: string };
                bodies.push(text);
                const answer = { item: item(2 + bodies.length, { id, side: 'mine', text }) };
                // 第一次走的那条路断了，一直没有回音
                return { status: 202, body: answer, delay: bodies.length === 1 ? 600_000 : 10 };
            },
        },
        { platform: 'linux', clock: {} },
    );
    await app.type('label:消息', '第一句');
    await app.press('label:发送');
    await app.wait(1_000);
    await app.type('label:消息', '第二句');
    await app.press('label:发送');
    await app.wait(500);
    expect(bodies).toEqual(['第一句']);
    await app.setNetworkState({ kind: 'wifi' });
    await app.wait(500);
    expect(bodies).toEqual(['第一句', '第一句', '第二句']);
});

test('推送断了又连上，断开前就在送、一点没动的马上再送', async () => {
    const [uploads, sent]: string[][] = [[], []];
    const { [`POST ${API}/files`]: file } = receiving([]);
    let streams = 0;
    const app = await paired(
        {
            ...taking(sent),
            [`GET ${API}/stream*`]: () => {
                streams += 1;
                return streams === 1
                    ? { body: frame(FIRST), parts: [{ delay: 5_000, body: '' }] }
                    : { body: frame(FIRST), open: true };
            },
            [`POST ${API}/files`]: (request) => {
                uploads.push('一次');
                return {
                    ...(file as (one: typeof request) => object)(request),
                    delay: uploads.length === 1 ? 600_000 : 10,
                };
            },
        },
        { platform: 'linux', clock: {} },
    );
    await choose(app, '大.bin', '一');
    await app.waitFor('text:大.bin');
    await app.press('label:发送');
    await app.clock!.runFor(10_000);
    await app.waitUntil(() => sent.length === 1);
    expect(uploads).toHaveLength(2);
});

/** 八十句，第 5、35、65 句说到晚饭；一会儿以后又来一句。 */
const MANY = Array.from({ length: 80 }, (_, index) =>
    item(100 + index, {
        text: index % 30 === 5 ? `第 ${index} 句，说到晚饭` : `第 ${index} 句`,
    }),
);
/** 现在画着的第一句和最后一句。 */
const inView = (app: App) => {
    const seen = MANY.filter(({ text }) => app.shows(`text:${text}`)).map(({ text }) => text);
    return [seen[0], seen.at(-1)];
};

test('找着的时候自己翻到别处，来了新消息也停在那里；又按上一处才回去', async () => {
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, items: [...MANY, item(180, { text: '在呢' })] }),
                parts: [
                    {
                        delay: 6_000,
                        body: frame({ cursor: 'e.2', items: [item(181, { text: '晚饭好了' })] }),
                    },
                ],
                open: true,
            },
        },
        { platform: 'linux', width: 1280, height: 900, clock: {} },
    );
    await app.keyboard.press('ctrl+f');
    await app.type('label:在对话里找', '晚饭');
    await app.waitFor('text:/第 65 句/');
    await app.wheel('id:messages', { y: -2_600 });
    await app.clock!.runFor(1_000);
    const before = inView(app);
    expect(before).not.toContain('第 65 句，说到晚饭');
    await app.clock!.runFor(7_000);
    // 多了一处，正看着的还是原来那一处
    await app.waitFor('text:3 / 4');
    expect(inView(app)).toEqual(before);
    await app.keyboard.press('up');
    await app.waitFor('text:2 / 4');
    await app.waitFor('text:/第 35 句/');
});

test('只找到一处时翻走了，按上一处回得去', async () => {
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, items: [...MANY, item(180, { text: '在呢' })] }),
                open: true,
            },
        },
        { platform: 'linux', width: 1280, height: 900 },
    );
    await app.keyboard.press('ctrl+f');
    await app.type('label:在对话里找', '第 65 句');
    await app.waitFor('text:1 / 1');
    await app.wheel('id:messages', { y: -4_000 });
    await app.wait(300);
    expect(app.shows('text:第 65 句，说到晚饭')).toBe(false);
    await app.press('label:上一处');
    await app.waitFor('text:第 65 句，说到晚饭');
});

test('找的时候点了上一处、光标去了输入框，Esc 照样收起，再按 Ctrl+F 接着找', async () => {
    const app = await paired({}, { platform: 'linux', width: 1280, height: 900 });
    await app.keyboard.press('ctrl+f');
    await app.type('label:在对话里找', '在');
    await app.press('label:上一处');
    await app.keyboard.press('a');
    expect(app.value('label:在对话里找')).toBe('在a');
    await app.type('label:消息', '写');
    await app.keyboard.press('ctrl+f');
    await app.keyboard.press('z');
    expect([app.value('label:在对话里找'), app.value('label:消息')]).toEqual(['z', '写']);
    await app.type('label:消息', '着');
    await app.keyboard.press('escape');
    expect(app.shows('id:find')).toBe(false);
    await app.keyboard.press('b');
    expect(app.value('label:消息')).toBe('写着b');
});

test('看图的时候按 Ctrl+F 不在底下开出查找', async () => {
    const app = await paired(
        { ...stream([{ text: '', files: [PICTURES[0]!] }]), ...downloads },
        { platform: 'linux', width: 1280, height: 900 },
    );
    await app.press('label:海.png');
    await app.waitFor('id:photo');
    await app.keyboard.press('ctrl+f');
    await app.keyboard.press('escape');
    expect([app.shows('id:photo'), app.shows('id:find')]).toEqual([false, false]);
});

/** 她问一句，下面给两个选项。 */
const asked = (over: Parameters<typeof item>[1] = {}): Parameters<typeof item>[1] => ({
    kind: 'choice',
    text: '那我算你做完了吗？',
    choice: {
        kind: 'pick',
        label: '那我算你做完了吗？',
        act: 'choices/3',
        style: 'bubbles',
        options: [
            { value: '0', label: '交了' },
            { value: '1', label: '还不确定，接着提醒，过一会儿再来问我一次' },
        ],
        picked: [],
    },
    ...over,
});

for (const [platform, width] of [
    ['linux', 1100],
    ['ios', 440],
] as const) {
    test(`${platform} 上 QQ 角标贴着话或者最后一个附件的角，不落在空白处`, async () => {
        const file = (id: string, name: string, preview?: AppFile['preview']): AppFile => ({
            id,
            name,
            mime: preview ? 'image/png' : 'application/zip',
            size: 3_000,
            url: `/api/app/v1/files/${id}`,
            ...(preview && { preview }),
        });
        const wide = file('w', '宽.png', { url: '/api/app/v1/files/w', width: 280, height: 90 });
        const files = [file('a', '名字很长很长的一个文件.zip'), file('b', '短.zip')];
        const app = await paired(
            stream([
                { text: '平常的一句', via: 'qq' },
                asked({ via: 'qq' }),
                { side: 'mine', text: '我说的一句', via: 'qq' },
                { side: 'mine', text: '看', files: [wide], via: 'qq' },
                { side: 'mine', text: '', files, via: 'qq' },
                {
                    text: '',
                    files: files.map((one) => ({ ...one, name: `她的${one.name}` })),
                    via: 'qq',
                },
            ]),
            { platform, width, height: 1600 },
        );
        const middle = (selector: string) => {
            const { x, y, width: wide, height } = app.layout(selector)!;
            return { x: x + wide / 2, y: y + height / 2 };
        };
        /** 角标的中心离那几个字的角多远：她的是右下角，自己的是左下角。 */
        const away = (label: string, nth: number, text: string) => {
            const mark = middle(`label:${label} >> nth=${nth}`);
            const words = app.layout(`text:${text}`)!;
            const corner = label === '来自 QQ' ? words.x : words.x + words.width;
            return [mark.x - corner, mark.y - words.y - words.height].map(Math.round);
        };
        expect(away('发往 QQ', 1, '那我算你做完了吗？')).toEqual(away('发往 QQ', 0, '平常的一句'));
        expect(away('来自 QQ', 1, '看')).toEqual(away('来自 QQ', 0, '我说的一句'));
        // 附件的框比字大一圈，角标在最后一个的边上
        const near = (label: string, nth: number, name: string) => {
            const [across, down] = away(label, nth, name);
            return Math.abs(across!) < 90 && Math.abs(down!) < 40;
        };
        expect(near('来自 QQ', 2, '短.zip')).toBe(true);
        expect(near('发往 QQ', 2, '她的短.zip')).toBe(true);
    });
}

test('竖着排的选项一样宽，左右对齐，不铺满整行', async () => {
    const app = await paired(stream([asked()]), { platform: 'linux', width: 1100 });
    const [short, long] = ['交了', '还不确定，接着提醒，过一会儿再来问我一次'].map(
        (label) => app.layout(`role:radio[${label}]`)!,
    );
    expect([short!.x, short!.width]).toEqual([long!.x, long!.width]);
    expect(long!.width).toBeLessThan(500);
    expect(long!.y - short!.y - short!.height).toBe(6);
});

for (const [platform, width] of [
    ['linux', 1400],
    ['ios', 390],
] as const) {
    test(`${platform} 上回到最新的按钮在输入框上方正中`, async () => {
        const long = Array.from({ length: 40 }, (_, at) => ({ text: `第 ${at} 句` }));
        const app = await paired(stream(long), { platform, width, height: 4_000 });
        await app.setViewport(width, 700);
        await app.scroll('id:messages', -1_000);
        await app.waitFor('label:回到最新');
        const button = app.layout('label:回到最新')!;
        expect(button.x + button.width / 2).toBe(width / 2);
        expect(button.y + button.height).toBeLessThan(app.layout('label:消息')!.y);
    });
}

test('写了字、带了附件、正在处理，输入框的颜色都不变', async () => {
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame(FIRST),
                parts: [
                    {
                        delay: 3_000,
                        body: frame({
                            cursor: 'e.2',
                            now: { doing: '搜索中…', thinking: false, tasks: [] },
                        }),
                    },
                ],
                open: true,
            },
        },
        { platform: 'linux', clock: {} },
    );
    /** 影子、底色和描边。 */
    const look = () =>
        ['composer', 'composer-inside', 'composer-line'].map((id) => app.viewStyle(`id:${id}`)!);
    // 光标先放进去：没有光标时边是另一个颜色
    await app.type('label:消息', '一');
    await app.clear('label:消息');
    const empty = look();
    await app.type('label:消息', '吃什么');
    expect(look()).toEqual(empty);
    await app.clear('label:消息');
    await choose(app, '作业.txt', '第一题');
    await app.waitFor('text:作业.txt');
    expect(look()).toEqual(empty);
    await app.press('label:拿掉');
    await app.clock!.runFor(4_000);
    await app.waitFor('text:搜索中…');
    expect(look()).toEqual(empty);
});

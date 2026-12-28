/** 从扫码到聊天，整个 App 走一遍；Bot 由测试扮演。 */
import { expect, open, test } from 'nsh/test';
import type { AppActed } from '../src/host/app/contract';
import {
    API,
    BASE,
    choosing,
    CODE,
    COMMANDS,
    fileOf,
    FIRST,
    frame,
    item,
    paired,
    taking,
} from './testing';

test('粘贴地址连上，接着就是对话', async () => {
    const app = await paired({});
    const [pair, stream] = app.requests();
    expect(JSON.parse(pair!.body!)).toEqual({ code: CODE, name: 'iPhone' });
    expect(new Headers(stream!.headers).get('authorization')).toBe('Bearer k-1');
    expect(await app.fake('vault', 'read', ['account'])).toBe(
        JSON.stringify({ base: BASE, key: 'k-1' }),
    );
    expect(app.shows('label:小助手，打开任务和设置')).toBe(true);
    expect(app.texts()).toContain('早');
});

test('地址不对或者码过期了，说清楚原因', async () => {
    const app = await open('./App.tsx', {
        clipboard: '随便什么',
        network: {
            [`POST ${API}/pair`]: {
                status: 403,
                body: { error: { code: 'pairing_rejected', message: '配对码已经过期' } },
            },
        },
    });
    await app.press('text:粘贴连接地址');
    await app.waitFor('text:这不是 Lilith 的连接地址');
    expect(app.requests()).toEqual([]);
});

test('发出去马上看得到，Bot 收下后不重复', async () => {
    const app = await paired({
        [`POST ${API}/messages`]: (request) => {
            const { id, text } = JSON.parse(request.body!) as { id: string; text: string };
            return {
                status: 202,
                delay: 200,
                body: { item: item(3, { id, text, side: 'mine', state: 'unread' }) },
            };
        },
    });
    await app.type('label:消息', '在忙什么');
    await app.press('label:发送');
    await app.waitFor('text:在忙什么');
    expect(app.value('label:消息')).toBe('');
    await app.waitFor('text:/^未读/');
    expect(app.count('text:在忙什么')).toBe(1);
});

test('没发成的留着，说明原因', async () => {
    const app = await paired({
        [`POST ${API}/messages`]: {
            status: 413,
            body: { error: { code: 'too_long', message: '太长了' } },
        },
    });
    await app.type('label:消息', '很长的话');
    await app.press('label:发送');
    await app.waitFor('text:没发出去：太长了');
    expect(app.shows('text:很长的话')).toBe(true);
});

test('新到的几句依次出现，在做什么写在输入框上面', async () => {
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame(FIRST),
                parts: [
                    {
                        delay: 1_000,
                        body: frame({
                            cursor: 'e.2',
                            now: { doing: '搜索「耳机」中…', thinking: false, tasks: [] },
                        }),
                    },
                    {
                        delay: 2_000,
                        body: frame({
                            cursor: 'e.3',
                            items: [item(3, { text: '找到了' }), item(4, { text: '发你' })],
                        }),
                    },
                ],
                open: true,
            },
        },
        { clock: {} },
    );
    /** 一小步一小步地走，直到这句出现，返回走了多久。 */
    const until = async (text: string) => {
        let spent = 0;
        for (; !app.shows(`text:${text}`) && spent < 5_000; spent += 50) await app.wait(50);
        return spent;
    };
    expect(await until('搜索「耳机」中…')).toBeLessThan(1_100);
    expect(await until('找到了')).toBeLessThan(2_300);
    expect(app.shows('text:发你')).toBe(false);
    expect(await until('发你')).toBeLessThan(500);
});

test('停在底部时跟着新的一句走，她探头时也不挡住', async () => {
    const many = Array.from({ length: 30 }, (_, index) => item(index + 1));
    const [thinking, idle] = [true, false].map((busy) => ({
        doing: busy ? '正在处理…' : null,
        thinking: busy,
        tasks: [],
    }));
    const app = await paired({
        [`GET ${API}/stream*`]: {
            body: frame({ ...FIRST, items: [...many, item(31, { text: '在呢' })] }),
            parts: [
                { delay: 3_000, body: frame({ cursor: 'e.2', now: thinking }) },
                {
                    delay: 1_500,
                    body: frame({
                        cursor: 'e.3',
                        now: idle,
                        items: [item(41, { text: '说好了' }), item(42, { text: '明天见' })],
                    }),
                },
            ],
            open: true,
        },
        [`POST ${API}/messages`]: (request) => {
            const { id, text } = JSON.parse(request.body!) as { id: string; text: string };
            return { status: 202, body: { item: item(40, { id, text, side: 'mine' }) } };
        },
    });
    /** 这一句整个露在外面：下面到输入框或者她那一条，还有空。 */
    const clear = (text: string) => {
        const [words, list] = [app.layout(`text:${text}`)!, app.layout('id:messages')!];
        return list.y + list.height - (words.y + words.height);
    };
    await app.type('label:消息', '明天几点');
    await app.press('label:发送');
    await app.wait(1_000);
    expect(clear('明天几点')).toBeGreaterThan(20);
    await app.waitFor('text:正在处理…');
    await app.wait(600);
    expect(clear('明天几点')).toBeGreaterThan(20);
    await app.waitFor('text:明天见');
    await app.wait(1_500);
    expect(clear('明天见')).toBeGreaterThan(20);
});

for (const { wait, aloud, name } of [
    { wait: 0, aloud: true, name: '到点了她说一句，对方接着开口就带给智能体' },
    { wait: 3_000, aloud: false, name: '别处的她正在说话时，只写出来不出声' },
])
    test(name, async () => {
        const skin = '/api/agent/v1/portrait/p1/app/';
        const line = { text: '时间到啦', voice: 'voice/due.mp3', face: 'smile' };
        const app = await paired({
            [`GET ${API}/stream*`]: {
                body: frame({
                    ...FIRST,
                    agent: {
                        ...FIRST.agent!,
                        portrait: {
                            figure: `${skin}figure.bin`,
                            desktop: null,
                            life: null,
                            script: `${skin}script.json`,
                        },
                    },
                }),
                parts: [{ delay: 1_500, body: frame({ cursor: 'e.2', happened: ['due'] }) }],
                open: true,
            },
            [`GET ${BASE}${skin}figure.bin`]: { body: 'FIG2' },
            [`GET ${BASE}${skin}script.json`]: { body: { looks: {}, lines: { due: [line] } } },
            [`GET ${BASE}${skin}voice/due.mp3`]: { body: 'sound' },
            [`POST ${API}/voice`]: { body: { wait } },
            [`POST ${API}/messages`]: { status: 202, body: { item: item(3, { side: 'mine' }) } },
        });
        await app.waitFor('text:时间到啦');
        await app.wait(100);
        const played = app.audio().filter(({ command }) => command === 'resume');
        expect(played.map(({ src }) => src?.endsWith('due.mp3'))).toEqual(aloud ? [true] : []);

        await app.type('label:消息', '好');
        await app.press('label:发送');
        await app.waitUntil(() => app.requests().some(({ url }) => url === `${API}/messages`));
        const sent = app.requests().find(({ url }) => url === `${API}/messages`);
        expect(JSON.parse(sent!.body!).said).toEqual(['时间到啦']);
    });

test('放着语音时她只写出来不出声；她正说着时放语音，马上停下让它', async () => {
    const skin = '/api/agent/v1/portrait/p1/app/';
    const lines = { due: [{ text: '时间到啦', voice: 'voice/due.mp3' }] };
    const voice = item(3, {
        kind: 'voice',
        text: '语音里说的',
        files: [{ id: 'v', name: '语音.wav', mime: 'audio/wav', size: 4, url: '/voice.wav' }],
    });
    let holder: string | null = null;
    const app = await paired({
        [`GET ${API}/stream*`]: {
            body: frame({
                ...FIRST,
                items: [...FIRST.items!, voice],
                agent: {
                    ...FIRST.agent!,
                    portrait: {
                        figure: `${skin}figure.bin`,
                        desktop: null,
                        life: null,
                        script: `${skin}script.json`,
                    },
                },
            }),
            parts: [2, 3].map((at) => ({
                delay: 1_500,
                body: frame({ cursor: `e.${at}`, happened: ['due'] }),
            })),
            open: true,
        },
        [`GET ${BASE}${skin}figure.bin`]: { body: 'FIG2' },
        [`GET ${BASE}${skin}script.json`]: { body: { looks: {}, lines } },
        [`GET ${BASE}${skin}voice/due.mp3`]: { body: 'sound' },
        [`GET ${BASE}/voice.wav`]: { body: 'sound' },
        // 和 Bot 一样，同一时刻只让一处说
        [`POST ${API}/voice`]: (request) => {
            const { who, ms } = JSON.parse(request.body!) as { who: string; ms: number };
            if (holder !== null && holder !== who) return { body: { wait: 60_000 } };
            holder = ms > 0 ? who : null;
            return { body: { wait: 0 } };
        },
    });
    const heard = () =>
        app
            .audio()
            .filter(({ command }) => command === 'resume' || command === 'close')
            .map(({ command, src }) => `${command} ${src.match(/(语音|due)\.\w+$/)?.[0]}`);
    await app.press('label:/^播放语音/');
    await app.waitFor('text:时间到啦');
    await app.wait(100);
    expect(heard()).toEqual(['resume 语音.wav']);

    await app.press('label:/^停下语音/');
    await app.waitUntil(() => heard().includes('resume due.mp3'));
    await app.press('label:/^播放语音/');
    await app.waitUntil(() => heard().length === 5);
    expect(heard().slice(1)).toEqual([
        'close 语音.wav',
        'resume due.mp3',
        'close due.mp3',
        'resume 语音.wav',
    ]);
    expect(app.shows('text:时间到啦')).toBe(false);
});

test('打出斜杠列出命令，选了就发，要填的接着写', async () => {
    const sent: string[] = [];
    const app = await paired({ ...COMMANDS, ...taking(sent) });
    await app.type('label:消息', '/');
    await app.waitFor('text:目录');
    expect(app.shows('text:异环 › 签到')).toBe(false);

    await app.type('label:消息', 'yh角色');
    await app.press('text:异环 › 角色');
    expect(app.value('label:消息')).toBe('/异环 角色 ');
    expect(sent).toEqual([]);

    await app.type('label:消息', '达芙蒂尔');
    expect(app.shows('text:看角色')).toBe(false);
    await app.press('label:发送');
    await app.type('label:消息', '/签到');
    await app.press('text:异环 › 签到');
    await app.waitUntil(() => sent.length === 2);
    expect(sent).toEqual(['/异环 角色 达芙蒂尔', '/异环 签到']);
    expect(app.value('label:消息')).toBe('');
});

test('电脑上来到对话就能打字，发出去、从别的页回来也一样', async () => {
    const sent: string[] = [];
    const app = await paired(taking(sent), { platform: 'linux' });
    const typed = () => app.value('label:消息');
    await app.keyboard.press('a');
    expect(typed()).toBe('a');
    await app.press('label:发送');
    await app.waitUntil(() => sent.length === 1);
    await app.keyboard.press('b');
    expect(typed()).toBe('b');

    await app.press('label:小助手，打开任务和设置');
    await app.back();
    await app.keyboard.press('c');
    expect(typed()).toBe('bc');
});

test('手机上来到对话不弹出键盘', async () => {
    const app = await paired({});
    await app.keyboard.press('a');
    expect(app.value('label:消息')).toBe('');
});

test('列表开着时上下键挑、回车发、Tab 写进输入框、Esc 关掉', async () => {
    const sent: string[] = [];
    const app = await paired({ ...COMMANDS, ...taking(sent) }, { platform: 'linux' });
    const picked = () =>
        ['异环', '原神'].filter(
            (name) => app.accessibility(`role:button[/^${name}/]`)?.selected === true,
        );
    await app.type('label:消息', '/');
    await app.waitFor('text:原神');
    expect(picked()).toEqual(['异环']);
    await app.keyboard.press('down');
    expect(picked()).toEqual(['原神']);
    // 到头了从另一头接着
    await app.keyboard.press('down');
    expect(picked()).toEqual(['异环']);
    await app.keyboard.press('up');
    expect(picked()).toEqual(['原神']);

    await app.type('label:消息', '角');
    await app.keyboard.press('tab');
    expect(app.value('label:消息')).toBe('/异环 角色 ');

    await app.clear('label:消息');
    await app.type('label:消息', '/签');
    await app.keyboard.press('escape');
    expect(app.shows('text:异环 › 签到')).toBe(false);
    await app.type('label:消息', '到');
    await app.keyboard.press('enter');
    await app.waitUntil(() => sent.length === 1);
    expect(sent).toEqual(['/异环 签到']);
});

test('拼音还没上屏就点发送，先上屏再发，只发一次', async () => {
    const sent: string[] = [];
    const app = await paired(taking(sent), { platform: 'windows' });
    await app.type('label:消息', '在');
    await app.compose('label:消息', 'ma');
    await app.press('label:发送');
    await app.waitUntil(() => sent.length === 1);
    await app.wait(500);
    expect(sent).toEqual(['在ma']);
    expect(app.value('label:消息')).toBe('');
});

test('拖进来和在文件管理器里复制的文件都能带上，带不了的说原因', async () => {
    const app = await paired({}, { platform: 'linux' });
    const local = (name: string) => new URL(name, import.meta.url).href;
    await app.dropFiles('text:在呢', [local('./icon.png'), local('./src')]);
    await app.waitFor('label:icon.png');
    await app.waitFor('text:没选成：src 是文件夹');

    await app.paste('label:消息', { text: '/home/x/theme.json', uris: [local('./theme.json')] });
    await app.waitFor('text:theme.json');
    expect(app.value('label:消息')).toBe('');
    await app.paste('label:消息', { text: '一段字' });
    expect(app.value('label:消息')).toBe('一段字');
    expect(app.count('label:拿掉')).toBe(2);
});

test('窗口再宽，说的话和输入框也在居中的一栏里', async () => {
    const long = item(3, { side: 'mine', text: '很长的一句。'.repeat(60) });
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, items: [...FIRST.items!, long] }),
                open: true,
            },
        },
        { platform: 'linux', width: 1400, height: 900 },
    );
    const [left, right] = [(1400 - 728) / 2, (1400 + 728) / 2];
    const [theirs, mine, list] = [
        app.layout('text:在呢')!,
        app.layout('text:/^很长的一句/')!,
        app.layout('id:messages')!,
    ];
    expect(theirs.x).toBeGreaterThan(left);
    expect(theirs.x).toBeLessThan(left + 20);
    expect(mine.x + mine.width).toBeLessThan(right);
    expect(mine.x).toBeGreaterThan(right - 600);
    // 两边也能滚
    expect(list.width).toBe(1400);
    const send = app.layout('label:发送')!;
    expect(send.x + send.width).toBeLessThan(right);
    expect(send.x).toBeGreaterThan(right - 60);
});

test('选来的文件和粘贴来的图片都能带上', async () => {
    // 手机上先出系统菜单选从哪里拿，测试里点不到；电脑上直接选
    const network: Parameters<typeof paired>[0] = {
        [`POST ${API}/files`]: (request) => {
            const name = decodeURIComponent(new Headers(request.headers).get('x-file-name')!);
            // 几个一起传，哪个先到不一定
            const id = name === '作业.txt' ? 'f1' : 'f2';
            const file = { id, name, mime: 'text/plain', size: 3, url: `/api/app/v1/files/${id}` };
            return { status: 201, body: { file } };
        },
        [`POST ${API}/messages`]: { status: 202, body: { item: item(3, { side: 'mine' }) } },
    };
    const app = await paired(network, { platform: 'macos' });
    choosing(await fileOf(app, '作业.txt', '第一题'));
    await app.press('label:添加图片或文件');
    await app.waitFor('text:作业.txt');
    await app.paste('label:消息', { files: ['./icon.png'] });
    await app.waitFor('label:icon.png');

    await app.press('label:发送');
    await app.waitUntil(() => app.requests().some(({ url }) => url === `${API}/messages`));
    const sent = app.requests().find(({ url }) => url === `${API}/messages`);
    expect(JSON.parse(sent!.body!)).toMatchObject({ text: '', files: ['f1', 'f2'] });
    expect(app.shows('label:拿掉')).toBe(false);
});

test('选了一个选项就发出去', async () => {
    const choice = item(3, {
        kind: 'choice',
        text: '哪天去？',
        choice: {
            kind: 'pick',
            label: '哪天去？',
            act: 'choices/3',
            style: 'chips',
            options: [
                { value: '0', label: '周六' },
                { value: '1', label: '周日' },
            ],
            picked: [],
        },
    });
    const app = await paired({
        [`GET ${API}/stream*`]: {
            body: frame({ ...FIRST, items: [...FIRST.items!, choice] }),
            open: true,
        },
        [`POST ${API}/act`]: {
            body: {
                items: [
                    { ...choice, choice: { ...choice.choice!, picked: ['1'], locked: true } },
                    item(4, { side: 'mine', text: '周日' }),
                ],
            } satisfies AppActed,
        },
    });
    await app.press('text:周日');
    await app.waitUntil(() => app.count('text:周日') === 2);
    const sent = app.requests().find(({ url }) => url === `${API}/act`);
    expect(JSON.parse(sent!.body!)).toMatchObject({ act: 'choices/3', values: ['1'] });
    // 卡片换成了选定的样子，不能再选
    expect(app.enabled('text:周六')).toBe(false);
});

test('点了选项的回答比推送晚到，以推送的为准', async () => {
    const choice = item(3, {
        kind: 'choice',
        text: '哪天去？',
        choice: {
            kind: 'pick',
            label: '哪天去？',
            act: 'choices/3',
            style: 'chips',
            options: [{ value: '1', label: '周日' }],
            picked: [],
        },
    });
    const mine = item(4, { side: 'mine', text: '就周日' });
    const app = await paired({
        [`GET ${API}/stream*`]: {
            body: frame({ ...FIRST, items: [...FIRST.items!, choice] }),
            parts: [
                {
                    delay: 1_500,
                    body: frame({ cursor: 'e.5', items: [mine, item(5, { text: '好' })] }),
                },
            ],
            open: true,
        },
        [`POST ${API}/act`]: {
            // 收下那一刻她还没读到
            body: { items: [{ ...mine, state: 'unread' }] } satisfies AppActed,
            delay: 2_500,
        },
    });
    await app.press('text:周日');
    await app.waitFor('text:好');
    await app.waitUntil(() => app.requests().some(({ url }) => url === `${API}/act`));
    await app.wait(2_500);
    expect(app.shows('text:就周日')).toBe(true);
    expect(app.shows('text:/未读/')).toBe(false);
});

test('在 Bot 那边断开了这台设备，就回到扫码', async () => {
    const app = await paired({
        [`GET ${API}/stream*`]: (() => {
            let asked = 0;
            return () =>
                asked++ === 0
                    ? { body: frame(FIRST) }
                    : {
                          status: 401,
                          body: { error: { code: 'unpaired', message: '这台设备已经断开' } },
                      };
        })(),
    });
    await app.waitFor('text:连接 Lilith');
    expect(app.shows('text:在呢')).toBe(false);
    expect(await app.fake('vault', 'read', ['account'])).toBe(null);
});

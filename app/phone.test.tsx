/** 手机上才有的：按住、往回翻、系统的几页、离开 App 以后。 */
import { type App, expect, type OpenOptions, test } from 'nsh/test';
import type { AppFile, AppNow } from '../src/host/app/contract';
import { API, FIRST, frame, item, paired, taking, type Network } from './testing';

/** iPhone 18 Pro Max 竖着拿，上边是灵动岛，下边是横条。 */
const PHONE = { width: 440, height: 956, safeArea: { top: 62, bottom: 34 } };
const opened: typeof paired = (network, options) => paired(network, { ...PHONE, ...options });

/** 一开始有这些，过几秒再来 `later`。 */
const stream = (
    items: readonly Parameters<typeof item>[1][],
    later: { delay: number; now?: AppNow; text?: string }[] = [],
): Network => ({
    [`GET ${API}/stream*`]: {
        body: frame({
            ...FIRST,
            items: [...FIRST.items!, ...items.map((over, index) => item(3 + index, over))],
        }),
        parts: later.map(({ delay, now, text }, index) => ({
            delay,
            body: frame({
                cursor: `e.${index + 2}`,
                ...(now && { now }),
                ...(text && { items: [item(900 + index, { text })] }),
            }),
        })),
        open: true,
    },
});

/** 一张图，内容不重要。 */
const PIXEL = new Uint8Array([137, 80, 78, 71]);

const native = (modules: Record<string, unknown>) =>
    ({ modules: { 'lilith-native': modules } }) as Partial<OpenOptions>;

/**
 * 从系统的菜单里挑一项。测试里没有系统，菜单也没有名字，按里面写的条目找到它；几个都有这一项时，用 `on` 说是盖着什么的那个。
 */
async function choose(app: App, item: string, on?: string): Promise<void> {
    const over = on === undefined ? null : app.layout(on)!;
    for (let id = 1; id < 2_000; id += 1) {
        let props;
        try {
            props = app.nativeProps(`view:${id}`)?.props as
                | { items?: { id: string }[] }
                | undefined;
        } catch {
            continue; // 是 App 自己画的
        }
        if (!props?.items?.some((one) => one.id === item)) continue;
        const { y, height } = app.layout(`view:${id}`)!;
        if (over && (over.y < y || over.y >= y + height)) continue;
        return app.nativeEvent(`view:${id}`, 'select', item);
    }
    throw new Error(`没有菜单里有“${item}”`);
}

const PLAN: AppFile = {
    id: 'p1',
    name: '计划.pdf',
    mime: 'application/pdf',
    size: 3_000,
    url: '/api/app/v1/files/p1',
};

test('按住一条，能复制，也能单独摊开来挑一段', async () => {
    // iPhone 上那个菜单不占地方，测试里找不到它；安卓上的占着整条，用的是同一份条目
    const app = await opened(stream([{ text: '地址是和平路 12 号' }]), { platform: 'android' });
    // 电脑上鼠标指着才有的那一小条，手机上没有
    expect(app.shows('id:tools')).toBe(false);
    await choose(app, '复制', 'text:地址是和平路 12 号');
    expect(app.clipboard()).toBe('地址是和平路 12 号');
    await choose(app, '选取文字', 'text:地址是和平路 12 号');
    await app.waitFor('label:选取文字');
    expect(app.count('text:地址是和平路 12 号')).toBe(2);
});

test('手机上也看得到回复的是哪一条', async () => {
    const quoted = { seq: 1, side: 'theirs' as const, text: '在呢' };
    const app = await opened(stream([{ side: 'mine', text: '那走吧', quoted }]), {
        platform: 'android',
    });
    await app.waitFor('text:那走吧');
    expect(app.shows('label:回复小助手：在呢')).toBe(true);
    expect(app.shows('text:小助手')).toBe(true);
});

test('翻上去看时，来了几条写在按钮上，按一下回到最新', async () => {
    const lines = Array.from({ length: 60 }, (_, index) => ({ text: `第 ${index} 句` }));
    const app = await opened(
        stream([...lines, { text: '在呢' }], [{ delay: 8_000, text: '饭好了' }]),
        { clock: {} },
    );
    expect(app.shows('label:/回到最新/')).toBe(false);
    await app.wheel('id:messages', { y: -2_000 });
    await app.clock!.runFor(500);
    expect(app.shows('label:回到最新')).toBe(true);
    await app.clock!.runFor(9_000);
    expect(app.shows('text:饭好了')).toBe(false);
    await app.press('label:回到最新，1 条未读');
    await app.clock!.runFor(1_000);
    expect(app.shows('text:饭好了')).toBe(true);
    expect(app.shows('label:/回到最新/')).toBe(false);
});

test('只差一点没到底时来了新的，也写在按钮上；跟着到底了的不写', async () => {
    const lines = Array.from({ length: 60 }, (_, index) => ({ text: `第 ${index} 句` }));
    const app = await opened(
        stream(
            [...lines, { text: '在呢' }],
            [
                { delay: 4_000, text: '跟着到底的一句' },
                { delay: 4_000, text: '没跟上的一句' },
            ],
        ),
        { clock: {} },
    );
    for (let spent = 0; spent < 5_500; spent += 100) {
        await app.clock!.runFor(100);
        expect(app.shows('label:/回到最新/')).toBe(false);
    }
    expect(app.shows('text:跟着到底的一句')).toBe(true);
    await app.wheel('id:messages', { y: -200 });
    await app.clock!.runFor(1_000);
    expect(app.shows('label:/回到最新/')).toBe(false);
    await app.clock!.runFor(4_000);
    expect(app.shows('label:回到最新，1 条未读')).toBe(true);
});

test('更早的没读到，自己再读几次；都没有就在最上面说明，重试接着读', async () => {
    let asked = 0;
    const app = await opened(
        {
            [`GET ${API}/stream*`]: {
                body: frame({
                    ...FIRST,
                    reset: { more: true },
                    items: Array.from({ length: 30 }, (_, index) =>
                        item(50 + index, { text: index === 29 ? '在呢' : `第 ${index} 句` }),
                    ),
                }),
                open: true,
            },
            [`GET ${API}/items*`]: () => {
                asked += 1;
                if (asked <= 3) return { error: 'offline' };
                return { body: { items: [item(9, { text: '很早的一句' })], more: false } };
            },
        },
        { clock: {} },
    );
    await app.wheel('id:messages', { y: -20_000 });
    await app.clock!.runFor(20_000);
    expect(asked).toBe(3);
    await app.wheel('id:messages', { y: -20_000 });
    await app.clock!.runFor(500);
    await app.press('text:重试');
    await app.clock!.runFor(1_000);
    expect(app.shows('text:重试')).toBe(false);
    await app.wheel('id:messages', { y: -20_000 });
    await app.clock!.runFor(500);
    expect(app.shows('text:很早的一句')).toBe(true);
});

test('更早的没读到，之后对话整个换过、没有更早的了，那一行就不写着了', async () => {
    const many = Array.from({ length: 30 }, (_, index) =>
        item(50 + index, { text: index === 29 ? '在呢' : `第 ${index} 句` }),
    );
    let connected = 0;
    const app = await opened(
        {
            [`GET ${API}/stream*`]: () => {
                connected += 1;
                return connected === 1
                    ? { body: frame({ ...FIRST, reset: { more: true }, items: many }), open: true }
                    : { body: frame({ ...FIRST, cursor: 'f.1', boot: 'b2' }), open: true };
            },
            [`GET ${API}/items*`]: { error: 'offline' },
        },
        { clock: {} },
    );
    await app.wheel('id:messages', { y: -20_000 });
    await app.clock!.runFor(20_000);
    await app.wheel('id:messages', { y: -20_000 });
    await app.clock!.runFor(500);
    expect(app.shows('text:重试')).toBe(true);
    await app.setNetworkState({ kind: 'wifi' });
    await app.clock!.runFor(1_000);
    expect(connected).toBe(2);
    expect(app.shows('text:早')).toBe(true);
    expect(app.shows('text:重试')).toBe(false);
});

test('点开一个文件，下载好了交给系统看；等不及又点了一下就不打开', async () => {
    const seen: string[] = [];
    const film = { ...PLAN, id: 'p2', name: '录像.mov', url: '/api/app/v1/files/p2' };
    const app = await opened(
        {
            ...stream([{ text: '', files: [PLAN, film] }]),
            [`GET ${API}/files/p1`]: { body: 'PDF' },
            [`GET ${API}/files/p2`]: { body: 'MOV', delay: 400 },
        },
        native({ 'Sheets.view': (path: string) => void seen.push(path) }),
    );
    await app.press('text:计划.pdf');
    await app.waitUntil(() => seen.length === 1);
    expect(seen[0]).toMatch(/\/计划\.pdf$/);

    await app.press('text:录像.mov');
    await app.press('text:录像.mov');
    await app.wait(700);
    expect(seen).toHaveLength(1);
    // 已经下载好了，再点就打开
    await app.press('text:录像.mov');
    await app.waitUntil(() => seen.length === 2);
});

test('网页开在 App 里面，邮件和电话交给系统', async () => {
    const pages: string[] = [];
    const app = await opened(
        stream([{ text: '[公告](https://a.example/) [写信](mailto:a@a.example)' }]),
        native({ 'Sheets.browse': (url: string) => void pages.push(url) }),
    );
    await app.press('text:公告');
    await app.press('text:写信');
    expect([pages, app.openedUrls()]).toEqual([['https://a.example/'], ['mailto:a@a.example']]);
});

test('从图库里挑的一个取不到时说清楚，别的照样带上', async () => {
    const taken: string[] = [];
    const app = await opened(
        taking([]),
        native({
            'Sheets.gallery': () => [
                { id: 1, name: '海边', video: false },
                { id: 2, name: '', video: true },
            ],
            'Sheets.loaded': (id: number) => {
                if (id === 2) throw new Error('要连上网才能从 iCloud 取');
                return { path: '/picked/1', name: '海边.jpeg', mime: 'image/jpeg' };
            },
            'Outbox.adopt': (_key: string, path: string, mime: string) => {
                taken.push(path);
                return { src: 'file:///outbox/1', size: 3, mime, picture: null };
            },
        }),
    );
    await choose(app, 'album');
    await app.waitFor('text:选择失败：要连上网才能从 iCloud 取');
    expect(taken).toEqual(['/picked/1']);
    expect(app.shows('text:海边.jpeg')).toBe(true);
});

test('她正在做什么随时交代给系统，离开 App 以后好接着说', async () => {
    const said: unknown[] = [];
    const now = (over: Partial<AppNow>): AppNow => ({ ...FIRST.now!, ...over });
    const task = { id: 't1', title: '整理照片', doing: null, page: 'tasks/t1' };
    const app = await opened(
        stream(
            [],
            [
                { delay: 1_000, now: now({ doing: '在想…', thinking: true }) },
                { delay: 1_000, now: now({ doing: '搜索「耳机」中…' }) },
                { delay: 1_000, now: now({ tasks: [task] }) },
                { delay: 1_000, now: now({}) },
            ],
        ),
        {
            clock: {},
            ...native({
                'Away.doing': (doing: { line: string; thinking: boolean } | null) =>
                    void said.push(doing && [doing.line, doing.thinking]),
            }),
        },
    );
    await app.clock!.runFor(6_000);
    expect(said).toEqual([
        null,
        ['在想…', true],
        ['搜索「耳机」中…', false],
        ['正在做「整理照片」', false],
        null,
    ]);
});

test('话到了、她还没开始回，也算还有事：这时离开，灵动岛上才有她', async () => {
    const said: unknown[] = [];
    const app = await opened(
        {
            [`POST ${API}/messages`]: (request) => {
                const { id, text } = JSON.parse(request.body!) as { id: string; text: string };
                return {
                    status: 202,
                    body: { item: item(3, { id, text, side: 'mine' }), busy: text !== '不用回' },
                };
            },
        },
        native({
            'Away.doing': (doing: { line: string } | null) => void said.push(doing && doing.line),
        }),
    );
    for (const words of ['不用回', '在吗']) {
        await app.type('label:消息', words);
        await app.press('label:发送');
        await app.waitFor(`text:${words}`);
        await app.waitUntil(() => !app.shows('label:/尚未送达|正在送/'));
        await app.wait(300);
    }
    expect(said).toEqual([null, '正在收你的话', null, '正在收你的话']);
});

test('点灵动岛回到对话，不当成要连接的地址', async () => {
    const app = await opened({
        [`GET ${API}/screens/home`]: { body: { title: '小助手', blocks: [] } },
    });
    await app.press('label:小助手，打开任务和设置');
    await app.waitFor('role:header[小助手]');
    await app.openWithUrl('lilith://chat');
    expect(app.shows('role:header[小助手]')).toBe(false);
    expect(app.dialogs()).toEqual([]);
});

for (const [scale, height] of [
    [1, 34],
    [2, 56],
]) {
    test(`系统的字放大到 ${scale} 倍时，写字的地方有 ${height} 高`, async () => {
        const app = await opened(taking([]), { fontScale: scale });
        expect(app.layout('label:消息')!.height).toBe(height);
    });
}

test('隔了一夜回到 App，昨天的话马上写成昨天的', async () => {
    const night = new Date(2026, 5, 1, 23, 10).getTime();
    const app = await opened(
        {
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, items: [item(1, { text: '在呢', at: night })] }),
                open: true,
            },
        },
        { clock: { time: night } },
    );
    expect(app.shows('text:23:10')).toBe(true);
    await app.setLifecycle('background');
    // 手机睡着时计时器停着不走
    app.clock!.setSystemTime(new Date(2026, 5, 2, 8, 0));
    await app.setLifecycle('active');
    expect(app.shows('text:昨天 23:10')).toBe(true);
});

test('翻到下载失败的那张图，说清楚，能再试', async () => {
    const pictures = [1, 2].map((n): AppFile => {
        const url = `/api/app/v1/files/g${n}`;
        const preview = { url: `${url}/preview`, width: 300, height: 200 };
        return { id: `g${n}`, name: `图${n}.png`, mime: 'image/png', size: 9, url, preview };
    });
    let broken = true;
    const app = await opened({
        ...stream([{ text: '', files: pictures }]),
        [`GET ${API}/files/g1*`]: { body: PIXEL },
        [`GET ${API}/files/g2*`]: () => (broken ? { status: 502 } : { body: PIXEL }),
    });
    await app.press('label:图1.png');
    await app.waitFor('text:1 / 2');
    await app.scroll('text:下载失败', 440);
    await app.waitFor('text:2 / 2');
    broken = false;
    await app.press('text:重试');
    await app.waitFor('text:重试', { state: 'gone' });
});

test('离开以后有一条停下不送了，发一条通知，离开前就停下的不提', async () => {
    const said: unknown[] = [];
    const app = await opened(
        {
            [`POST ${API}/messages`]: {
                status: 400,
                body: { error: { code: 'invalid', message: '这条收不下' } },
                delay: 1_000,
            },
        },
        {
            clock: {},
            ...native({
                'Away.stranded': (name: string, ids: string[]) =>
                    void said.push([name, ids.length]),
            }),
        },
    );
    const say = async (words: string) => {
        await app.type('label:消息', words);
        await app.press('label:发送');
    };
    await say('先说的');
    await app.clock!.runFor(2_000);
    await app.waitFor('text:/这条收不下/');
    await say('后说的');
    await app.setLifecycle('background');
    expect(said).toEqual([]);
    await app.clock!.runFor(3_000);
    expect(said).toEqual([['小助手', 1]]);
});

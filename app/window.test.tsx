/** 整个 App 的事：关掉窗口就结束，读不到密钥、版本不合时怎么说，字的大小。 */
import { expect, open, test } from 'nsh/test';
import { API, BASE, CODE, frame, FIRST, paired } from './testing';

const DESKTOP = { platform: 'linux', width: 900, height: 700 } as const;

test('关掉窗口 App 就结束，没连过 Bot 时也一样', async () => {
    for (const app of [await open('./App.tsx', DESKTOP), await paired({}, DESKTOP)]) {
        await app.window('main').pressClose();
        expect(app.quit()).toBe(true);
    }
});

test('密钥环没解锁时说清楚，解了锁再试一次就接着用，不用重新配对', async () => {
    const before = await paired({}, DESKTOP);
    await before.fake('vault', 'lock', [true]);

    const app = await open('./App.tsx', {
        ...DESKTOP,
        network: { [`GET ${API}/stream*`]: { body: frame(FIRST), open: true } },
    });
    await app.waitFor('text:密钥环锁着，没有解锁');
    expect(app.shows('text:连接 Lilith')).toBe(false);
    await app.press('text:再试一次');
    await app.waitFor('text:密钥环锁着，没有解锁');

    await app.fake('vault', 'lock', [false]);
    await app.press('text:再试一次');
    await app.waitFor('text:在呢');
    expect(app.requests().some(({ url }) => url.endsWith('/pair'))).toBe(false);
});

test('密钥环迟迟不回答时窗口照样开着，说在等什么；回答了就接着用', async () => {
    const before = await paired({}, DESKTOP);
    await before.fake('vault', 'silence', [true]);
    const app = await open('./App.tsx', {
        ...DESKTOP,
        network: { [`GET ${API}/stream*`]: { body: frame(FIRST), open: true } },
    });
    await app.waitFor('text:正在等密钥环解锁…');
    expect(app.shows('text:连接 Lilith')).toBe(false);
    await app.fake('vault', 'silence', [false]);
    await app.waitFor('text:在呢');
});

test('密钥再也读不出来时，问过对方就能重新连接，点开的链接也一样', async () => {
    const before = await paired({}, DESKTOP);
    await before.fake('vault', 'lock', [true]);
    const network = {
        [`POST ${API}/pair`]: { status: 201, body: { key: 'k-2' } },
        [`DELETE ${API}/device`]: { body: {} },
        [`GET ${API}/stream*`]: { body: frame(FIRST), open: true },
    };

    const app = await open('./App.tsx', { ...DESKTOP, network });
    let answer = '取消';
    app.onDialog(() => answer);
    await app.press('text:重新连接');
    expect(app.shows('text:密钥环锁着，没有解锁')).toBe(true);
    answer = '重新连接';
    await app.press('text:重新连接');
    await app.waitFor('label:连接地址');

    const other = await open('./App.tsx', { ...DESKTOP, network });
    other.onDialog(() => '改连');
    await other.openWithUrl(`lilith://pair?to=${encodeURIComponent(`${BASE}/agent/pair#${CODE}`)}`);
    expect(other.dialogs().at(-1)).toMatchObject({ title: '改连 bot.example.com？' });
    // 密钥环还锁着，存不下来：照实说
    await other.waitFor('text:/密钥没存下来/');
    // 用不上的那台不留在 Bot 的列表里
    const gone = () => other.requests().filter(({ method }) => method === 'DELETE');
    await other.waitUntil(() => gone().length === 1);
    expect(new Headers(gone()[0]!.headers).get('authorization')).toBe('Bearer k-2');
    await other.fake('vault', 'lock', [false]);
    await other.openWithUrl(`lilith://pair?to=${encodeURIComponent(`${BASE}/agent/pair#${CODE}`)}`);
    await other.waitFor('text:在呢');
});

test('App 太旧时照实说，过一会儿自己再试，更新好了就接着聊', async () => {
    let outdated = false;
    let asked = 0;
    const app = await paired(
        {
            [`GET ${API}/stream*`]: () => {
                asked += 1;
                if (!outdated) return { body: frame(FIRST) };
                const message = '这个 App 太旧了，请更新 App';
                return { status: 404, body: { error: { code: 'unsupported_version', message } } };
            },
        },
        { ...DESKTOP, clock: {} },
    );
    outdated = true;
    await app.waitFor('text:这个 App 太旧了，请更新 App');
    const before = asked;
    await app.clock!.runFor(10_000);
    expect(asked).toBe(before);

    outdated = false;
    await app.clock!.runFor(25_000);
    expect(asked).toBeGreaterThan(before);
    expect(app.shows('text:这个 App 太旧了，请更新 App')).toBe(false);
    expect(app.shows('label:消息')).toBe(true);
});

test('Ctrl 加减号调整字的大小，下次打开还是这么大', async () => {
    const app = await paired({}, DESKTOP);
    const size = () => app.layout('text:在呢')!.height;
    const normal = size();
    await app.keyboard.press('mod+=');
    await app.keyboard.press('mod+shift+=');
    const large = size();
    expect(large).toBeGreaterThan(normal);
    const kept = app.storage();

    await app.keyboard.press('mod+0');
    expect(size()).toBe(normal);
    await app.keyboard.press('mod+-');
    expect(size()).toBeLessThan(normal);

    const again = await open('./App.tsx', {
        ...DESKTOP,
        storage: kept,
        network: { [`GET ${API}/stream*`]: { body: frame(FIRST), open: true } },
    });
    await again.waitFor('text:在呢');
    expect(again.layout('text:在呢')!.height).toBe(large);
});

test('只有图标的按钮，鼠标停着说它是做什么的', async () => {
    const app = await paired({}, DESKTOP);
    expect(app.shows('text:添加图片或文件')).toBe(false);
    await app.hover('label:添加图片或文件');
    await app.waitFor('text:添加图片或文件');
});

import { fileURLToPath } from 'url';
/** 照声明画的内容和对话里的卡片：画得出来、点得动、填着的不丢。都从对话里的卡片走，页面用的是同一套部件。 */
import { type App, expect, test } from 'nsh/test';
import type {
    AppActed,
    AppBlock,
    AppCard,
    AppItem,
    AppModels,
    AppPick,
    AppRow,
    AppScreen,
} from '../src/host/app/contract';
import { API, choosing, fileOf, FIRST, frame, item, paired, type Network } from './testing';

type Reply = Network[string];

const CARD = 3;
/** 一张一个点大的 PNG。 */
const PIXEL =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const NOTHING = { text: '', files: [] };
const panel = (blocks: readonly AppBlock[], over: Partial<AppCard> = {}): AppItem =>
    item(CARD, {
        ...NOTHING,
        kind: 'card',
        card: { kind: 'panel', from: '异环', title: '', blocks, ...over },
    });
const ask = (blocks: readonly AppBlock[], over: Partial<AppCard> = {}): AppItem =>
    item(CARD, {
        ...NOTHING,
        kind: 'card',
        card: { kind: 'ask', title: '登录教务', blocks, ...over },
    });
const text = (words: string): AppBlock => ({ kind: 'text', text: words });

/** 连上以后对话里有这张卡片，隔一阵换成后面几张。 */
const showing = (first: AppItem, ...later: readonly { delay: number; card: AppItem }[]): Reply => ({
    body: frame({ ...FIRST, items: [...FIRST.items!, first] }),
    parts: later.map(({ delay, card }, index) => ({
        delay,
        body: frame({ cursor: `e.${index + 2}`, items: [card] }),
    })),
    open: true,
});

/** 交回去的每一件事。 */
const acted = (app: App) =>
    app
        .requests()
        .filter(({ url }) => url === `${API}/act`)
        .map(({ body }) => {
            const { act, values } = JSON.parse(body!) as { act: string; values: string[] };
            return { act, values };
        });

const refused = (message: string) => ({
    status: 409,
    body: { error: { code: 'rejected', message } },
});

test('面板点了在原处换页，分组就地打开，返回回到上一层', async () => {
    const first = panel(
        [
            text('今天还没签到'),
            {
                kind: 'buttons',
                buttons: [
                    { label: '签到', act: 'sign', tone: 'main' },
                    {
                        label: '资料',
                        open: [{ kind: 'buttons', buttons: [{ label: '角色', act: 'roles' }] }],
                    },
                ],
            },
        ],
        { title: '首页' },
    );
    const roles = panel([text('达芙蒂尔')], { title: '角色', back: 'home' });
    const app = await paired({
        [`GET ${API}/stream*`]: showing(first),
        [`POST ${API}/act`]: ({ body }) => {
            const { act } = JSON.parse(body!) as { act: string };
            return { body: { items: [act === 'roles' ? roles : first] } };
        },
    });
    await app.waitFor('text:今天还没签到');
    expect(app.shows('label:返回')).toBe(false);

    await app.press('text:资料');
    expect(app.shows('text:今天还没签到')).toBe(false);
    await app.press('label:返回');
    expect(app.shows('text:今天还没签到')).toBe(true);

    await app.press('text:资料');
    await app.press('text:角色');
    await app.waitFor('text:达芙蒂尔');
    // 返回时还在刚才的分组里，再返回才是第一页
    await app.press('label:返回');
    await app.waitFor('text:资料');
    expect(app.shows('text:今天还没签到')).toBe(false);
    await app.press('label:返回');
    expect(app.shows('text:今天还没签到')).toBe(true);
    expect(acted(app)).toEqual([
        { act: 'roles', values: [] },
        { act: 'home', values: [] },
    ]);
});

test('卡片在原处换成更长的一页，整张都露出来', async () => {
    const lines = Array.from({ length: 10 }, (_, index) => text(`第 ${index + 1} 行`));
    const card = panel([{ kind: 'buttons', buttons: [{ label: '资料', open: lines }] }]);
    // 下面还有几条，停在底部时卡片在屏幕上半截，变长就会顶到头像后面去
    const after = Array.from({ length: 7 }, (_, index) => item(CARD + 1 + index));
    const app = await paired({
        [`GET ${API}/stream*`]: {
            body: frame({ ...FIRST, items: [...FIRST.items!, card, ...after] }),
            open: true,
        },
    });
    await app.press('text:资料');
    await app.waitFor('text:第 1 行');
    await app.wait(1_000);
    const [top, bottom] = [app.layout('text:第 1 行')!, app.layout('text:第 10 行')!];
    const [her, list] = [app.layout('label:/^小助手/')!, app.layout('id:messages')!];
    expect(top.y).toBeGreaterThan(her.y + her.height);
    expect(bottom.y + bottom.height).toBeLessThan(list.y + list.height);
});

test('停在底部时来回换页，卡片还在原处，下面照样空着', async () => {
    const card = panel([
        { kind: 'buttons', buttons: [{ label: '资料', open: [text('里面的一行')] }] },
    ]);
    const before = Array.from({ length: 12 }, (_, index) => item(index + 10));
    const app = await paired({
        [`GET ${API}/stream*`]: {
            body: frame({ ...FIRST, items: [...FIRST.items!, ...before, { ...card, seq: 40 }] }),
            open: true,
        },
    });
    await app.waitFor('id:panel');
    await app.wait(600);
    /** 卡片下面到列表的底还空着多少。 */
    const below = () => {
        const [list, shown] = [app.layout('id:messages')!, app.layout('id:panel')!];
        return Math.round(list.y + list.height - shown.y - shown.height);
    };
    const room = below();
    expect(room).toBeGreaterThan(20);
    for (const press of ['text:资料', 'label:返回']) {
        await app.press(press);
        await app.wait(1_000);
        expect(below()).toBe(room);
    }
});

test('做着的时候不能再点，没做成的原因写在旁边', async () => {
    const card = panel([
        { kind: 'buttons', buttons: [{ label: '签到', act: 'sign' }] },
        {
            kind: 'buttons',
            buttons: [{ label: '提醒', act: 'remind/off', on: true }],
        },
    ]);
    const app = await paired({
        [`GET ${API}/stream*`]: showing(card),
        [`POST ${API}/act`]: { ...refused('今天签过了'), delay: 600 },
    });
    await app.press('label:签到');
    expect(app.enabled('label:签到')).toBe(false);
    expect(app.enabled('label:提醒')).toBe(false);
    await app.waitFor('text:今天签过了');
    await app.press('label:提醒');
    expect(app.shows('text:今天签过了')).toBe(false);
    await app.waitFor('text:今天签过了');
    expect(acted(app)).toEqual([
        { act: 'sign', values: [] },
        { act: 'remind/off', values: [] },
    ]);
});

test('要先问一句的，答应了才做', async () => {
    const app = await paired({
        [`GET ${API}/stream*`]: showing(
            panel([
                {
                    kind: 'buttons',
                    buttons: [
                        { label: '解绑', act: 'unbind', tone: 'danger', confirm: '解绑这个账号？' },
                    ],
                },
            ]),
        ),
        [`POST ${API}/act`]: { body: { items: [panel([text('已经解绑')])] } },
    });
    app.onDialog(() => '取消');
    await app.press('text:解绑');
    expect(app.dialogs().map(({ title }) => title)).toEqual(['解绑这个账号？']);
    expect(acted(app)).toEqual([]);
    app.onDialog(() => '确认解绑');
    await app.press('text:解绑');
    await app.waitFor('text:已经解绑');
    expect(acted(app)).toEqual([{ act: 'unbind', values: [] }]);
});

test('推送把卡片换新时，填到一半的字还在', async () => {
    const form: AppBlock = {
        kind: 'form',
        label: '绑定',
        act: 'bind',
        fields: [
            { label: '备注', kind: 'text' },
            { label: 'UID', kind: 'number' },
        ],
    };
    const app = await paired({
        [`GET ${API}/stream*`]: showing(panel([text('旧的'), form]), {
            delay: 1_500,
            card: panel([text('新的'), text('多了一块'), form]),
        }),
        [`POST ${API}/act`]: { body: { items: [panel([text('绑好了')])] } },
    });
    await app.type('label:备注', ' 大号 ');
    expect(app.enabled('text:绑定')).toBe(false);
    await app.waitFor('text:多了一块');
    expect(app.value('label:备注')).toBe(' 大号 ');
    await app.type('label:UID', '1a23');
    expect(app.value('label:UID')).toBe('123');
    await app.press('text:绑定');
    await app.waitFor('text:绑好了');
    expect(acted(app)).toEqual([{ act: 'bind', values: ['大号', '123'] }]);
});

test('挑几个再确定，挑一个的马上做', async () => {
    const many = panel([
        {
            kind: 'pick',
            label: '哪几个',
            act: 'many',
            style: 'list',
            multiple: true,
            options: ['甲', '乙', '丙'].map((label) => ({ value: `v-${label}`, label })),
            picked: ['v-甲'],
        },
    ]);
    const one = panel([
        {
            kind: 'pick',
            label: '哪一个',
            act: 'one',
            style: 'menu',
            options: [
                { value: 'a', label: '标准' },
                { value: 'b', label: '详细' },
            ],
            picked: ['a'],
        },
    ]);
    const app = await paired(
        {
            [`GET ${API}/stream*`]: showing(many),
            [`POST ${API}/act`]: { body: { items: [one] } },
        },
        { platform: 'macos' },
    );
    await app.waitFor('text:确定（1）');
    expect(app.enabled('text:确定（1）')).toBe(false);
    await app.press('text:丙');
    await app.press('text:乙');
    await app.press('text:甲');
    await app.press('text:确定（2）');
    // 换成了只写着现在是哪个的那种，点了用系统的菜单挑
    await app.press('text:标准');
    await app.chooseMenuItem('详细');
    await app.waitUntil(() => acted(app).length === 2);
    expect(acted(app)).toEqual([
        { act: 'many', values: ['v-乙', 'v-丙'] },
        { act: 'one', values: ['b'] },
    ]);
});

test('提问写着还剩多久，交了马上换成结果，填的地方收起来', async () => {
    const form: AppBlock = {
        kind: 'form',
        label: '提交',
        act: 'login',
        fields: [
            { label: '学号', kind: 'text', value: '2024' },
            { label: '密码', kind: 'password', note: '只交给任务' },
            { label: '验证码', kind: 'code', optional: true },
        ],
    };
    const cancel: AppBlock = {
        kind: 'buttons',
        buttons: [{ label: '取消任务', act: 'cancel', tone: 'quiet' }],
    };
    const app = await paired({
        [`GET ${API}/stream*`]: showing(
            ask([text('要登录才能查成绩'), form, cancel], { until: Date.now() + 9.5 * 60_000 }),
        ),
        [`POST ${API}/act`]: {
            body: {
                items: [ask([text('要登录才能查成绩')], { result: '学号：2024；密码：••••' })],
            },
        },
    });
    await app.waitFor('text:等待回应 · 还剩 10 分钟');
    expect(app.value('label:学号')).toBe('2024');
    await app.type('label:密码', ' 空格也算 ');
    // 写了字也看得到交给谁
    expect(app.shows('text:只交给任务')).toBe(true);
    await app.press('text:提交');
    await app.waitFor('text:学号：2024；密码：••••');
    expect(app.shows('text:取消任务')).toBe(false);
    expect(app.shows('text:/还剩/')).toBe(false);
    expect(app.shows('text:要登录才能查成绩')).toBe(true);
    expect(acted(app)).toEqual([{ act: 'login', values: ['2024', ' 空格也算 ', ''] }]);
});

for (const [how, ahead] of [
    ['快', -15],
    ['慢', 15],
] as const) {
    test(`剩多久照 Bot 的钟算，这台设备的钟${how}了也一样`, async () => {
        const there = Date.now() + ahead * 60_000;
        const card = ask([text('要登录才能查成绩')], { until: there + 9.5 * 60_000 });
        const app = await paired({
            [`GET ${API}/stream*`]: {
                body: frame({ ...FIRST, clock: there, items: [...FIRST.items!, card] }),
                open: true,
            },
        });
        await app.waitFor('text:等待回应 · 还剩 10 分钟');
    });
}

test('不想做的，点一下那行小字就退出去', async () => {
    const cancel: AppBlock = {
        kind: 'buttons',
        buttons: [{ label: '取消任务', act: 'cancel', tone: 'quiet' }],
    };
    const app = await paired({
        [`GET ${API}/stream*`]: showing(
            ask([text('要不要做？'), cancel], { until: Date.now() + 60_000 }),
        ),
        [`POST ${API}/act`]: {
            body: { items: [ask([text('要不要做？')], { result: '不做了' })] },
        },
    });
    await app.press('role:button[取消任务]');
    await app.waitFor('text:不做了');
    expect(acted(app)).toEqual([{ act: 'cancel', values: [] }]);
});

test('图片先选好，提交时才上传', async () => {
    const app = await paired(
        {
            [`GET ${API}/stream*`]: showing(
                panel([
                    {
                        kind: 'form',
                        label: '收下',
                        act: 'sticker',
                        fields: [{ label: '图片', kind: 'picture' }],
                    },
                ]),
            ),
            [`POST ${API}/files`]: {
                status: 201,
                body: {
                    file: { id: 'f7', name: '猫.png', mime: 'image/png', size: 3, url: '/f7' },
                },
            },
            [`POST ${API}/act`]: { body: { items: [panel([text('收下了')])] } },
        },
        { platform: 'macos' },
    );
    choosing(await fileOf(app, '说明.txt', '怎么用'));
    await app.press('label:图片');
    await app.waitFor('text:这个文件不是图片');
    choosing(fileURLToPath(new URL('./testing.png', import.meta.url)));
    await app.press('label:图片');
    await app.waitUntil(() => app.enabled('text:收下'));
    expect(app.requests().some(({ url }) => url === `${API}/files`)).toBe(false);
    await app.press('text:收下');
    await app.waitFor('text:收下了');
    expect(acted(app)).toEqual([{ act: 'sticker', values: ['f7'] }]);
});

test('她做的网页点了放大看，占满窗口', async () => {
    const page = item(CARD, {
        ...NOTHING,
        kind: 'card',
        card: { kind: 'page', title: '倒计时', blocks: [], html: '/api/app/v1/cards/3' },
    });
    const app = await paired({
        [`GET ${API}/stream*`]: showing(page),
        [`GET ${API}/cards/3`]: { body: '<p>3 天</p>' },
    });
    await app.press('text:放大看');
    await app.waitFor('text:在呢', { state: 'gone' });
    await app.back();
    await app.waitFor('text:放大看');
});

test('品牌规定样子的按钮画着它的标志，点了照样做', async () => {
    const act = 'settings/chatgpt/start';
    const app = await paired({
        [`GET ${API}/stream*`]: showing(
            panel([
                {
                    kind: 'buttons',
                    buttons: [
                        {
                            label: 'Continue with ChatGPT',
                            act,
                            tone: 'brand',
                            mark: { light: '<svg/>' },
                        },
                    ],
                },
            ]),
        ),
        [`POST ${API}/act`]: { body: {} },
    });
    await app.press('text:Continue with ChatGPT');
    await app.waitUntil(() => acted(app).length === 1);
    expect(acted(app)).toEqual([{ act, values: [] }]);
});

test('她做的网页下载失败时说明原因，能再试', async () => {
    let asked = 0;
    const page = item(CARD, {
        ...NOTHING,
        kind: 'card',
        card: {
            kind: 'page',
            title: '倒计时',
            blocks: [],
            html: '/api/app/v1/cards/3',
        },
    });
    const app = await paired({
        [`GET ${API}/stream*`]: showing(page),
        [`GET ${API}/cards/3`]: () => {
            asked += 1;
            return asked === 1 ? { status: 502, body: '' } : { body: '<p>3 天</p>' };
        },
    });
    await app.press('text:重试');
    await app.waitUntil(() => asked === 2);
    await app.waitFor('text:重试', { state: 'gone' });
});

test('每一种块都画得出来，不认识的不画、提醒更新', async () => {
    const future = { kind: 'hologram', text: '以后才有的' } as unknown as AppBlock;
    const everything: readonly AppBlock[] = [
        { kind: 'head', title: '查成绩', stamp: { text: '已完成', tone: 'good' }, facts: ['3 分'] },
        {
            kind: 'cell',
            title: '第 1 轮',
            stamp: { text: '出错', tone: 'danger' },
            blocks: [
                { kind: 'say', side: 'mine', text: '帮我查一下' },
                { kind: 'say', side: 'theirs', text: '查好了' },
                future,
            ],
        },
        {
            kind: 'tiles',
            tiles: [
                { title: '定时', page: 's', icon: 'schedules', big: '9:00', lines: ['喝水'] },
                { title: '记忆', page: 'm', icon: '没有这个图标', lines: [], note: '暂无' },
            ],
        },
        {
            kind: 'rows',
            rows: [
                { id: '1', time: '9:00', day: '今天', title: '早报', note: '还没做', page: 's/1' },
                {
                    id: '2',
                    icon: 'wrench',
                    title: 'ls -la',
                    code: true,
                    tone: 'danger',
                    line: '退出码 2',
                },
                { id: '3', icon: '没有这个图标', title: '无图标' },
            ],
        },
        { kind: 'text', text: '照原样写' },
        { kind: 'markdown', text: '**重点**' },
        { kind: 'code', text: 'NTE2026', copy: true, note: '到周日' },
        {
            kind: 'files',
            files: [
                { id: 'f1', name: '成绩.pdf', mime: 'application/pdf', size: 2048, url: '/f1' },
            ],
        },
        { kind: 'link', label: '公告原文', url: 'https://example.com/news' },
        { kind: 'takeover', label: '打开接管窗口', ask: '3', act: 'done' },
        {
            kind: 'pick',
            label: '挑过的',
            act: 'old',
            style: 'chips',
            options: [{ value: '1', label: '选项一' }],
            picked: ['1'],
            locked: true,
        },
    ];
    const app = await paired({ [`GET ${API}/stream*`]: showing(panel(everything)) });
    await app.waitFor('text:查成绩');
    const shown = app.texts();
    for (const words of [
        '已完成',
        '3 分',
        '第 1 轮',
        '出错',
        '帮我查一下',
        '查好了',
        '定时',
        '9:00',
        '喝水',
        '暂无',
        '早报',
        '还没做',
        'ls -la',
        '退出码 2',
        '无图标',
        '照原样写',
        '重点',
        'NTE2026',
        '到周日',
        '成绩.pdf',
        '公告原文',
        '打开接管窗口',
        '选项一',
        '更新 App 才能看到全部内容',
    ]) {
        expect(shown).toContain(words);
    }
    expect(app.shows('text:以后才有的')).toBe(false);
    expect(app.enabled('text:选项一')).toBe(false);
});

test('兑换码能复制走，链接用浏览器打开', async () => {
    const app = await paired({
        [`GET ${API}/stream*`]: showing(
            panel([
                { kind: 'code', text: 'NTE2026', copy: true },
                { kind: 'link', label: '公告原文', url: 'https://example.com/news' },
            ]),
        ),
    });
    await app.press('text:复制');
    expect(app.clipboard()).toBe('NTE2026');
    expect(app.shows('text:已复制')).toBe(true);
    await app.press('text:公告原文');
    expect(app.openedUrls()).toEqual(['https://example.com/news']);
});

const OUTSIDE = '![图](https://evil.example/x.png) *星号* [点这里](weixin://x)';

test('外来的字照原样写，里面的图片和链接都不当真', async () => {
    const app = await paired({
        [`GET ${API}/stream*`]: showing(
            panel([
                { kind: 'text', text: OUTSIDE },
                { kind: 'say', side: 'mine', text: OUTSIDE },
            ]),
        ),
    });
    await app.waitFor(`text:${OUTSIDE}`);
    expect(app.count(`text:${OUTSIDE}`)).toBe(2);
});

test('带格式的字不加载图片，链接只打开网页、邮件和电话', async () => {
    const words =
        '![风景](https://evil.example/x.png) [微信](weixin://x) [官网](https://a.example/)';
    const app = await paired({
        [`GET ${API}/stream*`]: showing(panel([{ kind: 'markdown', text: words }])),
    });
    await app.waitFor('text:微信');
    expect(app.texts().join('')).toContain('风景');
    await app.press('text:微信');
    await app.press('text:官网');
    expect(app.openedUrls()).toEqual(['https://a.example/']);
});

test('二维码按给的大小占好位置，打不开时说明', async () => {
    const url = `data:image/png;base64,${PIXEL}`;
    const app = await paired({
        [`GET ${API}/stream*`]: showing(panel([{ kind: 'picture', url, width: 120, height: 80 }])),
    });
    await app.waitFor('id:picture');
    expect(app.layout('id:picture')).toMatchObject({ width: 120, height: 80 });
    expect(app.shows('text:图片打不开')).toBe(false);
    // nsh 解开了内容的 `data:` 图片都换成这样的地址，解不开的不是
    await app.failImages('data:image/png;nsh-key=*');
    expect(app.shows('text:图片打不开')).toBe(true);
});

test('点不开的一行把字写全，点得开的只写一行', async () => {
    const words = '今天晚上大家一起去打排位吗，我九点以后都在，差两个人，要会玩辅助的'.repeat(3);
    const app = await paired({
        [`GET ${API}/stream*`]: showing(
            panel([
                { kind: 'rows', rows: [{ id: '1', title: words, line: words }] },
                { kind: 'rows', rows: [{ id: '2', title: `${words}！`, line: words, page: 'x' }] },
            ]),
        ),
    });
    await app.waitFor(`text:${words}！`);
    expect(app.layout(`text:${words}！`)!.height).toBe(20);
    expect(app.layout(`text:${words} >> nth=0`)!.height).toBeGreaterThan(20);
    expect(app.layout(`text:${words} >> nth=1`)!.height).toBeGreaterThan(20);
    expect(app.layout(`text:${words} >> nth=2`)!.height).toBeLessThan(20);
});

test('读屏时一组选项能一个个走到，现在的值和说明都读得出', async () => {
    const options = [
        { value: 'a', label: '标准', note: '最稳' },
        { value: 'b', label: '详细' },
    ];
    const pick = { kind: 'pick', act: 'x', options, picked: ['a'] } as const;
    const app = await paired(
        {
            [`GET ${API}/stream*`]: showing(
                panel([
                    { ...pick, label: '接口', style: 'chips' },
                    { ...pick, label: '哪一个', style: 'list' },
                    { ...pick, label: '哪几个', style: 'list', multiple: true },
                    { ...pick, label: '格式', style: 'menu' },
                    {
                        kind: 'tiles',
                        tiles: [
                            { title: '定时', page: 's', icon: 's', big: '9:00', lines: ['喝水'] },
                        ],
                    },
                ]),
            ),
        },
        // 手机上菜单按钮由系统画，测试里看不到它的名字
        { platform: 'macos' },
    );
    await app.waitFor('text:定时');
    for (const one of [
        'role:radiogroup[接口] >> role:radio[详细]',
        'role:radiogroup[哪一个] >> role:radio[标准，最稳]',
        'role:group[哪几个] >> role:checkbox[标准，最稳]',
        'role:group[格式] >> label:格式，标准',
    ]) {
        expect([one, app.shows(one)]).toEqual([one, true]);
    }
    expect(app.shows('label:定时，9:00，喝水')).toBe(true);
});

/** 设置里选模型的一页，连着几个模型很多的服务。 */
const MODELS = 400;
const models = (picked: string, services = ['OpenRouter', '硅基流动']): AppScreen => ({
    title: '主模型',
    blocks: services.map((service, at) => ({
        kind: 'cell',
        title: service,
        blocks: [
            {
                kind: 'pick',
                label: service,
                act: at === 0 ? 'model' : `model/${at}`,
                style: 'list',
                options: Array.from({ length: MODELS }, (_, index) => ({
                    value: `m${index}`,
                    label: `Model ${index}`,
                    note: index % 2 ? 'fast' : 'large',
                })),
                picked: at === 0 ? [picked] : [],
            },
        ],
    })),
});

test('一页里只有一份很长的列表时直接摊开，在原处检索着挑', async () => {
    const one = ['OpenRouter'];
    const app = await paired({
        [`GET ${API}/screens/home`]: { body: models('m7', one) },
        [`POST ${API}/act`]: { body: { screen: models('m399', one) } satisfies AppActed },
    });
    await app.press('label:小助手，打开任务和设置');
    await app.waitFor('role:radio[/^Model 7，/]');
    expect(app.count('role:radio')).toBeLessThan(60);
    await app.type('label:检索', 'fast 399');
    await app.press('text:Model 399');
    await app.waitUntil(() => app.accessibility('role:radio[/^Model 399，/]')?.checked === 'true');
    expect(acted(app)).toEqual([{ act: 'model', values: ['m399'] }]);
});

test('好几份很长的列表原处只写现在选的，点开检索着挑', async () => {
    let tries = 0;
    const app = await paired({
        [`GET ${API}/screens/home`]: { body: models('m7') },
        [`POST ${API}/act`]: () =>
            (tries += 1) === 1
                ? refused('这个模型用不了')
                : { body: { screen: models('m399') } satisfies AppActed },
    });
    await app.press('label:小助手，打开任务和设置');
    await app.waitFor('text:Model 7');
    expect(app.count('role:radio')).toBe(0);

    await app.press('text:Model 7');
    await app.waitFor('text:Model 1');
    // 只画露出来的和旁边的几行
    expect(app.count('role:radio')).toBeLessThan(60);
    await app.type('label:检索', 'FAST  39');
    await app.waitFor('text:Model 1', { state: 'gone' });
    expect(app.shows('text:Model 398')).toBe(false);
    await app.press('text:Model 399');
    await app.waitFor('text:这个模型用不了');
    await app.press('text:Model 399');
    await app.waitFor('label:检索', { state: 'gone' });
    expect(app.shows('text:Model 399')).toBe(true);
    expect(acted(app)).toEqual([
        { act: 'model', values: ['m399'] },
        { act: 'model', values: ['m399'] },
    ]);

    await app.press('text:Model 399');
    await app.type('label:检索', '没有这个');
    expect(app.shows('text:没有匹配的')).toBe(true);
});

test('一个检索框跨着几组找，列不出来的写什么就用什么，键盘也能挑', async () => {
    const grouped: AppPick = {
        kind: 'pick',
        label: '主模型',
        act: 'model',
        style: 'list',
        options: [
            { value: 'a/1', label: 'glm-5', group: '中转' },
            { value: 'a/2', label: 'deepseek-v4', group: '中转' },
            { value: 'b/1', label: 'glm-5', group: '自建' },
        ],
        typed: [{ group: '没有目录的', value: 'c' }],
        picked: ['a/2'],
    };
    const screen = { title: '主模型', blocks: [grouped] } satisfies AppScreen;
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: { body: screen },
            [`POST ${API}/act`]: { body: { screen } satisfies AppActed },
        },
        { platform: 'linux', width: 900, height: 700 },
    );
    await app.press('label:小助手，打开任务和设置');
    await app.waitFor('text:没有目录的', { state: 'gone' });
    expect([app.count('text:中转'), app.count('text:自建')]).toEqual([1, 1]);

    // 组名也算，自建 里的 glm 只有一个
    await app.type('label:检索', '自建 glm');
    expect(app.count('role:radio[/^glm-5/]')).toBe(1);
    expect(app.shows('text:没有目录的')).toBe(true);
    await app.press('text:使用 自建 glm');
    await app.clear('label:检索');
    await app.keyboard.press('ArrowDown');
    await app.keyboard.press('Enter');
    await app.waitUntil(() => acted(app).length === 2);
    expect(acted(app)).toEqual([
        { act: 'model', values: ['c\n自建 glm'] },
        { act: 'model', values: ['b/1'] },
    ]);
});

/** 首页是这一页，点开时画在对话上面。 */
const home = (screen: AppScreen, more: Network = {}): Network => ({
    [`GET ${API}/screens/home`]: { body: screen },
    ...more,
});
const openHome = async (app: App) => {
    await app.press('label:小助手，打开任务和设置');
    await app.waitFor('id:screen');
};
const page = (title: string, blocks: readonly AppBlock[]) => ({
    body: { title, blocks } satisfies AppScreen,
});

/** 首页上的一张卡，和点开以后的整张列表。 */
const tasks = (rows: readonly AppRow[]): AppBlock => ({
    kind: 'cell',
    title: '任务',
    icon: 'tasks',
    page: 'tasks',
    blocks: [{ kind: 'rows', rows }],
});
const TASKS: readonly AppRow[] = [
    { id: 't1', title: '订餐厅', progress: 'waiting', page: 'tasks/t1/brief', note: '等你回应' },
    { id: 't2', title: '整理照片', progress: 'done', page: 'tasks/t2/brief' },
];
const TASK_PAGES: Network = home(
    { title: '小助手', blocks: [tasks(TASKS.map((row) => ({ ...row, within: 'tasks' })))] },
    {
        [`GET ${API}/screens/tasks`]: page('任务', [
            tasks(TASKS.map((row) => ({ ...row, fold: 'shut' }))),
        ]),
        [`GET ${API}/screens/tasks/t1/brief`]: page('订餐厅', [
            text('订哪一家？'),
            { kind: 'buttons', buttons: [{ label: '回聊天里说', chat: true }] },
        ]),
        [`GET ${API}/screens/tasks/t2/brief`]: page('整理照片', [text('整理好了')]),
    },
);

test('点标题栏打开整张列表，点一条打开列表并展开那一条，再点合上', async () => {
    const app = await paired(TASK_PAGES, { platform: 'linux' });
    await openHome(app);
    await app.press('label:任务');
    await app.waitFor('text:返回');
    expect(app.shows('text:订哪一家？')).toBe(false);
    await app.back();
    await app.waitFor('text:返回', { state: 'gone' });

    await app.press('text:订餐厅');
    await app.waitFor('text:订哪一家？');
    // 展开另一条，这一条合上
    await app.press('text:整理照片');
    await app.waitFor('text:整理好了');
    await app.press('text:整理照片');
    await app.waitFor('text:整理好了', { state: 'gone' });
});

test('回聊天里说：回到对话，电脑上接着就能打字', async () => {
    const app = await paired(TASK_PAGES, { platform: 'linux', width: 1200, height: 900 });
    await openHome(app);
    await app.press('text:订餐厅');
    await app.press('text:回聊天里说');
    await app.waitFor('text:订哪一家？', { state: 'gone' });
    await app.wait(600);
    await app.keyboard.press('a');
    expect(app.value('label:消息')).toBe('a');
});

/** 首页上换模型的菜单：主模型和做任务两处，一共四十个模型。 */
const menuOf = (main: string, task = '', short = ['a', 'b']): AppModels => {
    const options = [
        { value: 'a', label: 'glm-5', group: '中转' },
        { value: 'b', label: 'glm-6', group: '中转' },
        ...Array.from({ length: 38 }, (_, at) => ({ value: `m${at}`, label: `Model ${at}` })),
    ];
    const labelOf = (value: string) => options.find((one) => one.value === value)?.label;
    return {
        kind: 'models',
        uses: [
            { name: '主模型', act: 'models/main', picked: main, label: labelOf(main) ?? '', short },
            {
                name: '做任务',
                act: 'models/task',
                picked: task,
                label: labelOf(task) ?? '跟随主模型',
                none: '跟随主模型',
                short: ['a', 'b'],
            },
        ],
        options,
        marks: {},
        typed: [],
        add: { label: '添加连接', page: 'settings/connections' },
    };
};
const first = (block: AppBlock): AppScreen => ({ title: '小助手', blocks: [block] });

test('模型菜单先列最近用过的几个，点一项就换；开着和收起的路上顺序不变，再打开才照新的排', async () => {
    const app = await paired(
        home(first(menuOf('a')), {
            [`POST ${API}/act`]: {
                body: { screen: first(menuOf('b', '', ['b', 'a'])) } satisfies AppActed,
            },
        }),
        { platform: 'linux' },
    );
    await openHome(app);
    await app.press('label:主模型，glm-5');
    expect(app.count('role:radio')).toBe(2);
    await app.press('role:radio[/^glm-6/]');
    await app.waitFor('label:主模型，glm-6');
    expect(acted(app)).toEqual([{ act: 'models/main', values: ['b'] }]);
    await app.waitFor('role:radio', { state: 'gone' });
    await app.press('label:主模型，glm-6');
    const [b, a] = ['role:radio[/^glm-6/]', 'role:radio[/^glm-5/]'].map((one) => app.layout(one)!);
    expect(b!.y).toBeLessThan(a!.y);
});

test('思考挡位在模型下面一行并排，点一档就换，菜单不收', async () => {
    const withEffort = (picked: string): AppModels => {
        const menu = menuOf('a');
        const effort = {
            act: 'models/main/effort',
            options: ['none', 'low', 'high', 'max'],
            picked,
        };
        return { ...menu, uses: [{ ...menu.uses[0]!, effort }, menu.uses[1]!] };
    };
    const app = await paired(
        home(first(withEffort('high')), {
            [`POST ${API}/act`]: {
                body: { screen: first(withEffort('max')) } satisfies AppActed,
            },
        }),
        { platform: 'linux' },
    );
    await openHome(app);
    await app.press('label:主模型，glm-5');
    await app.waitFor('role:radio[思考 high]');
    expect(app.accessibility('role:radio[思考 high]')?.checked).toBe('true');
    await app.press('role:radio[思考 max]');
    await app.wait(600);
    expect(app.accessibility('role:radio[思考 max]')?.checked).toBe('true');
    expect(app.accessibility('role:radio[思考 high]')?.checked).toBe('false');
    expect(acted(app)).toEqual([{ act: 'models/main/effort', values: ['max'] }]);
    expect(app.count('role:radio[/^glm/]')).toBe(2);
});

test('别的用途在菜单里往下展开，一次一处，选了就收回那一行', async () => {
    const app = await paired(
        home(first(menuOf('a')), {
            [`POST ${API}/act`]: {
                body: { screen: first(menuOf('a', 'b')) } satisfies AppActed,
            },
        }),
        { platform: 'linux', width: 1200, height: 900 },
    );
    await openHome(app);
    await app.press('label:主模型，glm-5');
    await app.press('text:其他用途的模型');
    await app.wait(600);
    // 主模型的几个还看得到
    expect(app.count('role:radio')).toBe(2);
    await app.press('label:做任务，跟随主模型');
    await app.wait(600);
    expect(app.accessibility('role:radio[跟随主模型]')?.checked).toBe('true');
    expect(app.count('role:radio')).toBe(5);
    await app.press('role:radio[/^glm-6/] >> nth=1');
    await app.waitFor('label:做任务，glm-6');
    expect(acted(app)).toEqual([{ act: 'models/task', values: ['b'] }]);
    await app.wait(600);
    expect(app.count('role:radio')).toBe(2);
});

test('全部模型在菜单里检索，按退出键先退回上一层；从别的用途进去的改那一处', async () => {
    const app = await paired(
        home(first(menuOf('a')), {
            [`POST ${API}/act`]: {
                body: { screen: first(menuOf('a', 'm31')) } satisfies AppActed,
            },
        }),
        { platform: 'linux', width: 1200, height: 900 },
    );
    await openHome(app);
    await app.press('label:主模型，glm-5');
    await app.press('label:全部模型');
    await app.waitFor('label:检索');
    await app.keyboard.press('Escape');
    await app.waitFor('label:检索', { state: 'gone' });
    expect(app.count('role:radio')).toBe(2);

    await app.press('text:其他用途的模型');
    await app.press('label:做任务，跟随主模型');
    await app.press('label:做任务，全部模型');
    await app.type('label:检索', 'model 31');
    await app.press('role:radio[/^Model 31/]');
    await app.waitFor('label:做任务，Model 31');
    expect(app.shows('label:检索')).toBe(false);
    expect(acted(app)).toEqual([{ act: 'models/task', values: ['m31'] }]);
});

test('一个能用的模型都没有时，点了直接去添加连接', async () => {
    const app = await paired(
        home(first({ ...menuOf(''), options: [] }), {
            [`GET ${API}/screens/settings/connections`]: page('连接', [text('还没有连接')]),
        }),
    );
    await openHome(app);
    await app.press('label:主模型，添加连接');
    await app.waitFor('text:还没有连接');
});

test('一行在原处展开，做着的那一轮一开始就展开，变了跟着变', async () => {
    let read = 0;
    const row = (id: string, fold: 'shut' | 'open') => ({ id, title: id, page: id, fold });
    const app = await paired({
        ...home(
            {
                title: '任务',
                blocks: [{ kind: 'rows', rows: [row('过程', 'open'), row('结果', 'shut')] }],
            },
            {
                [`GET ${API}/screens/${encodeURIComponent('过程')}`]: () => {
                    read += 1;
                    return page('过程', [text(`做到第 ${read} 步`)]);
                },
                [`GET ${API}/screens/${encodeURIComponent('结果')}`]: page('结果', [
                    { kind: 'head', title: '结果', facts: ['用了 3 秒'] },
                    text('都好了'),
                ]),
            },
        ),
        [`GET ${API}/stream*`]: {
            body: frame(FIRST),
            parts: [{ delay: 1_500, body: frame({ cursor: 'e.2', changed: ['过程'] }) }],
            open: true,
        },
    });
    await openHome(app);
    await app.waitFor('text:做到第 1 步');
    expect(app.shows('text:都好了')).toBe(false);
    await app.waitFor('text:做到第 2 步');

    await app.press('text:结果');
    await app.waitFor('text:都好了');
    // 那一行已经写着是什么，页头只留小字
    expect(app.count('text:结果')).toBe(1);
    expect(app.shows('text:用了 3 秒')).toBe(true);
    await app.press('text:结果');
    expect(app.shows('text:都好了')).toBe(false);
});

/** 一行“添加连接”，下面先选服务再填。 */
const CONNECTIONS = page('连接', [
    {
        kind: 'rows',
        rows: [{ id: 'add', title: '添加连接', page: 'add', fold: 'shut', adds: true }],
    },
]);
const ADD = page('添加连接', [
    {
        kind: 'choose',
        label: '服务',
        choices: ['甲家', '乙家'].map((label) => ({
            label,
            blocks: [
                {
                    kind: 'form',
                    label: '添加',
                    act: `connect/${label}`,
                    fields: [{ label: 'API 密钥', kind: 'password' }],
                },
            ],
        })),
    },
]);

test('添加一项：在这一行下面先选再填，没做成留着，做成了合上', async () => {
    let tries = 0;
    const app = await paired(
        {
            ...home(CONNECTIONS.body, { [`GET ${API}/screens/add`]: ADD }),
            [`POST ${API}/act`]: () => {
                tries += 1;
                if (tries === 1) return refused('密钥不对');
                return { body: { screen: CONNECTIONS.body } satisfies AppActed };
            },
        },
        { platform: 'linux' },
    );
    await openHome(app);
    await app.press('text:添加连接');
    await app.waitFor('label:甲家');
    expect(app.shows('label:API 密钥')).toBe(false);

    await app.press('label:甲家');
    await app.waitFor('label:API 密钥');
    await app.type('label:API 密钥', 'sk-a');
    // 换一家，上一家填的不跟过来
    await app.press('label:乙家');
    expect(app.value('label:API 密钥')).toBe('');
    await app.type('label:API 密钥', 'sk-b');
    await app.press('text:添加');
    await app.waitFor('text:密钥不对');
    expect(app.value('label:API 密钥')).toBe('sk-b');

    await app.press('text:添加');
    await app.waitFor('label:甲家', { state: 'gone' });
    expect(acted(app)).toEqual([
        { act: 'connect/乙家', values: ['sk-b'] },
        { act: 'connect/乙家', values: ['sk-b'] },
    ]);

    // 再打开是新的一次；不添加了也合上
    await app.wait(600);
    await app.press('text:添加连接');
    await app.waitFor('label:甲家');
    expect(app.shows('label:API 密钥')).toBe(false);
    await app.press('label:甲家');
    await app.press('text:取消');
    await app.waitFor('label:甲家', { state: 'gone' });
});

test('编号点了复制整串，长的话先只露开头', async () => {
    const id = 't_0123456789abcdef';
    const long = Array.from({ length: 12 }, (_, at) => `第 ${at + 1} 行`).join('\n');
    const app = await paired(
        home({
            title: '任务',
            blocks: [
                { kind: 'head', title: '周报', id, facts: [] },
                { kind: 'say', side: 'mine', text: long, fold: true },
                { kind: 'say', side: 'mine', text: '短的一句', fold: true },
            ],
        }),
        { clock: {} },
    );
    await openHome(app);
    await app.press('text:t_012345');
    expect(app.clipboard()).toBe(id);
    expect(app.shows('text:已复制')).toBe(true);
    await app.clock!.runFor(2_000);
    expect(app.shows('text:t_012345')).toBe(true);

    expect(app.count('text:展开全部')).toBe(1);
    /** 下面那一句离标题多远；她那一格会让出高度，量不了在窗口的哪里。 */
    const below = () => app.layout('text:短的一句')!.y - app.layout('text:周报')!.y;
    const shut = below();
    await app.press('text:展开全部');
    expect(below()).toBeGreaterThan(shut + 100);
    await app.press('text:收起');
    expect(below()).toBe(shut);
});

test('大段的字再长也不伸到键盘后面', async () => {
    const keyboardHeight = 336;
    const app = await paired(
        {
            [`GET ${API}/screens/home`]: {
                body: {
                    title: '记忆',
                    blocks: [
                        {
                            kind: 'form',
                            label: '保存',
                            act: 'save',
                            fields: [
                                {
                                    label: '内容',
                                    kind: 'long',
                                    value: Array.from({ length: 60 }, () => '一行').join('\n'),
                                },
                            ],
                        },
                    ],
                } satisfies AppScreen,
            },
        },
        { keyboardHeight, safeArea: { top: 47, bottom: 34 } },
    );
    await app.press('label:小助手，打开任务和设置');
    await app.waitFor('label:内容');
    await app.type('label:内容', '。');
    await app.wait(500);
    const page = app.layout('id:screen')!;
    const { height } = app.layout('label:内容')!;
    expect(height).toBeGreaterThan(300);
    expect(height).toBeLessThan(page.height - keyboardHeight);
});

test('换了页，上一页没做成的原因就不再写', async () => {
    const home = panel(
        [
            {
                kind: 'buttons',
                buttons: [
                    { label: '签到', act: 'sign' },
                    { label: '收集', open: [text('空空的')] },
                ],
            },
        ],
        { title: '目录' },
    );
    const calendar = panel([text('十二月')], { title: '日历', back: 'home' });
    const app = await paired({
        [`GET ${API}/stream*`]: showing(calendar, { delay: 3_000, card: home }),
        [`POST ${API}/act`]: refused('操作失败'),
    });
    await app.press('label:返回');
    await app.waitFor('text:操作失败');
    // 其实做成了，推送换到了目录
    await app.waitFor('text:签到');
    expect(app.shows('text:操作失败')).toBe(false);

    await app.press('text:签到');
    await app.waitFor('text:操作失败');
    await app.press('text:收集');
    expect(app.shows('text:操作失败')).toBe(false);
    await app.press('label:返回');
    expect(app.shows('text:签到')).toBe(true);
    expect(app.shows('text:操作失败')).toBe(false);
});

/** 她给几个选项让对方挑。 */
const choice = (over: Partial<AppPick>): AppItem =>
    item(CARD, {
        kind: 'choice',
        text: '哪天去？',
        choice: {
            kind: 'pick',
            label: '哪天去？',
            act: 'choice/3',
            style: 'chips',
            options: ['周五', '周六', '周日'].map((label, index) => ({
                value: String(index),
                label,
            })),
            picked: [],
            ...over,
        },
    });

for (const style of ['chips', 'bubbles', 'list'] as const) {
    test(`选项排成 ${style}，点一个就回答，多出对方说的一句`, async () => {
        let tries = 0;
        const app = await paired({
            [`GET ${API}/stream*`]: showing(choice({ style })),
            [`POST ${API}/act`]: () => {
                tries += 1;
                if (tries === 1) return refused('刚才没送到');
                const said = item(CARD + 1, { side: 'mine', text: '就周日吧' });
                const items = [choice({ style, picked: ['2'], locked: true }), said];
                return { body: { items } satisfies AppActed };
            },
        });
        await app.press('text:周日');
        await app.waitFor('text:刚才没送到');
        await app.press('text:周日');
        await app.waitFor('text:就周日吧');
        expect(app.shows('text:刚才没送到')).toBe(false);
        const [six, seven] = ['周六', '周日'].map(
            (day) => app.accessibility(`role:radio[${day}]`)!,
        );
        expect(seven).toMatchObject({ checked: 'true', disabled: true });
        expect(six).toMatchObject({ checked: 'false', disabled: true });
        expect(app.viewStyle('role:radio[周六]')!.opacity).toBeLessThan(0.5);
        expect(app.viewStyle('role:radio[周日]')!.opacity).toBe(1);
        expect(acted(app).at(-1)).toEqual({ act: 'choice/3', values: ['2'] });
    });
}

test('选项能挑几个时，确定了才回答，之后写着已提交', async () => {
    const many = { style: 'list', multiple: true } as const;
    const app = await paired({
        [`GET ${API}/stream*`]: showing(choice(many)),
        [`POST ${API}/act`]: {
            body: {
                items: [choice({ ...many, picked: ['0', '2'], locked: true })],
            } satisfies AppActed,
        },
    });
    await app.waitFor('text:确定');
    expect(app.enabled('text:确定')).toBe(false);
    await app.press('text:周日');
    await app.press('text:周五');
    await app.press('text:确定（2）');
    await app.waitFor('text:已提交');
    expect(app.enabled('text:已提交')).toBe(false);
    expect(acted(app)).toEqual([{ act: 'choice/3', values: ['0', '2'] }]);
});

test('正在做的事换得很快时，一句至少停一秒；做完她缩回去', async () => {
    const doing = (words: string | null, cursor: string) => ({
        cursor,
        now: { doing: words, thinking: false, tasks: [] },
    });
    const steps = [
        { delay: 1_000, update: doing('搜索「耳机」中…', 'e.2') },
        { delay: 200, update: doing('打开网页中…', 'e.3') },
        { delay: 200, update: doing('整理结果中…', 'e.4') },
        { delay: 2_000, update: doing(null, 'e.5') },
    ];
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame(FIRST),
                parts: steps.map(({ delay, update }) => ({ delay, body: frame(update) })),
                open: true,
            },
        },
        { clock: {} },
    );
    await app.waitFor('text:搜索「耳机」中…');
    await app.wait(700);
    expect(app.shows('text:搜索「耳机」中…')).toBe(true);
    await app.wait(500);
    // 中间那句没轮到就过去了
    expect(app.shows('text:整理结果中…')).toBe(true);
    expect(app.shows('text:打开网页中…')).toBe(false);
    await app.wait(3_000);
    expect(app.shows('text:整理结果中…')).toBe(false);
});

const FIGURES = [
    { icon: 'arrow-up-bold', text: '27.4k', label: '读', about: '发给模型的' },
    { icon: 'arrow-down-bold', text: '273', label: '写', about: '模型写出的' },
    { icon: 'stack-bold', text: '0%', label: '缓存', about: '读的里面命中了多少' },
];

test('用量写在今天旁边，点了说每个数是什么；给旧的 App 看的那句不画', async () => {
    const app = await paired(
        home({
            title: '活动记录',
            blocks: [
                { kind: 'text', text: '今日 读 27.4k', tone: 'muted', old: true },
                {
                    kind: 'cell',
                    title: '今天',
                    figures: FIGURES,
                    blocks: [{ kind: 'rows', rows: [{ id: 'a', title: '在吗' }] }],
                },
            ],
        }),
    );
    await openHome(app);
    await app.waitFor('text:27.4k');
    expect(app.shows('text:今日 读 27.4k')).toBe(false);
    const [day, usage] = [app.layout('text:今天')!, app.layout('text:27.4k')!];
    expect(Math.abs(day.y + day.height / 2 - usage.y - usage.height / 2)).toBeLessThan(2);
    expect(app.shows('text:读的里面命中了多少')).toBe(false);
    await app.press('label:读 27.4k，写 273，缓存 0%');
    await app.waitFor('text:读的里面命中了多少');
    expect(app.shows('text:发给模型的')).toBe(true);
});

for (const [width, wraps] of [
    [900, false],
    [320, true],
] as const) {
    test(`页头 ${width} 宽时，用量${wraps ? '整组换到下一行' : '和时间在同一行'}`, async () => {
        const beside = ['23:59:59', '4.6s'];
        const app = await paired(
            home({
                title: '活动记录',
                blocks: [
                    {
                        kind: 'head',
                        title: '在吗',
                        id: '12345678-9',
                        facts: [...beside, '读 27.4k', '写 273', '缓存 0%'],
                        figures: { beside, items: FIGURES },
                    },
                ],
            }),
            { width, height: 800 },
        );
        await openHome(app);
        await app.waitFor('text:27.4k');
        expect(app.shows('text:读 27.4k')).toBe(false);
        const top = (query: string) => app.layout(query)!.y;
        expect(top('text:0%')).toBe(top('text:27.4k'));
        expect(top('text:27.4k') > top('text:4.6s') + 10).toBe(wraps);
    });
}

test('她说的几条各占一行，用时对着第一行；合成一行的展开后还是一行', async () => {
    const app = await paired(
        home(
            {
                title: '活动记录',
                blocks: [
                    {
                        kind: 'rows',
                        rows: [
                            {
                                id: 'few',
                                icon: 'chat-circle-text',
                                title: '甲　乙',
                                texts: ['甲', '乙'],
                                note: '4.6s',
                                page: 'few',
                                fold: 'shut',
                            },
                            {
                                id: 'many',
                                icon: 'chat-circle-text',
                                title: '很长的一句。'.repeat(30),
                                count: '5 条',
                                note: '6.2s',
                                page: 'many',
                                fold: 'shut',
                            },
                        ],
                    },
                ],
            },
            {
                [`GET ${API}/screens/many`]: page('说话', [
                    { kind: 'text', text: '第四句\n\n第五句', texts: ['第四句', '第五句'] },
                ]),
            },
        ),
    );
    await openHome(app);
    await app.waitFor('text:甲');
    expect(app.shows('text:甲　乙')).toBe(false);
    const middle = (query: string) => {
        const { y, height } = app.layout(query)!;
        return y + height / 2;
    };
    expect(app.layout('text:乙')!.y - app.layout('text:甲')!.y).toBe(27);
    expect(Math.abs(middle('text:4.6s') - middle('text:甲'))).toBeLessThan(1);

    expect(app.shows('text:5 条')).toBe(true);
    const joined = `text:${'很长的一句。'.repeat(30)}`;
    const height = app.layout(joined)!.height;
    await app.press('text:5 条');
    await app.waitFor('text:第五句');
    expect(app.layout(joined)!.height).toBe(height);
    // 点开的几条也挨着排：一行高 22，中间空 7
    expect(app.layout('text:第五句')!.y - app.layout('text:第四句')!.y).toBe(29);
});

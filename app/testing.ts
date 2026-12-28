/** 测试里扮演的 Bot，和连上它的 App。 */
import { type App, open, type OpenOptions } from 'nsh/test';
import type { AppFeature, AppItem, AppUpdate } from '../src/host/app/contract';

export const BASE = 'https://bot.example.com';
export const API = `${BASE}/api/app/v1`;
export const CODE = 'c'.repeat(32);

export function item(seq: number, over: Partial<AppItem> = {}): AppItem {
    return {
        id: `i${seq}`,
        seq,
        at: Date.now() - 1000 + seq,
        side: 'theirs',
        kind: 'text',
        text: `第 ${seq} 句`,
        files: [],
        via: null,
        state: null,
        ...over,
    };
}

export const frame = (update: AppUpdate) => `data: ${JSON.stringify(update)}\n\n`;

export const FIRST: AppUpdate = {
    cursor: 'e.1',
    boot: 'b1',
    reset: { more: false },
    items: [item(1, { text: '在呢' }), item(2, { side: 'mine', text: '早' })],
    now: { doing: null, thinking: false, tasks: [] },
    agent: {
        name: '小助手',
        avatar: null,
        bubble: null,
        peek: null,
        portrait: null,
        home: 'home',
    },
};

export type Network = Exclude<NonNullable<OpenOptions['network']>, 'live'>;

/** 电脑的文件窗口里接着会选中的几个文件，是它们的路径。 */
let pointed: readonly string[] = [];
export const choosing = (...paths: readonly string[]) => (pointed = paths);
const COMPUTER = {
    'nsh/desktop': {
        'FileDialog.openFile': () => pointed[0] ?? null,
        'FileDialog.openFiles': () => pointed,
    },
};

/** 电脑上的一个文件，返回它的路径；`content` 是数字时有那么大，全是零。 */
export const fileOf = (app: App, name: string, content: string | number) =>
    app.fake('disk', 'make', [name, content]) as Promise<string>;

/** 在连接页上填好地址，回车；手机上先从扫码改成填地址。 */
export async function dial(app: App, address: string): Promise<void> {
    if (app.shows('text:输入服务器地址')) await app.press('text:输入服务器地址');
    await app.type('label:服务器地址', address);
    await app.submit('label:服务器地址');
}

/** 打开 App，填配对链接连上。 */
export async function paired(
    network: Network,
    options: Omit<OpenOptions, 'network'> = {},
    entry = './App.tsx',
): Promise<App> {
    const app = await open(entry, {
        modules: COMPUTER,
        ...options,
        network: {
            [`POST ${API}/pair`]: {
                status: 201,
                body: { device: { id: 'd1', name: '电脑' }, key: 'k-1' },
            },
            [`GET ${API}/stream*`]: { body: frame(FIRST), open: true },
            [`GET ${API}/commands`]: { body: { features: [] } },
            ...network,
        },
    });
    await dial(app, `${BASE}/agent/pair#${CODE}`);
    await app.waitFor('text:在呢');
    // 连接页盖到对话画好才撤，撤掉之前点不到下面
    await app.waitFor('text:连接 Lilith', { state: 'gone' });
    return app;
}

/** 等到密钥从钥匙串里删掉；页面先换，删除排在后面做。 */
export async function forgotten(app: App): Promise<void> {
    for (let spent = 0; spent < 5_000; spent += 50) {
        if ((await app.fake('vault', 'read', ['account'])) === null) return;
        await app.wait(50);
    }
    throw new Error('密钥还在钥匙串里');
}

/** Bot 收下的每一条，记进 `sent`。 */
export const taking = (sent: string[]): Network => ({
    [`POST ${API}/messages`]: (request) => {
        const { id, text } = JSON.parse(request.body!) as { id: string; text: string };
        sent.push(text);
        return {
            status: 202,
            body: { item: item(2 + sent.length, { id, text, side: 'mine' }) },
        };
    },
});

/** 收下上传的文件，编号依次是 f1、f2……，`uploaded` 里记着传来的内容。 */
export const receiving = (uploaded: string[]): Network => ({
    [`POST ${API}/files`]: (request) => {
        const headers = new Headers(request.headers);
        const name = decodeURIComponent(headers.get('x-file-name')!);
        uploaded.push(`${name}：${request.body}`);
        const id = `f${uploaded.length}`;
        const url = `/api/app/v1/files/${id}`;
        return {
            status: 201,
            body: { file: { id, name, mime: headers.get('content-type')!, size: 3, url } },
        };
    },
});

/** 两个功能，前一个有三条命令。 */
export const FEATURES: readonly AppFeature[] = [
    {
        title: '异环',
        entry: '异环',
        short: 'yh',
        commands: [
            { name: '异环', usage: '/异环', description: '目录' },
            { name: '异环 签到', usage: '/异环 签到', description: '签到' },
            { name: '异环 角色', usage: '/异环 角色 <名字>', description: '看角色' },
        ],
    },
    {
        title: '原神',
        entry: '原神',
        short: 'ys',
        commands: [{ name: '原神', usage: '/原神', description: '公告' }],
    },
];
export const COMMANDS: Network = {
    [`GET ${API}/commands`]: { body: { features: FEATURES } },
};

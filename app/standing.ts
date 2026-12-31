/** 测试里站在桌面上的她，和她旁边的一切。 */
import type { App, OpenOptions } from 'nsh/test';
import type { AppItem, AppScreen, AppUpdate } from '../src/host/app/contract';
import { API, BASE, FIRST, frame, item, type Network, paired } from './testing';

/** 总是下午三点：夜里她换睡衣，做的事不一样。 */
const clock = { time: new Date().setHours(15, 0, 0, 0) };
const DESKTOP = { platform: 'linux', width: 900, height: 700, clock } as const;
const skin = '/api/app/v1/portrait/v1/app/';
const portrait = {
    figure: `${skin}figure.bin`,
    desktop: `${skin}desktop.bin`,
    dressed: '/api/app/v1/portrait/v1/dressed/',
    script: `${skin}script.json`,
    life: `${skin}life.json`,
};
const LIFE = {
    looks: { done: { act: 'nod' }, due: { face: 'smile' } },
    lines: {
        head: [{ text: '别摸头', voice: 'voice/head.mp3' }],
        done: [{ text: '做好了哦' }],
        due: [{ text: '叮咚', voice: 'voice/due.mp3' }],
    },
    topics: [],
    trinkets: { hat: ['贝雷帽'], glasses: ['墨镜'] },
};
export const first = { ...FIRST, agent: { ...FIRST.agent!, portrait } };
export const speech = `${BASE}/api/app/v1/sounds/t1`;

/** 她已经画出来的 App；5 秒后 Bot 依次说 `then`，隔 1 秒一条。 */
export async function standing(
    then: readonly Partial<AppUpdate>[] = [],
    more: Network = {},
    modules?: OpenOptions['modules'],
) {
    const app = await paired(
        {
            [`GET ${API}/stream*`]: {
                body: frame(first),
                parts: then.map((update, turn) => ({
                    delay: turn === 0 ? 5_000 : 1_000,
                    body: frame({ cursor: `e.${turn + 2}`, ...update }),
                })),
                open: true,
            },
            [`GET ${API}/screens/home`]: {
                body: {
                    title: '小助手',
                    blocks: [
                        { kind: 'rows', rows: [{ id: 's_1', title: '喝水', page: 'schedules' }] },
                    ],
                } satisfies AppScreen,
            },
            [`GET ${BASE}${skin}figure.bin`]: { body: 'FIG2' },
            [`GET ${BASE}${skin}desktop.bin`]: { body: 'FIG2' },
            [`GET ${BASE}${portrait.dressed}*`]: { body: 'PNG' },
            [`GET ${BASE}${skin}script.json`]: { body: { looks: {}, lines: {} } },
            [`GET ${BASE}${skin}life.json`]: { body: LIFE },
            [`GET ${BASE}${skin}voice/head.mp3`]: { body: 'sound' },
            [`GET ${BASE}${skin}voice/due.mp3`]: { body: 'sound' },
            [`POST ${API}/voice`]: { body: { wait: 0 } },
            [`POST ${API}/speech`]: { body: { src: '/api/app/v1/sounds/t1' } },
            [`POST ${API}/speech/ready`]: { body: {} },
            [`POST ${API}/moments`]: { body: {} },
            [`POST ${API}/said`]: { body: {} },
            ...more,
        },
        { ...DESKTOP, ...(modules && { modules }) },
        './her-probe.tsx',
    );
    await app.press('label:/打开任务和设置/');
    await app.waitFor('label:到桌面上');
    await app.press('label:到桌面上');
    await app.waitFor('text:叫她回来');
    return app;
}
export const says = (seq: number, text: string, over: Partial<AppItem> = {}) => ({
    items: [item(seq, { text, ...over })],
});
export const asked = (app: App, route: string) =>
    app
        .requests()
        .filter(({ url }) => url === `${API}${route}`)
        .map(({ body }) => JSON.parse(body!) as unknown);
export const told = (app: App) => app.texts('id:told').join('');
export const opened = (app: App) =>
    app
        .audio()
        .filter(({ command }) => command === 'open')
        .map(({ src }) => src);
/** 窗口 `id` 开着，看得见。 */
export const visible = (app: App, id: string) => app.window(id).state()?.visible ?? false;
/** 桌面上只有一个别的窗口；`full` 是它占满了整个屏幕。 */
export const beside = (app: App, full = false) => {
    const bounds = full
        ? { x: 0, y: 0, width: 4_000, height: 3_000 }
        : { x: 100, y: 100, width: 400, height: 300 };
    return app.fake('desk', 'windows', [[{ id: 'other', ...bounds, full }]]);
};

/**
 * 点开又关掉几页，给苹果模拟器录屏用：录下来的画面要人逐帧看，有没有露出白底黑底。
 * 数据都是假的，录的东西谁都看得到。
 */
import { open, test } from 'nsh/test';
import type { AppScreen } from '../../../src/host/app/contract';
import { API, BASE, CODE, dial, FIRST, frame } from '../../testing';

const METERS = [
    { label: '5h', left: 62, resets: '21:40' },
    { label: '周', left: 81, resets: '周一 08:00' },
    { label: '月', left: 74, resets: '1/28' },
];
const HOME: AppScreen = {
    title: '小助手',
    blocks: [
        {
            kind: 'tiles',
            style: 'bar',
            tiles: [
                { title: '记忆', page: 'memory', icon: 'memory', lines: [] },
                { title: '设置', page: 'settings', icon: 'settings', lines: [] },
            ],
        },
        {
            kind: 'models',
            uses: [{ name: '主模型', act: 'main', picked: 'a', label: 'glm-5', short: ['a', 'b'] }],
            options: [
                { value: 'a', label: 'glm-5', group: '甲家' },
                { value: 'b', label: 'glm-6', group: '乙家' },
            ],
            marks: {},
            typed: [],
            quota: {
                now: { kind: 'plan', text: '62%', left: 62 },
                meters: METERS,
                refresh: { at: '19:05', act: 'quota', readyAt: 0 },
            },
            quotas: { label: '全部额度', page: 'settings/connections' },
            add: { label: '添加连接', page: 'settings/connections' },
        },
        { kind: 'text', text: '喜欢喝水' },
    ],
};
const SETTINGS: AppScreen = {
    title: '设置',
    blocks: [
        {
            kind: 'tiles',
            style: 'list',
            tiles: [{ title: '连接', page: 'settings/connections', icon: 'server', lines: [] }],
        },
    ],
};
const CONNECTIONS: AppScreen = {
    title: '连接',
    refresh: { at: '19:05', act: 'quota', readyAt: 0 },
    blocks: [
        {
            kind: 'rows',
            single: true,
            rows: [
                {
                    id: 'a',
                    title: '甲家',
                    page: 'settings/connection/a',
                    fold: 'shut',
                    quota: { kind: 'plan', text: '62%', left: 62 },
                },
                {
                    id: 'b',
                    title: '乙家',
                    page: 'settings/connection/b',
                    fold: 'shut',
                    quota: { kind: 'balance', text: '¥7.23' },
                },
            ],
        },
    ],
};
const connection = (tail: string, more: AppScreen['blocks'] = []): AppScreen => ({
    title: '连接',
    blocks: [
        ...more,
        {
            kind: 'edits',
            fields: [
                {
                    label: '密钥',
                    act: 'key',
                    secret: { filled: true, tail },
                    remove: { act: 'remove', label: '删除连接', word: '删除', icon: 'trash' },
                },
            ],
        },
    ],
});
const page = (title: string): AppScreen => ({ title, blocks: [{ kind: 'text', text: title }] });

for (const colorScheme of ['light', 'dark'] as const) {
    test(`录 ${colorScheme}`, async () => {
        let tries = 0;
        const app = await open('../../App.tsx', {
            colorScheme,
            network: {
                [`POST ${API}/pair`]: {
                    status: 201,
                    body: { device: { id: 'd1', name: '手机' }, key: 'k-1' },
                },
                [`GET ${API}/commands`]: { body: { features: [] } },
                [`GET ${API}/stream*`]: { body: frame(FIRST), open: true },
                [`GET ${API}/screens/home`]: { body: HOME },
                [`GET ${API}/screens/memory`]: { body: page('记忆') },
                [`GET ${API}/screens/settings`]: { body: SETTINGS },
                [`GET ${API}/screens/settings/connections`]: { body: CONNECTIONS },
                [`GET ${API}/screens/settings/connection/a`]: {
                    body: connection('a1b2', [{ kind: 'meters', windows: METERS }]),
                },
                [`GET ${API}/screens/settings/connection/b`]: { body: connection('c3d4') },
                // 换密钥头一次没通过，第二次通过
                [`POST ${API}/act`]: () => {
                    tries += 1;
                    return tries % 2 === 1
                        ? {
                              status: 409,
                              body: { error: { code: 'invalid_key', message: '新密钥无效' } },
                          }
                        : { body: { screen: CONNECTIONS } };
                },
            },
        });
        // 录第二段时，第一段存进钥匙串的还在，不用再连
        const fresh = () => app.shows('label:服务器地址') || app.shows('text:输入服务器地址');
        await app.waitUntil(() => fresh() || app.shows('text:在呢'));
        if (fresh()) await dial(app, `${BASE}/agent/pair#${CODE}`);
        await app.waitFor('text:在呢');
        await app.waitFor('text:连接 Lilith', { state: 'gone' });
        await app.wait(1_500);
        // 说一声，录屏跟着开始
        console.log(`@@ ready ${colorScheme}`);
        await app.wait(5_000);
        const step = async (name: string, selector?: string) => {
            console.log(`@@ ${name} ${Date.now()}`);
            await (selector ? app.press(selector) : app.back());
            await app.wait(1_800);
        };
        await step('side-open', 'label:小助手，打开任务和设置');
        for (const time of [1, 2]) {
            await step(`settings-open-${time}`, 'label:设置');
            // 修好以前的版本里没有单独的这一层，也要录得了
            await step(
                `settings-close-${time}`,
                app.shows('id:settings') ? 'id:settings >> label:返回' : 'label:返回',
            );
        }
        await step('page-open', 'label:记忆');
        await step('page-close');
        await step('menu-open', 'label:额度，剩余 62%');
        await step('quotas', 'label:全部额度');
        await step('unfold-a', 'text:甲家');
        await step('unfold-b', 'text:乙家');
        for (const key of ['bad', 'good']) {
            await step(`key-${key}-open`, 'label:更换密钥，末四位 c3d4');
            await app.type('label:新密钥', `fake-${key}`);
            console.log(`@@ key-${key}-typed ${Date.now()}`);
            await app.wait(800);
            await app.submit('label:新密钥');
            await app.wait(1_800);
        }
        await step('remove-armed', 'label:删除连接');
        console.log(`@@ done ${colorScheme}`);
        await app.wait(2_500);
    }, 240_000);
}

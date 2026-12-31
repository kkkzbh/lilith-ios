/**
 * 点开又关掉几页，给苹果模拟器录屏用：录下来的画面由 `film.sh` 逐帧看，有没有露出白底黑底。
 * 数据都是假的，录的东西谁都看得到。
 */
import { test } from 'nsh/test';
import type { AppScreen } from '../../../src/host/app/contract';
import { API, FIRST, frame, paired } from '../../testing';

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
const page = (title: string): AppScreen => ({ title, blocks: [{ kind: 'text', text: title }] });

for (const colorScheme of ['light', 'dark'] as const) {
    test(`录 ${colorScheme}`, async () => {
        const app = await paired(
            {
                [`GET ${API}/stream*`]: { body: frame(FIRST), open: true },
                [`GET ${API}/screens/home`]: { body: HOME },
                [`GET ${API}/screens/memory`]: { body: page('记忆') },
                [`GET ${API}/screens/settings`]: { body: SETTINGS },
                [`GET ${API}/screens/settings/connections`]: { body: page('连接') },
            },
            { colorScheme, modules: undefined },
            '../../App.tsx',
        );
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
        console.log(`@@ done ${colorScheme}`);
        await app.wait(2_500);
    }, 240_000);
}

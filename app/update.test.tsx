/** 更新 Lilith 自己：小圆点提醒，设置里下载、取消、稍后或马上重启。 */
import { expect, test } from 'nsh/test';
import type { AppRelease, AppScreen } from '../src/host/app/contract';
import { API, BASE, FIRST, frame, paired } from './testing';

const HOME: AppScreen = {
    title: '小助手',
    blocks: [
        {
            kind: 'tiles',
            style: 'bar',
            tiles: [{ title: '设置', page: 'settings', icon: 'settings', lines: [] }],
        },
    ],
};
const INSTALLED = { version: '0.1.8', build: 1, nshVersion: '0.12.0', packages: false };
const RELEASE: AppRelease = { version: '0.1.9', manifest: '/api/app/v1/releases/t/latest.json' };
const FOUND = { version: '0.1.9', url: 'x', canInstall: true, shell: false };

/** 装着 0.1.8 的 App，连着放着 `release` 的服务端；`calls` 里依次是它让系统做的事。 */
async function running(updater: Record<string, unknown> = {}, release = RELEASE) {
    const calls: string[] = [];
    const doing = (name: string) => () => void calls.push(name);
    const app = await paired(
        {
            [`GET ${API}/stream*`]: { body: frame({ ...FIRST, release }), open: true },
            [`GET ${API}/screens/home`]: { body: HOME },
            [`GET ${API}/screens/settings`]: { body: { title: '设置', blocks: [] } },
        },
        {
            platform: 'linux',
            width: 1200,
            height: 900,
            modules: {
                'nsh/updater': {
                    shellInfo: INSTALLED,
                    checkForUpdate: ({ url }: { url: string }) => {
                        calls.push(`check ${url}`);
                        return FOUND;
                    },
                    downloadUpdate: doing('download'),
                    installOnQuit: doing('install'),
                    ...updater,
                },
                'nsh/desktop': { 'Application.restart': doing('restart') },
            },
        },
    );
    await app.press('label:小助手，打开任务和设置');
    return { app, calls };
}

test('有新版时设置上有个小点，更新完由对方决定什么时候重启', async () => {
    const { app, calls } = await running();
    await app.waitFor('id:update-dot');
    await app.press('label:设置，有更新');
    await app.waitFor('text:新版本 0.1.9');
    expect(calls).toEqual([`check ${BASE}${RELEASE.manifest}`]);
    await app.press('text:更新');
    await app.waitFor('text:0.1.9 已装好，重启后生效');
    expect(calls.slice(-2)).toEqual(['download', 'install']);
    await app.press('text:稍后重启');
    await app.waitFor('text:下次打开时换成 0.1.9');
    expect(app.shows('id:update-dot')).toBe(false);
    expect(calls.includes('restart')).toBe(false);
    await app.press('text:立即重启');
    await app.waitUntil(() => calls.includes('restart'));
});

test('装着的就是最新的：没有小点，只写版本', async () => {
    const { app, calls } = await running({}, { ...RELEASE, version: '0.1.8' });
    await app.press('label:设置');
    await app.waitFor('text:0.1.8');
    expect([calls, app.shows('text:更新')]).toEqual([[], false]);
});

test('下载时能取消，取消了还能再更新', async () => {
    const endings: (() => void)[] = [];
    const { app, calls } = await running({
        downloadUpdate: () => new Promise<void>((end) => endings.push(end)),
    });
    await app.press('label:设置，有更新');
    await app.press('text:更新');
    await app.waitFor('text:正在下载 0.1.9');
    await app.press('text:取消');
    await app.waitFor('text:新版本 0.1.9');
    expect(calls.includes('install')).toBe(false);
    await app.press('text:更新');
    await app.waitFor('text:正在下载 0.1.9');
    endings[1]!();
    await app.waitFor('text:0.1.9 已装好，重启后生效');
});

for (const [doing, broken] of [
    ['下载', 'downloadUpdate'],
    ['安装', 'installOnQuit'],
] as const) {
    test(`${doing}不成时说明是哪一步，能重试`, async () => {
        let times = 0;
        const { app } = await running({
            [broken]: () => {
                times += 1;
                if (times === 1) throw new Error('断了');
            },
        });
        await app.press('label:设置，有更新');
        await app.press('text:更新');
        await app.waitFor(`text:0.1.9 ${doing}失败`);
        await app.press('text:重试');
        await app.waitFor('text:0.1.9 已装好，重启后生效');
    });
}

test('装在系统目录里换不了自己：写明要手动安装，不提醒', async () => {
    const { app } = await running({ checkForUpdate: () => ({ ...FOUND, canInstall: false }) });
    await app.press('label:设置');
    await app.waitFor('text:新版本 0.1.9，需要手动安装');
    expect([app.shows('id:update-dot'), app.shows('text:更新')]).toEqual([false, false]);
});

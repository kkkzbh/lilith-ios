/** 下载好的文件能交给别的 App：换名、`nsh.json` 里允许读、分享菜单收到的是本来的名字。 */
import { expect, open, test } from 'nsh/test';

test('分享出去的是带着本来名字的文件', async () => {
    const app = await open('./Sending.tsx', {
        network: { 'GET https://bot.example.com/files/9': { body: 'plan' } },
    });
    await app.fake('nsh-extra/share', 'answer', [{ action: 'shared' }]);
    await app.press('text:分享');
    await app.waitFor('text:shared');
    const [sent] = (await app.fake('nsh-extra/share', 'shares')) as [{ files: string[] }];
    expect(sent.files).toHaveLength(1);
    expect(sent.files[0]).toMatch(/\/named\/files-9\/周末 计划\.pdf$/);
});

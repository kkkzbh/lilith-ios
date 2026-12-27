/** 界面读得到对方在不在，他离开和回来时跟着变。 */
import { expect, open, test } from 'nsh/test';

test('对方离开和回来，界面都知道', async () => {
    const app = await open('./Around.tsx');
    expect(app.texts('id:where')).toEqual(['unsupported']);
    for (const now of ['here', 'away', 'here']) {
        await app.fake('presence', 'set', [now]);
        await app.waitFor(`text:${now}`);
    }
});

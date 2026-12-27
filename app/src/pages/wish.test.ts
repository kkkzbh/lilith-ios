import { expect, test } from 'nsh/test';
import { wishOf } from './wish';

const OPEN = 'open https://auth.example.com/authorize?state=1';
const file = { id: 'f1', name: '报告.html', mime: 'text/html', size: 1, url: '/f1' };

test('只有 Bot 说可以的那一页，能让系统的浏览器打开网页', () => {
    const login = { file: null, outside: true };
    expect(wishOf(OPEN, login)).toEqual({ open: 'https://auth.example.com/authorize?state=1' });
    for (const bad of ['open file:///etc/passwd', 'open javascript:alert(1)', 'open https://a b']) {
        expect(wishOf(bad, login)).toBeNull();
    }
    // 放大看的一张卡片里，别人的脚本也说得出这句话
    expect(wishOf(OPEN, { file: null, outside: false })).toBeNull();
    expect(wishOf(OPEN, { file, outside: false })).toBeNull();
});

test('Bot 的网页能回到 App，任务做出来的网页说什么都不算', () => {
    expect(wishOf('close', { file: null, outside: false })).toBe('close');
    expect(wishOf('close', { file, outside: false })).toBeNull();
});

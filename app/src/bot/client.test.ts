import { expect, test } from 'nsh/test';
import { readAddress, routeOf } from './client';

const CODE = 'a'.repeat(32);
const refused = (text: string) => {
    try {
        return readAddress(text);
    } catch (error) {
        return (error as Error).message;
    }
};

test('配对链接里有码，和同一个服务端别的地址', () => {
    const base = 'https://bot.example.com';
    const link = `${base}/agent/pair#${CODE}`;
    expect(readAddress(` ${link}\n`)).toEqual({ base, code: CODE, others: [] });
    expect(readAddress(link.replace('https://', ''))).toEqual({ base, code: CODE, others: [] });
    // 公网上没有加密的、和前面一样的不要
    const more = ['http://192.168.1.5:5145', 'http://bot.example.com', base, '乱写'];
    expect(readAddress([link, ...more].join('&')).others).toEqual(['http://192.168.1.5:5145']);
});

test('只是服务器地址时没有码，自己的网络里不用写协议和端口', () => {
    for (const [text, base] of [
        ['bot.example.com', 'https://bot.example.com'],
        ['https://bot.example.com/agent/#settings', 'https://bot.example.com'],
        ['192.168.1.5', 'http://192.168.1.5:5145'],
        ['100.64.0.10:8080', 'http://100.64.0.10:8080'],
        ['km6', 'http://km6:5145'],
    ]) {
        expect(readAddress(text!)).toEqual({ base: base!, code: null, others: [] });
    }
});

test('用不了的地址说清原因，公网上必须加密', () => {
    for (const text of [
        '',
        '你好 在吗',
        '随便什么',
        '482913',
        'javascript://x',
        'file:///etc/passwd',
    ]) {
        expect(refused(text)).toBe('服务器地址不正确');
    }
    for (const host of ['bot.example.com', '100.200.0.1', '127.0.0.1.evil.com']) {
        expect(refused(`http://${host}/agent/pair#${CODE}`)).toBe('公网地址只能用 https');
    }
    for (const code of ['', 'abc', `${CODE}?x`]) {
        expect(refused(`https://bot.example.com/agent/pair#${code}`)).toBe('配对链接不完整');
    }
});

test('认得出一个地址走哪条路', () => {
    for (const [base, route] of [
        ['http://100.64.0.5:5145', 'tailnet'],
        ['http://[fd7a:115c:a1e0::5]:5145', 'tailnet'],
        ['https://nas.example.ts.net', 'tailnet'],
        ['http://192.168.1.5:5145', 'local'],
        ['http://nas:5145', 'local'],
        ['https://lilith.example.com', 'outside'],
        ['https://100.200.0.1', 'outside'],
    ]) {
        expect(routeOf(base!)).toBe(route!);
    }
});

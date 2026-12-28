import { expect, test } from 'nsh/test';
import { readAddress } from './client';

const CODE = 'a'.repeat(32);
const refused = (text: string) => {
    try {
        return readAddress(text);
    } catch (error) {
        return (error as Error).message;
    }
};

test('连接地址里有 Bot 在哪和配对码，没写协议也认', () => {
    const found = { base: 'https://bot.example.com', code: CODE };
    expect(readAddress(` https://bot.example.com/agent/pair#${CODE}\n`)).toEqual(found);
    expect(readAddress(`bot.example.com/agent/pair#${CODE}`)).toEqual(found);
    expect(readAddress(`localhost:5145/agent/pair#${CODE}`).base).toBe('http://localhost:5145');
    for (const host of ['127.0.0.1:5145', '[::1]:5145', '100.64.0.1:5145', 'pc.tail.ts.net']) {
        expect(readAddress(`http://${host}/agent/pair#${CODE}`)).toEqual({
            base: `http://${host}`,
            code: CODE,
        });
    }
});

test('只是网址时没有配对码', () => {
    for (const text of ['bot.example.com', 'https://bot.example.com/agent/#settings']) {
        expect(readAddress(text)).toEqual({ base: 'https://bot.example.com', code: null });
    }
    expect(readAddress('100.64.0.10:5145')).toEqual({
        base: 'http://100.64.0.10:5145',
        code: null,
    });
});

test('用不了的地址说清原因，公网上必须加密', () => {
    for (const text of [
        '',
        '你好 在吗',
        '随便什么',
        `javascript://x/agent/pair#${CODE}`,
        'file:///etc/passwd',
    ]) {
        expect(refused(text)).toBe('这不是 Lilith 的连接地址');
    }
    for (const host of [
        'bot.example.com',
        '100.200.0.1',
        '192.168.1.5:5145',
        '127.0.0.1.evil.com',
    ]) {
        expect(refused(`http://${host}/agent/pair#${CODE}`)).toContain('没有加密');
    }
    for (const code of ['', 'abc', `${CODE}?x`]) {
        expect(refused(`https://bot.example.com/agent/pair#${code}`)).toContain('不完整');
    }
});

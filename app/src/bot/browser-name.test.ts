import { expect, test } from 'nsh/test';
import { suggestName } from './browser-name';

for (const [agent, name] of [
    [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
        'iPhone · Safari',
    ],
    [
        'Mozilla/5.0 (Linux; Android 12; HarmonyOS; WEB-W00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 HuaweiBrowser/15.0 Safari/537.36',
        '鸿蒙 · 华为浏览器',
    ],
    [
        'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
        'Android · Chrome',
    ],
    [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
        'Windows · Edge',
    ],
    ['something else', ''],
] as const) {
    test(`names a device after its system and browser: ${name}`, () => {
        expect(suggestName(agent)).toBe(name);
    });
}

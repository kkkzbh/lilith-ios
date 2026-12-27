import { expect, test } from 'nsh/test';
import { turned } from './wheel';

test('真鼠标转一格和浏览器里一样远，触控板给多少是多少', () => {
    const delta = { x: 0, y: -1 };
    expect(turned({ delta, deltaMode: 'lines' })).toBe(-120);
    expect(turned({ delta, deltaMode: 'points' })).toBe(-1);
});

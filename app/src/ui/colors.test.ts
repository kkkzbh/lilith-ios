import { expect, test } from 'nsh/test';
import theme from '../../theme.json';

/** 两个颜色的明暗比，1 是一样。 */
function contrast(one: string, other: string): number {
    const [dim, bright] = [one, other]
        .map((color) =>
            [1, 3, 5]
                .map((at) => Number.parseInt(color.slice(at, at + 2), 16) / 255)
                .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
                .reduce((sum, part, i) => sum + part * [0.2126, 0.7152, 0.0722][i]!, 0),
        )
        .sort((a, b) => a - b);
    return (bright! + 0.05) / (dim! + 0.05);
}

for (const scheme of ['light', 'dark'] as const) {
    test(`系统菜单里指着的那一项看得出来：${scheme}`, () => {
        const { accent, popover } = theme.cssVars[scheme];
        expect(contrast(accent, popover)).toBeGreaterThan(1.2);
    });
}

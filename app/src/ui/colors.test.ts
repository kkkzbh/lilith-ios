import { expect, test } from 'nsh/test';
import { colorsOf, type PaletteName, PALETTES } from './palettes';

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

for (const palette of Object.keys(PALETTES) as PaletteName[]) {
    for (const scheme of ['light', 'dark'] as const) {
        const colors = colorsOf(palette, scheme);
        test(`系统菜单里指着的那一项看得出来：${palette} ${scheme}`, () => {
            expect(contrast(colors.accent, colors.popover)).toBeGreaterThan(1.15);
        });
        test(`字在自己的底上看得清：${palette} ${scheme}`, () => {
            for (const [words, ground, least] of [
                [colors.foreground, colors.background, 7],
                [colors.foreground, colors.panel, 7],
                [colors['secondary-foreground'], colors.muted, 4.5],
                [colors['muted-foreground'], colors.card, 4],
                [colors['mine-foreground'], colors.mine, 7],
                [colors['theirs-foreground'], colors.theirs, 7],
                [colors.destructive, colors.card, 4.5],
                [colors.card, colors.line, 5],
            ] as const) {
                expect(contrast(words, ground)).toBeGreaterThan(least);
            }
        });
    }
}

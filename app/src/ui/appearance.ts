/**
 * 这台设备上用哪套主题、亮还是暗，存在本机。她说话的气泡在冰蓝里用皮肤的颜色，皮肤就是照它配的；绯红里用主题自己的，
 * 才和别处协调。
 *
 * 换的时候颜色在半秒里慢慢变过去：每一帧给 nsh 一份调好的颜色。图标是照颜色现画的图，一帧换一张会闪，只在走到一半时换
 * 一次。
 */
import {
    colorScheme,
    effect,
    reduceMotion,
    setColorScheme,
    setTheme,
    signal,
    Storage,
    untracked,
} from 'nsh';
import type { AppBubble } from '../../../src/host/app/contract';
import theme from '../../theme.json';
import { agent } from '../bot/chat';
import { recall } from '../bot/kept';
import { eased, RECOLOR_MS } from './motion';
import { colorsOf, type PaletteName, PALETTES } from './palettes';

export type SchemeChoice = 'system' | 'light' | 'dark';
export interface Appearance {
    readonly palette: PaletteName;
    readonly scheme: SchemeChoice;
}
type Colors = ReturnType<typeof colorsOf>;
type Scheme = 'light' | 'dark';

const STORED = 'appearance';
const SCHEMES: readonly SchemeChoice[] = ['system', 'light', 'dark'];
/** 画成图的，换一次就要重新画一张。 */
const DRAWN: ReadonlySet<string> = new Set(['icon-line', 'icon-shade', 'ink']);

/** 对方换了以后，这么久之内的变化都算他换的（毫秒）。 */
const ANSWER_MS = 300;

const chosen = signal<Appearance>({ palette: 'ice', scheme: 'system' });
export const appearance = (): Appearance => chosen();
/** 换过几次，每换一次一道影子从窗口上扫过去。 */
export const recolored = signal(0);

/** 照这个来；用系统的还是自己定的亮暗，也告诉系统。 */
function choose(next: Appearance): void {
    chosen.set(next);
    setColorScheme(next.scheme);
}

/** 换主题或者亮暗，记在这台设备上。 */
export function wear(change: Partial<Appearance>): void {
    const next = { ...untracked(chosen), ...change };
    void Storage.setItem(STORED, JSON.stringify(next));
    if (JSON.stringify(next) === JSON.stringify(untracked(chosen))) return;
    choose(next);
    recolored.update((times) => times + 1);
}

const tokensOf = (bubble: AppBubble): Partial<Colors> => ({
    theirs: bubble.surface,
    'theirs-foreground': bubble.text,
    'theirs-line': bubble.line,
    'theirs-shade': bubble.shade,
});

/** 这套主题现在的全部颜色。 */
function dressed(palette: PaletteName, scheme: Scheme): Colors {
    const colors = colorsOf(palette, scheme);
    const bubble = palette === 'ice' ? agent()?.bubble : null;
    return bubble ? { ...colors, ...tokensOf(bubble[scheme]) } : colors;
}

const show = (light: Colors, dark: Colors) =>
    setTheme({ cssVars: { ...theme.cssVars, light, dark } });

const parts = (color: string) =>
    [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
/** 两个颜色之间，走到了几成。 */
function mix(from: string, to: string, share: number): string {
    const [a, b] = [parts(from), parts(to)];
    const mixed = a.map((part, at) => Math.round(part + (b[at]! - part) * share));
    return `#${mixed.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}
function between(from: Colors, to: Colors, share: number): Colors {
    const mixed = Object.entries(to).map(([name, color]) => {
        const before = from[name as keyof Colors];
        if (DRAWN.has(name)) return [name, share < 0.5 ? before : color];
        return [name, mix(before, color, share)];
    });
    return Object.fromEntries(mixed) as Colors;
}

/** 从打开 App 起一直跟着：先换回上次选的，之后对方改了、皮肤换了、系统变了都照着变。 */
export function followAppearance(): void {
    void recall<Appearance>(STORED, (kept) => {
        if (kept && kept.palette in PALETTES && SCHEMES.includes(kept.scheme)) choose(kept);
    });
    let seen = untracked(recolored);
    /** 对方上次是什么时候换的。 */
    let changedAt = -Infinity;
    let worn: Colors | null = null;
    let shown = '';
    let frame = 0;
    effect(() => {
        const { palette } = chosen();
        const [light, dark] = [dressed(palette, 'light'), dressed(palette, 'dark')];
        const to = colorScheme() === 'dark' ? dark : light;
        const times = recolored();
        untracked(() => {
            if (times !== seen) changedAt = performance.now();
            seen = times;
            const next = JSON.stringify([light, dark, to === dark]);
            if (next === shown) return;
            shown = next;
            cancelAnimationFrame(frame);
            const from = worn;
            worn = to;
            // 换了亮暗，系统过一会儿才报过来
            const byHand = performance.now() - changedAt < ANSWER_MS;
            if (!from || !byHand || reduceMotion()) return show(light, dark);
            const start = performance.now();
            const step = () => {
                const share = Math.min(1, (performance.now() - start) / RECOLOR_MS);
                if (share === 1) {
                    worn = to;
                    return show(light, dark);
                }
                worn = between(from, to, eased(share));
                show(worn, worn);
                frame = requestAnimationFrame(step);
            };
            step();
        });
    });
}

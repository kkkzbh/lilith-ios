/** 语气对应的颜色。 */
import type { AppTone } from '../../../src/host/app/contract';

/** 字的颜色；平常的由用它的地方定。 */
export const WORDS: Readonly<Record<AppTone, string>> = {
    muted: 'text-muted-foreground',
    running: 'text-primary-strong',
    good: 'text-success',
    warn: 'text-warning',
    danger: 'text-destructive',
};
/** 盖上去的章，一圈线和字同一个颜色。 */
export const EDGES: Readonly<Record<AppTone, string>> = {
    muted: 'border-muted-foreground',
    running: 'border-primary-strong',
    good: 'border-success',
    warn: 'border-warning',
    danger: 'border-destructive',
};
/** 时刻表里时刻那一格的底色。 */
export const GROUNDS: Readonly<Partial<Record<AppTone, string>>> = {
    running: 'bg-primary/24',
    warn: 'bg-warning/18',
    danger: 'bg-destructive/18',
};
/** 前面那个小方块的颜色。 */
export const FILLS: Readonly<Record<AppTone, string>> = {
    muted: 'bg-muted-foreground',
    running: 'bg-primary',
    good: 'bg-success',
    warn: 'bg-warning',
    danger: 'bg-destructive',
};

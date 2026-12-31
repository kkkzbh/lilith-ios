/** 两套主题的颜色。冰蓝是 App 自己的那一份 `theme.json`，绯红只换颜色；同一个名字在两边管的是同一件事。 */
import theme from '../../theme.json';

export type PaletteName = 'ice' | 'crimson';
type Colors = typeof theme.cssVars.light;

/** 名字和里面说的颜色，给选主题的那一页用。 */
export const PALETTES: Readonly<
    Record<PaletteName, { readonly name: string; readonly note: string }>
> = {
    ice: { name: '冰蓝', note: '白发、影子蓝和墨线' },
    crimson: { name: '绯红', note: '浅粉、炭灰和红点' },
};

const CRIMSON: Readonly<Record<'light' | 'dark', Colors>> = {
    light: {
        background: '#fff7f9',
        foreground: '#211b1d',
        card: '#ffffff',
        'card-foreground': '#211b1d',
        popover: '#ffffff',
        'popover-foreground': '#211b1d',
        primary: '#3a3134',
        'primary-foreground': '#ffffff',
        secondary: '#fff1f4',
        'secondary-foreground': '#6d5b60',
        muted: '#fff1f4',
        'muted-foreground': '#7d6a70',
        accent: '#ffe3e9',
        'accent-foreground': '#211b1d',
        destructive: '#b7333f',
        success: '#2f8a57',
        warning: '#b07800',
        border: '#f2dde2',
        input: '#bca7ad',
        ring: '#3a3134',
        line: '#2a2325',
        shade: '#fbd3dc',
        mine: '#ffe3e9',
        'mine-foreground': '#211b1d',
        'mine-line': '#2a2325',
        'mine-shade': '#f3bcc8',
        theirs: '#ffffff',
        'theirs-foreground': '#211b1d',
        'theirs-line': '#2a2325',
        'theirs-shade': '#fbd3dc',
        'primary-strong': '#3a3134',
        panel: '#ffe3e9',
        tone: '#ffe3e9',
        stripe: '#fff1f4',
        blank: '#ffffff',
        'icon-line': '#2a2325',
        'icon-shade': '#f6b9c5',
        ink: '#211b1d',
    },
    dark: {
        background: '#161515',
        foreground: '#f7f4f4',
        card: '#2a2727',
        'card-foreground': '#f7f4f4',
        popover: '#2a2727',
        'popover-foreground': '#f7f4f4',
        primary: '#dcd5d5',
        'primary-foreground': '#211b1d',
        secondary: '#353030',
        'secondary-foreground': '#bab2b2',
        muted: '#353030',
        'muted-foreground': '#a39a9a',
        accent: '#453f3f',
        'accent-foreground': '#f7f4f4',
        destructive: '#f0737e',
        success: '#7fcfa3',
        warning: '#e0b45c',
        border: '#433d3d',
        input: '#6a5f5f',
        ring: '#dcd5d5',
        line: '#c4bcbc',
        shade: '#121010',
        mine: '#453f3f',
        'mine-foreground': '#f7f4f4',
        'mine-line': '#d8d0d0',
        'mine-shade': '#2b2626',
        theirs: '#2a2727',
        'theirs-foreground': '#f7f4f4',
        'theirs-line': '#c4bcbc',
        'theirs-shade': '#121010',
        'primary-strong': '#dcd5d5',
        panel: '#1d1b1b',
        tone: '#242121',
        stripe: '#453f3f',
        blank: '#2a2727',
        'icon-line': '#dcd5d5',
        'icon-shade': '#6a5f5f',
        ink: '#f7f4f4',
    },
};

/** 一套主题在亮或者暗的时候的全部颜色。 */
export const colorsOf = (palette: PaletteName, scheme: 'light' | 'dark'): Colors =>
    palette === 'ice' ? theme.cssVars[scheme] : CRIMSON[scheme];

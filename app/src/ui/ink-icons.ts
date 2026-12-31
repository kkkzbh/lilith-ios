/**
 * 自己画的小图标，画法和气泡一样：一圈墨线，右下角一道硬边的影子。
 *
 * 每个图标只写两样，画在 24×24 的格子里：`shape` 是封闭的外形，影子由 `ink-icon.tsx` 按它算出来；`lines` 是
 * 外形之外的线。箭头、叉、加号这类只有几笔的功能图标没有外形，直接用图标库的。
 */
export interface InkDrawing {
    /** 封闭的外形，可以有几块。 */
    readonly shape: string;
    /** 其余的线。 */
    readonly lines?: string;
}

/** 文件图标的纸，右上角折起。 */
const PAPER =
    'M7 2.5h7.5L20 8v12a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5z';
const FOLD = 'M14.5 2.5V8H20';

export const INK_DRAWINGS = {
    tasks: {
        shape: 'M6 4.5h12A1.5 1.5 0 0 1 19.5 6v13.5A1.5 1.5 0 0 1 18 21H6a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 6 4.5z',
        lines: 'M9 2.8v3.4M15 2.8v3.4M8.5 13.2l2.6 2.6 4.6-5.2',
    },
    schedules: {
        shape: 'M12 5.5a7.5 7.5 0 0 1 0 15a7.5 7.5 0 0 1 0-15z',
        lines: 'M12 9.2V13l2.6 1.8M2.8 6.6l3.6-3.4M21.2 6.6l-3.6-3.4',
    },
    minding: {
        shape: 'M7.2 15.5a4.3 4.3 0 0 1-.7-8.5A5.6 5.6 0 0 1 17.2 6a4.8 4.8 0 0 1 .3 9.5Z',
        lines: 'M9.3 18.7a.9.9 0 1 0 .01 0M6 21.2a.4.4 0 1 0 .01 0',
    },
    memory: {
        shape: 'M6 3h12a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 18 21H6a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 6 3z',
        lines: 'M8.5 3v18M12.5 3v7.2l2.2-1.8 2.2 1.8V3',
    },
    activities: {
        shape: 'M4.5 4.5h15A1.5 1.5 0 0 1 21 6v12a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V6a1.5 1.5 0 0 1 1.5-1.5z',
        lines: 'M6 12.2h2.8l2-4 2.6 7.6 2-3.6H18',
    },
    settings: {
        shape: 'M11.2 2.9a1.6 1.6 0 0 1 1.6 0l6.6 3.8a1.6 1.6 0 0 1 .8 1.4v7.8a1.6 1.6 0 0 1-.8 1.4l-6.6 3.8a1.6 1.6 0 0 1-1.6 0l-6.6-3.8a1.6 1.6 0 0 1-.8-1.4V8.1a1.6 1.6 0 0 1 .8-1.4z',
        lines: 'M12 8.8a3.2 3.2 0 0 1 0 6.4a3.2 3.2 0 0 1 0-6.4z',
    },
    models: {
        shape: 'M7.5 6h9A1.5 1.5 0 0 1 18 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 16.5v-9A1.5 1.5 0 0 1 7.5 6z',
        lines: 'M9.5 2.8V6M14.5 2.8V6M9.5 18v3.2M14.5 18v3.2M2.8 9.5H6M2.8 14.5H6M18 9.5h3.2M18 14.5h3.2M10.2 10.2h3.6v3.6h-3.6z',
    },
    channels: {
        shape: 'M5 3.5h14a2 2 0 0 1 2 2V15a2 2 0 0 1-2 2h-6.5L8 21v-4H5a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2z',
        lines: 'M8 10.3h.01M12 10.3h.01M16 10.3h.01',
    },
    computers: {
        shape: 'M4.5 4h15A1.5 1.5 0 0 1 21 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 14.5v-9A1.5 1.5 0 0 1 4.5 4z',
        lines: 'M12 16v4.2M7.8 20.2h8.4',
    },
    devices: {
        shape: 'M4.5 3.5h11A1.5 1.5 0 0 1 17 5v3.5h2.5A1.5 1.5 0 0 1 21 10v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19V5a1.5 1.5 0 0 1 1.5-1.5z',
        lines: 'M17 8.5h-3.5A1.5 1.5 0 0 0 12 10v10.5M16.5 17.6h.01M7.5 17.6h.01',
    },
    edit: {
        shape: 'M4.2 20l1-4.9L16 4.3a1.9 1.9 0 0 1 2.7 0l1.2 1.2a1.9 1.9 0 0 1 0 2.7L9.1 19z',
        lines: 'M13.7 6.6l3.9 3.9M5.2 15.1l3.9 3.9',
    },
    pause: {
        shape: 'M6.5 4.5h2A1.3 1.3 0 0 1 9.8 5.8v12.4a1.3 1.3 0 0 1-1.3 1.3h-2a1.3 1.3 0 0 1-1.3-1.3V5.8a1.3 1.3 0 0 1 1.3-1.3zM15.5 4.5h2a1.3 1.3 0 0 1 1.3 1.3v12.4a1.3 1.3 0 0 1-1.3 1.3h-2a1.3 1.3 0 0 1-1.3-1.3V5.8a1.3 1.3 0 0 1 1.3-1.3z',
    },
    play: {
        shape: 'M7 5.7v12.6a1.2 1.2 0 0 0 1.8 1l10.4-6.3a1.2 1.2 0 0 0 0-2L8.8 4.7a1.2 1.2 0 0 0-1.8 1z',
    },
    search: {
        shape: 'M10.5 3.5a7 7 0 0 1 0 14a7 7 0 0 1 0-14z',
        lines: 'M15.6 15.6l5.4 5.4',
    },
    stickers: {
        shape: 'M12 3a9 9 0 0 1 0 18a9 9 0 0 1 0-18z',
        lines: 'M9 10h.01M15 10h.01M8 14.2a5 5 0 0 0 8 0',
    },
    skills: {
        shape: 'M11 4c1 5 3 7 8 8-5 1-7 3-8 8-1-5-3-7-8-8 5-1 7-3 8-8z',
        lines: 'M19 2.8v4.4M16.8 5h4.4',
    },
    tools: {
        shape: 'M4.5 8h15A1.5 1.5 0 0 1 21 9.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-9A1.5 1.5 0 0 1 4.5 8z',
        lines: 'M8.5 8V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V8M3 13.2h18M12 11.6v3.2',
    },
    server: {
        shape: 'M4.5 3.5h15v7h-15zM4.5 13.5h15v7h-15z',
        lines: 'M8 7h.01M8 17h.01',
    },
    password: {
        shape: 'M5.5 10.5h13A1.5 1.5 0 0 1 20 12v7.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19.5V12a1.5 1.5 0 0 1 1.5-1.5z',
        lines: 'M7.5 10.5v-3a4.5 4.5 0 0 1 9 0v3M12 14.3v2.9',
    },
    file: { shape: PAPER, lines: FOLD },
    text: { shape: PAPER, lines: `${FOLD}M9 13h7M9 17h5` },
    sheet: { shape: PAPER, lines: `${FOLD}M9 12h7.5v6H9zM12.8 12v6M9 15h7.5` },
    slides: { shape: PAPER, lines: `${FOLD}M9.5 18v-3M12.8 18v-6M16 18v-4` },
    code: { shape: PAPER, lines: `${FOLD}M11 12l-2 2.8 2 2.8M14.5 12l2 2.8-2 2.8` },
    audio: { shape: PAPER, lines: `${FOLD}M9.5 14v2M12 12v6M14.5 13.4v3.2M17 14.4v1.2` },
    video: { shape: PAPER, lines: `${FOLD}M11 11.8v5.8l4.6-2.9z` },
    archive: { shape: PAPER, lines: `${FOLD}M10.5 2.5v2M10.5 7v2M10.5 11.5v2M9.2 16h2.6v2.6H9.2z` },
} satisfies Record<string, InkDrawing>;

export type InkIconName = keyof typeof INK_DRAWINGS;

/** Lilith 给的名字；不认识的为 null。 */
export const inkNamed = (name: string | undefined): InkIconName | null =>
    name !== undefined && Object.hasOwn(INK_DRAWINGS, name) ? (name as InkIconName) : null;

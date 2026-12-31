/**
 * 字的大小，存在这台设备上：设置里挑，电脑上也能按 Ctrl 加加号、减号，Ctrl+0 回到原来。nsh 没有把整个界面一起放大的办法给
 * App 用，这里只放大字，框和图标不变。
 */
import { fontScale, keymap, platform, setFontScale, signal, Storage, untracked } from 'nsh';

const STORED = 'zoom';
/** 能调到几倍。 */
export const LEVELS = [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6];
const NORMAL = LEVELS.indexOf(1);

/** 现在是第几档。 */
const level = signal(NORMAL);
export const zoomed = (): number => level();
/** 系统设置里的文字大小，在它上面再放大。 */
let system = 1;

function show(next: number): void {
    const now = Math.min(Math.max(next, 0), LEVELS.length - 1);
    level.set(now);
    setFontScale(now === NORMAL ? 'system' : system * LEVELS[now]!);
}

/** 换成第几档，超出范围时取最接近的。 */
export function zoomTo(next: number): void {
    show(next);
    void Storage.setItem(STORED, String(LEVELS[untracked(level)]));
}

/** 换回上次的大小，听着快捷键。在界面的入口里叫一次。 */
export function followZoom(): void {
    system = untracked(fontScale);
    void Storage.getItem(STORED).then((kept) => {
        const last = LEVELS.indexOf(Number(kept));
        if (last >= 0) show(last);
    });
    if (!platform.desktop) return;
    const turn = (by: number) => () => zoomTo(untracked(level) + by);
    keymap.bind(
        {
            'mod+=': turn(1),
            // 加号和等号在同一个键上，按着 Shift 的也算
            'mod+shift+=': turn(1),
            'mod+-': turn(-1),
            'mod+0': () => zoomTo(NORMAL),
        },
        { scope: 'app' },
    );
}

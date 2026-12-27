/**
 * 电脑上按 Ctrl 加加号、减号调整字的大小，Ctrl+0 回到原来，下次打开还是这么大。nsh 没有把整个界面一起放大的办法给 App 用，
 * 这里只放大字，框和图标不变。
 */
import { fontScale, keymap, platform, setFontScale, Storage, untracked } from 'nsh';

const STORED = 'zoom';
/** 能调到几倍。 */
const LEVELS = [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6];
const NORMAL = LEVELS.indexOf(1);

/** 换回上次的大小，听着快捷键。在界面的入口里叫一次。 */
export function followZoom(): void {
    if (!platform.desktop) return;
    /** 系统设置里的文字大小，在它上面再放大。 */
    const system = untracked(fontScale);
    let level = NORMAL;
    const show = (next: number) => {
        level = Math.min(Math.max(next, 0), LEVELS.length - 1);
        setFontScale(level === NORMAL ? 'system' : system * LEVELS[level]!);
    };
    const turn = (next: number) => {
        show(next);
        void Storage.setItem(STORED, String(LEVELS[level]));
    };
    void Storage.getItem(STORED).then((kept) => {
        const last = LEVELS.indexOf(Number(kept));
        if (last >= 0) show(last);
    });
    const larger = () => turn(level + 1);
    keymap.bind(
        {
            'mod+=': larger,
            // 加号和等号在同一个键上，按着 Shift 的也算
            'mod+shift+=': larger,
            'mod+-': () => turn(level - 1),
            'mod+0': () => turn(NORMAL),
        },
        { scope: 'app' },
    );
}

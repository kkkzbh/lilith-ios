/** 鼠标在不在她身上，和是不是正在她身上的小输入框里打字。 */
import { batch, signal } from 'nsh';

/** 从她身上移到小输入框的路上，会离开这么一会儿（毫秒）。 */
const GRACE_MS = 180;

const inside = signal(false);
/** 按了 Esc，不要这个框了：鼠标离开过再回来才算。 */
const waved = signal(false);
/** 鼠标在她身上，或者在小输入框上。 */
export const over = () => inside() && !waved();
/** 点进了小输入框，她的窗口这时才要键盘。 */
export const typing = signal(false);

let leaving: ReturnType<typeof setTimeout> | undefined;

export function stay(): void {
    clearTimeout(leaving);
    inside.set(true);
}

export function wander(): void {
    clearTimeout(leaving);
    leaving = setTimeout(
        () =>
            batch(() => {
                inside.set(false);
                waved.set(false);
            }),
        GRACE_MS,
    );
}

/** 鼠标可能就停在框上，框没了收不到它离开，所以当作它正在离开；其实还在她身上的，会再进来一次。 */
export function wave(): void {
    waved.set(true);
    wander();
}

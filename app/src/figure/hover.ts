/** 鼠标在不在她身上，和是不是正在她身上的小输入框里打字。 */
import { signal } from 'nsh';

/** 从她身上移到小输入框的路上，会离开这么一会儿（毫秒）。 */
const GRACE_MS = 180;

/** 鼠标在她身上，或者在小输入框上。 */
export const over = signal(false);
/** 点进了小输入框，她的窗口这时才要键盘。 */
export const typing = signal(false);

let leaving: ReturnType<typeof setTimeout> | undefined;

export function stay(): void {
    clearTimeout(leaving);
    over.set(true);
}

export function wander(): void {
    clearTimeout(leaving);
    leaving = setTimeout(() => over.set(false), GRACE_MS);
}

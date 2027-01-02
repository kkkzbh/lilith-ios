/** 整个窗口里碰下来过几次：点了别处就收起的，靠它知道。里面的先听到，这里后听到。 */
import { signal } from 'nsh';

const times = signal(0);
export const touched = () => times();
/** 最外面听到一次碰下来。 */
export const countTouch = (): void => times.update((count) => count + 1);

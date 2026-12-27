/**
 * App 里打开的网页对 App 说的话，听哪些。
 *
 * 页里嵌着的别的网页（例如放大看的一张卡片）也能用同一条路说，App 分不出是谁说的，所以能让它做什么按打开的是哪一页定，
 * 不看说了什么。
 */
import type { AppPageMessage } from '../../../src/host/app/contract';
import type { WebRoute } from '../routes';

const CLOSE: AppPageMessage = 'close';
const OPEN = 'open ' satisfies AppPageMessage;
/** 系统的浏览器只打开网页，别的程序和本机的文件都不开。 */
const OUTSIDE = /^open https?:\/\/\S+$/i;

/** 要 App 做的：回去，或者用系统的浏览器打开一个网页；不听的为 null。 */
export function wishOf(
    said: string,
    { file, outside }: Pick<WebRoute, 'file' | 'outside'>,
): 'close' | { readonly open: string } | null {
    // 任务做出来的文件也开在这里，里面的网页说的都不算
    if (file !== null) return null;
    if (said === CLOSE) return 'close';
    return outside && OUTSIDE.test(said) ? { open: said.slice(OPEN.length) } : null;
}

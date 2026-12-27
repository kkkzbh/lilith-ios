/** 滚轮转了多少。 */
import type { WheelEvent } from 'nsh';

/** 真鼠标的滚轮转一格算多少，和 Linux 上的 Chrome 一样，在网页里和 App 里转一格放大得一样多。 */
export const NOTCH = 120;

/** 上下转了多少，往下是正的。触控板给的本来就是距离。 */
export const turned = ({ delta, deltaMode }: Pick<WheelEvent, 'delta' | 'deltaMode'>): number =>
    delta.y * (deltaMode === 'lines' ? NOTCH : 1);

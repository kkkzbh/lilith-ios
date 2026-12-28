/** 一块画在哪里。 */
import type { AppBlock } from '../../../src/host/app/contract';
import type { Desk } from './desk';

/** 整页、对话里的面板，或者她提问的气泡：能填的和能点的画法不一样。 */
export type Where = 'page' | 'panel' | 'ask';

export interface Place {
    readonly desk: Desk;
    readonly where: Where;
    /** 外面套了几层格子，里面的格子线细一些。 */
    readonly depth: number;
    /** 从最外面数过来的名字，同一串里不重复，内容换新后不变。 */
    readonly path: string;
    /** 这一页里只有一份太长的列表；省略时不是。 */
    readonly alone?: () => boolean;
    /** 在一页的主角那一格里。 */
    readonly lead?: true;
    /** 在一行下面展开着：那一行已经说了是什么事，里面也不再套格子。 */
    readonly unfolded?: true;
    /** 四边不用再留空，外面已经留了。 */
    readonly flat?: true;
}

/** 画一块时拿到的。 */
export interface PartProps<Kind extends AppBlock['kind']> {
    readonly block: () => Extract<AppBlock, { readonly kind: Kind }>;
    readonly at: Place;
    /** 同一格里上面还有别的，要画一条线隔开。 */
    readonly below: () => boolean;
    /** 上面那一格的下边斜了多少，这一块的上边照着斜就接上了；0 是直的。 */
    readonly under: () => number;
}

/** 对话的卡片里，框都是圆的，铺到边的跟着裁掉；另开的页是斜切的格子，不圆。 */
export const roundedIn = ({ where }: Place): string =>
    where === 'page' ? '' : 'overflow-hidden rounded-[10px]';

/** 做着的那一个显示星芒；面板自己底下有斜纹，不用再画。 */
export const shining = ({ desk, where, path }: Place, which: string) =>
    where !== 'panel' && desk.slow() && desk.working(path, which);
/** 在做别的，这一个淡下去。 */
export const faded = ({ desk, path }: Place, which: string) =>
    desk.busy() && !desk.working(path, which);

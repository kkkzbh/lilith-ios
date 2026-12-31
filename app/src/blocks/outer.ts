/** 一页正在改的时候，那张表单的“保存”画在标题旁边：表单把怎么交告诉外面，自己不再画按钮。 */
import { context } from 'nsh';
import type { Tool } from '../ui/row-button';

export interface Submit {
    readonly label: string;
    /** 填全了，也没有正在做别的。 */
    readonly ready: () => boolean;
    readonly working: () => boolean;
    readonly submit: () => void;
}

/** 没有外面来画时为 null。 */
export const Outer = context<{
    readonly hold: (submit: Submit | null) => void;
    /** 交上去了。 */
    readonly done: () => void;
} | null>(null);

/** 标题写在第一张卡里的页，标题旁边的图标也画在那里。 */
export const Beside = context<() => readonly Tool[]>(() => []);

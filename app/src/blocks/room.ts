/** 放着内容的那一栏露出来多高，由能滚的那一栏给；键盘盖住的也算在内。0 是不知道。 */
import { context } from 'nsh';

export const Room = context<() => number>(() => 0);

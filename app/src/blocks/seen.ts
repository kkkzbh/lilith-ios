/** 内容所在的那一页是不是正看着：被盖住、App 在后台时，展开着的内容也不用跟着读。由打开那一页的地方给。 */
import { context } from 'nsh';

export const Seen = context<() => boolean>(() => true);

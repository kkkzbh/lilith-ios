import { fontScale } from 'nsh';

/** 写着一行字的框有多高：系统的字调大时跟着高，调小时不变，手指还按得准。 */
export const roomy = (height: number) => Math.round(height * Math.max(1, fontScale()));

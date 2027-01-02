/** 对话以外的一页：里面的内容，和外面那一层照着写的标题、能做的事。 */
import type { JSX } from 'nsh';
import type { AppButton, AppRefresh } from '../../../src/host/app/contract';
import type { BlockHost } from '../blocks/desk';
import type { Tool } from '../ui/row-button';

/**
 * 内容只建一次，跟着这一页走，不跟着画它的那一栏走：窗口变宽变窄时整个挪过去，填到一半的字、滚到哪里都还在。
 */
export interface Sheet {
    readonly title: () => string;
    /** 从这一页再打开一页时，返回按钮上写的；没有时是标题。 */
    readonly back?: () => string | undefined;
    readonly steps: () => readonly AppButton[];
    /** 写在标题那一行最右边：里面的数是什么时候的，和再查一次。 */
    readonly refresh?: () => AppRefresh | undefined;
    /** 标题旁边的图标。 */
    readonly tools?: () => readonly Tool[];
    /** 这会儿返回不是离开这一页，是做这件事；没有时照常离开。 */
    readonly retreat?: () => (() => void) | undefined;
    /** 标题栏由内容自己画，外面一条都不留。 */
    readonly bare?: true;
    readonly host: BlockHost;
    readonly body: JSX.Element;
}

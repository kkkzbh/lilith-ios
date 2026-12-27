/** 右边一栏里的一页：里面的内容，和外面那一层照着写的标题、能做的事。 */
import type { JSX } from 'nsh';
import type { AppButton } from '../../../src/host/app/contract';
import type { BlockHost } from '../blocks/desk';

/**
 * 内容只建一次，跟着这一页走，不跟着画它的那一栏走：窗口变宽变窄时整个挪过去，填到一半的字、滚到哪里都还在。
 */
export interface Sheet {
    readonly title: () => string;
    /** 从这一页再打开一页时，返回按钮上写的；没有时是标题。 */
    readonly back?: () => string | undefined;
    readonly steps: () => readonly AppButton[];
    /** App 自己加在标题栏上的按钮。 */
    readonly tool?: () => JSX.Element;
    readonly host: BlockHost;
    readonly body: JSX.Element;
}

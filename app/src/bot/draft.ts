/** 写了、还没发出去的话和带上的文件。和要送的存在一起，见 `chat.ts`：关掉 App 再打开还在。 */
import { batch, signal } from 'nsh';
import type { Attachment } from './outbox';

export interface Draft {
    readonly text: string;
    readonly files: readonly Attachment[];
}
export const BLANK: Draft = { text: '', files: [] };

/** 输入框里现在写着什么。 */
export const draft = signal('');
/** 带上的文件。 */
export const attached = signal<readonly Attachment[]>([]);

/** 输入框里换成这些。 */
export function write({ text, files }: Draft): void {
    batch(() => {
        draft.set(text);
        attached.set(files);
    });
}

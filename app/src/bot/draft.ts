/** 写了、还没发出去的话、带上的文件和回复的是哪一条。和要送的存在一起，见 `chat.ts`：关掉 App 再打开还在。 */
import { batch, signal } from 'nsh';
import type { AppQuoted } from '../../../src/host/app/contract';
import type { Attachment } from './outbox';

export interface Draft {
    readonly text: string;
    readonly files: readonly Attachment[];
    readonly quoted?: AppQuoted | null;
}
export const BLANK: Draft = { text: '', files: [], quoted: null };

/** 输入框里现在写着什么。 */
export const draft = signal('');
/** 带上的文件。 */
export const attached = signal<readonly Attachment[]>([]);
/** 回复的是哪一条；没在回复时为 null。 */
export const quoting = signal<AppQuoted | null>(null);

/** 现在写着的全部。 */
export const drafted = (): Draft => ({ text: draft(), files: attached(), quoted: quoting() });

/** 输入框里换成这些。 */
export function write({ text, files, quoted = null }: Draft): void {
    batch(() => {
        draft.set(text);
        attached.set(files);
        quoting.set(quoted);
    });
}

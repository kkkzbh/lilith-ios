/** 复制一段字，并且记着刚复制的是哪一处：按了的按钮换个样子，过一会儿再换回来。 */
import { Clipboard, signal } from 'nsh';

/** 换了样子以后留多久（毫秒）。 */
const COPIED_MS = 1500;
const latest = signal('');
let forgetting: ReturnType<typeof setTimeout> | undefined;

/** `key` 分得清是哪一处，不写时就是这段字。 */
export async function copy(text: string, key = text): Promise<void> {
    await Clipboard.writeText(text);
    latest.set(key);
    clearTimeout(forgetting);
    forgetting = setTimeout(() => latest.set(''), COPIED_MS);
}

export const justCopied = (key: string): boolean => latest() === key;

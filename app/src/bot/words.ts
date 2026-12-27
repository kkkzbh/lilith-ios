/** 一条消息用几个字怎么写：系统通知里，和站在桌面上的她的气泡里。 */
import type { AppItem } from '../../../src/host/app/contract';
import { onlyWords } from '../../../src/host/app/words';

/** 去掉 Markdown 的记号，只留字。 */
export function plain(text: string): string {
    return text
        .replace(/^(#{1,6}|>)\s+|^```.*$/gm, '')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\*\*|__|~~|`/g, '')
        .replace(/\n{2,}/g, '\n')
        .trim();
}

/** 一条消息在通知里怎么写。 */
export function noticeOf({ kind, text, files, card }: AppItem): string {
    if (kind === 'sticker') return '[表情]';
    if (card) return card.title || card.from || '';
    const words = plain(text);
    if (words) return words;
    if (kind === 'voice') return '[语音]';
    return files.map(({ name, preview }) => (preview ? '[图片]' : `[文件] ${name}`)).join('\n');
}

/** 一条消息在气泡里写得下的话；只有图片、按钮这些时为空。 */
export function wordsIn({ card, text }: AppItem): string {
    return plain(card ? (onlyWords(card) ?? '') : text);
}

/** 气泡里放不下的那部分叫什么，例如“一张图片”；都放得下时为 null。 */
export function besides({ kind, files, card }: AppItem): string | null {
    if (kind === 'sticker') return '一张表情包';
    if (kind === 'choice') return '几个选项';
    if (card) {
        const what = card.kind === 'ask' ? '一个要你确认的请求' : '一张卡片';
        return card.title ? `${what}《${card.title}》` : what;
    }
    if (kind === 'voice' || files.length === 0) return null;
    const what = files.every(({ preview }) => preview) ? '张图片' : '个文件';
    return `${files.length === 1 ? '一' : files.length}${what}`;
}

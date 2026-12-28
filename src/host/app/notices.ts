/** 新到的话里哪些要提醒对方，通知里怎么写。App 和 Bot 共用：App 开着时自己判断，看不见时由 Bot 替它判断。 */
import type { AppItem } from './contract.js';

/** 在别处说过话之后，这么久之内（毫秒）的回话都在那边看。 */
const ELSEWHERE_MS = 5 * 60_000;

/**
 * 从现在起跟着新到的话走。
 *
 * 也发到了聊天软件的由那边提醒；看着游戏说的已经出过声；刚在网页或者手机上说过话的，回话就在他眼前。时间都是 Bot 记下的，只互相比，和这台设备的钟
 * 差多少没有关系。
 *
 */
export class Unseen {
    /** 最近一次在别处说话的时间；之后又从这里说过话，回话就该在这里看，不再算。 */
    private elsewhere = -Infinity;

    /**
     * 新到的一批。别处来的每一批都要交给它，它才知道对方在别处说过什么。
     *
     * @returns 里面还没看到的；到点的提醒总算没看到。
     */
    among(items: readonly AppItem[]): readonly AppItem[] {
        return items.filter(({ side, kind, via, at, spoken }) => {
            if (side === 'mine') this.elsewhere = at;
            if (kind === 'reminder') return true;
            return side === 'theirs' && !via && !spoken && at - this.elsewhere > ELSEWHERE_MS;
        });
    }

    /** 从这里说了一句。 */
    saidHere(): void {
        this.elsewhere = -Infinity;
    }
}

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

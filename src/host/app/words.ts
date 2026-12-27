/** 一张卡片上写着的话。App 和 Bot 共用，气泡里写的和念出来的是同一份。 */
import type { AppCard } from './contract.js';

/**
 * 只有几句话的卡片写了什么，例如签到的结果：气泡里就放得下，也念得出来。
 *
 * @param card - 卡片。
 * @returns 写着的话，Markdown；上面还有按钮、图片这类别的东西时为 null。
 */
export function onlyWords({ blocks }: AppCard): string | null {
    const words = blocks.map((block) => (block.kind === 'markdown' ? block.text : null));
    return words.length > 0 && !words.includes(null) ? words.join('\n') : null;
}

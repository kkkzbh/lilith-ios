/**
 * 打开外面的网页。iPhone 上开在 App 里面，关掉就回到对话；有 App 认得这个网址时交给它。盖不上去时照别的系统那样，交给系统的
 * 浏览器。
 */
import { openUrl, platform } from 'nsh';
import { Sheets } from 'lilith-native';

export function browse(url: string): void {
    const here = platform.os === 'ios' && /^https?:/i.test(url);
    void (here ? Sheets.browse(url).catch(() => openUrl(url)) : openUrl(url));
}

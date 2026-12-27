/** 打开外面的网页。iPhone 上开在 App 里面，关掉就回到对话；有 App 认得这个网址时交给它。 */
import { openUrl, platform } from 'nsh';
import { Sheets } from 'lilith-native';

export function browse(url: string): void {
    const opened =
        platform.os === 'ios' && /^https?:/i.test(url) ? Sheets.browse(url) : openUrl(url);
    void Promise.resolve(opened).catch((error) => console.warn(`没打开 ${url}：${String(error)}`));
}

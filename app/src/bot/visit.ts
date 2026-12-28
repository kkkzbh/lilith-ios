/** 网页是怎么打开的，由浏览器说。只在网页上有。 */
import { host } from 'nsh';

export interface Visit {
    /** 从哪里打开的，也就是 Lilith 的地址。 */
    readonly origin: string;
    /** 这个浏览器已经连着：密钥在脚本读不到的 Cookie 里，由服务端说。 */
    readonly paired: boolean;
    /**
     * 打开的是哪种链接：`pair` 是扫了添加设备的二维码，`setup` 是设置链接，`approve` 是扫了等着批准的新设备上的二维码。
     */
    readonly page: 'pair' | 'setup' | 'approve' | null;
    /** 链接里带着的码；不是上面几种，或者没写全时为 null。 */
    readonly code: string | null;
    /** 浏览器自报的信息，用来起名字。 */
    readonly agent: string;
}

export const visit = (): Promise<Visit> => host.call<Visit>('page.visit');

/** 交给装在这台设备上的 Lilith 接着做，见 `pages/invited.ts`。 */
export const openInApp = (link: string): Promise<void> => host.call('page.leave', { url: link });

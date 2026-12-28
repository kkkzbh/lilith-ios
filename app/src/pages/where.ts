/**
 * 网页上，地址栏跟着开着的页面走，浏览器的后退、前进和刷新都照它办。地址里依次写着 Lilith 给的每一页，例如
 * `#home,tasks,tasks/t1`：浏览器只记地址，写全了才回得到当时那几页。盖在上面的文件、图片和接管窗口没有自己的地址。
 */
import { effect, platform, untracked, UrlScheme } from 'nsh';
import { agent } from '../bot/chat';
import { visit as opening } from '../bot/visit';
import { isSide, openPages, split, visit } from '../routes';
import { approve } from './invited';

/** 井号后面写着的；连接、设置和批准的链接后面是码，不算，为 null。 */
const hashOf = (url: string | null): string | null => {
    if (url === null) return null;
    const [path, hash = ''] = url.split('#');
    return /\/(pair|setup|approve)$/.test(path!) ? null : hash;
};

/** 开着的这几页写成地址；只有对话时为空。 */
const written = (): string =>
    openPages()
        .flatMap((route) => (route.page === 'screen' ? [route.address] : []))
        .map((address) => encodeURIComponent(address).replaceAll('%2F', '/'))
        .join(',');

function read(hash: string): string[] {
    try {
        return hash.split(',').filter(Boolean).map(decodeURIComponent);
    } catch {
        // 手打的地址不一定合规矩
        return [];
    }
}

/** 从打开起一直跟着。在界面的入口里叫一次；不在浏览器里时什么也不做。 */
export function followAddress(): void {
    if (platform.os !== 'web') return;
    const go = ({ url }: { url: string | null }) => {
        const [hash, home] = [hashOf(url) ?? '', untracked(agent)?.home];
        if (home !== undefined && hash !== untracked(written)) visit(read(hash), home);
    };
    // 地址等一下就改写成开着的页面了，先问
    const opened = opening();
    UrlScheme.on('open', go);
    UrlScheme.on('change', go);
    let count = 0;
    effect(() => {
        // 哪一页是首页由 Lilith 说，说了才照地址打开
        if (!agent()) return;
        if (count === 0) {
            go({ url: UrlScheme.url() });
            // 扫了等着批准的新设备上的二维码打开的
            void opened.then(({ page, code }) => {
                if (page === 'approve' && code) void approve(code);
            });
        }
        const [pages, hash] = [openPages(), written()];
        untracked(() => {
            const deeper = count > 0 && pages.length > count;
            count = pages.length;
            if (hash === hashOf(UrlScheme.url())) return;
            // 推进来的页面自己就有一条记录；右边一栏展开和收起没有，在这里记，后退时照样回得去
            const push = deeper || (split() && !pages.some(isSide));
            UrlScheme.setUrl(hash ? `#${hash}` : '.', { history: push ? 'push' : 'replace' });
        });
    });
}

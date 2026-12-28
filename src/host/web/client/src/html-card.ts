/**
 * 智能体写的一张网页，网页和 App 都直接显示在对话里。它不归我们管，所以装进一份补全了的文档：禁止一切网络访问，
 * 图片和字体只能用 data: 地址；报告自己有多高，外面的框跟着调整。点右键没有后退、重新载入这些浏览器的菜单，选中了字时
 * 才留着，好复制。
 */

/** 卡片的最小、最大高度（像素），超出时在里面滚。 */
export const CARD_HEIGHT = { least: 48, most: 720, unknown: 160 } as const;

const POLICY = [
    "default-src 'none'",
    'img-src data: blob:',
    'media-src data: blob:',
    'font-src data:',
    "style-src 'unsafe-inline'",
    "script-src 'unsafe-inline'",
].join('; ');

const STYLE =
    'html,body{margin:0}:root{color-scheme:light dark}body{padding:12px 14px;font:14px/1.55 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#16132f;background:#fff}@media (prefers-color-scheme: dark){body{color:#f2f6fd;background:#1d2027}}';

/**
 * 装进完整的文档：已有 `<head>` 时加在它的开头，否则放在最前面。
 *
 * @param html - 智能体写的 HTML。
 * @param report - 一个 JavaScript 函数的源码，用高度（像素）调用它。
 * @returns 可以显示的文档。
 */
export function cardDocument(html: string, report: string): string {
    const head = [
        '<meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`,
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<style>${STYLE}</style>`,
        `<script>(()=>{const report=${report};const post=()=>report(Math.ceil(document.documentElement.scrollHeight));addEventListener("load",post);new ResizeObserver(post).observe(document.documentElement);post();addEventListener("contextmenu",(event)=>{if(!String(getSelection()))event.preventDefault()});})()</script>`,
    ].join('');
    const match = /<head[^>]*>/i.exec(html);
    if (!match) return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`;
    const at = match.index + match[0].length;
    return html.slice(0, at) + head + html.slice(at);
}

/** 报告的高度收进允许的范围；不是数字时为 null。 */
export function cardHeight(reported: unknown): number | null {
    const height = Number(reported);
    if (!Number.isFinite(height)) return null;
    return Math.min(Math.max(height, CARD_HEIGHT.least), CARD_HEIGHT.most);
}

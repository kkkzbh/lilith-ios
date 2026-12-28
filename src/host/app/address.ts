/** 服务端的地址怎么写。App 和服务端共用：设置里填的和连接时填的是同一套规则。 */

/**
 * 只在自己的网络里才有的主机：本机、局域网、Tailscale 这类虚拟局域网。它们多半没有证书，用 `http`；别的地址要经过
 * 外面的网络，只用 `https`。
 *
 * @param hostname - 主机名或者 IP，IPv6 带不带方括号都行。
 */
export function isPrivateHost(hostname: string): boolean {
    const host = hostname.toLowerCase().replace(/^\[|\]$|\.$/g, '');
    if (host.includes(':')) return host === '::1' || /^(f[cd]|fe[89ab])/.test(host);
    if (/^\d+(\.\d+){3}$/.test(host)) {
        const [a, b] = host.split('.').map(Number) as [number, number];
        return (
            a === 127 ||
            a === 10 ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            (a === 169 && b === 254) ||
            (a === 100 && b >= 64 && b <= 127)
        );
    }
    // 没有点的是局域网里的电脑名
    return !host.includes('.') || /\.(local|localhost|lan|internal|home\.arpa|ts\.net)$/.test(host);
}

/** Tailscale 分给设备的 IP。 */
export function isTailnet(address: string): boolean {
    const [a, b] = address.split('.').map(Number);
    if (/^\d+(\.\d+){3}$/.test(address)) return a === 100 && b! >= 64 && b! <= 127;
    return /^fd7a:115c:a1e0:/i.test(address);
}

/** 只有这台电脑自己连得上的主机。 */
export function isLoopback(hostname: string): boolean {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host === '::1' ||
        host.startsWith('127.')
    );
}

/** 设备入口缺省的端口。 */
export const DEVICE_PORT = 5145;

/**
 * 读出对方写的地址。没写 `http://`、`https://` 的，自己的网络里的主机当 `http`，也没写端口时补上设备入口的，别的当
 * `https`；写了的照写的。
 *
 * @param text - 例如 `192.168.1.5`、`lilith.example.com`，或者局域网、Tailscale 里的电脑名 `nas`。
 * @returns 网址；写得不像地址，或者带着用户名密码时为 null。
 */
export function readUrl(text: string): URL | null {
    const written = text.trim();
    if (written === '' || /\s/.test(written)) return null;
    const scheme = /^https?:\/\//i.test(written);
    if (!scheme && written.includes('://')) return null;
    const guess = scheme ? written : `http://${written}`;
    if (!URL.canParse(guess)) return null;
    const url = new URL(guess);
    if (url.hostname === '' || url.username || url.password) return null;
    if (scheme) return url;
    // 随便什么都读得成网址：中文变成 `xn--`，一串数字变成 IP。电脑名和 IP 只认照原样写的
    const literal = /^\[/.test(written) || written.toLowerCase().startsWith(url.hostname);
    if (!literal && !/\..*[a-z]/.test(url.hostname)) return null;
    if (!isPrivateHost(url.hostname)) return new URL(`https://${written}`);
    if (!/^[^/?#]*:\d+(?=[/?#]|$)/.test(written)) url.port = String(DEVICE_PORT);
    return url;
}

/** 这个地址会把密钥明文送出自己的网络。 */
export function isExposed(url: URL): boolean {
    return url.protocol === 'http:' && !isPrivateHost(url.hostname);
}

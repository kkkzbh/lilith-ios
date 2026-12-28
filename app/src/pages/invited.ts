/**
 * 从 App 外面打开的链接。App 没开着时由系统打开，开着时就用开着的窗口。
 *
 * - `lilith://chat`：回到对话，灵动岛上点一下就是它；
 * - `lilith://pair?to=<配对链接>`：配对的网页上点“打开 Lilith”带来的；
 * - `lilith://approve?code=<配对码>`：批准一台新设备，它的二维码用系统的相机扫了、在网页上点“打开 Lilith”带来的。
 *
 * 链接谁都能写，所以配对只认能连的地址，已经连着一个 Bot 时先问；批准的那一页上写着是哪台设备，要对方自己点允许。
 */
import { platform, UrlScheme } from 'nsh';
import { account, locked, readAgain, setAside, settled } from '../bot/account';
import { act } from '../bot/chat';
import { type Address, hostOf, readAddress, reasonOf } from '../bot/client';
import { complain, isJoining, join, type Trouble } from '../bot/joining';
import { pageAt } from '../bot/screens';
import { openScreen, seeLatest } from '../routes';
import { ask, tell } from '../ui/ask';
import { latestOnly } from './latest';

/** 从打开 App 起听着；`show` 把窗口提到前面。在界面的入口里叫一次。 */
export function startInvitations(show: () => void): void {
    // 网页上打开的是它自己的页面，见 `where.ts`
    if (platform.os === 'web') return;
    // 正问着对方时又点开一个，答完接着问新的
    const come = latestOnly(follow);
    UrlScheme.on('open', ({ url }) => {
        show();
        come(url);
    });
}

/** 该问的问过，就开始连；不等连上，这时又点开一个链接就能改连那个。 */
async function follow(link: string): Promise<void> {
    const url = URL.canParse(link) ? new URL(link) : null;
    if (url?.host === 'chat') return seeLatest();
    await (locked() ? readAgain() : settled());
    if (url?.host === 'approve') return approve(url.searchParams.get('code') ?? '');
    let address: Address;
    try {
        address = readAddress(url?.searchParams.get('to') ?? '');
    } catch (error) {
        return explain({ text: (error as Error).message });
    }
    const [current, problem] = [account(), locked()];
    // 连着的就是它，提到前面就够了
    if (current?.base === address.base || isJoining(address)) return;
    if (current && !(await agreed(address, `当前连接 ${hostOf(current.base)}`))) return;
    if (problem !== null && !(await agreed(address, `原来的密钥读取失败：${problem}`))) return;
    setAside();
    void join(address).then((why) => why && explain(why));
}

/** 打开那台设备的批准页；码不对、过期了时说一声。 */
export async function approve(code: string): Promise<void> {
    if (!account()) return explain({ text: '这台设备未连接 Lilith' });
    try {
        const { next } = await act('settings/applicant', [code]);
        if (next?.page === undefined) return;
        pageAt(next.page).replace(next);
        openScreen(next.page);
    } catch (error) {
        explain({ text: reasonOf(error) });
    }
}

/** 没连成：连接页上写着原因；看不到那一页时弹出来说。 */
function explain(why: Trouble): void {
    if (!account() && locked() === null) return complain(why);
    void tell(why.text);
}

const agreed = ({ base }: Address, now: string) =>
    ask(`改连 ${hostOf(base)}？`, { label: '改连' }, now);

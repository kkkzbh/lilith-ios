/**
 * 从 App 外面打开的链接。App 没开着时由系统打开，开着时就用开着的窗口。
 *
 * - `lilith://chat`：回到对话，灵动岛上点一下就是它；
 * - `lilith://pair?to=<连接地址>`：网页上点“在这台设备的客户端里打开”带来的。
 *
 * 链接谁都能写，所以配对只认能连的地址和一次性的配对码；已经连着一个 Bot 时先问，原来的密钥也不会给新的地址。
 */
import { UrlScheme } from 'nsh';
import { AlertDialog } from 'nsh/base';
import { account, locked, readAgain, setAside } from '../bot/account';
import { type Address, hostOf, readAddress } from '../bot/client';
import { complain, isJoining, join, type Trouble } from '../bot/joining';
import { backToChat } from '../routes';
import { ask } from '../ui/ask';
import { latestOnly } from './latest';

/** 从打开 App 起听着；`show` 把窗口提到前面。在界面的入口里叫一次。 */
export function startInvitations(show: () => void): void {
    // 正问着对方时又点开一个，答完接着问新的
    const come = latestOnly(follow);
    UrlScheme.on('open', ({ url }) => {
        show();
        come(url);
    });
}

/** 该问的问过，就开始连；不等连上，这时又点开一个链接就能改连那个。 */
async function follow(link: string): Promise<void> {
    if (URL.canParse(link) && new URL(link).host === 'chat') return backToChat();
    if (locked()) readAgain();
    let address: Address;
    try {
        address = readAddress(new URL(link).searchParams.get('to') ?? '');
    } catch (error) {
        return tell({ text: (error as Error).message });
    }
    const [current, problem] = [account(), locked()];
    // 连着的就是它，提到前面就够了
    if (current?.base === address.base || isJoining(address)) return;
    if (current && !(await agreed(address, `现在连着 ${hostOf(current.base)}。`))) return;
    if (problem !== null && !(await agreed(address, `原来连着的读不出来：${problem}`))) return;
    setAside();
    void join(address).then((why) => why && tell(why));
}

/** 没连成：连接页上写着原因；看不到那一页时弹出来说。 */
function tell(why: Trouble): void {
    if (!account() && locked() === null) return complain(why);
    void AlertDialog.show({ title: why.text, actions: [{ id: 'ok', label: '好' }] });
}

const agreed = ({ base }: Address, now: string) =>
    ask(`改连 ${hostOf(base)}？`, { label: '改连' }, now);

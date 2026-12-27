/** 新到的话里，对方多半还没看到的那些：系统通知和站在桌面上的她都只提醒这些。 */
import type { AppItem } from '../../../src/host/app/contract';

/** 在别处说过话之后，这么久之内（毫秒）的回话都在那边看。 */
const ELSEWHERE_MS = 5 * 60_000;

/**
 * 从现在起跟着新到的话走。每一批都要交给它，它才知道对方在别处说过什么。
 *
 * 也发到了聊天软件的由那边提醒；看着游戏说的已经出过声；刚在网页或者手机上说过话的，回话就在他眼前。时间都是 Bot 记下的，只互相比，和这台设备的钟
 * 差多少没有关系。
 *
 * @returns 挑出一批里还没看到的；到点的提醒总算没看到。
 */
export function unseenOnes(): (items: readonly AppItem[]) => readonly AppItem[] {
    let elsewhere = -Infinity;
    return (items) =>
        items.filter(({ side, kind, via, at, spoken }) => {
            if (side === 'mine') elsewhere = at;
            if (kind === 'reminder') return true;
            return side === 'theirs' && !via && !spoken && at - elsewhere > ELSEWHERE_MS;
        });
}

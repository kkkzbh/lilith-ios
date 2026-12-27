/**
 * 页面和卡片里填到一半的字。返回手势、点了灵动岛、系统关掉 App，那一页就没有了，填的字留在这里，再打开同一处时接着填；
 * 交上去了才删。和草稿存在一起，见 `chat.ts`。密码和验证码不留。
 */
import { signal } from 'nsh';

/** 一项里填到一半的。 */
interface Unfinished {
    /** 交给 Bot 时做的是哪件事，见约定的 `act`。 */
    readonly act: string;
    readonly label: string;
    /** 填之前原来写着什么；已经变了的话，填的是照着旧的改的，不再用。 */
    readonly from: string;
    readonly text: string;
}

/** 最多留这么多项，早的先丢。 */
const KEPT = 40;

export const unfinished = signal<readonly Unfinished[]>([]);

const others = (act: string, label: string) => (one: Unfinished) =>
    one.act !== act || one.label !== label;

/** 上次填到一半的；没有时为 null。 */
export function leftIn(act: string, label: string, from: string): string | null {
    const one = unfinished().find((one) => !others(act, label)(one));
    return one?.from === from ? one.text : null;
}

/** 填了一个字就记一次。和原来一样时不用留。 */
export function leave(act: string, label: string, from: string, text: string): void {
    unfinished.update((all) => {
        const rest = all.filter(others(act, label));
        return text === from ? rest : [...rest, { act, label, from, text }].slice(-KEPT);
    });
}

/** 交上去了。 */
export function finish(act: string): void {
    if (unfinished().some((one) => one.act === act)) {
        unfinished.update((all) => all.filter((one) => one.act !== act));
    }
}

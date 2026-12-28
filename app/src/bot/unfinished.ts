/**
 * 页面和卡片里填到一半的字。返回手势、点了灵动岛、系统关掉 App，那一页就没有了，填的字留在这里，再打开同一处时接着填；
 * 交上去了才删。和草稿存在一起，见 `chat.ts`。密码和验证码不留。
 */
import { signal } from 'nsh';

/** 填的是哪一处，见约定的表单。 */
export interface Form {
    readonly act: string;
    readonly keep?: string;
}

/** 一项里填到一半的。 */
interface Unfinished {
    readonly place: string;
    /** 填的时候要交给 Bot 做的是哪件事。 */
    readonly act: string;
    readonly label: string;
    /** 填之前原来写着什么。 */
    readonly from: string;
    readonly text: string;
}

/** 最多留这么多项，早的先丢。 */
const KEPT = 40;

export const unfinished = signal<readonly Unfinished[]>([]);

const placeOf = ({ act, keep }: Form) => keep ?? act;
const find = (form: Form, label: string) =>
    unfinished().find((one) => one.place === placeOf(form) && one.label === label);

/** 上次填到一半的；没有，或者原来写着的变了、又没有版本可以核对时为 null：照着旧的改的，交上去会盖掉新的。 */
export function leftIn(form: Form, label: string, from: string): string | null {
    const one = find(form, label);
    return one && (form.keep !== undefined || one.from === from) ? one.text : null;
}

/** 交上去做哪件事：接着上次填的，照那时候的版本交。 */
export const actOf = (form: Form): string =>
    unfinished().find(({ place }) => place === placeOf(form))?.act ?? form.act;

/** 填了一个字就记一次。`from` 是原来写着的，和它一样时不用留。 */
export function leave(form: Form, label: string, from: string, text: string): void {
    const act = find(form, label)?.act ?? form.act;
    put(form, label, text === from ? null : { place: placeOf(form), act, label, from, text });
}

/** 交过、没存上的，照这一版接着留。 */
export function carryOver(form: Form, label: string, text: string): void {
    put(form, label, { place: placeOf(form), act: form.act, label, from: text, text });
}

function put(form: Form, label: string, one: Unfinished | null): void {
    const before = find(form, label);
    unfinished.update((all) => {
        const rest = all.filter((some) => some !== before);
        return one ? [...rest, one].slice(-KEPT) : rest;
    });
}

/** 做完了 `act`，照它填的都交上去了。 */
export function finish(act: string): void {
    if (unfinished().some((one) => one.act === act)) {
        unfinished.update((all) => all.filter((one) => one.act !== act));
    }
}

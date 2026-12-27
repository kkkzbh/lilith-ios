/**
 * 在她旁边展开的对话：开在她的哪一边、什么时候自己收起来。画成什么样见 `paper.tsx`。
 *
 * 展开就拿着键盘。对方转到同一块屏幕上的别的窗口就收起，转到另一块屏幕时留着，好边看边做别的。屏幕上正全屏放着东西时键盘
 * 多半在游戏里，不去抢，看的是有没有人在用：没在里面打字、鼠标不在上面、也没在等她回答，过一会儿就收。
 */
import { type Accessor, computed, effect, linkedSignal, signal, untracked } from 'nsh';
import { Window } from 'nsh/desktop';
import { Desk, type Turned } from 'lilith-native';
import { replying } from '../bot/chat';
import { openAt, PAPER, picking, place, unfoldBeside } from '../place';
import { backToChat } from '../routes';
import { covered, held, herScreen, onHerScreen, outline, standsAt } from './desktop';
import { type Box, nextTo, type Side } from './ground';

/** 没人用了，再留多久给对方把话看完（毫秒）。 */
const LINGER_MS = 10_000;
/** 收起以后隔多久把键盘还回去，等系统先把它从这里拿走；选完文件隔多久要回来（毫秒）。 */
const [RETURN_MS, AGAIN_MS] = [80, 50];

export const BESIDE = 'beside';
const window = () => Window.get(BESIDE);
const focused = computed(() => window()?.state()?.focused ?? false);
/** 鼠标在对话上。 */
export const hovering = signal(false);

/**
 * 点进了能打字的地方，每次展开和收起都重新算。浮在全屏的程序上时，这时才要键盘：光是看和点都不打断游戏。
 */
const writing = linkedSignal<boolean>(() => {
    place();
    return false;
});
export const write = (): void => writing.set(true);
/** 这时要不要得到键盘。 */
export const attentive = () => !covered() || writing();
/** 说完一句：浮着时键盘马上还给游戏。 */
export function spoken(): void {
    if (place() !== 'beside' || !covered()) return;
    writing.set(false);
    giveKeyboardBack();
}

/** 键盘在她旁边的对话里。 */
export const composing = () => place() === 'beside' && focused();

/** 对话那一页在桌面的哪里，在她的哪一边。 */
export const spread = computed<(Box & { readonly side: Side }) | null>((last) => {
    const [screen, around] = [herScreen(), outline()];
    if (!screen || !around) return null;
    return { ...PAPER, ...nextTo(standsAt(), around, PAPER, screen, last?.side ?? 'left') };
});

/** 看着对话：展开，或者已经开着时回到对话那一页，提到前面。 */
export function talk(): void {
    if (place() === null) return unfoldBeside();
    backToChat();
    if (place() === 'window') Window.get('main')?.focus();
    else if (!covered()) window()?.focus();
}

/** 收起，键盘还给刚才用着的窗口。 */
export function foldBeside(): void {
    if (place() !== 'beside') return;
    const had = focused();
    openAt(null);
    if (had) giveKeyboardBack();
}

/** 键盘还给刚才用着的窗口。 */
export function giveKeyboardBack(): void {
    setTimeout(() => void Desk.giveBack(), RETURN_MS);
}

/** 从打开 App 起一直跟着走，在界面的入口里叫一次。 */
export function startBeside(): void {
    const turns = signal<Accessor<Turned | null> | null>(null);
    void Desk.turned().then((read) => turns.set(read));
    /** 展开以后拿到过键盘。 */
    let engaged = false;
    effect(() => {
        // 拎着她走时对话藏着，系统把键盘给了别的窗口，不是对方转走的
        if (place() !== 'beside' || held()) engaged = false;
        else if (focused()) engaged = true;
    });
    effect(() => {
        if (place() === 'beside' && covered() && writing()) window()?.focus();
    });
    let had = false;
    effect(() => {
        const lost = had && !focused();
        had = focused();
        if (lost) writing.set(false);
    });
    let seen = 0;
    effect(() => {
        const turned = turns()?.();
        if (!turned || turned.times === seen) return;
        seen = turned.times;
        const leaving = engaged && !untracked(picking) && !untracked(covered);
        if (leaving && untracked(() => onHerScreen(turned))) untracked(foldBeside);
    });
    let full = false;
    effect(() => {
        const before = full;
        full = covered();
        // 从全屏的程序切走了，浮着的也不留在桌面上
        if (before && !full && !untracked(focused)) untracked(foldBeside);
    });
    effect(() => {
        const used = focused() || hovering() || replying();
        if (place() !== 'beside' || !covered() || used) return;
        const timer = setTimeout(foldBeside, LINGER_MS);
        return () => clearTimeout(timer);
    });
    let choosing = false;
    effect(() => {
        const back = choosing && !picking();
        choosing = picking();
        if (!back || untracked(place) !== 'beside') return;
        const timer = setTimeout(() => window()?.focus(), AGAIN_MS);
        return () => clearTimeout(timer);
    });
}

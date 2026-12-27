/** 手上的一点感觉，都跟着看得见的一下动静：一句话飞出去、碰到她、挑了一项、事情办成了没有。没有振动器的设备上什么都不发生。 */
import { Haptics } from 'nsh/mobile';

export const feel = {
    sent: () => Haptics.impact('light'),
    touched: () => Haptics.impact('soft'),
    chosen: () => Haptics.selection(),
    done: () => Haptics.notification('success'),
    failed: () => Haptics.notification('error'),
};

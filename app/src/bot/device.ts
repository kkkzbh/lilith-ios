/** App 开在哪台设备上。 */
import { Device } from 'lilith-native';
import { platform } from 'nsh';

/** 名字最长多少个字，和 Bot 收的一样。 */
const LONGEST = 40;

/** 这台设备叫什么，显示在 Bot 的设备列表里。 */
export function deviceName(): string {
    const kind = platform.select({ ios: 'iPhone', android: 'Android', default: '电脑' })!;
    return (Device.name(platform.os) ?? kind).slice(0, LONGEST);
}

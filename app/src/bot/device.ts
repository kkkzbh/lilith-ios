/** App 开在哪台设备上。 */
import fs from 'fs/promises';
import { platform } from 'nsh';

/** 电脑的主机名；手机和平板上，还有读不到时为 null。 */
const hostname: Promise<string | null> =
    platform.os === 'linux'
        ? fs.readFile('/proc/sys/kernel/hostname', 'utf8').then(
              (text) => text.trim() || null,
              () => null,
          )
        : Promise.resolve(null);

/** 名字最长多少个字，和 Bot 收的一样。 */
const LONGEST = 40;

/** 这台设备叫什么，显示在 Bot 的设备列表里。 */
export async function deviceName(): Promise<string> {
    const kind = platform.select({ ios: 'iPhone', android: 'Android', default: '电脑' })!;
    return ((await hostname) ?? kind).slice(0, LONGEST);
}

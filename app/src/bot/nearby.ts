/** 局域网里开着的 Lilith 服务端，由系统或者 App 自己听广播得来。广播谁都能发，只当作可以试的地址。 */
import { type Accessor, effect, lifecycle, platform, signal, untracked } from 'nsh';
import { type Found, Nearby } from 'lilith-native';

const reading = signal<Accessor<readonly Found[]>>(() => []);
const refusing = signal<Accessor<boolean>>(() => false);
void Nearby.found().then((read) => reading.set(read));
void Nearby.denied().then((read) => refusing.set(read));

/** 听到的，按名字排；没在听时一个也没有。 */
export const nearby = (): readonly Found[] => reading()();
/** 对方不让 App 用本地网络，局域网里的都连不上。 */
export const refused = (): boolean => refusing()();

/** 有几处要听。 */
const wanted = signal(0);

/** 开始听，返回怎么停下；几处都要听时只听一份。iPhone 第一次听时系统会问对方。 */
export function listen(): () => void {
    wanted.update((count) => count + 1);
    let over = false;
    return () => {
        if (over) return;
        over = true;
        wanted.update((count) => count - 1);
    };
}

/** 从打开 App 起跟着，在界面的入口里叫一次。手机上看不见 App 时停下：系统会掐断，听着也费电。 */
export function startNearby(): void {
    effect(() => {
        const on = wanted() > 0 && (platform.desktop || lifecycle() !== 'background');
        if (!on) return;
        untracked(() => Nearby.listen(true));
        return () => Nearby.listen(false);
    });
}

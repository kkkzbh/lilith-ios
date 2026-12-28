/** 存着的密钥还没读出来时的两页：正在等密钥环；读不出来，例如还没解锁，说清原因，解了锁再试一次就接着用，再也读不出来的重新连接。 */
import { cleanup, signal, Text, View } from 'nsh';
import { readAgain, setAside } from '../bot/account';
import { ask } from '../ui/ask';
import { Button } from '../ui/button';
import { Face } from '../ui/portrait';

async function startAgain(): Promise<void> {
    const agreed = await ask(
        '放弃原来的密钥，重新连接？',
        { label: '重新连接' },
        '设备列表会多出一台设备',
    );
    if (agreed) setAside();
}

/** 平常一眨眼就读好了，等了这么久（毫秒）才写出来在等什么。 */
const QUIET_MS = 800;

/** 密钥环还没回答，多半在等对方解锁。 */
export function WaitingPage() {
    const long = signal(false);
    const timer = setTimeout(() => long.set(true), QUIET_MS);
    cleanup(() => clearTimeout(timer));
    return (
        <View class="flex-1 items-center justify-center bg-background px-6">
            <If when={long()}>
                <Face size={96} />
                <Text
                    accessibilityLiveRegion="polite"
                    class="mt-5 text-center text-[15px] leading-6 text-secondary-foreground"
                >
                    等待密钥环解锁…
                </Text>
            </If>
        </View>
    );
}

export function LockedPage(props: { problem: string }) {
    return (
        <View class="flex-1 items-center justify-center bg-background px-6">
            <Face size={96} />
            <Text role="header" class="mt-5 text-[24px] font-bold text-foreground">
                无法读取密钥
            </Text>
            <Text
                accessibilityLiveRegion="polite"
                class="mt-2 mb-6 max-w-[420px] text-center text-[15px] leading-6 text-secondary-foreground"
            >
                {props.problem}
            </Text>
            <View class="flex-row gap-3">
                <Button quiet label="重新连接" onPress={() => void startAgain()} />
                <Button label="重试" onPress={() => void readAgain()} />
            </View>
        </View>
    );
}

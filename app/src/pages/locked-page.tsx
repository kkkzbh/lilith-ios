/** 读不出存着的密钥时的一页，例如电脑的密钥环还没解锁：说清原因，解了锁再试一次就接着用；再也读不出来的重新连接。 */
import { Text, View } from 'nsh';
import { readAgain, setAside } from '../bot/account';
import { ask } from '../ui/ask';
import { Button } from '../ui/button';
import { Face } from '../ui/portrait';

async function startAgain(): Promise<void> {
    const agreed = await ask(
        '不用原来的密钥，重新连接？',
        { label: '重新连接' },
        'Bot 的设备列表里会多出一台，原来的可以在那里断开。',
    );
    if (agreed) setAside();
}

export function LockedPage(props: { problem: string }) {
    return (
        <View class="flex-1 items-center justify-center bg-background px-6">
            <Face size={96} />
            <Text role="header" class="mt-5 text-[24px] font-bold text-foreground">
                读不到连接用的密钥
            </Text>
            <Text
                accessibilityLiveRegion="polite"
                class="mt-2 mb-6 max-w-[420px] text-center text-[15px] leading-6 text-secondary-foreground"
            >
                {props.problem}
            </Text>
            <View class="flex-row gap-3">
                <Button quiet label="重新连接" onPress={() => void startAgain()} />
                <Button label="再试一次" onPress={readAgain} />
            </View>
        </View>
    );
}

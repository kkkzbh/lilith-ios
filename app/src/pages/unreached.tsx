/** 连不上时写着连的是哪里，点了能改：Bot 可能搬了家。 */
import { Text } from 'nsh';
import { account } from '../bot/account';
import { hostOf } from '../bot/client';
import { openAddress } from '../routes';
import { HOVER } from '../ui/hover';
import { Icon } from '../ui/icon';
import { Press } from '../ui/press';

export function Unreached(props: { class: string }) {
    return (
        <Press
            accessibilityLabel="更改服务器地址"
            onPress={openAddress}
            hitSlop={8}
            class={`${props.class} flex-row items-center gap-1 ${HOVER}`}
        >
            <Text class="line-clamp-1 min-w-0 shrink text-[12px] text-secondary-foreground">
                {`${hostOf(account()!.base)} 连接断开，正在重连`}
            </Text>
            <Icon name="chevron" size={12} class="tint-secondary-foreground" />
        </Press>
    );
}

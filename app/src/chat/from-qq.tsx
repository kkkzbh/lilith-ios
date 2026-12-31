/** 消息角上的 QQ 小标。 */
import { Image, View } from 'nsh';
import type { AppItem } from '../../../src/host/app/contract';
import { LINE } from '../ui/bubble';
import qq from '../ui/icons/qq.svg';

/**
 * 从 QQ 来，或者也发到了 QQ：角上一个小标，没送到时一圈是红的。放在它贴着的那个框外面、和框一样大的一层里；一条消息
 * 有好几个框时贴着最后一个，整条的外框角上可能是空的。
 */
export function FromQQ(props: { item: () => AppItem }) {
    const failed = () => props.item().state === 'undelivered';
    return (
        <If when={props.item().via === 'qq'}>
            <View
                accessible
                accessibilityLabel={
                    failed() ? '未送达 QQ' : props.item().side === 'mine' ? '来自 QQ' : '发往 QQ'
                }
                class={`absolute items-center justify-center rounded-full bg-card ${failed() ? 'border-destructive' : 'border-line'}`}
                style={{
                    // 鼠标从气泡挪到旁边的复制图标，经过它也还算指着这条
                    pointerEvents: 'none',
                    bottom: -5 - LINE,
                    ...(props.item().side === 'mine' ? { left: -5 - LINE } : { right: -5 - LINE }),
                    width: 16 + LINE * 2,
                    height: 16 + LINE * 2,
                    borderWidth: LINE,
                }}
            >
                <Image
                    src={qq}
                    accessible={false}
                    fadeDuration={0}
                    style={{ width: 12, height: 12, objectFit: 'contain' }}
                />
            </View>
        </If>
    );
}

/** 一段长的字：超过五行时先只露开头，下面一个“展开全部”，展开后可以收起。 */
import { fontScale, signal, Text, View } from 'nsh';
import { Press } from './press';

const MOST = 5;

/** `line` 是一行多高。 */
export function Clamped(props: { text: string; class: string; line: number }) {
    const open = signal(false);
    /** 全部露出来有多高。 */
    const tall = signal(0);
    const most = () => MOST * props.line * fontScale();
    return (
        <>
            <View style={{ maxHeight: open() ? undefined : most(), overflow: 'hidden' }}>
                <Text
                    class={`shrink-0 ${props.class}`}
                    style={{ lineHeight: props.line }}
                    onLayout={({ bounds }) => tall.set(bounds.size.height)}
                >
                    {props.text}
                </Text>
            </View>
            <If when={tall() > most() + 1}>
                <Press
                    accessibilityState={{ expanded: open() }}
                    onPress={() => open.set(!open())}
                    hitSlop={6}
                    class="mt-1 self-start"
                >
                    <Text class="text-[12px] leading-[18px] font-semibold text-primary-strong hover:underline">
                        {open() ? '收起' : '展开全部'}
                    </Text>
                </Press>
            </If>
        </>
    );
}

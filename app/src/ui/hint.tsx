/** 只有图标的按钮，鼠标停着时说它是做什么的。手机和平板上没有鼠标，不建。 */
import { type JSX, platform, Text } from 'nsh';
import { Tooltip } from 'nsh/base';

/** 放进按钮的 `tooltip`；`label` 和念给看不见的人听的是同一句。 */
export function hint(label: () => string): JSX.Element | undefined {
    if (!platform.desktop) return undefined;
    return (
        <Tooltip placement="bottom" class="rounded-[3px] border border-line bg-card px-2 py-[3px]">
            <Text class="text-[12px] leading-[18px] text-foreground">{label()}</Text>
        </Tooltip>
    );
}

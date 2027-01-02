/** 套餐的几个窗口各还剩多少。 */
import { signal, Text, View, windowSize } from 'nsh';
import type { AppMeter } from '../../../src/host/app/contract';
import { hint } from '../ui/hint';
import { Icon } from '../ui/icon';
import type { PartProps } from './place';

/** 比这还窄就一个窗口一行。 */
const NARROW = 380;

export function Meters(props: PartProps<'meters'>) {
    const width = signal(windowSize().width < 560 ? 0 : NARROW);
    const stacked = () => width() < NARROW;
    return (
        <View
            class={`-mb-2 pt-[2px] ${stacked() ? 'gap-[10px]' : 'flex-row gap-5'}`}
            onLayout={({ bounds }) => width.set(bounds.size.width)}
        >
            <Each of={props.block().windows} key={({ label }) => label}>
                {(one) => (
                    <View class={`gap-[5px] ${stacked() ? '' : 'min-w-0 flex-1'}`}>
                        <View class="flex-row items-baseline gap-[6px]">
                            <Text class="flex-1 text-[13px] leading-[20px] text-foreground">
                                {one().label}
                            </Text>
                            <Left meter={one()} />
                        </View>
                        <Bar meter={one()} />
                        <If when={one().resets}>{(at) => <Resets at={at()} />}</If>
                    </View>
                )}
            </Each>
        </View>
    );
}

/** 菜单里的一个窗口，只占一行。 */
export function MeterRow(props: { meter: AppMeter }) {
    return (
        <View class="h-7 flex-row items-center gap-2">
            <Text class="w-5 text-[13px] leading-[20px] text-foreground">{props.meter.label}</Text>
            <View class="min-w-0 flex-1">
                <Bar meter={props.meter} />
            </View>
            <View class="w-9 items-end">
                <Left meter={props.meter} />
            </View>
            <View class="w-[88px]">
                <If when={props.meter.resets}>{(at) => <Resets at={at()} />}</If>
            </View>
        </View>
    );
}

function Left(props: { meter: AppMeter }) {
    return (
        <Text
            class={`text-[13px] leading-[20px] font-semibold ${props.meter.low ? 'text-warning' : 'text-foreground'}`}
            style={{ fontVariant: ['tabular-nums'], numberOfLines: 1 }}
        >
            {props.meter.left}%
        </Text>
    );
}

/** 一节横着的电池。 */
function Bar(props: { meter: AppMeter }) {
    const ink = () =>
        props.meter.low
            ? { edge: 'border-warning', fill: 'bg-warning' }
            : { edge: 'border-primary-strong', fill: 'bg-primary-strong' };
    return (
        <View
            role="image"
            accessibilityLabel={`${props.meter.label} 剩余 ${props.meter.left}%`}
            class="flex-row items-center gap-[1.5px]"
        >
            <View class={`h-3 min-w-0 flex-1 rounded-[4px] border-[1.5px] p-[1.5px] ${ink().edge}`}>
                <View
                    class={`h-full rounded-[1.5px] ${ink().fill}`}
                    style={{ width: `${props.meter.left}%` }}
                />
            </View>
            <View class={`h-[5px] w-[2px] rounded-r-[2px] ${ink().fill}`} />
        </View>
    );
}

function Resets(props: { at: string }) {
    return (
        <View
            accessibilityLabel={`重置时间 ${props.at}`}
            tooltip={hint(() => '重置时间')}
            class="flex-row items-center gap-1 self-start"
        >
            <Icon name="time" size={12} class="tint-secondary-foreground" />
            <Text
                class="text-[12px] leading-[18px] text-secondary-foreground"
                style={{ fontVariant: ['tabular-nums'], numberOfLines: 1 }}
            >
                {props.at}
            </Text>
        </View>
    );
}

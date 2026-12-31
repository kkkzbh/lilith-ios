/** 几个数排成一组，例如用量的读、写和缓存：图标说明是什么，点了弹出说明。 */
import { signal, Text, View } from 'nsh';
import { Popover } from 'nsh/base';
import type { AppFigure } from '../../../src/host/app/contract';
import { Bubble } from '../ui/bubble';
import { Glyph, hasGlyph } from '../ui/glyph';
import { Press } from '../ui/press';

/** 字多大、图标多大、两个数之间空多少：格子标题旁边的大一些，小字里的小一些。 */
const SIZES = {
    large: { text: 'text-[13px]', icon: 14, gap: 12 },
    small: { text: 'text-[12px]', icon: 13, gap: 10 },
} as const;

interface Shown {
    items: readonly AppFigure[];
    size: keyof typeof SIZES;
}

/** 只画出来，点了算点在外面那一行上。 */
export function Figures(props: Shown) {
    const size = () => SIZES[props.size];
    return (
        <View class="shrink-0 flex-row items-center" style={{ gap: size().gap }}>
            <Each of={props.items} key={({ label }) => label}>
                {(one) => (
                    <View class="flex-row items-center gap-1">
                        <Sign figure={one()} size={size().icon} class={size().text} />
                        <Text
                            class={`${size().text} leading-[20px] font-semibold text-foreground`}
                            style={{ fontVariant: ['tabular-nums'], numberOfLines: 1 }}
                        >
                            {one().text}
                        </Text>
                    </View>
                )}
            </Each>
        </View>
    );
}

/** 点了说每个数是什么。 */
export function FiguresButton(props: Shown) {
    const open = signal(false);
    return (
        <Popover
            open={open()}
            onOpenChange={(event) => open.set(event.open)}
            placement="bottom"
            align="end"
            offset={4}
            margin={12}
            popupClass="transition-opacity duration-150"
            popupStartingClass="opacity-0"
            popupEndingClass="opacity-0"
            trigger={
                <Press
                    accessibilityLabel={props.items
                        .map(({ label, text }) => `${label} ${text}`)
                        .join('，')}
                    hitSlop={10}
                    class="shrink-0 rounded-[6px]"
                >
                    <Figures items={props.items} size={props.size} />
                </Press>
            }
        >
            <Bubble tone="plain" class="gap-1 pt-[10px] pr-3 pb-[9px] pl-[14px]">
                <Each of={props.items} key={({ label }) => label}>
                    {(one) => (
                        <View class="flex-row items-center gap-2">
                            <Glyph name={one().icon} size={16} line="primary-strong" />
                            <Text class="text-[14px] leading-[22px] text-foreground">
                                {one().label}
                            </Text>
                            <Text class="shrink pr-3 pl-1 text-[13px] leading-[22px] text-secondary-foreground">
                                {one().about}
                            </Text>
                            <Text
                                class="ml-auto text-[14px] leading-[22px] font-semibold text-foreground"
                                style={{ fontVariant: ['tabular-nums'] }}
                            >
                                {one().text}
                            </Text>
                        </View>
                    )}
                </Each>
            </Bubble>
        </Popover>
    );
}

/** 图标；不认识的写它叫什么。 */
function Sign(props: { figure: AppFigure; size: number; class: string }) {
    return (
        <If
            when={hasGlyph(props.figure.icon)}
            else={
                <Text class={`${props.class} leading-[20px] text-secondary-foreground`}>
                    {props.figure.label}
                </Text>
            }
        >
            <Glyph name={props.figure.icon} size={props.size} line="primary-strong" />
        </If>
    );
}

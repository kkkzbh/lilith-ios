/**
 * 标题写在里面的一张卡：淡色的标题栏上只有图标和标题。首页上的和点开以后那一页最上面的是同一张，
 * 名字对得上，点开时从原处滑过去。
 */
import { createMotion, type JSX, Text, View } from 'nsh';
import type { AppBlock } from '../../../src/host/app/contract';
import { Bubble } from '../ui/bubble';
import { Icon } from '../ui/icon';
import { InkIcon } from '../ui/ink-icon';
import { inkNamed } from '../ui/ink-icons';
import { ENLARGE, NOD } from '../ui/motion';
import { Press } from '../ui/press';
import { Tools } from '../ui/row-button';
import type { Desk } from './desk';
import { Beside } from './outer';

type HeadedCell = Extract<AppBlock, { readonly kind: 'cell' }>;

/** 标题画在里面的一格。 */
export const isHeaded = (block: AppBlock): block is HeadedCell =>
    block.kind === 'cell' &&
    block.title !== undefined &&
    (block.page !== undefined || inkNamed(block.icon) !== null);

export function Headed(props: { block: HeadedCell; desk: Desk; children: JSX.Element }) {
    const { host } = props.desk;
    /** 点标题栏去整张列表；已经在那一页上了就点不开。 */
    const page = () => {
        const { page: whole } = props.block;
        return whole === host.page ? undefined : whole;
    };
    return (
        <View
            class="rounded-[16px]"
            sharedBounds={props.block.page ? nameOf(props.block.page) : undefined}
            sharedTransition={ENLARGE}
        >
            <Bubble tone="plain" class="p-0" filled>
                <Bar
                    block={props.block}
                    page={page()}
                    own={props.block.page !== undefined && page() === undefined}
                    onPress={() => host.go(page()!, { card: true })}
                />
                {props.children}
            </Bubble>
        </View>
    );
}

const nameOf = (page: string) => `card/${page}`;

function Bar(props: {
    block: HeadedCell;
    page: string | undefined;
    /** 写的就是这一页的标题。 */
    own: boolean;
    onPress: () => void;
}) {
    const nod = createMotion();
    const beside = Beside();
    const inside = () => (
        <>
            <If when={inkNamed(props.block.icon)}>
                {(name) => (
                    <View style={nod.style}>
                        <InkIcon name={name()} size={24} />
                    </View>
                )}
            </If>
            <Text
                role={props.page ? undefined : 'header'}
                class="text-[16px] leading-[24px] font-bold text-foreground"
                style={{ letterSpacing: 0.5, numberOfLines: 1 }}
            >
                {props.block.title!}
            </Text>
            <If when={props.own}>
                <View class="-ml-1 flex-row items-center gap-1">
                    <Tools tools={beside()} />
                </View>
            </If>
            <If when={props.page}>
                <View class="-translate-x-[6px] opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100">
                    <Icon name="chevron" size={14} />
                </View>
            </If>
        </>
    );
    const look =
        'min-h-[42px] flex-row items-center gap-[9px] overflow-hidden border-b-[1.5px] border-line bg-muted pr-[14px] pl-3';
    return (
        <If when={props.page} else={<View class={look}>{inside()}</View>}>
            <Press
                inset
                accessibilityLabel={props.block.title}
                onPress={props.onPress}
                onMouseEnter={() => void nod.play(NOD)}
                class={`group ${look}`}
            >
                {inside()}
            </Press>
        </If>
    );
}

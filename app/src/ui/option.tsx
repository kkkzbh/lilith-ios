/** 能点的回答和小按钮：一个小气泡，或者列表里的一行。选中的就是对方的回答，换成对方气泡的颜色。 */
import { colorScheme, createMotion, Text, untracked, View } from 'nsh';
import type { AppMark } from '../../../src/host/app/contract';
import { Brand } from './brand';
import { Bubble, type Tone } from './bubble';
import { hint } from './hint';
import { HOVER, POINTED as HELD } from './hover';
import { Icon, type IconName } from './icon';
import { BREATHE } from './motion';
import { Press } from './press';

const WORDS = {
    plain: 'text-foreground',
    primary: 'text-primary-foreground',
    danger: 'text-destructive',
    mine: 'text-mine-foreground',
} as const;
const TINT: Record<keyof typeof WORDS, string> = {
    plain: 'tint-foreground',
    primary: 'tint-primary-foreground',
    danger: 'tint-destructive',
    mine: 'tint-mine-foreground',
};
/** 鼠标指着时的底，选中了的不变。 */
const POINTED = {
    plain: 'hover:bg-muted',
    primary: 'hover:bg-primary-strong',
    danger: 'hover:bg-muted',
    mine: '',
} as const;

interface Face {
    label: string;
    /** 默认是平常的按钮。 */
    tone?: Extract<Tone, 'plain' | 'primary' | 'danger'>;
    /** 选中了，或者开关开着。 */
    on?: boolean;
    /** 前面有一个能勾的小方块；没有时选中了才画一个勾。 */
    box?: boolean;
    /** 跟在字后面的图标。 */
    after?: IconName;
    /** 正在做，字的位置换成星芒。 */
    working?: boolean;
    disabled?: boolean;
}

/** 小气泡的样子，自己不能点。 */
export function OptionFace(props: Face) {
    const look = () => (props.on ? 'mine' : (props.tone ?? 'plain'));
    return (
        <Bubble
            tone={look()}
            shade={1.5}
            class={`px-[13.5px] py-[6px] ${props.disabled ? '' : POINTED[look()]}`}
        >
            <View class={`flex-row items-center gap-[6px] ${props.working ? 'opacity-0' : ''}`}>
                <If
                    when={props.box}
                    else={
                        <If when={props.on}>
                            <Icon name="check" size={14} class="tint-mine-foreground" />
                        </If>
                    }
                >
                    <Mark on={props.on ?? false} square />
                </If>
                <Text class={`shrink text-[14px] leading-[21px] ${WORDS[look()]}`}>
                    {props.label}
                </Text>
                <If when={props.after}>
                    {(icon) => <Icon name={icon()} size={14} class={TINT[look()]} />}
                </If>
            </View>
            <If when={props.working}>
                <View class="absolute inset-0 items-center justify-center">
                    <Working class={TINT[look()]} />
                </View>
            </If>
        </Bubble>
    );
}

/** 点了就是选它，或者去做这件事。 */
export function Option(
    props: Face & {
        /** 已经选定别的，这个淡下去。 */
        dim?: boolean;
        role?: 'button' | 'checkbox' | 'radio' | 'switch';
        /** 读屏时念的，省略时念字。 */
        spoken?: string;
        /** 点了会怎样，鼠标停着时说。 */
        note?: string;
        onPress: () => void;
    },
) {
    return (
        <Press
            role={props.role ?? 'button'}
            accessibilityLabel={props.spoken ?? props.label}
            accessibilityState={{
                ...(props.role && props.role !== 'button'
                    ? { checked: props.on ?? false }
                    : { selected: props.on ?? false }),
                busy: props.working ?? false,
            }}
            accessibilityHint={props.note}
            tooltip={untracked(() => props.note) ? hint(() => props.note ?? '') : undefined}
            disabled={props.disabled}
            onPress={props.onPress}
            hitSlop={4}
            class={`max-w-full rounded-[16px] transition-transform duration-150 active:scale-[0.96] ${props.dim ? 'opacity-38' : ''}`}
        >
            <OptionFace {...props} />
        </Press>
    );
}

/** 不想做时退出去的那件，只写字，不和别的抢。 */
export function QuietOption(
    props: Pick<Face, 'label' | 'working' | 'disabled'> & { dim?: boolean; onPress: () => void },
) {
    return (
        <Press
            accessibilityState={{ busy: props.working ?? false }}
            disabled={props.disabled}
            onPress={props.onPress}
            hitSlop={10}
            class={`group rounded-[6px] active:opacity-70 ${props.dim ? 'opacity-38' : ''}`}
        >
            <Text
                class={`text-[12px] leading-[18px] text-muted-foreground group-hover:text-secondary-foreground ${
                    props.working ? 'opacity-0' : ''
                }`}
            >
                {props.label}
            </Text>
            <If when={props.working}>
                <View class="absolute inset-0 items-center justify-center">
                    <Working class="tint-muted-foreground" />
                </View>
            </If>
        </Press>
    );
}

/** 样子由品牌规定的按钮：浅色界面黑底白字，深色界面白底黑字，两头是圆的。 */
export function BrandOption(
    props: Pick<Face, 'label' | 'working' | 'disabled'> & {
        mark?: AppMark;
        dim?: boolean;
        onPress: () => void;
    },
) {
    return (
        <Press
            accessibilityState={{ busy: props.working ?? false }}
            disabled={props.disabled}
            onPress={props.onPress}
            class={`min-h-10 flex-row items-center justify-center gap-[10px] rounded-full bg-black px-[18px] active:opacity-84 dark:bg-white ${
                props.disabled ? '' : 'hover:opacity-84'
            } ${props.dim || props.working ? 'opacity-38' : ''}`}
        >
            <If when={props.mark}>
                {(mark) => (
                    <Brand
                        mark={mark()}
                        size={18}
                        ink={colorScheme() === 'dark' ? '#000' : '#fff'}
                    />
                )}
            </If>
            <Text class="text-[14px] leading-[21px] font-medium text-white dark:text-black">
                {props.label}
            </Text>
        </Press>
    );
}

/** 列表里的一行，前面一个小圈，能挑好几个时是小方块。 */
export function OptionLine(props: {
    label: string;
    note?: string;
    /** 名字前面的品牌标志。 */
    mark?: AppMark;
    on: boolean;
    first: boolean;
    /** 用键盘挑到了这一行。 */
    held?: boolean;
    square?: boolean;
    working?: boolean;
    dim?: boolean;
    disabled?: boolean;
    onPress: () => void;
}) {
    const words = () => (props.on ? 'text-mine-foreground' : 'text-foreground');
    return (
        <Press
            inset
            role={props.square ? 'checkbox' : 'radio'}
            accessibilityLabel={props.note ? `${props.label}，${props.note}` : props.label}
            accessibilityState={{ checked: props.on, busy: props.working ?? false }}
            disabled={props.disabled}
            onPress={props.onPress}
            class={`flex-row items-center gap-[10px] border-border py-[10px] pr-[14px] pl-[12.5px] active:bg-muted ${
                props.first ? '' : 'border-t'
            } ${props.on ? 'bg-mine' : props.held ? HELD : props.disabled ? '' : HOVER} ${props.dim ? 'opacity-38' : ''}`}
        >
            <If when={props.working} else={<Mark on={props.on} square={props.square ?? false} />}>
                <Working class="tint-primary" />
            </If>
            <If when={props.mark}>{(mark) => <Brand mark={mark()} size={18} />}</If>
            <Text class={`flex-1 text-[14px] leading-[21px] ${words()}`}>{props.label}</Text>
            <If when={props.note}>
                {(note) => (
                    <Text class="max-w-[50%] text-[12px] leading-[18px] text-muted-foreground">
                        {note()}
                    </Text>
                )}
            </If>
        </Press>
    );
}

/** 选没选中的小圈，或者小方块。 */
function Mark(props: { on: boolean; square: boolean }) {
    return (
        <View
            class={`h-4 w-4 items-center justify-center border-[1.5px] ${
                props.square ? 'rounded-[5px]' : 'rounded-full'
            } ${props.on ? 'border-mine-line bg-primary' : 'border-input'}`}
        >
            <If when={props.on}>
                <Icon name="check" size={11} class="tint-primary-foreground" />
            </If>
        </View>
    );
}

/** 正在做：和探头的她旁边一样的星芒。 */
function Working(props: { class: string }) {
    const breathe = createMotion({ enter: BREATHE });
    return (
        <View style={breathe.style}>
            <Icon name="spark" size={16} class={props.class} />
        </View>
    );
}

/**
 * 能点的回答和小按钮，或者列表里的一行。对话里的是一块平的底色，和说的话分得开，选中的换成对方气泡的底色，加一圈线和
 * 一个勾；另开的页上的只有一圈线。
 */
import { colorScheme, createMotion, Text, untracked, View } from 'nsh';
import type { AppMark } from '../../../src/host/app/contract';
import { Brand } from './brand';
import { LINE } from './bubble';
import { hint } from './hint';
import { HOVER, POINTED as HELD } from './hover';
import { Icon, type IconName } from './icon';
import { BREATHE } from './motion';
import { Press } from './press';

type Look = 'plain' | 'primary' | 'danger' | 'mine';
const WORDS: Record<Look, string> = {
    plain: 'text-foreground',
    primary: 'text-primary-foreground',
    danger: 'text-destructive',
    mine: 'text-mine-foreground',
};
const TINT: Record<Look, string> = {
    plain: 'tint-foreground',
    primary: 'tint-primary-foreground',
    danger: 'tint-destructive',
    mine: 'tint-mine-foreground',
};
/** 底色。平常没有线，但线的位置一直留着，选中前后一样大。 */
const GROUND: Record<Look, string> = {
    plain: 'border-transparent bg-accent',
    primary: 'border-transparent bg-primary',
    danger: 'border-transparent bg-destructive/20',
    mine: 'border-mine-line bg-mine',
};
/** 鼠标指着、手指按着时的底，按着的要外面的 {@link pressable}；选中了的不变。 */
const POINTED: Record<Look, string> = {
    plain: 'hover:bg-mine-shade group-active:bg-mine-shade dark:hover:bg-icon-shade dark:group-active:bg-icon-shade',
    primary: 'hover:bg-primary/86 group-active:bg-primary/74',
    danger: 'hover:bg-destructive/30 group-active:bg-destructive/40',
    mine: '',
};
/** 包着 {@link OptionFace} 的那一层：和它一样圆，键盘走到时的圈才对得上。 */
export const pressable = (flat = false) => `group ${flat ? 'rounded-[12px]' : 'rounded-[10px]'}`;

interface Face {
    label: string;
    /** 默认是平常的按钮。 */
    tone?: Exclude<Look, 'mine'>;
    /** 选中了，或者开关开着。 */
    on?: boolean;
    /** 前面有一个能勾的小方块；没有时选中了才画一个勾。 */
    box?: boolean;
    /** 跟在字后面的图标。 */
    after?: IconName;
    /** 正在做，字的位置换成星芒。 */
    working?: boolean;
    disabled?: boolean;
    /** 另开的页上的按钮：平常只有一圈线，最要紧的那个用墨色的底。对话里的是一块底色。 */
    flat?: boolean;
}

/** 按钮的样子，自己不能点。 */
export function OptionFace(props: Face) {
    return (
        <If when={props.flat} else={<Block {...props} />}>
            <Flat {...props} />
        </If>
    );
}

const FLAT = {
    plain: { box: 'border-line', words: 'text-foreground', tint: 'tint-foreground' },
    primary: { box: 'border-line bg-line', words: 'text-card', tint: 'tint-card' },
    danger: { box: 'border-line', words: 'text-destructive', tint: 'tint-destructive' },
    mine: { box: 'border-line bg-accent', words: 'text-foreground', tint: 'tint-foreground' },
} as const;

function Flat(props: Face) {
    const look = () => FLAT[props.on ? 'mine' : (props.tone ?? 'plain')];
    return (
        <View
            class={`min-h-9 max-w-full justify-center rounded-[12px] border-[1.5px] px-4 py-[6px] ${look().box} ${
                props.disabled || props.tone === 'primary' ? '' : HOVER
            }`}
        >
            <View class={`flex-row items-center gap-[6px] ${props.working ? 'opacity-0' : ''}`}>
                <If when={props.box}>
                    <Mark on={props.on ?? false} square />
                </If>
                <Text class={`shrink text-[14px] leading-[21px] font-semibold ${look().words}`}>
                    {props.label}
                </Text>
                <If when={props.after}>
                    {(icon) => <Icon name={icon()} size={14} class={look().tint} />}
                </If>
            </View>
            <If when={props.working}>
                <View class="absolute inset-0 items-center justify-center">
                    <Working class={look().tint} />
                </View>
            </If>
        </View>
    );
}

function Block(props: Face) {
    const look = (): Look => (props.on ? 'mine' : (props.tone ?? 'plain'));
    return (
        <View
            class={`max-w-full rounded-[10px] px-[13px] py-[6px] ${GROUND[look()]} ${props.disabled ? '' : POINTED[look()]}`}
            style={{ borderWidth: LINE }}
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
        </View>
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
            class={`max-w-full ${pressable(props.flat)} transition-transform duration-150 active:scale-[0.96] ${props.dim ? 'opacity-38' : ''}`}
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

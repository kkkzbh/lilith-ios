/** 按钮：只有图标的，和写着字的。手指按得准的范围都不小于 44 点。 */
import { Text, type ViewRef } from 'nsh';
import { type MenuButtonItem } from 'nsh/base';
import { hint } from './hint';
import { HOVER } from './hover';
import { Icon, type IconName } from './icon';
import { MenuButton, Press } from './press';

/** 只有图标的按钮，四角的圆比气泡小一档。 */
export function IconButton(props: {
    icon: IconName;
    label: string;
    /** 实心的是这里最要紧的那个。 */
    solid?: boolean;
    /** 画在图片上时换个颜色，写成 `tint-*`。 */
    tint?: string;
    disabled?: boolean;
    ref?: (view: ViewRef) => void;
    onPress: () => void;
}) {
    return (
        <Press
            ref={props.ref}
            accessibilityLabel={props.label}
            tooltip={hint(() => props.label)}
            disabled={props.disabled}
            onPress={props.onPress}
            hitSlop={5}
            class={`h-[34px] w-[34px] items-center justify-center rounded-[10px] transition-transform duration-150 active:scale-[0.94] disabled:active:scale-100 ${
                props.solid
                    ? `bg-primary disabled:bg-primary/45 ${props.disabled ? '' : 'hover:bg-primary-strong'}`
                    : `active:bg-line/10 disabled:opacity-40 ${props.disabled ? '' : HOVER}`
            }`}
        >
            <Icon
                name={props.icon}
                size={props.solid ? 19 : 20}
                class={props.solid ? 'tint-primary-foreground' : (props.tint ?? 'tint-mine-line')}
            />
        </Press>
    );
}

/** 点了打开系统菜单的图标按钮，和 {@link IconButton} 一样大。 */
export function IconMenu(props: {
    icon: IconName;
    label: string;
    items: readonly MenuButtonItem[];
    disabled?: boolean;
    onSelect: (id: string) => void;
}) {
    return (
        <MenuButton
            accessibilityLabel={props.label}
            tooltip={hint(() => props.label)}
            disabled={props.disabled}
            items={[...props.items]}
            onSelect={({ id }) => props.onSelect(id)}
            class={`h-[34px] w-[34px] items-center justify-center rounded-[10px] ${props.disabled ? 'opacity-40' : HOVER}`}
        >
            <Icon name={props.icon} size={20} class="tint-mine-line" />
        </MenuButton>
    );
}

/** 写着字的按钮。 */
export function Button(props: {
    label: string;
    quiet?: boolean;
    disabled?: boolean;
    onPress: () => void;
}) {
    return (
        <Press
            disabled={props.disabled}
            onPress={props.onPress}
            class={`min-h-12 items-center justify-center rounded-(--radius) px-5 transition-transform duration-150 active:scale-[0.98] disabled:opacity-50 ${
                props.quiet
                    ? `active:bg-muted ${props.disabled ? '' : HOVER}`
                    : `bg-primary active:bg-primary/90 ${props.disabled ? '' : 'hover:bg-primary-strong'}`
            }`}
        >
            <Text
                class={`text-center text-[16px] font-semibold ${props.quiet ? 'text-primary' : 'text-primary-foreground'}`}
            >
                {props.label}
            </Text>
        </Press>
    );
}

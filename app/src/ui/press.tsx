/**
 * 能按的，和按了打开系统菜单的。用键盘走到上面时画一圈；App 里都用这两个，不直接用
 * `nsh/base` 的，才不会有哪一处走到了却看不出来。
 */
import { platform, signal, Text, View } from 'nsh';
import {
    Button,
    type ButtonProps,
    Menu,
    MenuButton as SystemMenuButton,
    type MenuButtonProps,
    MenuItem,
} from 'nsh/base';
import { Icon } from './icon';

interface Ring {
    /** 圈画在里面：紧挨着的一行一行，和外面要裁掉的。 */
    inset?: boolean;
}

const ringOf = ({ inset }: Ring) =>
    `focus-visible:outline-2 focus-visible:outline-ring ${
        inset ? 'focus-visible:-outline-offset-4' : 'focus-visible:outline-offset-2'
    }`;

export function Press(props: ButtonProps & Ring) {
    return <Button {...props} class={`${ringOf(props)} ${props.class ?? ''}`} />;
}

export function MenuButton(props: MenuButtonProps & Ring) {
    const looks = () => `${ringOf(props)} ${props.class ?? ''}`;
    return (
        <If when={platform.os === 'web'} else={<SystemMenuButton {...props} class={looks()} />}>
            <PageMenu {...props} class={looks()} />
        </If>
    );
}

/** 浏览器没有给网页用的系统菜单，框架的那个按了什么都不出来，由这里画一张。 */
function PageMenu(props: MenuButtonProps) {
    const open = signal(false);
    return (
        <Menu
            open={open()}
            onOpenChange={({ open: next }) => open.set(next && !props.disabled)}
            offset={4}
            margin={8}
            popupClass="min-w-36 rounded-(--radius) border border-border bg-popover p-1"
            backdropClass="bg-black/35"
            trigger={
                <View
                    role="button"
                    accessibilityLabel={props.accessibilityLabel ?? undefined}
                    accessibilityState={{ expanded: open() }}
                    disabled={props.disabled}
                    tooltip={props.tooltip}
                    class={props.class}
                >
                    {props.children}
                </View>
            }
        >
            <Each of={props.items ?? []} key={({ id }) => id}>
                {(one) => (
                    <MenuItem
                        checked={one().checked}
                        disabled={one().disabled}
                        onSelect={() => props.onSelect?.({ id: one().id })}
                        class="flex-row items-center gap-2 rounded-md px-3 py-2 data-highlighted:bg-muted"
                    >
                        <If when={one().checked !== undefined}>
                            <View class="w-4">
                                <If when={one().checked}>
                                    <Icon name="check" size={16} class="tint-popover-foreground" />
                                </If>
                            </View>
                        </If>
                        <View class="shrink">
                            <Text class="text-[14px] leading-[20px] text-popover-foreground">
                                {one().label}
                            </Text>
                            <If when={one().subtitle}>
                                {(note) => (
                                    <Text class="text-[12px] leading-[17px] text-muted-foreground">
                                        {note()}
                                    </Text>
                                )}
                            </If>
                        </View>
                    </MenuItem>
                )}
            </Each>
        </Menu>
    );
}

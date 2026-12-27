/** 点右键、按住能做的事。什么都做不了时不弹出来。 */
import { type JSX, Text } from 'nsh';
import { ContextMenu, MenuItem } from 'nsh/base';
import { MENU_ICONS } from './menu-icons';

export interface Action {
    readonly label: string;
    /** 手机上的菜单带图标。 */
    readonly icon: keyof typeof MENU_ICONS;
    /** 做了就回不来。 */
    readonly destructive?: boolean;
    readonly run: () => void;
}

export function Actions(props: {
    actions: readonly Action[];
    /** 手机上写在最上面，说的是哪一个。 */
    title?: string;
    /** iPhone 上按住时浮起来的样子；没有时就是它自己。 */
    preview?: () => JSX.Element;
    children: () => JSX.Element;
}) {
    return (
        <ContextMenu
            title={props.title}
            preview={props.preview?.()}
            onPreviewPress={() => props.preview && props.actions[0]?.run()}
            disabled={props.actions.length === 0}
            items={props.actions.map(({ label, icon, destructive }) => ({
                id: label,
                label,
                destructive,
                ...MENU_ICONS[icon],
            }))}
            onSelect={({ id }) => props.actions.find(({ label }) => label === id)?.run()}
            popupClass="min-w-36 rounded-(--radius) border border-border bg-popover p-1"
            trigger={props.children()}
        >
            <Each of={props.actions} key={({ label }) => label}>
                {(one) => (
                    <MenuItem
                        onSelect={() => one().run()}
                        class="rounded-md px-3 py-2 data-highlighted:bg-muted"
                    >
                        <Text class="text-[14px] text-popover-foreground">{one().label}</Text>
                    </MenuItem>
                )}
            </Each>
        </ContextMenu>
    );
}

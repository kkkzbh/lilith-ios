/**
 * 能按的，和按了打开系统菜单的。用键盘走到上面时画一圈，和网页的 `:focus-visible` 一样；App 里都用这两个，不直接用
 * `nsh/base` 的，才不会有哪一处走到了却看不出来。
 */
import {
    Button,
    type ButtonProps,
    MenuButton as SystemMenuButton,
    type MenuButtonProps,
} from 'nsh/base';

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
    return <SystemMenuButton {...props} class={`${ringOf(props)} ${props.class ?? ''}`} />;
}

/** 一页最上面那一行里的图标按钮，侧栏的一排和标题旁边的几样都是它。 */
import { type JSX, type ViewRef } from 'nsh';
import { hint } from './hint';
import { Icon, type IconName } from './icon';
import { InkIcon } from './ink-icon';
import type { InkIconName } from './ink-icons';
import { Press } from './press';

const BUTTON =
    'h-9 w-9 items-center justify-center rounded-[12px] transition-transform duration-150 hover:bg-card active:scale-[0.96] active:bg-card disabled:opacity-40';

export function RowButton(props: {
    ref?: (view: ViewRef) => void;
    label: string;
    disabled?: boolean;
    onPress: () => void;
    children: JSX.Element;
}) {
    return (
        <Press
            ref={props.ref}
            accessibilityLabel={props.label}
            tooltip={hint(() => props.label)}
            disabled={props.disabled}
            onPress={props.onPress}
            hitSlop={2}
            class={BUTTON}
        >
            {props.children}
        </Press>
    );
}

/** 画的图标；`ink` 是带影子的，`icon` 是只有几笔的。 */
export type Mark = { readonly ink: InkIconName } | { readonly icon: IconName };

/** 标题旁边能做的一件事。 */
export interface Tool {
    readonly mark: Mark;
    readonly label: string;
    readonly disabled?: () => boolean;
    readonly onPress: () => void;
}

export function Tools(props: { tools: readonly Tool[] }) {
    return (
        <Each of={props.tools} key={({ label }) => label}>
            {(tool) => (
                <RowButton
                    label={tool().label}
                    disabled={tool().disabled?.()}
                    onPress={() => tool().onPress()}
                >
                    <Marked mark={tool().mark} />
                </RowButton>
            )}
        </Each>
    );
}

function Marked(props: { mark: Mark }) {
    const { mark } = props;
    return 'ink' in mark ? (
        <InkIcon name={mark.ink} size={24} />
    ) : (
        <Icon name={mark.icon} size={18} />
    );
}

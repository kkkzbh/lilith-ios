/** 一行或者一小格的外面：点了去它那一页、列出几项来挑，或者什么都不做，里面的字能选中复制。 */
import { type JSX, Text, View } from 'nsh';
import type { AppRow } from '../../../src/host/app/contract';
import { HOVER } from '../ui/hover';
import { MenuButton, Press } from '../ui/press';
import type { Place } from './place';

interface TapProps {
    row: AppRow;
    /** 所在的那一串。 */
    at: Place;
    class: string;
    /** 就在下面展开的，现在展开着没有。 */
    expanded?: boolean;
    tooltip?: JSX.Element;
    onPress: () => void;
    children: () => JSX.Element;
}

/** 在一行上做事时，按这个名字记。 */
export const spotOf = (at: Place, row: AppRow) => `${at.path}/${row.id}`;

export function Tap(props: TapProps) {
    return (
        <If
            when={(props.row.page ?? props.row.within ?? props.row.act) !== undefined}
            else={<Still {...props} />}
        >
            <Press
                inset
                accessibilityState={
                    props.expanded === undefined ? undefined : { expanded: props.expanded }
                }
                tooltip={props.tooltip}
                disabled={(props.row.act !== undefined || props.row.adds) && props.at.desk.busy()}
                onPress={props.onPress}
                class={`active:bg-muted ${HOVER} ${props.class}`}
            >
                {props.children()}
            </Press>
        </If>
    );
}

function Still(props: TapProps) {
    return (
        <If
            when={props.row.menu}
            else={
                <View selectable tooltip={props.tooltip} class={props.class}>
                    {props.children()}
                </View>
            }
        >
            {(menu) => (
                <MenuButton
                    inset
                    accessibilityLabel={[props.row.title, noteOf(props.row, props.at)]
                        .filter(Boolean)
                        .join('，')}
                    disabled={props.at.desk.busy()}
                    tooltip={props.tooltip}
                    items={menu().options.map(({ value, label, note }) => ({
                        id: value,
                        label,
                        subtitle: note ?? null,
                        checked: value === menu().picked,
                    }))}
                    onSelect={({ id }) => {
                        const { act, picked } = menu();
                        if (id === picked) return;
                        void props.at.desk.run(spotOf(props.at, props.row), id, act, () => [id]);
                    }}
                    class={`${HOVER} ${props.class}`}
                >
                    {props.children()}
                </MenuButton>
            )}
        </If>
    );
}

/** 行尾的几个字；正在换成另一项时先写那一项。 */
export function noteOf(row: AppRow, at: Place): string | undefined {
    const next = row.menu?.options.find(({ value }) => at.desk.working(spotOf(at, row), value));
    return next?.label ?? row.note;
}

/** 检索不到时的一句。 */
export function Nothing() {
    return (
        <Text class="p-[14px] text-center text-[13px] leading-[19px] text-muted-foreground">
            没有匹配的
        </Text>
    );
}

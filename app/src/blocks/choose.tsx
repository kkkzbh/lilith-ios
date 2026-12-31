/** 先选一个，再出现它里面的内容，见约定的 `choose`。选了哪个只记在 App 里。 */
import { type JSX, Text, View } from 'nsh';
import { Collapsible } from 'nsh/base';
import type { AppBlock, AppVariant } from '../../../src/host/app/contract';
import { Brand } from '../ui/brand';
import { feel } from '../ui/feel';
import { Glyph } from '../ui/glyph';
import { HOVER } from '../ui/hover';
import { REVEAL } from '../ui/motion';
import { Press } from '../ui/press';
import { roomy } from '../ui/roomy';
import type { PartProps, Place } from './place';

/** 怎么画选中的那一项里的内容，由 `blocks.tsx` 给。 */
type Draw = (props: { blocks: () => readonly AppBlock[]; at: Place }) => JSX.Element;

/** 一项最窄多宽；排不下时换行。 */
const NARROWEST = 118;

export function Choose(props: PartProps<'choose'> & { draw: Draw }) {
    const { desk, path } = props.at;
    const { draw: Draw } = props;
    const chosen = () => {
        const label = desk.ticks()[path]?.[0];
        return props.block().choices.find((one) => one.label === label);
    };
    const choose = (label: string) => {
        if (chosen()?.label === label) return;
        desk.ticks.update((all) => ({ ...all, [path]: [label] }));
        feel.chosen();
    };
    return (
        <Collapsible
            reveal
            revealSpring={REVEAL}
            open={chosen() !== undefined}
            content={
                <Each of={chosen() ? [chosen()!] : []} key={({ label }) => label}>
                    {(choice) => (
                        <View class="pt-[14px]">
                            <Draw
                                blocks={() => choice().blocks}
                                at={{ ...props.at, path: `${path}/${choice().label}`, flat: true }}
                            />
                        </View>
                    )}
                </Each>
            }
        >
            <View
                role="radiogroup"
                accessibilityLabel={props.block().label}
                class="flex-row flex-wrap gap-2"
            >
                <Each of={props.block().choices} key={({ label }) => label}>
                    {(choice) => (
                        <Choice
                            choice={choice()}
                            on={chosen()?.label === choice().label}
                            disabled={desk.busy()}
                            onPress={() => choose(choice().label)}
                        />
                    )}
                </Each>
            </View>
        </Collapsible>
    );
}

function Choice(props: {
    choice: AppVariant;
    on: boolean;
    disabled: boolean;
    onPress: () => void;
}) {
    return (
        <Press
            role="radio"
            accessibilityLabel={props.choice.label}
            accessibilityState={{ checked: props.on }}
            disabled={props.disabled}
            onPress={props.onPress}
            class={`min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-[12px] border-[1.5px] px-2 transition-transform duration-150 active:scale-[0.96] ${
                props.on ? 'border-line bg-accent' : `border-transparent bg-muted ${HOVER}`
            }`}
            style={{ minWidth: roomy(NARROWEST) }}
        >
            <If
                when={props.choice.mark}
                else={
                    <If when={props.choice.icon}>{(icon) => <Glyph name={icon()} size={20} />}</If>
                }
            >
                {(mark) => <Brand mark={mark()} size={20} />}
            </If>
            <Text class="shrink text-[14px] leading-[20px] font-semibold text-foreground">
                {props.choice.label}
            </Text>
        </Press>
    );
}

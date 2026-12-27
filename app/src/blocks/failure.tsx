/** 一块里没做成的原因。 */
import { Text } from 'nsh';
import type { Desk } from './desk';

export function Failure(props: { desk: Desk; block: string; class?: string }) {
    return (
        <If when={props.desk.failure(props.block)}>
            {(why) => (
                <Text
                    role="alert"
                    class={`text-[13px] leading-[19px] text-destructive ${props.class ?? ''}`}
                >
                    {why()}
                </Text>
            )}
        </If>
    );
}

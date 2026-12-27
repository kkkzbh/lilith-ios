/** 内容还没出来：正在等，或者没打开的原因和再试一次。 */
import { Text, View } from 'nsh';
import { Button } from '../ui/button';
import { Face } from '../ui/portrait';

/** `problem`：没打开的原因，还在等时为 null。 */
export function Unready(props: { problem: string | null; onRetry: () => void }) {
    return (
        <View class="flex-1 items-center justify-center gap-5 px-6 py-10">
            <If when={props.problem} else={<Waiting />}>
                {(problem) => (
                    <>
                        <Text class="text-center text-[15px] text-secondary-foreground">
                            {problem()}
                        </Text>
                        <Button label="再试一次" onPress={props.onRetry} />
                    </>
                )}
            </If>
        </View>
    );
}

function Waiting() {
    return (
        <View accessible accessibilityLabel="正在打开" class="animate-pulse">
            <Face size={72} />
        </View>
    );
}

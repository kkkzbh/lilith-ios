/** 有一段没读到的原因和再试一次；没有时不占地方。 */
import { Text, View } from 'nsh';
import { Button } from '../ui/button';

export function Missed(props: { problem: string | null; onRetry: () => void }) {
    return (
        <If when={props.problem}>
            {(problem) => (
                <View class="flex-row items-center justify-between gap-3">
                    <Text class="min-w-0 flex-1 text-[13px] text-muted-foreground">
                        {problem()}
                    </Text>
                    <Button quiet label="再试一次" onPress={props.onRetry} />
                </View>
            )}
        </If>
    );
}

/** 对方在不在，和扫码用不了的原因。 */
import { type Accessor, mount, nativeComponent, signal, Text, View } from 'nsh';
import { Presence } from 'lilith-native';

const Scanner = nativeComponent<{}, { failed: { denied: boolean; message: string } }>(
    'lilith.scanner',
    { props: [], events: ['failed'] },
);

const where = signal<Accessor<string> | null>(null);
const problem = signal('');
void Presence.state().then((state) => where.set(state));

mount(() => (
    <View>
        <Text testID="where">{() => where()?.() ?? ''}</Text>
        <Text testID="problem">{problem}</Text>
        <Scanner onFailed={({ message }) => problem.set(message)} style={{ height: 40 }} />
    </View>
));

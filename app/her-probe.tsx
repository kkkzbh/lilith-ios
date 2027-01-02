/** 只给测试用的 App：测试里画不出桌面上的她，由这里替画她的那一头说画好了，再把看不到的姿势写成字。 */
import './App';
import { effect, mount, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { feet, figureSrc, known, posture } from './src/figure/desktop';
import { dropped, lifted, trinkets } from './src/figure/her';
import { homeFigure } from './src/portrait/live';
import { place } from './src/place';

const spots = {
    outline: [-130, -450, 280, 460],
    touch: [-60, -450, 130, 450],
    areas: { head: [-40, -450, 90, 120] },
} as const;
const SHAPE = {
    height: 484,
    reach: [-300, -500, 600, 700],
    postures: { stand: spots, sit: spots, sofa: spots, pajamas: spots, sleep: spots },
} as const;

mount(() => {
    effect(() => {
        const src = figureSrc();
        if (src !== null) queueMicrotask(() => known(src, SHAPE));
    });
    return (
        // 等对话的窗口先开，App 的大小算第一个窗口的
        <Window id="probe" open={place() !== null}>
            {() => (
                <View>
                    <Text testID="pose">{posture()}</Text>
                    {/* 测试读不到交给画她的那一头的属性 */}
                    <Text testID="worn">{homeFigure() ? trinkets().join() : ''}</Text>
                    <Text onPress={lifted}>拎起来</Text>
                    <Text
                        onPress={() => {
                            const origin = { x: 300 - feet().x, y: 505 - feet().y };
                            dropped({ origin, size: { width: 600, height: 930 } });
                        }}
                    >
                        放到窗口上
                    </Text>
                </View>
            )}
        </Window>
    );
});

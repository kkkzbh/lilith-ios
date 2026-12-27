/** 只给测试用：测试里画不出她，看不到她的窗口在哪。把位置和姿势写成字，再放几个按钮代替画她的那一头说话。 */
import { mount, signal, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import {
    drop,
    feet,
    grow,
    HEADROOM,
    known,
    lift,
    moveUnseen,
    place,
    pose,
    posture,
    seated,
    startFigure,
    took,
} from './src/figure/desktop';

const spots = { outline: [-60, -450, 130, 450], touch: [-60, -450, 130, 450], areas: {} } as const;
/** 坐着时腿垂在下面，站着时没有这一截。 */
const sitting = {
    outline: [-60, -300, 130, 450],
    touch: [-60, -300, 130, 450],
    areas: {},
} as const;
const SHAPE = {
    height: 484,
    reach: [-300, -500, 600, 700],
    postures: { stand: spots, sit: sitting, sofa: spots, peek: spots },
} as const;

/** 她的脚下在桌面的哪里，和她的窗口多宽。 */
const foot = () => {
    const now = place();
    return now ? `${now.x + feet().x},${now.y + feet().y} ${now.width}` : '没有';
};
const dropped = signal(0);
const act = (name: string, run: () => void) => <Text onPress={run}>{name}</Text>;

mount(() => {
    startFigure();
    return (
        <Window id="main">
            {() => (
                <View>
                    <Text testID="foot">{foot()}</Text>
                    <Text testID="posture">{posture()}</Text>
                    <Text testID="seat">{seated() ? '坐着' : '站着'}</Text>
                    <Text testID="times">{dropped()}</Text>
                    {act('画好了', () => known('', SHAPE))}
                    {act('换好了', () => took(posture()))}
                    {act('看不见了', () => moveUnseen(posture()))}
                    {act('拎起来', lift)}
                    {[
                        [300, 505],
                        [300, 60],
                        [-900, 505],
                    ].map(([x, y]) =>
                        act(`放在 ${x},${y}`, () => {
                            drop({
                                origin: { x: x! - 300, y: y! - 500 - HEADROOM },
                                size: { width: 600, height: 700 + HEADROOM },
                            });
                            dropped.set(dropped() + 1);
                        }),
                    )}
                    {act('坐下', () => pose('sit'))}
                    {act('坐沙发', () => pose('sofa'))}
                    {act('躲起来', () => pose('peek'))}
                    {act('变大', () => grow(4))}
                </View>
            )}
        </Window>
    );
});

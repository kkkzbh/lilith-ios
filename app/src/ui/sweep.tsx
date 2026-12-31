/** 换了主题或者亮暗：一道斜着的影子从窗口上扫过去，底下的颜色同时在变。 */
import { createAnimatedValue, reduceMotion, signal, View, windowSize } from 'nsh';
import { recolored } from './appearance';
import { SWEEP } from './motion';

/** 影子多宽，占窗口的几成；斜多少度；上下各多出几成，斜着也盖得住。 */
const [WIDTH, SKEW, OVER] = [0.45, -14, 0.1];

/** 每换一次扫一道；扫到一半又换，从头再扫。 */
export function Sweep() {
    const over = signal(0);
    const times = () => (recolored() > over() && !reduceMotion() ? [recolored()] : []);
    return (
        <Each of={times()} key={(time) => time}>
            {(time) => <Band onOver={() => over.set(time())} />}
        </Each>
    );
}

function Band(props: { onOver: () => void }) {
    const across = createAnimatedValue(0);
    void across.timing(1, SWEEP).then(({ finished }) => finished && props.onOver());
    const wide = () => windowSize().width * WIDTH;
    return (
        <View
            accessibilityElementsHidden
            class="absolute inset-0 z-50 overflow-hidden"
            style={{ pointerEvents: 'none' }}
        >
            <View
                class="absolute left-0 bg-shade opacity-80"
                style={{
                    top: `${-OVER * 100}%`,
                    bottom: `${-OVER * 100}%`,
                    width: wide(),
                    transform: [
                        {
                            translateX: across.interpolate({
                                inputRange: [0, 1],
                                outputRange: [-1.6 * wide(), 3.3 * wide()],
                            }),
                        },
                        { skewX: `${SKEW}deg` },
                    ],
                }}
            />
        </View>
    );
}

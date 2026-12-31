/** 有事在做：一条往前走的斜纹，铺在格子最下面。 */
import { createMotion, token, View } from 'nsh';
import { MARCH } from './motion';

/** 斜纹横着量多宽重复一次，走一趟就是这么远。 */
const REPEAT = 24;

export function Stripes() {
    const march = createMotion({ enter: MARCH });
    // 两色之间过渡大半个点，边上才不起锯齿
    const bars = () =>
        `repeating-linear-gradient(-58deg, ${token('stripe')} 0px, ${token('primary')} 0.7px 10.176px, ${token('stripe')} 10.876px 20.353px)`;
    return (
        <View class="h-5 self-stretch overflow-hidden border-t-[1.5px] border-line">
            <View
                class="absolute inset-y-0 right-0"
                style={{ left: -REPEAT, backgroundImage: bars(), ...march.style }}
            />
        </View>
    );
}

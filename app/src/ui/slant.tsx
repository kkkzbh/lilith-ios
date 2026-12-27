/**
 * 斜着切的一格的底：一圈线，里面一层底色，内容另外盖在上面。用在扫一眼就够的格子上，画法和网页的 `.slant` 一样。
 *
 * 线和底各是一块裁好的纯色，内容不跟着裁：连内容一起裁，滚动时每一帧都要多画一张中间图。
 */
import { View } from 'nsh';
import { Press } from './press';

/** 四条边各斜多少，0 是直的。 */
export interface Slopes {
    /** 左边和右边上端往里收多少，负的是下端往里收。 */
    readonly left?: number;
    readonly right?: number;
    /** 上边左端往下多少，负的是右端；下边右端往上多少。一样大时，上下挨着的两格正好接上。 */
    readonly top?: number;
    readonly bottom?: number;
}

/** 照着这个形状裁。 */
export function outlineOf({ left = 0, right = 0, top = 0, bottom = 0 }: Slopes): string {
    const inside = (by: number) => `${Math.max(0, by)}px`;
    const corners = [
        [inside(left), inside(top)],
        [`calc(100% - ${inside(right)})`, inside(-top)],
        [`calc(100% - ${inside(-right)})`, `calc(100% - ${inside(bottom)})`],
        [inside(-left), '100%'],
    ];
    return `polygon(${corners.map((corner) => corner.join(' ')).join(', ')})`;
}

/** 铺满所在的那一格。给了 `onPress` 时整格都能点，`label` 是读屏念的。 */
export function Slant(props: { slopes: Slopes; label?: string; onPress?: () => void }) {
    const clip = () => ({ clipPath: outlineOf(props.slopes) });
    return (
        <>
            <View class="absolute inset-0 bg-line" style={{ ...clip(), pointerEvents: 'none' }} />
            <If
                when={props.onPress}
                else={
                    <View
                        class="absolute inset-[2px] bg-card"
                        style={{ ...clip(), pointerEvents: 'none' }}
                    />
                }
            >
                <Press
                    accessibilityLabel={props.label}
                    onPress={() => props.onPress!()}
                    // 圈会被裁掉一截，走到时整圈线换个颜色、往里加粗
                    class="group absolute inset-[2px] bg-card outline-none hover:bg-muted active:bg-muted focus-visible:bg-primary"
                    style={clip()}
                >
                    <View
                        class="absolute inset-[2px] hidden bg-card group-focus-visible:flex"
                        style={clip()}
                    />
                </Press>
            </If>
        </>
    );
}

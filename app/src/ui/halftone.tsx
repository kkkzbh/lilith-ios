/** 对话后面的一片漫画网点，越往上越小，和网页一样只铺在底部。 */
import { Image, View } from 'nsh';
import { room } from '../place';
import dots from './icons/halftone.svg';

/** 一块图案多大；宽的屏幕上横着多铺几块。 */
const TILE = { width: 450, height: 324 };

export function Halftone() {
    const tiles = () => Array.from({ length: Math.ceil(room().width / TILE.width) });
    return (
        <View
            accessibilityElementsHidden
            class="absolute right-0 bottom-0 left-0 flex-row overflow-hidden"
            style={{ pointerEvents: 'none' }}
        >
            <Each of={tiles()}>
                {() => (
                    <Image
                        src={dots}
                        accessible={false}
                        fadeDuration={0}
                        class="shrink-0 tint-tone"
                        style={TILE}
                    />
                )}
            </Each>
        </View>
    );
}

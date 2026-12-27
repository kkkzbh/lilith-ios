/** 自己画的小图标，和框是同样的线、同样的影子。图形和网页用同一份，画法见 Bot 的 `InkIcon.vue`。 */
import { Image, token } from 'nsh';
import {
    INK_DRAWINGS,
    type InkDrawing,
    type InkIconName,
} from '../../../src/host/web/client/src/ink-icons';

/** 线粗和影子的宽度，不管图标多大都一样。 */
const [LINE, CAST] = [1.5, 2.5];

export function InkIcon(props: { name: InkIconName; size: number }) {
    const src = () => {
        const { shape, lines }: InkDrawing = INK_DRAWINGS[props.name];
        const pixel = 24 / props.size;
        const moved = -CAST * pixel;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round"><clipPath id="c"><path d="${shape}"/></clipPath><path fill="${token('icon-shade')}" d="${shape}"/><g clip-path="url(#c)"><path fill="${token('card')}" transform="translate(${moved} ${moved})" d="${shape}"/></g><path stroke="${token('icon-line')}" stroke-width="${LINE * pixel}" d="${shape}${lines ?? ''}"/></svg>`;
        return `data:image/svg+xml,${encodeURIComponent(svg)}`;
    };
    return (
        <Image
            src={src()}
            accessible={false}
            fadeDuration={0}
            style={{ width: props.size, height: props.size }}
        />
    );
}

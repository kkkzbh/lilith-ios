/** 品牌标志，由 Bot 给，见约定的 {@link AppMark}。 */
import { colorScheme, Image, token } from 'nsh';
import type { AppMark } from '../../../src/host/app/contract';

export function Brand(props: { mark: AppMark; size: number }) {
    const src = () => {
        const { light, dark = light } = props.mark;
        const svg = colorScheme() === 'dark' ? dark : light;
        const inked = svg.replaceAll('currentColor', token('foreground'));
        return `data:image/svg+xml,${encodeURIComponent(inked)}`;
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

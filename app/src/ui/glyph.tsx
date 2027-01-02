/** 成列的小号图标：一圈线加一块浅影，浅影和自己画的图标是同一个颜色。 */
import { Image, token } from 'nsh';
import { GLYPH_DRAWINGS, type GlyphDrawing } from './glyph-drawings';

/** 认不认识这个名字。 */
export const hasGlyph = (name: string) => Object.hasOwn(GLYPH_DRAWINGS, name);

/** 按名字画一个，名字见 Bot 的 `view/glyphs.ts`；不认识的不画。`line` 是线的颜色。 */
export function Glyph(props: {
    name: string;
    size?: number;
    line?: 'icon-line' | 'primary-strong';
}) {
    const drawing = () => (GLYPH_DRAWINGS as Partial<Record<string, GlyphDrawing>>)[props.name];
    const size = () => props.size ?? 18;
    return (
        <If when={drawing()}>
            {(shape) => (
                <Image
                    src={drawn(shape(), token(props.line ?? 'icon-line'), token('icon-shade'))}
                    accessible={false}
                    fadeDuration={0}
                    style={{ width: size(), height: size() }}
                />
            )}
        </If>
    );
}

function drawn({ line, shade }: GlyphDrawing, ink: string, cast: string): string {
    const under = shade ? `<path fill="${cast}" d="${shade}"/>` : '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">${under}<path fill="${ink}" d="${line}"/></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** 她说话的气泡用皮肤的颜色，别处的颜色都是 App 自己的。 */
import { effect, setTheme } from 'nsh';
import type { AppBubble } from '../../../src/host/app/contract';
import theme from '../../theme.json';
import { agent } from './chat';

function tokens(bubble: AppBubble): Record<string, string> {
    return {
        theirs: bubble.surface,
        'theirs-foreground': bubble.text,
        'theirs-line': bubble.line,
        'theirs-shade': bubble.shade,
    };
}

/** 从打开 App 起一直跟着皮肤走。 */
export function followSkin(): void {
    let worn = 'null';
    effect(() => {
        const bubble = agent()?.bubble ?? null;
        const next = JSON.stringify(bubble);
        if (next === worn) return;
        worn = next;
        const { cssVars } = theme;
        setTheme(
            bubble && {
                cssVars: {
                    ...cssVars,
                    light: { ...cssVars.light, ...tokens(bubble.light) },
                    dark: { ...cssVars.dark, ...tokens(bubble.dark) },
                },
            },
        );
    });
}

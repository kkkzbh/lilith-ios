/** 一件事做到哪里了，画在一行最前面；还有离得多近的圆点。红色只给等对方回应的。 */
import { createMotion, effect, untracked, View } from 'nsh';
import type { AppProgress } from '../../../src/host/app/contract';
import { Icon } from '../ui/icon';
import { BEAT, SPIN, TICK } from '../ui/motion';

/** 前面这一栏多宽。 */
export const MARK = 14;

export function Progress(props: { at: AppProgress }) {
    let last = untracked(() => props.at);
    const tick = createMotion();
    effect(() => {
        const now = props.at;
        // 看着它做完的才画，一开始就做完了的不动
        if (now === 'done' && last !== 'done') void tick.play(TICK);
        last = now;
    });
    return (
        <View class="items-center justify-center" style={{ width: MARK, height: 21 }}>
            <If when={props.at === 'waiting'}>
                <Beating />
            </If>
            <If when={props.at === 'running'}>
                <Spinning />
            </If>
            <If when={props.at === 'stopped'}>
                <View class="h-[10px] w-[10px] rounded-full border-[2.5px] border-secondary-foreground" />
            </If>
            <If when={props.at === 'failed'}>
                <Icon name="close" size={13} class="tint-secondary-foreground" />
            </If>
            <If when={props.at === 'done'}>
                <View style={tick.style}>
                    <Icon name="check" size={14} class="tint-secondary-foreground" />
                </View>
            </If>
        </View>
    );
}

function Beating() {
    const beat = createMotion({ enter: BEAT, frameRate: 30 });
    return <View class="h-[10px] w-[10px] rounded-full bg-destructive" style={beat.style} />;
}

function Spinning() {
    const spin = createMotion({ enter: SPIN, frameRate: 30 });
    return (
        <View
            class="h-[11px] w-[11px] rounded-full border-[2.5px] border-t-primary-strong border-r-primary-strong border-b-border border-l-border"
            style={spin.style}
        />
    );
}

/** 离得多近：圆点里装了多少，越近越满。上下两段线把几行连成一串，头一行没有上面那段，最后一行没有下面那段。 */
export function Near(props: { near: number; first: boolean; last: boolean }) {
    return (
        <View accessibilityElementsHidden class="self-stretch" style={{ width: MARK }}>
            <If when={!props.first}>
                <View class="absolute top-0 left-[6px] h-5 w-[2px] bg-border" />
            </If>
            <If when={!props.last}>
                <View class="absolute top-5 bottom-0 left-[6px] w-[2px] bg-border" />
            </If>
            <View class="absolute top-[14px] left-px h-3 w-3 overflow-hidden rounded-full border-2 border-primary-strong bg-card">
                <View
                    class="absolute right-0 bottom-0 left-0 bg-primary-strong"
                    style={{ height: `${Math.round(props.near * 100)}%` }}
                />
            </View>
        </View>
    );
}

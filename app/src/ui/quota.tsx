/** 额度和用量怎么写：余额、剩余的电量、读写了多少，和没查成时的图标。 */
import { createMotion, Image, platform, Text, token, View } from 'nsh';
import type { AppQuota } from '../../../src/host/app/contract';
import { hint } from './hint';
import { Icon, type IconName } from './icon';
import { SPIN } from './motion';

type Ink = 'foreground' | 'secondary-foreground' | 'warning' | 'destructive';
/** 样式要整个写出来，才编得进去。 */
const WORDS: Readonly<Record<Ink, string>> = {
    foreground: 'text-foreground',
    'secondary-foreground': 'text-secondary-foreground',
    warning: 'text-warning',
    destructive: 'text-destructive',
};
const TINTS: Readonly<Record<Ink, string>> = {
    foreground: 'tint-foreground',
    'secondary-foreground': 'tint-secondary-foreground',
    warning: 'tint-warning',
    destructive: 'tint-destructive',
};

/** 每种状态画什么图标，时刻是什么意思。 */
const SIGNS = {
    spent: { icon: 'time', says: '重置时间', size: 13 },
    failed: { icon: 'alert', says: '查询失败，数据时间', size: 15 },
    limited: { icon: 'hourglass', says: '限流，下次查询', size: 14 },
    invalid: { icon: 'key', says: '密钥', size: 16 },
} as const;

/** 念出来是什么。 */
export function spoken({ kind, text, used, state, at = '', busy }: AppQuota): string {
    const number = used
        ? `本月 读 ${used.read} 写 ${used.wrote}`
        : text && `${kind === 'plan' ? '剩余' : '余额'} ${text}`;
    const why = state === 'invalid' ? '密钥无效' : state && `${SIGNS[state].says} ${at}`.trim();
    return [number, why, busy && '正在查询'].filter(Boolean).join('，');
}

/** 一行右边写的。 */
export function QuotaLine(props: { quota: AppQuota; class?: string }) {
    return (
        <View
            role="image"
            accessibilityLabel={spoken(props.quota)}
            class={`flex-row items-center gap-2 ${props.class ?? ''}`}
        >
            <If when={props.quota.busy}>
                <Spinner size={14} />
            </If>
            <QuotaState quota={props.quota} timed />
            <If when={props.quota.used}>
                <Text class="text-[13px] leading-[20px] text-secondary-foreground">月</Text>
            </If>
            <Number quota={props.quota} />
        </View>
    );
}

/** 模型名下面写的：低调一些，时刻不写。 */
export function QuotaBrief(props: { quota: AppQuota }) {
    return (
        <View accessibilityElementsHidden class="flex-row items-center gap-[6px]">
            <QuotaState quota={props.quota} />
            <Number quota={props.quota} brief />
        </View>
    );
}

const inkOf = ({ low, state }: AppQuota): Ink =>
    state === 'failed' || state === 'limited'
        ? 'secondary-foreground'
        : low
          ? 'warning'
          : 'foreground';

/** 没查成、用完了的图标；`timed` 时写上时刻。 */
export function QuotaState(props: { quota: AppQuota; timed?: boolean }) {
    /** 用完了的，电量已经说明了，只在有地方写重置时刻时才画。 */
    const shown = () => {
        const { state, at } = props.quota;
        return state === 'spent' && !(props.timed && at) ? undefined : state;
    };
    const ink = (): Ink =>
        props.quota.state === 'invalid'
            ? 'destructive'
            : props.quota.state === 'spent'
              ? 'warning'
              : 'secondary-foreground';
    const words = () =>
        props.quota.state === 'invalid' ? '无效' : props.timed ? props.quota.at : undefined;
    return (
        <If when={shown()}>
            {(state) => (
                <View
                    tooltip={props.timed ? hint(() => SIGNS[state()].says) : undefined}
                    class="flex-row items-center gap-1"
                >
                    <Icon
                        name={SIGNS[state()].icon}
                        size={SIGNS[state()].size}
                        class={TINTS[ink()]}
                    />
                    <If when={words()}>
                        {(text) => (
                            <Text
                                class={`text-[13px] leading-[20px] ${WORDS[ink()]} ${props.timed ? '' : 'font-semibold'}`}
                                style={{ fontVariant: ['tabular-nums'], numberOfLines: 1 }}
                            >
                                {text()}
                            </Text>
                        )}
                    </If>
                </View>
            )}
        </If>
    );
}

function Number(props: { quota: AppQuota; brief?: boolean }) {
    const ink = (): Ink => {
        const own = inkOf(props.quota);
        return props.brief && own === 'foreground' ? 'secondary-foreground' : own;
    };
    const size = () =>
        props.brief || (props.quota.kind === 'plan' && props.quota.state !== 'spent')
            ? 'text-[13px] leading-[20px] font-semibold'
            : 'text-[15px] leading-[22px] font-bold';
    return (
        <>
            <If when={props.quota.used}>
                {(used) => (
                    <View class="flex-row items-center gap-2">
                        <Count icon="arrowUp" label="读" text={used().read} heavy={props.brief} />
                        <Count
                            icon="arrowDown"
                            label="写"
                            text={used().wrote}
                            heavy={props.brief}
                        />
                    </View>
                )}
            </If>
            <If when={props.quota.text}>
                {(text) => (
                    <View class="flex-row items-center gap-[6px]">
                        <If when={props.quota.left !== undefined}>
                            <Battery left={props.quota.left ?? 0} ink={ink()} />
                        </If>
                        <Text
                            class={`${size()} ${WORDS[ink()]}`}
                            style={{ fontVariant: ['tabular-nums'], numberOfLines: 1 }}
                        >
                            {text()}
                        </Text>
                    </View>
                )}
            </If>
        </>
    );
}

/** 读了或者写了多少。 */
export function Count(props: { icon: IconName; label: string; text: string; heavy?: boolean }) {
    return (
        <View
            tooltip={props.heavy ? undefined : hint(() => props.label)}
            class="flex-row items-center gap-1"
        >
            <Icon name={props.icon} size={13} class="tint-secondary-foreground" />
            <Text
                class={`text-[13px] leading-[20px] text-secondary-foreground ${props.heavy ? 'font-semibold' : ''}`}
                style={{ fontVariant: ['tabular-nums'], numberOfLines: 1 }}
            >
                {props.text}
            </Text>
        </View>
    );
}

/** 电池里最宽装多少。 */
const FULL = 13;

/** 还剩多少电。 */
export function Battery(props: { left: number; ink?: Ink }) {
    const src = () => {
        const color = token(props.ink ?? 'foreground');
        // 剩一点点也看得到一条
        const width = props.left > 0 ? Math.max(1, (FULL * props.left) / 100) : 0;
        const held = width
            ? `<rect x="3" y="3" width="${width}" height="6" rx="1" fill="${color}"/>`
            : '';
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 12" fill="none"><rect x=".75" y=".75" width="17.5" height="10.5" rx="3" stroke="${color}" stroke-width="1.5"/>${held}<path d="M20.5 4v4" stroke="${color}" stroke-width="2" stroke-linecap="round"/></svg>`;
        return `data:image/svg+xml,${encodeURIComponent(svg)}`;
    };
    return (
        <Image src={src()} accessible={false} fadeDuration={0} style={{ width: 22, height: 12 }} />
    );
}

/** 正在等的一圈箭头。 */
export function Spinner(props: { size: number }) {
    const spin = createMotion({ enter: SPIN, frameRate: platform.desktop ? undefined : 30 });
    return (
        <View style={spin.style}>
            <Icon name="again" size={props.size} class="tint-secondary-foreground" />
        </View>
    );
}

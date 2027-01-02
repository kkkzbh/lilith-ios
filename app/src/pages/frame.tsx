/**
 * Bot 给的内容外面的那一层：标题和返回用系统的标题栏，标题旁边放能做的事。电脑上没有系统标题栏，自己画一条。右边一栏里
 * 的第一页没有返回，是收起。
 */
import {
    computed,
    effect,
    inputModality,
    type JSX,
    platform,
    signal,
    type Signal,
    Text,
    untracked,
    View,
    type ViewRef,
} from 'nsh';
import { createNavStack, NavPage, NavStack } from 'nsh/base';
import type { AppButton, AppRefresh } from '../../../src/host/app/contract';
import type { BlockHost } from '../blocks/blocks';
import { backInSettings, fold, goBack, split } from '../routes';
import { sure, tell } from '../ui/ask';
import { IconButton } from '../ui/button';
import { TopRow } from '../ui/top-row';
import { Icon } from '../ui/icon';
import { PUSH } from '../ui/motion';
import { Press } from '../ui/press';
import { type Tool, Tools } from '../ui/row-button';
import { Refresh } from './refresh';

/** 有没有系统的标题栏。 */
export const SYSTEM_HEADER = platform.os === 'ios' || platform.os === 'android';

type Held = { readonly supportedOrientations?: ('portrait' | 'landscape')[] };
const held = (...ways: ('portrait' | 'landscape')[]): Held =>
    platform.idiom === 'phone' ? { supportedOrientations: ways } : {};
/** 手机横过来只剩一条，对话和这些页都竖着看。平板怎么拿都行。 */
export const UPRIGHT = held('portrait');
/** 图片和网页能横着看。系统照最上面写了这一项的那一页来，不写就跟着下面的对话只能竖着。 */
export const EITHER_WAY = held('portrait', 'landscape');

/** 对话还没有时的那几页，手机上也竖着看；只有放在一摞页面里的才能这样说。 */
export function Upright(props: { children: JSX.Element }) {
    if (platform.idiom !== 'phone') return props.children;
    return (
        <NavStack state={createNavStack(['only'])} style={{ flex: 1 }}>
            {() => (
                <NavPage headerVisible={false} ios={UPRIGHT}>
                    {props.children}
                </NavPage>
            )}
        </NavStack>
    );
}

/** 对话以外的页都是这个底色，和右边一栏一样。 */
const SURFACE = 'bg-panel';

export function Frame(props: {
    title: string;
    /** 从这一页再打开一页时，返回按钮上写的；省略时是标题。 */
    back?: string;
    steps: readonly AppButton[];
    tools?: readonly Tool[];
    refresh?: AppRefresh;
    /** 这会儿返回做这件事，不离开这一页。 */
    retreat?: () => void;
    host: BlockHost;
    /** 标题栏由内容自己画。 */
    bare?: boolean;
    /** 是这一栏里的第一页，再退就是收起。 */
    first?: boolean;
    /** 是现在最上面的一页。 */
    top?: boolean;
    /** 不要系统推入一页的动作：窗口变宽变窄，正开着的几页换到另一栏。 */
    still?: boolean;
    /** 在设置底下。系统的返回仍可能交给这一页，转给设置。 */
    covered?: boolean;
    /** 从一张卡打开的：那张卡滑过来，别的淡入。 */
    grown?: boolean;
    children?: JSX.Element;
}) {
    const last = () => split() && props.first === true;
    /** 标题旁边有没有东西；没有时不能给一个空的，iPhone 会照样垫一块玻璃。 */
    const furnished = computed(
        () =>
            props.steps.length > 0 ||
            props.refresh !== undefined ||
            (props.tools ?? []).length > 0 ||
            last(),
    );
    const lead = followFocus(() => props.top === true);
    return (
        <NavPage
            headerVisible={!(SYSTEM_HEADER && props.bare)}
            title={props.title}
            headerBackTitle={props.back}
            headerClass={`${SURFACE} text-foreground tint-primary-strong`}
            headerShadowVisible={false}
            animation={props.still || last() ? 'none' : props.grown ? 'shared' : PUSH}
            ios={UPRIGHT}
            popOnBack={!last() && !props.covered && !props.retreat}
            onBackPress={() => {
                if (props.covered) backInSettings();
                else if (props.retreat) props.retreat();
                else if (last()) fold();
            }}
            // 展开成一个对象的话，每读一个属性都会把里面的部件重新建一遍
            headerRight={
                SYSTEM_HEADER && !props.bare && furnished() ? (
                    <View class="flex-row items-center gap-1">
                        <Steps steps={props.steps} host={props.host} />
                        <If when={props.refresh}>
                            {(refresh) => <Refresh refresh={refresh()} host={props.host} framed />}
                        </If>
                        <Tools tools={props.tools ?? []} />
                        <If when={last()}>
                            <IconButton icon="fold" label="收起" onPress={fold} />
                        </If>
                    </View>
                ) : undefined
            }
            header={
                SYSTEM_HEADER ? undefined : (
                    <If when={!props.bare}>
                        <Bar
                            title={props.title}
                            tools={props.tools}
                            onBack={props.retreat}
                            first={last()}
                            class={SURFACE}
                            back={lead}
                        >
                            <Steps steps={props.steps} host={props.host} />
                            <If when={props.refresh}>
                                {(refresh) => <Refresh refresh={refresh()} host={props.host} />}
                            </If>
                        </Bar>
                    </If>
                )
            }
        >
            <View class={`flex-1 ${SURFACE}`}>{props.children}</View>
        </NavPage>
    );
}

/**
 * 用键盘换了页，焦点跟到这一页上退回去的那个按钮：原来按的那一处已经不在了，不跟的话再按 Tab 又从对话开头走起。
 *
 * @param top - 是不是现在最上面的一页。
 * @returns 交给那个按钮的 `ref`；读到标题以后按钮换了，再跟一次。
 */
export function followFocus(top: () => boolean): (view: ViewRef) => void {
    const lead = signal<ViewRef | null>(null);
    effect(() => {
        const button = lead();
        if (!button || !top() || untracked(inputModality) !== 'keyboard') return;
        // 这一刻新的一页还没摆上去，接不住焦点，要等到量得出大小
        void button.measure().then(() => untracked(lead) === button && button.focus());
    });
    return (view) => lead.set(view);
}

/** 自己画的标题栏；`children` 是标题旁边能做的事。没有标题时返回按钮上写着字。 */
export function Bar(props: {
    title: string;
    /** 紧跟在标题右边的图标。 */
    tools?: readonly Tool[];
    /** 再退就没有了，左边是收起。 */
    first?: boolean;
    /** 怎么退一页，省略时直接退。 */
    onBack?: () => void;
    class?: string;
    /** 返回按钮。 */
    back?: (view: ViewRef) => void;
    children?: JSX.Element;
}) {
    const leave = () => (props.onBack ?? goBack)();
    return (
        <TopRow class={props.class ?? 'bg-background'}>
            <If
                when={!props.first}
                else={<IconButton ref={props.back} icon="fold" label="收起" onPress={fold} />}
            >
                <If
                    when={props.title}
                    else={
                        <Press
                            ref={props.back}
                            onPress={leave}
                            class="h-[34px] flex-row items-center gap-1 rounded-[12px] pr-3 pl-[6px] transition-transform duration-150 hover:bg-card active:scale-[0.96]"
                        >
                            <Icon name="back" size={18} />
                            <Text class="text-[14px] leading-[21px] font-semibold text-foreground">
                                返回
                            </Text>
                        </Press>
                    }
                >
                    <IconButton ref={props.back} icon="back" label="返回" onPress={leave} />
                </If>
            </If>
            <Text
                role="header"
                class="line-clamp-1 min-w-0 shrink text-[16px] font-bold text-foreground"
            >
                {props.title}
            </Text>
            <Tools tools={props.tools ?? []} />
            <View class="flex-1" />
            {props.children}
        </TopRow>
    );
}

export function Steps(props: { steps: readonly AppButton[]; host: BlockHost }) {
    return (
        <View class="flex-row items-center gap-1">
            <Each of={props.steps} key={({ label }) => label}>
                {(step) => <Step step={step()} host={props.host} />}
            </Each>
        </View>
    );
}

/** 做标题旁边的一件事，没做成时说原因；`busy` 是正在做。 */
export async function take(step: AppButton, host: BlockHost, busy: Signal<boolean>): Promise<void> {
    if (!(await sure(step))) return;
    if (step.open) return host.open(step.label, step.open);
    if (step.act === undefined) return;
    busy.set(true);
    try {
        await host.act(step.act, []);
    } catch (error) {
        await tell((error as Error).message);
    } finally {
        busy.set(false);
    }
}

/** 标题旁边能做的一件事。 */
export function Step(props: { step: AppButton; host: BlockHost }) {
    const busy = signal(false);
    return (
        <Press
            disabled={busy()}
            onPress={() => void take(props.step, props.host, busy)}
            hitSlop={6}
            class="min-h-[34px] justify-center rounded-[10px] px-2 active:bg-line/10 disabled:opacity-40"
        >
            <Text
                class={`text-[15px] font-semibold ${
                    props.step.tone === 'danger' ? 'text-destructive' : 'text-primary-strong'
                }`}
            >
                {props.step.label}
            </Text>
        </Press>
    );
}

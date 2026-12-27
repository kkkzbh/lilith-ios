/**
 * Bot 给的内容外面的那一层：标题和返回用系统的标题栏，标题旁边放能做的事。电脑上没有系统标题栏，自己画一条。排在右边
 * 一栏里时，最右边多一个收起。
 */
import {
    computed,
    effect,
    inputModality,
    type JSX,
    platform,
    safeArea,
    signal,
    Text,
    untracked,
    View,
    type ViewRef,
} from 'nsh';
import { AlertDialog, NavPage } from 'nsh/base';
import type { AppButton } from '../../../src/host/app/contract';
import type { BlockHost } from '../blocks/blocks';
import { fold, goBack, split } from '../routes';
import { sure } from '../ui/ask';
import { IconButton } from '../ui/button';
import { Press } from '../ui/press';

/** 有没有系统的标题栏。 */
export const SYSTEM_HEADER = platform.os === 'ios' || platform.os === 'android';

/** 手机横过来只剩一条，对话和这些页都竖着看；要横着看的是图片和网页，它们自己不写这一项。平板怎么拿都行。 */
export const UPRIGHT: { readonly supportedOrientations?: 'portrait'[] } =
    platform.idiom === 'phone' ? { supportedOrientations: ['portrait'] } : {};

export function Frame(props: {
    title: string;
    /** 从这一页再打开一页时，返回按钮上写的；省略时是标题。 */
    back?: string;
    steps: readonly AppButton[];
    tool?: () => JSX.Element;
    host: BlockHost;
    /** 是这一栏里的第一页，再退就是收起。 */
    first?: boolean;
    /** 是现在最上面的一页。 */
    top?: boolean;
    /** 不要系统推入一页的动作：窗口变宽变窄，正开着的几页换到另一栏。 */
    still?: boolean;
    children?: JSX.Element;
}) {
    const last = () => split() && props.first === true;
    const surface = () => (split() ? 'bg-panel' : 'bg-background');
    /** 首页上什么都不用写，收起的按钮放在她那一格里，不另占一条。 */
    const bare = computed(() => last() && props.title === '' && props.steps.length === 0);
    /** 标题旁边有没有东西；没有时不能给一个空的，iPhone 会照样垫一块玻璃。 */
    const furnished = computed(() => props.steps.length > 0 || props.tool !== undefined || split());
    /** 标题栏上退回去的那个按钮：返回，退到头了是收起。 */
    let lead: ViewRef | undefined;
    // 用键盘换了页，焦点跟过来：原来按的那一处已经不在了，不跟的话再按 Tab 又从对话开头走起。读到标题以后按钮换了
    // 地方，再跟一次。这一刻新的一页还没摆上去，接不住焦点，要等到量得出大小
    effect(() => {
        bare();
        if (!props.top || untracked(inputModality) !== 'keyboard') return;
        const button = lead;
        void button?.measure().then(() => lead === button && button.focus());
    });
    return (
        <NavPage
            headerVisible={!(SYSTEM_HEADER && bare())}
            title={props.title}
            headerBackTitle={props.back}
            headerClass={`${surface()} text-foreground tint-primary-strong`}
            headerShadowVisible={false}
            animation={props.still ? 'none' : undefined}
            ios={UPRIGHT}
            popOnBack={!last()}
            onBackPress={() => last() && fold()}
            // 展开成一个对象的话，每读一个属性都会把里面的部件重新建一遍
            headerRight={
                SYSTEM_HEADER && furnished() ? (
                    <View class="flex-row items-center gap-1">
                        <Steps steps={props.steps} host={props.host} />
                        {props.tool?.()}
                        <Fold />
                    </View>
                ) : undefined
            }
            header={
                SYSTEM_HEADER ? undefined : (
                    <If when={!bare()}>
                        <Bar
                            title={props.title}
                            first={last()}
                            class={surface()}
                            back={(view) => (lead = view)}
                        >
                            <Steps steps={props.steps} host={props.host} />
                            <Fold ref={(view) => last() && (lead = view)} />
                        </Bar>
                    </If>
                )
            }
        >
            <View class={`flex-1 ${surface()}`} style={{ paddingTop: bare() ? safeArea().top : 0 }}>
                {props.children}
                <If when={bare()}>
                    <View
                        class="absolute right-[25px] flex-row items-center gap-1"
                        style={{ top: 17 + safeArea().top }}
                    >
                        {props.tool?.()}
                        <Fold ref={(view) => (lead = view)} />
                    </View>
                </If>
            </View>
        </NavPage>
    );
}

/** 收起右边一栏；只有一栏时没有。 */
function Fold(props: { ref?: (view: ViewRef) => void }) {
    return (
        <If when={split()}>
            <IconButton ref={props.ref} icon="close" label="收起" onPress={fold} />
        </If>
    );
}

/** 自己画的标题栏，`children` 是标题旁边能做的事。 */
export function Bar(props: {
    title: string;
    /** 再退就没有了，不画返回。 */
    first?: boolean;
    class?: string;
    /** 返回按钮。 */
    back?: (view: ViewRef) => void;
    children?: JSX.Element;
}) {
    return (
        <View class={`h-[52px] flex-row items-center gap-2 px-3 ${props.class ?? 'bg-background'}`}>
            <If when={!props.first}>
                <IconButton ref={props.back} icon="back" label="返回" onPress={goBack} />
            </If>
            <Text
                role="header"
                class={`line-clamp-1 min-w-0 flex-1 text-[16px] font-bold text-foreground ${props.first ? 'pl-1' : ''}`}
            >
                {props.title}
            </Text>
            {props.children}
        </View>
    );
}

function Steps(props: { steps: readonly AppButton[]; host: BlockHost }) {
    return (
        <View class="flex-row items-center gap-1">
            <Each of={props.steps} key={({ label }) => label}>
                {(step) => <Step step={step()} host={props.host} />}
            </Each>
        </View>
    );
}

function Step(props: { step: AppButton; host: BlockHost }) {
    const busy = signal(false);
    const press = async () => {
        const { step, host } = props;
        if (!(await sure(step))) return;
        if (step.open) return host.open(step.label, step.open);
        if (step.act === undefined) return;
        busy.set(true);
        try {
            await host.act(step.act, []);
        } catch (error) {
            await AlertDialog.show({
                title: (error as Error).message,
                actions: [{ id: 'ok', label: '好' }],
            });
        } finally {
            busy.set(false);
        }
    };
    return (
        <Press
            disabled={busy()}
            onPress={() => void press()}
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

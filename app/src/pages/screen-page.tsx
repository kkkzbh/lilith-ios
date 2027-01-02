/** Bot 给的一页，和就地打开的内容。写了什么、能做什么都由 Bot 定，这里只管读、翻和打开。 */
import {
    cleanup,
    computed,
    effect,
    type JSX,
    lifecycle,
    safeArea,
    Scroll,
    signal,
    untracked,
    View,
} from 'nsh';
import type { AppBlock, AppButton, AppScreen } from '../../../src/host/app/contract';
import { type BlockHost, Blocks } from '../blocks/blocks';
import { isHeaded } from '../blocks/headed';
import { Room } from '../blocks/room';
import { Seen } from '../blocks/seen';
import { type Page, pageAt } from '../bot/screens';
import { type InlineRoute, type ScreenRoute, topPage } from '../routes';
import { Beside, Outer, type Submit } from '../blocks/outer';
import type { Tool } from '../ui/row-button';
import { take } from './frame';
import { hostOf } from './host';
import { Missed } from './missed';
import type { Sheet } from './sheet';
import { Unready } from './unready';

/** 离底部还有这么远就接着读更早的。 */
const AHEAD = 600;
export const NONE: readonly AppButton[] = [];

export function screenSheet(route: ScreenRoute): Sheet {
    const { page, host, seen } = opened(route);
    /** 正在改这一页，内容换成这一串。 */
    const editing = signal<readonly AppBlock[] | null>(null);
    const submit = signal<Submit | null>(null);
    const stop = () => editing.set(null);
    const busy = signal(false);
    const steps = () => page.screen()?.steps ?? NONE;
    const tools = (): readonly Tool[] => {
        if (editing() === null) {
            return steps().flatMap((step): Tool[] => {
                const { icon, label, open = [] } = step;
                if (!icon) return [];
                return [
                    {
                        mark: { ink: icon },
                        label,
                        disabled: busy,
                        onPress: () =>
                            icon === 'edit' ? editing.set(open) : void take(step, host, busy),
                    },
                ];
            });
        }
        return [
            {
                mark: { icon: 'check' },
                label: submit()?.label ?? '',
                disabled: () => !submit()?.ready(),
                onPress: () => submit()?.submit(),
            },
            { mark: { icon: 'close' }, label: '取消', onPress: stop },
        ];
    };
    return {
        // 第一张卡的标题栏上写着同一个名字，不重复
        title: () => (headed(page.screen()) ? '' : (page.screen()?.title ?? '')),
        back: () => page.screen()?.title,
        steps: () => (editing() ? NONE : steps().filter(({ icon }) => icon === undefined)),
        tools: () => (headed(page.screen()) ? [] : tools()),
        refresh: () => page.screen()?.refresh,
        retreat: () => (editing() ? stop : undefined),
        host,
        body: (
            <View class="flex-1">
                <If
                    when={page.screen() !== null}
                    else={<Unready problem={page.problem()} onRetry={() => page.retry()} />}
                >
                    <If
                        when={editing()}
                        else={
                            <Beside.Provider value={tools}>
                                <Reader page={page} host={host} seen={seen} />
                            </Beside.Provider>
                        }
                    >
                        {(blocks) => (
                            <Column>
                                <Outer.Provider
                                    value={{ hold: (one) => submit.set(one), done: stop }}
                                >
                                    <Blocks blocks={blocks} host={host} />
                                </Outer.Provider>
                            </Column>
                        )}
                    </If>
                </If>
            </View>
        ),
    };
}

const headed = (screen: AppScreen | null): boolean => {
    const first = screen?.blocks[0];
    return first !== undefined && isHeaded(first) && first.title === screen!.title;
};

/** 就地打开的一页，内容不会自己变。 */
export function inlineSheet(route: InlineRoute): Sheet {
    const { title, blocks, steps = NONE } = route.screen;
    const host = hostOf(route);
    return {
        title: () => title,
        steps: () => steps,
        host,
        body: (
            <View class="flex-1">
                <Column>
                    <Blocks blocks={() => blocks} host={host} />
                </Column>
            </View>
        ),
    };
}

/** 打开一页：露在最上面、App 也在前台时才读，关掉以后只留下第一段。 */
export function opened(route: ScreenRoute): {
    readonly page: Page;
    readonly host: BlockHost;
    /** 正看着这一页。 */
    readonly seen: () => boolean;
} {
    const page = pageAt(route.address);
    page.open();
    const seen = computed(() => lifecycle() !== 'background' && topPage() === route);
    effect(() => {
        if (seen()) return untracked(() => page.watch());
    });
    cleanup(() => page.close());
    return { page, host: hostOf(route), seen };
}

/** 一页的内容，拉到底接着读更早的。`top` 摆在内容上面，跟着一起滚；`blocks` 是只画其中几块时的那几块。 */
export function Reader(props: {
    page: Page;
    host: BlockHost;
    seen: () => boolean;
    top?: JSX.Element;
    blocks?: () => readonly AppBlock[];
}) {
    const { page, host, seen } = untracked(() => ({
        page: props.page,
        host: props.host,
        seen: props.seen,
    }));
    // `Page` 比打开着它的部件活得久，算好的结果放在这里
    const blocks = untracked(() => props.blocks) ?? computed(() => page.blocks());
    return (
        <Column onNearEnd={() => void page.extend()} again={page.again()}>
            {props.top}
            {/* 读不到新的时，上次看到的还留着 */}
            <Missed problem={page.problem()} onRetry={() => page.retry()} />
            <Seen.Provider value={seen}>
                <Blocks blocks={blocks} host={host} />
            </Seen.Provider>
            <Missed problem={page.stuck()} onRetry={() => page.extendAgain()} />
        </Column>
    );
}

/** 能滚的一栏，宽的屏幕上不撑满。`onNearEnd` 在快到底时叫，内容不满一屏也算；`again` 变了时再看一次。 */
export function Column(props: { onNearEnd?: () => void; again?: number; children?: JSX.Element }) {
    /** 露出来的一段有多高。 */
    const shown = signal(0);
    const seen = { top: 0, height: 0 };
    const check = () => {
        const below = seen.height - seen.top - untracked(shown);
        if (untracked(shown) > 0 && seen.height > 0 && below < AHEAD) props.onNearEnd?.();
    };
    effect(() => {
        if (props.again) untracked(check);
    });
    return (
        <Scroll
            testID="screen"
            style={{ flex: 1 }}
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={100}
            onLayout={({
                bounds: {
                    size: { height },
                },
            }) => {
                shown.set(height);
                check();
            }}
            onScroll={({ offset }) => {
                seen.top = offset.y;
                check();
            }}
        >
            <View
                class="w-full max-w-[712px] gap-4 self-center px-4 pt-2"
                style={{ minHeight: shown(), paddingBottom: 24 + safeArea().bottom }}
                onLayout={({
                    bounds: {
                        size: { height },
                    },
                }) => {
                    seen.height = height;
                    check();
                }}
            >
                <Room.Provider value={shown}>{props.children}</Room.Provider>
            </View>
        </Scroll>
    );
}

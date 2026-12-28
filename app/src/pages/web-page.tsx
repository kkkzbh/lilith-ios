/** Bot 的网页开在 App 里。只有第一次请求带密钥，之后由网页自己的登录状态接着用。 */
import {
    batch,
    cleanup,
    effect,
    keymap,
    platform,
    safeArea,
    signal,
    Text,
    untracked,
    View,
    WebView,
    type WebViewDownload,
    type WebViewRef,
} from 'nsh';
import { NavPage } from 'nsh/base';
import type { AppFile } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { reasonOf } from '../bot/client';
import { isHere } from '../bot/downloads';
import { iconOf, kindOf, sizeLabel } from '../chat/files';
import { goBack, type WebRoute } from '../routes';
import { browse } from '../ui/browse';
import { IconButton } from '../ui/button';
import { InkIcon } from '../ui/ink-icon';
import { OpenOutside, Save, TakeOut } from '../ui/take-out';
import { Bar, EITHER_WAY, SYSTEM_HEADER } from './frame';
import { Unready } from './unready';
import { wishOf } from './wish';

/** 网页视图的进程没了。 */
export const ENDED = 'ERR_NSH_WEBVIEW_TERMINATED';

/** 各项见 {@link WebRoute}。 */
export function WebPage(props: Omit<WebRoute, 'page'>) {
    /** `unshowable`：网页视图显示不了这种文件。 */
    const state = signal<'loading' | 'shown' | 'failed' | 'unshowable'>('loading');
    const file = () => props.file;
    /** 文件拿得到。网页视图不说服务器答的是什么，拿不到时它会把 Bot 给程序看的那一行当成网页。 */
    const reached = signal(false);
    const problem = signal('网页没打开');
    let web: WebViewRef | undefined;
    let asking: AbortController | undefined;
    cleanup(() => asking?.abort());
    const reach = async (one: AppFile, { signal: stop }: AbortController) => {
        try {
            await connected().reach(one.url, stop);
        } catch (error) {
            if (stop.aborted) return;
            batch(() => {
                problem.set(reasonOf(error));
                state.set('failed');
            });
        }
        if (!stop.aborted) reached.set(true);
    };
    const load = () => {
        const bot = connected();
        const one = untracked(file);
        const known = one === null || isHere(one);
        asking?.abort();
        asking = new AbortController();
        batch(() => {
            state.set('loading');
            problem.set('网页没打开');
            reached.set(known);
        });
        if (!known) void reach(one, asking);
        web?.load({
            src: bot.url(props.path),
            headers: { Authorization: `Bearer ${bot.account.key}` },
        });
    };
    // 点进文件里以后键盘归网页视图，也要能按 Esc 回去；Bot 自己的网页里 Esc 有它的用处，不抢
    if (platform.desktop && untracked(file)) {
        keymap.bind({ escape: goBack }, { when: 'always' });
    }
    if (platform.os === 'android') {
        // 安卓的网页视图不把状态栏算进安全区；转了屏幕会变
        effect(() => {
            const { top, bottom } = safeArea();
            if (state() === 'shown') web?.injectJavaScript(insets(top, bottom));
        });
    }
    return (
        <NavPage
            headerVisible={props.file !== null}
            ios={EITHER_WAY}
            title={props.file?.name}
            headerRight={
                SYSTEM_HEADER ? (
                    <If when={file()}>{(one) => <TakeOut file={one()} />}</If>
                ) : undefined
            }
            header={
                SYSTEM_HEADER || props.file === null ? undefined : (
                    <Bar title={props.file.name}>
                        <OpenOutside file={props.file} />
                        <TakeOut file={props.file} />
                    </Bar>
                )
            }
        >
            <View class="flex-1 bg-background">
                <If
                    when={state() !== 'unshowable'}
                    else={<If when={file()}>{(one) => <Unshowable file={one()} />}</If>}
                >
                    <WebView
                        ref={(view: WebViewRef) => {
                            web = view;
                            load();
                        }}
                        onLoad={() => state() === 'loading' && state.set('shown')}
                        onError={({ message, code }) => {
                            console.warn(`网页没打开：${message}`);
                            // 内存紧张时系统把它收走了，页面一片空白
                            if (code === ENDED) return load();
                            // 已经打开了的，里面的某一步没成由网页自己说
                            if (state() === 'loading') state.set('failed');
                        }}
                        // 显示不了的才会变成下载。手机上不听：听了，本来显示得了的文档也会变成下载
                        onDownload={
                            platform.desktop && props.file
                                ? ({ state: step }: WebViewDownload) => {
                                      if (step === 'started') state.set('unshowable');
                                  }
                                : undefined
                        }
                        onMessage={({ data }) => {
                            const wish = wishOf(data, props);
                            if (wish === 'close') goBack();
                            else if (wish) browse(wish.open);
                        }}
                        style={{ flex: 1 }}
                    />
                </If>
                {/* 网页还没出来时，它自己的返回按钮也没有 */}
                <If when={!reached() || state() === 'loading' || state() === 'failed'}>
                    <View class="absolute inset-0 bg-background">
                        <Unready problem={state() === 'failed' ? problem() : null} onRetry={load} />
                        <If when={props.file === null}>
                            <View class="absolute right-3" style={{ top: 10 + safeArea().top }}>
                                <IconButton icon="close" label="返回对话" onPress={goBack} />
                            </View>
                        </If>
                    </View>
                </If>
            </View>
        </NavPage>
    );
}

/** 告诉网页上下被系统占了多少，见网页的 `style.css`。 */
const insets = (top: number, bottom: number) =>
    `for (const [name, value] of [['top', ${top}], ['bottom', ${bottom}]])
        document.documentElement.style.setProperty('--app-safe-' + name, value + 'px')`;

/** 看不了的文件：是什么、多大，直接存下来。 */
function Unshowable(props: { file: AppFile }) {
    return (
        <View class="flex-1 items-center justify-center gap-6 px-6 py-10">
            <View class="items-center gap-2">
                <InkIcon name={iconOf(props.file)} size={64} />
                <Text class="mt-1 max-w-[420px] text-center text-[16px] font-semibold text-foreground">
                    {props.file.name}
                </Text>
                <Text class="text-[13px] text-muted-foreground">
                    {`${kindOf(props.file)} · ${sizeLabel(props.file.size)}`}
                </Text>
            </View>
            <Save file={props.file} />
        </View>
    );
}

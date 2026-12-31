/** 任务做出来的、对方发来的文件，用网页视图看；显示不了的存下来。 */
import {
    batch,
    cleanup,
    keymap,
    platform,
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
import { goBack } from '../routes';
import { InkIcon } from '../ui/ink-icon';
import { PUSH } from '../ui/motion';
import { OpenOutside, Save, TakeOut } from '../ui/take-out';
import { Bar, EITHER_WAY, SYSTEM_HEADER } from './frame';
import { Unready } from './unready';

/** 网页视图的进程没了。 */
export const ENDED = 'ERR_NSH_WEBVIEW_TERMINATED';

export function FilePage(props: { file: AppFile }) {
    /** `unshowable`：网页视图显示不了这种文件。 */
    const state = signal<'loading' | 'shown' | 'failed' | 'unshowable'>('loading');
    /** 文件拿得到。网页视图不说服务器答的是什么，拿不到时它会把 Bot 给程序看的那一行当成网页。 */
    const reached = signal(false);
    const problem = signal('文件打开失败');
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
        const one = untracked(() => props.file);
        const known = isHere(one);
        asking?.abort();
        asking = new AbortController();
        batch(() => {
            state.set('loading');
            problem.set('文件打开失败');
            reached.set(known);
        });
        if (!known) void reach(one, asking);
        web?.load({
            src: known ? one.url : bot.url(one.url),
            headers: known ? {} : { Authorization: `Bearer ${bot.secret}` },
        });
    };
    // 点进文件里以后键盘归网页视图，也要能按 Esc 回去
    if (platform.desktop) keymap.bind({ escape: goBack }, { when: 'always' });
    return (
        <NavPage
            ios={EITHER_WAY}
            animation={PUSH}
            title={props.file.name}
            headerRight={SYSTEM_HEADER ? <TakeOut file={props.file} /> : undefined}
            header={
                SYSTEM_HEADER ? undefined : (
                    <Bar title={props.file.name}>
                        <OpenOutside file={props.file} />
                        <TakeOut file={props.file} />
                    </Bar>
                )
            }
        >
            <View class="flex-1 bg-background">
                <If when={state() !== 'unshowable'} else={<Unshowable file={props.file} />}>
                    <WebView
                        ref={(view: WebViewRef) => {
                            web = view;
                            load();
                        }}
                        onLoad={() => state() === 'loading' && state.set('shown')}
                        onError={({ message, code }) => {
                            console.warn(`文件打开失败：${message}`);
                            // 内存紧张时系统把它收走了，页面一片空白
                            if (code === ENDED) return load();
                            if (state() === 'loading') state.set('failed');
                        }}
                        // 显示不了的才会变成下载。手机上不听：听了，本来显示得了的文档也会变成下载
                        onDownload={
                            platform.desktop
                                ? ({ state: step }: WebViewDownload) => {
                                      if (step === 'started') state.set('unshowable');
                                  }
                                : undefined
                        }
                        style={{ flex: 1 }}
                    />
                </If>
                <If when={!reached() || state() === 'loading' || state() === 'failed'}>
                    <View class="absolute inset-0 bg-background">
                        <Unready problem={state() === 'failed' ? problem() : null} onRetry={load} />
                    </View>
                </If>
            </View>
        </NavPage>
    );
}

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

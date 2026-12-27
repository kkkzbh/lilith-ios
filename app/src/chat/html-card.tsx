/** 她发的一张网页，直接显示在对话里。内容是模型写的，装进不能联网的文档里，和网页是同一份，见 `html-card.ts`。 */
import {
    computed,
    effect,
    linkedSignal,
    signal,
    untracked,
    View,
    WebView,
    type WebViewRef,
} from 'nsh';
import { CARD_HEIGHT, cardDocument, cardHeight } from '../../../src/host/web/client/src/html-card';
import { connected, link } from '../bot/chat';
import { reasonOf } from '../bot/client';
import { downloadText } from '../bot/downloads';
import { Missed } from '../pages/missed';
import { ENDED } from '../pages/web-page';

const REPORT = '(height)=>window.nsh.postMessage(String(height))';
/** 量过的高度：翻走再翻回来时先按它占位，对话不会跳。 */
const heights = new Map<string, number>();

/** `path`：内容的地址，每张卡片不一样，也不会变。 */
export function HtmlCard(props: { path: string }) {
    const page = linkedSignal<string | null>(() => {
        // 换了一张就重新下载
        void props.path;
        return null;
    });
    const height = linkedSignal<number>(() => heights.get(props.path) ?? CARD_HEIGHT.unknown);
    /** 点了几次再试。 */
    const round = signal(0);
    const again = () => round.update((count) => count + 1);
    const live = computed(() => link() === 'online');
    /** 没下载下来的原因。 */
    const problem = linkedSignal<string | null>(() => {
        void [props.path, round(), live()];
        return null;
    });
    // 断线时没下载下来的，连上了自己再来
    effect(() => {
        const { path } = props;
        round();
        if (untracked(page) !== null) return;
        live();
        let current = true;
        downloadText(connected(), path).then(
            (html) => current && page.set(cardDocument(html, REPORT)),
            (error) => current && problem.set(reasonOf(error)),
        );
        return () => void (current = false);
    });
    let web: WebViewRef | undefined;
    const drawn = () => (
        <WebView
            ref={web}
            // 内存紧张时系统把它收走了，一片空白，重新画一遍
            onError={({ code }) => code === ENDED && web?.reload()}
            html={page() ?? ''}
            // 只显示这一份，里面的链接打不开别的网页
            allowNavigation={[]}
            incognito
            scrollable={height() === CARD_HEIGHT.most}
            onMessage={({ data }) => {
                const measured = page() === null ? null : cardHeight(data);
                if (measured === null) return;
                heights.set(props.path, measured);
                height.set(measured);
            }}
            class="self-stretch bg-card"
            style={{ height: height() }}
        />
    );
    return (
        <If when={problem() !== null} else={drawn()}>
            <View class="px-[14px] py-[10px]">
                <Missed problem={problem()} onRetry={again} />
            </View>
        </If>
    );
}

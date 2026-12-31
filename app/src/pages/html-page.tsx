/** 放大看她做的一张网页，占满窗口；和对话里的是同一份。 */
import { keymap, platform, View, WebView, type WebViewRef } from 'nsh';
import { NavPage } from 'nsh/base';
import { usePage } from '../chat/html-card';
import { goBack } from '../routes';
import { PUSH } from '../ui/motion';
import { Bar, EITHER_WAY, SYSTEM_HEADER } from './frame';
import { ENDED } from './file-page';
import { Unready } from './unready';

export function HtmlPage(props: { title: string; html: string }) {
    const { page, problem, again } = usePage(() => props.html);
    let web: WebViewRef | undefined;
    if (platform.desktop) keymap.bind({ escape: goBack }, { when: 'always' });
    return (
        <NavPage
            ios={EITHER_WAY}
            animation={PUSH}
            title={props.title}
            header={SYSTEM_HEADER ? undefined : <Bar title={props.title} />}
        >
            <View class="flex-1 bg-background">
                <If when={page()} else={<Unready problem={problem()} onRetry={again} />}>
                    {(html) => (
                        <WebView
                            ref={web}
                            onError={({ code }) => code === ENDED && web?.reload()}
                            html={html()}
                            // 只显示这一份，里面的链接打不开别的网页
                            allowNavigation={[]}
                            incognito
                            style={{ flex: 1 }}
                        />
                    )}
                </If>
            </View>
        </NavPage>
    );
}

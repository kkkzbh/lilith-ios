/** 入口：没连过 Bot 时填地址或者扫码，连上以后就是对话。 */
import { cleanup, effect, mount, platform, signal, View } from 'nsh';
import { Application, Window } from 'nsh/desktop';
import { account, joined, locked, reading } from './src/bot/account';
import { link, startChat } from './src/bot/chat';
import { startNearby } from './src/bot/nearby';
import { startNotices } from './src/bot/notices';
import { startBeside } from './src/figure/beside';
import { startFigure } from './src/figure/desktop';
import { startHer } from './src/figure/her';
import { BesideWindow } from './src/figure/paper';
import { FigureWindow } from './src/figure/window';
import { startPortrait } from './src/portrait/live';
import { dockDrawn } from './src/chat/dock';
import { Upright } from './src/pages/frame';
import { startInvitations } from './src/pages/invited';
import { startUpdates } from './src/update';
import { followAddress } from './src/pages/where';
import { LockedPage, WaitingPage } from './src/pages/locked-page';
import { PairBrowserPage } from './src/pages/pair-browser';
import { PairPage } from './src/pages/pair-page';
import { Shell } from './src/pages/shell';
import { openAt, place } from './src/place';
import { followAppearance } from './src/ui/appearance';
import { Sweep } from './src/ui/sweep';
import { DragStrip, TOP_ROW } from './src/ui/top-row';
import { followZoom } from './src/ui/zoom';

const MAIN = 'main';
/** 电脑上只开一个：又点了一次图标、点了提醒或者网页上的链接，就打开窗口，提到前面。 */
const show = () => {
    openAt('window');
    Window.get(MAIN)?.focus();
};

function App() {
    /** 刚连上时，连接页盖到对话画好才撤：不露出画了一半的样子。 */
    const drawn = signal(false);
    effect(() => {
        if (!account() || drawn() || link() === 'connecting') return;
        // 连上了却没连通的，不等她的图
        if (link() === 'online' && !dockDrawn()) return;
        // 内容这一帧才摆上去，下一帧看得到
        let frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => drawn.set(true));
        });
        return () => cancelAnimationFrame(frame);
    });
    return (
        <View class="flex-1">
            <If when={account()}>
                {() => {
                    cleanup(() => drawn.set(false));
                    return <Shell />;
                }}
            </If>
            <If when={!account() || (joined() && !drawn())}>
                <View class="absolute inset-0 z-50">
                    <Upright>
                        <If when={!reading()} else={<WaitingPage />}>
                            <If
                                when={locked()}
                                else={platform.os === 'web' ? <PairBrowserPage /> : <PairPage />}
                            >
                                {(problem) => <LockedPage problem={problem()} />}
                            </If>
                        </If>
                    </Upright>
                    <DragStrip />
                </View>
            </If>
            <Sweep />
        </View>
    );
}

// 跟着整个 App 走，不跟着窗口走：窗口关掉以后，还要把没存完的对话存下来
mount(() => {
    startNearby();
    startChat();
    followAppearance();
    startFigure();
    startBeside();
    startPortrait();
    startHer();
    startNotices();
    startInvitations(show);
    startUpdates();
    followAddress();
    followZoom();
    Application.on('reopen', show);
    return (
        <>
            <Window
                id={MAIN}
                open={place() === 'window'}
                onOpenChange={({ open }) => {
                    // 她站在桌面上时可以关掉，只留她
                    if (!open && place() === 'window') openAt(null);
                }}
                defaultSize={{ width: 480, height: 800 }}
                minSize={{ width: 360, height: 520 }}
                restoreBounds
                // 每一页的底色都铺到顶，窗口按钮浮在上面
                titleBar={{ style: 'hidden', height: TOP_ROW }}
            >
                {App}
            </Window>
            <FigureWindow onWindow={show} />
            <BesideWindow />
        </>
    );
});

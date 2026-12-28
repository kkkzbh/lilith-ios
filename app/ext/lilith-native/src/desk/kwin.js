// 在 KWin 里运行：把鼠标位置、窗口的位置和叠放次序、对方用着哪个窗口告诉 App。`%1` 换成它的 D-Bus 名字，`%2` 换成它的
// 进程号，`%3` 换成脚本在 KWin 里的名字。
const tell = (method, ...values) => callDBus('%1', '/desk', 'bot.lilith.Desk', method, ...values);

// 鼠标一直在动时隔一会儿说一次，停下的地方一定说到。
const pause = new QTimer();
pause.interval = 30;
pause.singleShot = true;
pause.timeout.connect(() => tell('moveCursor', Math.round(workspace.cursorPos.x), Math.round(workspace.cursorPos.y)));
workspace.cursorPosChanged.connect(() => {
    if (!pause.active) pause.start();
});

// 她和她旁边的都不进任务栏，App 的普通窗口和别的一样算。
const hers = (window) => window.pid === %2 && window.skipTaskbar;
// 刚关掉的窗口还会在次序里留一会儿，给消失的动画用。
const visible = (window) =>
    window.normalWindow && !window.deleted && !window.minimized && !hers(window) &&
    (window.onAllDesktops || window.desktops.includes(workspace.currentDesktop));

// 够大、可能是游戏画面的窗口，和它们的进程；比这小的是启动时闪过的。
let lastBig = '';
function big() {
    const found = workspace.stackingOrder
        .filter((window) => window.normalWindow && !window.deleted && window.width >= 640 && window.height >= 360)
        .map((window) => [String(window.internalId), window.pid]);
    const now = JSON.stringify(found.sort());
    if (now === lastBig) return;
    lastBig = now;
    tell('setBig', now);
}

let last = '';
// 从下往上的次序。一件事常常引出好几个信号，没变就不报。
function windows() {
    big();
    const boxes = workspace.stackingOrder.filter(visible).map((window) => {
        const { x, y, width, height } = window.frameGeometry;
        return { id: String(window.internalId), x, y, width, height, full: window.fullScreen };
    });
    const now = JSON.stringify(boxes);
    if (now === last) return;
    last = now;
    tell('setWindows', now);
}

function watch(window) {
    if (!window.normalWindow) return;
    window.frameGeometryChanged.connect(windows);
    window.minimizedChanged.connect(windows);
    window.desktopsChanged.connect(windows);
    window.fullScreenChanged.connect(windows);
    window.stackingOrderChanged.connect(windows);
}

// 在她旁边打字时，刚才用着的那个窗口不变，打完要把键盘还给它。
function turned() {
    const window = workspace.activeWindow;
    if (!window || hers(window)) return;
    const { x, y, width, height } = window.frameGeometry;
    tell('turnTo', window.desktopFileName, String(window.internalId), Math.round(x + width / 2), Math.round(y + height / 2));
}

// App 被强行结束时来不及撤掉脚本：它的窗口没了，过一会儿问问它还在不在，不在就自己撤掉。
const check = new QTimer();
check.interval = 2000;
check.singleShot = true;
check.timeout.connect(() => {
    callDBus('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner', '%1', (there) => {
        if (!there) callDBus('org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting', 'unloadScript', '%3');
    });
});
workspace.windowRemoved.connect((window) => {
    if (window.pid === %2) check.start();
});

workspace.windowList().forEach(watch);
workspace.windowAdded.connect((window) => {
    watch(window);
    windows();
});
workspace.windowRemoved.connect(windows);
workspace.currentDesktopChanged.connect(windows);
workspace.windowActivated.connect(turned);
windows();
turned();

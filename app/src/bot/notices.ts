/**
 * 对方没在看时，新到的话和到点的提醒发系统通知。
 *
 * 电脑上一直连着，自己发：她站在桌面上时由她自己说，不发；开会时她先收着，照样发，正在共享屏幕的话系统自己会压下来。只占一条
 * 通知，又来了就换成新的，写着没看到的最后几句，回到窗口、或者由她说了就收走；对方已经在别处看到的不再提醒，见 `Unseen`。
 *
 * 手机上看不见以后 App 就停下了，由系统帮忙，见原生部分的 `away.rs`；这里只告诉它现在到哪一条了、有没有事在做。
 */
import {
    announce,
    cleanup,
    computed,
    effect,
    lifecycle,
    Notifications,
    platform,
    untracked,
} from 'nsh';
import { Away } from 'lilith-native';
import { noticeOf, Unseen } from '../../../src/host/app/notices';
import { out } from '../figure/desktop';
import { discreet } from '../figure/her';
import { seeLatest } from '../routes';
import { account } from './account';
import { abroad } from './places';
import {
    agent,
    delivering,
    halted,
    lastSent,
    latest,
    loaded,
    now,
    onChanged,
    onNews,
    origin,
    owed,
    stopping,
    unsent,
} from './chat';

const NOTICE = 'chat';
/** 这么久没有接着送下一条，就是没在送了；App 停下之前还有一秒。 */
const BETWEEN_MS = 300;
/** 通知里最多写这么多句。 */
const LINES = 4;

/** 从打开 App 起一直跟着新到的话走。在界面的入口里叫一次。 */
export function startNotices(): void {
    if (platform.desktop) fromHere();
    else fromSystem();
}

function fromHere(): void {
    const watching = () => lifecycle() === 'active';
    /** 由她来说。 */
    const hers = () => out() && !discreet();
    let unseen: readonly string[] = [];
    const apart = new Unseen();
    onNews((items) => {
        const missed = apart
            .among(items)
            // 到点的提醒，开会时她也说
            .filter(({ kind }) => !(out() && kind === 'reminder'))
            .map(noticeOf);
        if (watching() || hers() || missed.length === 0) return;
        unseen = [...unseen, ...missed].slice(-LINES);
        void show(unseen.join('\n'));
    });
    effect(() => {
        if (!watching() && !hers() && account() !== null) return;
        unseen = [];
        void Notifications.close(NOTICE).catch(() => {});
    });
    effect(() => {
        if (lastSent() !== null) apart.saidHere();
    });
    Notifications.on('press', seeLatest);
    // 浏览器只在对方刚做过什么时才肯问
    if (platform.os === 'web') askOnceSaid();
    else ask();
}

function fromSystem(): void {
    effect(() => {
        // 看不见以后，看到哪一条就停在离开那时
        if (!account() || !loaded() || lifecycle() !== 'active') return;
        const { doing, tasks } = now();
        Away.know({
            base: abroad(),
            origin: origin(),
            seq: latest(),
            sending: [...unsent()],
            busy: doing !== null || tasks.length > 0 || owed(),
        });
    });
    const [line, idle] = [computed(doingNow), computed(() => doingNow() === null)];
    effect(() => {
        if (idle()) return Away.doing(null);
        const since = Date.now();
        effect(() => {
            const [doing, { thinking }, name] = [line(), now(), agent()?.name ?? 'Lilith'];
            if (doing !== null) Away.doing({ name, thinking, line: doing, since });
        });
    });
    // 离开以后停下不送的，和 App 要停下时没在送的，不会自己送到
    effect(() => {
        if (lifecycle() !== 'background') return;
        const told = new Set(untracked(halted));
        effect(() => {
            const left = stopping() && !delivering() ? unsent() : [];
            const ids = [...halted(), ...left].filter((id) => !told.has(id));
            if (ids.length === 0) return;
            // 前一条送完、下一条开始之间有一瞬间什么也没在送
            const wait = setTimeout(() => {
                for (const id of ids) told.add(id);
                Away.stranded(agent()?.name ?? 'Lilith', ids);
            }, BETWEEN_MS);
            cleanup(() => clearTimeout(wait));
        });
    });
    // 看不见屏幕的人听得到新来的话；没开旁白时什么也不做
    onNews((items) => {
        const said = items.filter(({ side }) => side === 'theirs').map(noticeOf);
        if (lifecycle() === 'active' && said.length > 0) announce(said.join('\n'));
    });
    onChanged((pages) => {
        if (pages === null || pages.includes('schedules')) Away.remind();
    });
    void Away.pressed().then((pressed) =>
        effect(() => {
            if (pressed() > 0) untracked(seeLatest);
        }),
    );
    askOnceSaid();
}

/** 第一次说话以后再问：这时才有话要等。 */
function askOnceSaid(): void {
    effect(() => {
        if (lastSent() !== null) ask();
    });
}

/** 她正在做什么，写在灵动岛上的一句；没在做事时为 null。 */
function doingNow(): string | null {
    const { doing, tasks } = now();
    if (doing !== null) return doing;
    const [task, ...others] = tasks;
    if (others.length > 0) return `正在做 ${tasks.length} 件事`;
    if (task) return task.doing ?? `正在做「${task.title}」`;
    return unsent().length > 0 || owed() ? '正在收你的话' : null;
}

/** 有的系统要先问过对方。 */
function ask(): void {
    void Notifications.requestPermission().catch(() => {});
}

async function show(body: string): Promise<void> {
    try {
        await Notifications.show({ id: NOTICE, title: agent()?.name ?? 'Lilith', body });
    } catch (error) {
        console.warn(`没提醒成：${String(error)}`);
    }
}

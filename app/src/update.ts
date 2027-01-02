/**
 * 更新 Lilith 自己：服务端放着新版就提醒一下，下不下载、什么时候重启都由对方定。
 *
 * 核对签名、下载、换掉程序都是 nsh 做的。下载完先核对、解开，等 Lilith 退出时才换上，所以选了“稍后重启”的，下次打开
 * 就是新版。
 */
import { computed, effect, platform, signal, untracked } from 'nsh';
import { Application } from 'nsh/desktop';
import { checkForUpdate, downloadUpdate, installOnQuit, shellInfo } from 'nsh/updater';
import { connected, release } from './bot/chat';

/** 更新到哪一步了。 */
export type Step =
    /** `own` 为假时装在只有系统能改的目录里，换不了自己。 */
    | { readonly at: 'found'; readonly version: string; readonly own: boolean }
    /** 一共多大还不知道时 `total` 为 null。 */
    | {
          readonly at: 'coming';
          readonly version: string;
          readonly received: number;
          readonly total: number | null;
      }
    | { readonly at: 'installing'; readonly version: string }
    | { readonly at: 'ready'; readonly version: string; readonly later: boolean }
    | { readonly at: 'failed'; readonly version: string; readonly reason: string };

/** 装着的是哪一版；网页和开发时为 null。 */
export const version = shellInfo().version;

const stepNow = signal<Step | null>(null);
/** 没有新版时为 null。 */
export const step = () => stepNow();
/** 有事等对方决定：要不要更新，什么时候重启。 */
export const undecided = computed(() => {
    const now = stepNow();
    return (now?.at === 'found' && now.own) || (now?.at === 'ready' && !now.later);
});

let stopping: AbortController | null = null;

/** 打开 App 时开始：每次连上、服务端换了新版时看一眼。手机和平板上由它们自己的系统装，网页本来就是新的。 */
export function startUpdates(): void {
    if (version === null || !platform.desktop) return;
    effect(() => {
        const given = release();
        untracked(() => void look(given?.version ?? null));
    });
}

async function look(given: string | null): Promise<void> {
    const now = stepNow();
    if (now?.at === 'coming' || now?.at === 'installing') return;
    if (now?.at === 'ready' && (given === null || given === now.version)) return;
    if (given === null || given === version) {
        stepNow.set(null);
        return;
    }
    try {
        const found = await check();
        // 问的工夫里对方已经点了更新，或者又换了一版
        if (stepNow() !== now || release()?.version !== given) return;
        stepNow.set(found && { at: 'found', version: found.version, own: found.canInstall });
    } catch (error) {
        console.warn(`没能核对新版 ${given}：${String(error)}`);
    }
}

/** 地址里的那段字服务端重新启动就换，连的地址也会变，所以每次都照现在的问。 */
async function check() {
    const given = release();
    return given && checkForUpdate({ url: connected().url(given.manifest) });
}

/** 下载并装好，重启以后才换上。 */
export async function update(): Promise<void> {
    const before = stepNow();
    if (before?.at !== 'found' && before?.at !== 'failed') return;
    const stop = (stopping = new AbortController());
    const coming = (received: number, total: number | null) =>
        stepNow.set({ at: 'coming', version: wanted, received, total });
    let wanted = before.version;
    let doing = '下载';
    coming(0, null);
    try {
        const found = await check();
        if (stop.signal.aborted) return;
        if (!found) throw new Error('服务端没有给新版');
        wanted = found.version;
        await downloadUpdate(
            ({ received, total }) => {
                if (!stop.signal.aborted) coming(received, total ?? null);
            },
            { signal: stop.signal },
        );
        if (stop.signal.aborted) return;
        doing = '安装';
        stepNow.set({ at: 'installing', version: wanted });
        await installOnQuit();
        stepNow.set({ at: 'ready', version: wanted, later: false });
    } catch (error) {
        if (stop.signal.aborted) return;
        console.warn(`${doing}新版 ${wanted} 没成：${String(error)}`);
        stepNow.set({ at: 'failed', version: wanted, reason: `${doing}失败` });
        return;
    }
    // 下载的工夫里服务端可能又换了一版
    void look(release()?.version ?? null);
}

/** 不下载了，回到更新之前。 */
export function cancel(): void {
    const now = stepNow();
    if (now?.at !== 'coming') return;
    stopping?.abort();
    stepNow.set({ at: 'found', version: now.version, own: true });
}

/** 先不重启：不再提醒，下次打开时是新版。 */
export function later(): void {
    const now = stepNow();
    if (now?.at === 'ready') stepNow.set({ ...now, later: true });
}

export const restart = () => Application.restart();

/**
 * 把一个文件拿到 App 外面：电脑上点一下就存进“下载”文件夹，手机上打开系统的分享菜单。还没下载好的先下载。
 */
import { batch, platform, signal, View, type ViewRef } from 'nsh';
import type { AppFile } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { openOutside, receivedOf, saveFile, share } from '../bot/downloads';
import { tell } from './ask';
import { Button, IconButton } from './button';

/** 存好以后，“存好了”留多久（毫秒）。 */
const SAVED_MS = 2500;

/** 做一件不一定成的事；没成就说为什么。返回成没成。 */
export async function attempt(title: string, run: () => Promise<unknown>): Promise<boolean> {
    try {
        await run();
        return true;
    } catch (error) {
        console.warn(`${title}：${String(error)}`);
        await tell(title, error instanceof Error ? error.message : String(error));
        return false;
    }
}

/** 下载时隔多久（毫秒）看一次收到了几成。 */
const LOOK_EVERY_MS = 200;

/** 做 `run` 的工夫里，隔一会儿把这个文件收到了几成告诉 `tell`；返回成没成。 */
export async function receiving(
    title: string,
    file: AppFile,
    tell: (part: number) => void,
    run: () => Promise<unknown>,
): Promise<boolean> {
    const looking = setInterval(() => tell(receivedOf(file)), LOOK_EVERY_MS);
    const done = await attempt(title, run);
    clearInterval(looking);
    return done;
}

/** 存一个文件，存着和刚存好时界面跟着变；`got` 是下载到了几成。 */
export function useSaving(file: () => AppFile) {
    const step = signal<'idle' | 'busy' | 'saved'>('idle');
    const got = signal(0);
    const save = async () => {
        if (step() === 'busy') return;
        batch(() => {
            step.set('busy');
            got.set(0);
        });
        const one = file();
        const saved = await receiving('保存失败', one, got.set, () => saveFile(connected(), one));
        step.set(saved ? 'saved' : 'idle');
        if (saved) setTimeout(() => step() === 'saved' && step.set('idle'), SAVED_MS);
    };
    return { step, got, save: () => void save() };
}

/** 存下来，或者分享；放在标题栏和图片上。 */
export function TakeOut(props: { file: AppFile; tint?: string }) {
    let anchor: ViewRef | undefined;
    const { step, save } = useSaving(() => props.file);
    const sharing = signal(false);
    const hand = async () => {
        sharing.set(true);
        await attempt('分享失败', () => share(connected(), props.file, anchor));
        sharing.set(false);
    };
    const busy = () => sharing() || step() === 'busy';
    return (
        <View ref={anchor} class={busy() ? 'animate-pulse' : ''}>
            {platform.desktop ? (
                <IconButton
                    icon={step() === 'saved' ? 'check' : 'save'}
                    label={step() === 'saved' ? '已存到“下载”' : '保存'}
                    tint={props.tint}
                    disabled={busy()}
                    onPress={save}
                />
            ) : (
                <IconButton
                    icon="share"
                    label="存储或分享"
                    tint={props.tint}
                    disabled={busy()}
                    onPress={() => void hand()}
                />
            )}
        </View>
    );
}

/** 写着字的，在电脑上用。 */
export function Save(props: { file: AppFile }) {
    const { step, save } = useSaving(() => props.file);
    return (
        <Button
            label={step() === 'saved' ? '已存到“下载”' : '保存'}
            disabled={step() === 'busy'}
            onPress={save}
        />
    );
}

/** 用电脑上默认的程序打开。 */
export function OpenOutside(props: { file: AppFile }) {
    const busy = signal(false);
    const press = async () => {
        busy.set(true);
        await attempt('打开失败', () => openOutside(connected(), props.file));
        busy.set(false);
    };
    return (
        <IconButton
            icon="outward"
            label="用默认程序打开"
            disabled={busy()}
            onPress={() => void press()}
        />
    );
}

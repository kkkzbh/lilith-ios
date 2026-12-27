/**
 * 把一个文件拿到 App 外面：电脑上点一下就存进“下载”文件夹，手机上打开系统的分享菜单。还没下载好的先下载。
 */
import { platform, signal, View, type ViewRef } from 'nsh';
import { AlertDialog } from 'nsh/base';
import type { AppFile } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { openOutside, saveFile, share } from '../bot/downloads';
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
        await AlertDialog.show({
            title,
            description: error instanceof Error ? error.message : String(error),
            actions: [{ id: 'ok', label: '好' }],
        });
        return false;
    }
}

/** 存一个文件，存着和刚存好时界面跟着变。 */
export function useSaving(file: () => AppFile) {
    const step = signal<'idle' | 'busy' | 'saved'>('idle');
    const save = async () => {
        if (step() === 'busy') return;
        step.set('busy');
        const saved = await attempt('没存下来', () => saveFile(connected(), file()));
        step.set(saved ? 'saved' : 'idle');
        if (saved) setTimeout(() => step() === 'saved' && step.set('idle'), SAVED_MS);
    };
    return { step, save: () => void save() };
}

/** 存下来，或者分享；放在标题栏和图片上。 */
export function TakeOut(props: { file: AppFile; tint?: string }) {
    let anchor: ViewRef | undefined;
    const { step, save } = useSaving(() => props.file);
    const sharing = signal(false);
    const hand = async () => {
        sharing.set(true);
        await share(connected(), props.file, anchor).catch((error) =>
            console.warn(`没拿出去：${String(error)}`),
        );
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
        await attempt('没打开', () => openOutside(connected(), props.file));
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

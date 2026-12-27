/** 在对话里的一张图、一个表情、一个文件上点右键能做的事。手机上按住的是整条消息，存和分享在打开以后做。 */
import { type JSX, platform } from 'nsh';
import type { AppFile } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { copyPicture, saveAs } from '../bot/downloads';
import { type Action, Actions } from '../ui/actions';
import { attempt } from '../ui/take-out';

export function FileActions(props: {
    file: () => AppFile | undefined;
    children: () => JSX.Element;
}) {
    if (!platform.desktop) return props.children();
    const actions = (): Action[] => {
        const file = props.file();
        if (!file) return [];
        const copy = () => attempt('没复制成', () => copyPicture(connected(), file));
        const save = () => attempt('没存下来', () => saveAs(connected(), file));
        return [
            ...(file.mime.startsWith('image/')
                ? [{ label: '复制图片', icon: 'copy' as const, run: () => void copy() }]
                : []),
            { label: '另存为…', icon: 'save', run: () => void save() },
        ];
    };
    return <Actions actions={actions()}>{props.children}</Actions>;
}

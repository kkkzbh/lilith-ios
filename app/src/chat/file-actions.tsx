/** 在对话里的一张图、一个表情、一个文件上点右键、按住能做的事。 */
import { type JSX, platform } from 'nsh';
import type { AppFile } from '../../../src/host/app/contract';
import { connected } from '../bot/chat';
import { copyPicture, hasAlbum, saveAs, saveToAlbum, share } from '../bot/downloads';
import { type Action, Actions } from '../ui/actions';
import { feel } from '../ui/feel';
import { attempt } from '../ui/take-out';

export function FileActions(props: {
    file: () => AppFile | undefined;
    children: () => JSX.Element;
}) {
    const actions = (): Action[] => {
        const file = props.file();
        if (!file) return [];
        const bot = connected();
        const copy: Action = {
            label: '复制图片',
            icon: 'copy',
            run: () => void attempt('复制失败', () => copyPicture(bot, file)),
        };
        const keep: Action = {
            label: '存到相册',
            icon: 'save',
            run: () =>
                void attempt('保存到相册失败', () => saveToAlbum(bot, file)).then(
                    (saved) => saved && feel.done(),
                ),
        };
        const out: Action = platform.desktop
            ? {
                  label: '另存为…',
                  icon: 'save',
                  run: () => void attempt('保存失败', () => saveAs(bot, file)),
              }
            : {
                  label: '分享…',
                  icon: 'share',
                  run: () => void attempt('分享失败', () => share(bot, file)),
              };
        return [
            ...(file.mime.startsWith('image/') ? [copy] : []),
            ...(hasAlbum(file) ? [keep] : []),
            out,
        ];
    };
    return <Actions actions={actions()}>{props.children}</Actions>;
}

/** 选文件：照片、现拍的、别的文件、粘贴和拖进来的，都变成还没发出去的附件。 */
import { basename } from 'path';
import { fileURLToPath } from 'url';
import { Image, Picker, platform } from 'nsh';
import { type MenuButtonItem } from 'nsh/base';
import { FileDialog } from 'nsh/desktop';
import { Camera } from 'nsh-extra';
import { type Kept, Outbox, type Picked, Sheets } from 'lilith-native';
import type { Attachment } from '../bot/outbox';
import { MENU_ICONS } from '../ui/menu-icons';

/** 一条最多带几个文件，和 Bot 一样。 */
export const MOST = 10;
/** 照片缩到这么大再传，看得清，几百 KB。 */
const PHOTO = { maxDimension: 2048, quality: 0.85 };

/** 选好了、还没抄下来的一个。 */
export interface Coming {
    readonly name: string;
    /** 抄下来，`key` 是给它起的编号；带不了时抛出原因。 */
    take(key: string): Promise<Attachment>;
}

/** 从哪里选，照系统的习惯；电脑上直接打开文件窗口，不用先选。 */
export const SOURCES: readonly MenuButtonItem[] =
    platform.desktop || platform.os === 'web'
        ? []
        : [
              { id: 'album', label: '照片图库', ...MENU_ICONS.album },
              { id: 'camera', label: '拍照', ...MENU_ICONS.camera },
              { id: 'files', label: '选取文件', ...MENU_ICONS.folder },
          ];

/**
 * 让对方选。
 *
 * @param source - {@link SOURCES} 里的一项。
 * @param room - 还能再加几个。
 * @returns 选好的；取消时为空。
 * @throws 不让用相机（`code` 是 `EACCES`）。
 */
export async function pick(source: string, room: number): Promise<Coming[]> {
    if (platform.os === 'web') {
        return (await Picker.pickFiles({ multiple: true, limit: room })).map(given);
    }
    if (platform.desktop) {
        const paths = room > 1 ? await FileDialog.openFiles() : [await FileDialog.openFile()];
        return paths.flatMap((path) => (path ? [onDisk(path)] : []));
    }
    if (source === 'album' && platform.os === 'ios') {
        return (await Sheets.gallery(room)).map(chosen);
    }
    if (source === 'album') {
        const images = await Picker.pickImages({ ...PHOTO, multiple: true, limit: room });
        return images.map(({ file }) => given(file));
    }
    if (source === 'camera') {
        const photo = await Camera.takePhoto(PHOTO);
        return photo ? [given(photo.file)] : [];
    }
    return (await Picker.pickFiles({ multiple: true, limit: room })).map(given);
}

/** iPhone 上从图库里挑的一个；内容系统还在取，也许要从 iCloud 上下来。 */
const chosen = ({ id, name, video }: Picked): Coming => ({
    name: name || (video ? '视频' : '照片'),
    async take(key) {
        const one = await Sheets.loaded(id);
        return kept(key, one.name, Outbox.adopt(key, one.path, one.mime));
    },
});

/** 没选成的原因，写给人看。 */
export function whyNot(error: unknown): string {
    const { code, message } = error as Error & { code?: string };
    return code === 'EACCES' ? '没有允许使用相机' : `选择失败：${message}`;
}

/** 系统给了内容的一个文件；太大的它不给。 */
export const given = (
    one: File | { readonly file: File | null; readonly name: string },
): Coming => ({
    name: one.name,
    async take(key) {
        const file = one instanceof File ? one : one.file;
        if (!file) throw new Error(`${one.name} 太大了`);
        const content = new Uint8Array(await file.arrayBuffer());
        return kept(key, file.name, Outbox.keep(key, content, file.type));
    },
});

/**
 * 从文件管理器里拖来或者复制来的一个文件。
 *
 * @param uri - 在电脑上的地址，`file:` 开头。
 * @param type - 系统说的类型，没说时看名字。
 */
export const located = (uri: string, type?: string): Coming => onDisk(fileURLToPath(uri), type);

/** 电脑上的一个文件，内容不经过这里。 */
function onDisk(path: string, type?: string): Coming {
    const name = basename(path);
    return { name, take: (key) => kept(key, name, Outbox.copy(key, path, type)) };
}

/** 太长、一条消息装不下的话，变成一个文本文件。 */
export const longWords = (words: string): Coming => {
    const name = '长文.txt';
    const content = new TextEncoder().encode(words);
    return { name, take: (key) => kept(key, name, Outbox.keep(key, content, 'text/plain')) };
};

/** 存一份在 App 自己的目录里，存好了才算带上。 */
async function kept(key: string, name: string, saving: Promise<Kept>): Promise<Attachment> {
    const one = await saving.catch((error: Error) => {
        throw new Error(`${name} ${error.message}`);
    });
    // 照片竖着拍的，存的也是横的，方向另外写着：以画出来的为准
    const picture = one.picture && (await Image.getSize(one.src).catch(() => one.picture!));
    return { ...one, picture: picture ?? null, key, name };
}

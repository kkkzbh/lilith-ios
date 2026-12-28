/** 文件是哪种、多大，写法和网页一样，见 Bot 的 `FileAttachments.vue`。 */
import type { InkIconName } from '../../../src/host/web/client/src/ink-icons';

/** 按类型认，前面的先算。 */
const KINDS: readonly { is: RegExp; icon: InkIconName; name?: string }[] = [
    { is: /^application\/pdf$/, icon: 'text', name: 'PDF' },
    { is: /wordprocessing|^application\/msword$/, icon: 'text', name: 'Word 文档' },
    { is: /spreadsheet|ms-excel$/, icon: 'sheet', name: 'Excel 表格' },
    { is: /^text\/csv$/, icon: 'sheet' },
    { is: /presentation|ms-powerpoint$/, icon: 'slides', name: '演示文稿' },
    { is: /^audio\//, icon: 'audio' },
    { is: /^video\//, icon: 'video' },
    { is: /zip/, icon: 'archive' },
    { is: /json|javascript|xml|x-sh|x-python/, icon: 'code' },
    { is: /^text\//, icon: 'text' },
];

/** 看种类只要名字和类型，还没传上去的也认得。 */
interface Kinded {
    readonly name: string;
    readonly mime: string;
}

const kind = ({ mime }: Kinded) => KINDS.find(({ is }) => is.test(mime));

/** 图标。 */
export function iconOf(file: Kinded): InkIconName {
    return kind(file)?.icon ?? 'file';
}

/** 写给人看的种类；说不出来的写扩展名。 */
export function kindOf(file: Kinded): string {
    const extension = /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1];
    return kind(file)?.name ?? extension?.toUpperCase() ?? '文件';
}

/** 例如 `340 KB`、`2.1 MB`。 */
export function sizeLabel(bytes: number): string {
    if (bytes < 1024 * 1024) return `${Math.max(bytes && 1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

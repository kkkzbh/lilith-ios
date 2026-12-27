/**
 * 下载的一个文件在手机上叫什么。随包带上的素材也这样命名，所以和 Bot 上的是同一版时不用再下载。
 *
 * @param path - 约定里给的地址，里面带着内容的编号或版本。
 */
export function fileName(path: string): string {
    return path.replace(/^\/api\/(app|agent)\/v1\//, '').replaceAll(/[^\w.-]+/g, '-');
}

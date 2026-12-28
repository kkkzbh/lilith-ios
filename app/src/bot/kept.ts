/** 存在这台设备上、下次打开接着用的。 */
import { Storage } from 'nsh';

/**
 * 读出上次存着的一份交给 `use`；没存过时给它 null。
 *
 * 读不成、`use` 又用不了的（写到一半断了电，被别的程序改坏了）当作没存过，App 照样能用；那一份原样另存着，还找得回来。
 */
export async function recall<T>(
    key: string,
    use: (kept: T | null) => void | Promise<void>,
): Promise<void> {
    const text = await Storage.getItem(key);
    if (text !== null) {
        try {
            return await use(JSON.parse(text) as T);
        } catch (error) {
            console.warn(`${key} 里存着的用不了，当作没存过：${String(error)}`);
            await Storage.setItem(`${key}-broken`, text);
        }
    }
    await use(null);
}

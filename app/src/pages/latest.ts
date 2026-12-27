/**
 * 一次只管一个：管着的工夫里又来的先等着，完了再管最新的那个，中间的不要了；和正管着的一样时不用再管一遍。
 *
 * @param handle - 管一个，管完才完成。
 * @returns 来了一个时叫。
 */
export function latestOnly(handle: (one: string) => Promise<void>): (one: string) => void {
    let current: string | null = null;
    let next: string | null = null;
    const work = async () => {
        while (next !== null) {
            [current, next] = [next, null];
            try {
                await handle(current);
            } finally {
                current = null;
            }
        }
    };
    return (one) => {
        next = one === current ? null : one;
        if (current === null) void work();
    };
}

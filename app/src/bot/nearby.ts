/**
 * 不用填地址就找得到的 Lilith 服务端：局域网里的听广播得来；电脑上装着 Tailscale 时，对方自己名下别的设备上的，挨个问
 * 得来。广播谁都能发，都只当作可以试的地址。
 */
import { type Accessor, computed, effect, lifecycle, platform, signal, untracked } from 'nsh';
import { type Found, Nearby, Tailnet } from 'lilith-native';
import { DEVICE_PORT } from '../../../src/host/app/address';
import { about } from './client';
import { sleep } from './sleep';

const reading = signal<Accessor<readonly Found[]>>(() => []);
const refusing = signal<Accessor<boolean>>(() => false);
void Nearby.found().then((read) => reading.set(read));
void Nearby.denied().then((read) => refusing.set(read));

/** Tailscale 里找到的，按设备的地址记。 */
const across = signal<ReadonlyMap<string, Found>>(new Map());

/** 找到的；没在找时一个也没有。两边都找到的是同一条，局域网里说的名字为准。 */
export const nearby = computed<readonly Found[]>(() => {
    const found = new Map(reading()().map((one) => [one.id, one]));
    for (const one of across().values()) {
        const same = found.get(one.id);
        const addresses = [...(same?.addresses ?? []), ...one.addresses];
        found.set(one.id, { ...(same ?? one), addresses });
    }
    return [...found.values()];
});
/** 对方不让 App 用本地网络，局域网里的都连不上。 */
export const refused = (): boolean => refusing()();

/** 隔多久再把 Tailscale 里的设备问一遍（毫秒），一次比一次久，之后一直用最后一个。 */
const ROUND_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

/** 有几处要找。 */
const wanted = signal(0);

/** 开始找，返回怎么停下；几处都要找时只找一份。iPhone 第一次听时系统会问对方。 */
export function listen(): () => void {
    wanted.update((count) => count + 1);
    let over = false;
    return () => {
        if (over) return;
        over = true;
        wanted.update((count) => count - 1);
    };
}

/** 从打开 App 起跟着，在界面的入口里叫一次。手机上看不见 App 时停下：系统会掐断，听着也费电。 */
export function startNearby(): void {
    const on = computed(() => wanted() > 0 && (platform.desktop || lifecycle() !== 'background'));
    effect(() => {
        if (!on()) return;
        const stop = new AbortController();
        untracked(() => {
            Nearby.listen(true);
            if (platform.desktop) void askAround(stop.signal);
        });
        return () => {
            Nearby.listen(false);
            stop.abort();
            across.set(new Map());
        };
    });
}

/** 一遍一遍地问 Tailscale 里的设备，哪台上开着服务端。 */
async function askAround(stop: AbortSignal): Promise<void> {
    for (let round = 0; !stop.aborted; round += 1) {
        const machines = await Tailnet.machines();
        const there = new Set(machines.map(({ address }) => address));
        for (const address of untracked(across).keys())
            if (!there.has(address)) tell(address, null);
        await Promise.all(
            machines.map(async ({ name: host, address }) => {
                const base = `http://${address}:${DEVICE_PORT}`;
                const found = await about(base, stop).then(
                    (one) => ({ ...one, host, addresses: [base] }),
                    () => null,
                );
                if (!stop.aborted) tell(address, found);
            }),
        );
        await sleep(ROUND_MS[Math.min(round, ROUND_MS.length - 1)]!, stop);
    }
}

function tell(address: string, found: Found | null): void {
    across.update((before) => {
        const next = new Map(before);
        if (found) next.set(address, found);
        else next.delete(address);
        return next;
    });
}

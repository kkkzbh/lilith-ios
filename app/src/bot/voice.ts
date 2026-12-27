/** 听她的语音，同一时间只放一条。会动的头像正在说的话马上停下，别处的她正在说就等她说完。 */
import { AudioPlayer, signal } from 'nsh';
import type { AppItem } from '../../../src/host/app/contract';
import { hush } from '../portrait/live';
import { connected } from './chat';
import { named } from './downloads';
import { VoiceTurn } from './floor';

const turns = new VoiceTurn();
let player: AudioPlayer | null = null;
/** 正在放，或者在下载、在等轮到它的那一条。 */
const playing = signal<string | null>(null);
/** 第几次点播；等的工夫里停下了，前一次就不放了。 */
let round = 0;

/** 正在放（或者正要放）的是不是这一条。 */
export function isPlaying(id: string): boolean {
    return playing() === id;
}

/** 放这一条；正在放的就是它时停下。 */
export async function toggleVoice({ id, text, files }: AppItem): Promise<void> {
    const same = playing() === id;
    silence();
    const [file] = files;
    if (same || !file) return;
    playing.set(id);
    const mine = round;
    try {
        // iPhone 看扩展名认是哪种声音，下载来的那份没有，用它本来的名字
        const [src] = await Promise.all([named(connected(), file), hush()]);
        while (mine === round) {
            const wait = await turns.take(text, () => mine === round);
            if (wait === 0) break;
            await new Promise((resolve) => setTimeout(resolve, wait));
        }
        if (mine !== round) return;
        // 手机静音时也听得到；别的 App 在放的先停一停，放完接着放
        const next = new AudioPlayer(src, { session: 'playback' });
        player = next;
        next.on('end', () => finished(next));
        next.on('error', ({ message }) => {
            console.warn(`语音放不出来：${message}`);
            finished(next);
        });
        await next.play();
    } catch (error) {
        console.warn(`语音放不出来：${String(error)}`);
        if (mine === round) silence();
    }
}

function finished(which: AudioPlayer): void {
    if (player === which) silence();
}

/** 马上停下。 */
export function silence(): void {
    round += 1;
    playing.set(null);
    if (!player) return;
    player.dispose();
    player = null;
    void turns.give();
}

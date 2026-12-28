/** 听她的语音，同一时间只放一条。会动的头像正在说的话马上停下，别处的她正在说就等她说完。 */
import { AudioPlayer, signal } from 'nsh';
import type { AppItem } from '../../../src/host/app/contract';
import { hush } from '../portrait/live';
import { attempt } from '../ui/take-out';
import { connected } from './chat';
import { named } from './downloads';
import { VoiceTurn } from './floor';

const turns = new VoiceTurn();
let player: AudioPlayer | null = null;
/** 点了的那一条；`going`：出声了，还没有时在下载，或者在等轮到它。 */
const playing = signal<{ readonly id: string; readonly going: boolean } | null>(null);
/** 第几次点播；等的工夫里停下了，前一次就不放了。 */
let round = 0;

/** 这一条放到哪一步了；没在放时为 null。 */
export function voiceOf(id: string): 'coming' | 'going' | null {
    const now = playing();
    if (now?.id !== id) return null;
    return now.going ? 'going' : 'coming';
}

/** 放这一条；正在放的就是它时停下。 */
export async function toggleVoice({ id, text, files }: AppItem): Promise<void> {
    const same = playing()?.id === id;
    silence();
    const [file] = files;
    if (same || !file) return;
    playing.set({ id, going: false });
    const mine = round;
    await attempt('没放出来', async () => {
        try {
            await play();
        } catch (error) {
            // 等的工夫里已经停下了，就不用说
            if (mine !== round) return;
            silence();
            throw error;
        }
    });

    async function play() {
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
        // 来了电话、摘了耳机，系统会让它停下
        next.on('pause', () => finished(next));
        // 出声以后才坏的；还没出声的由 `play` 抛出来
        next.on('error', ({ message }) => {
            if (player !== next || !playing()?.going) return;
            silence();
            void attempt('没放出来', () => Promise.reject(unplayable(message)));
        });
        await next.play().catch((error: unknown) => {
            throw unplayable(String(error));
        });
        if (player === next) playing.set({ id, going: true });
    }
}

/** 系统说的原因是给程序看的，留在日志里。 */
function unplayable(why: string): Error {
    console.warn(`语音放不了：${why}`);
    return new Error('这段录音坏了，或者这台设备放不了这种声音');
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

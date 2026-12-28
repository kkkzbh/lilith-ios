/**
 * 拿录像试陪玩：按真实速度放给看游戏的小程序，和真的一起玩一样交给 Bot，写出她的心情和想说的话。录像用
 * `LILITH_RECORD` 录，见 `ext/lilith-senses`。
 *
 * 用法：node app/replay.mjs <Lilith 的本机入口> <游戏名> <录像.mp4>；先跑过 app/scripts/build-senses.sh
 *
 * 会写进那个 Bot 的对话和记忆，所以只接测试用的，例如 http://127.0.0.1:7092。
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { runnerImport } from 'vite';

const [entrance, game, video] = process.argv.slice(2);
if (!video) throw new Error('用法：node app/replay.mjs <Lilith 的本机入口> <游戏名> <录像.mp4>');
const { module: played } = await runnerImport(join(import.meta.dirname, 'src/play/play.ts'));

async function ask(url, body, key, method = 'POST') {
    const response = await fetch(url, {
        method,
        headers: {
            'content-type': 'application/json',
            ...(key && { authorization: `Bearer ${key}` }),
        },
        ...(body && { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`${url}：${response.status} ${await response.text()}`);
    return response.json();
}
// 像一台新设备一样连上，试完就撤销
const devices = `${entrance}/api/agent/v1/devices`;
const { link } = await ask(`${devices}/invitations`, {});
const app = `${new URL(link).origin}/api/app/v1`;
const { device, key } = await ask(`${app}/pair`, {
    code: new URL(link).hash.slice(1),
    name: '回放录像',
});

const began = Date.now();
const id = new Date().toISOString();
const say = (what) =>
    console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(6)}  ${what}`);
const program = join(import.meta.dirname, 'senses/lilith-senses');
const senses = spawn(program, ['replay', video, 'realtime'], {
    stdio: ['pipe', 'pipe', 'inherit'],
});
const lines = createInterface({ input: senses.stdout })[Symbol.asyncIterator]();
const ended = once(senses, 'exit');
/** 她正在说的一句什么时候说完；念得快慢按一秒五个字算。 */
let speaking = 0;
const play = played.startPlay({
    eyes: {
        async next() {
            const { value, done } = await lines.next();
            if (!done) return value;
            const [code] = await ended;
            if (code !== 0) throw new Error(`看游戏的小程序退出了（${code}）`);
            return null;
        },
        ask: (order) => senses.stdin.write(`${order}\n`),
    },
    id,
    game,
    async look(seen) {
        say(`看 ${seen.start}–${seen.end}（${seen.reason}）${seen.texts.join(' / ')}`);
        return ask(`${app}/watch/looks`, seen, key);
    },
    end: () => ask(`${app}/watch/end`, { play: id }, key),
    free: () => Date.now() >= speaking,
    onMood: (mood) => say(`心情 ${mood}`),
    prepare: async ({ text }) => say(`想说 ${text}`),
    onSay({ id, text }) {
        say(`说 ${text}`);
        speaking = Date.now() + text.length * 200;
        setTimeout(() => play.finished(), text.length * 200);
        void ask(`${app}/watch/said`, { offer: id }, key);
    },
    onBurst: () => say('吓一跳'),
    onProblem: (problem) => say(`！${problem}`),
});
const broken = await play.done;
if (broken) say(`！看不到了：${broken}`);
await ask(`${devices}/${device.id}`, null, null, 'DELETE');
process.exit();

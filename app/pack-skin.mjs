/**
 * 把这台电脑上装的皮肤放进 App：头像、会动的她、探头的她、台词和配音。打包或者运行 App 时跟着进去，第一次打开
 * 就是她，不用等下载。皮肤的图标放在 .nsh/icon.png 和 icon-full.png，App 在每个平台上的图标都是它，仓库里没有别的
 * 可以顶替，所以打包都要先过这一步。素材归原作者所有，只放在本机，不进仓库。
 *
 * 用法：pnpm app:skin；要先构建过服务端。`--icons` 只放图标，给网页用：网页程序谁打开都拿得到，她的样子要等连上以后
 * 才从服务端读。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { peekOf, portraitOf } from '../.runtime/core/dist/host/app/look.js';
import { findPortrait } from '../.runtime/core/dist/host/portrait.js';
import { fileName } from './src/bot/file-name.ts';

const data = process.env.BOT_CORE_DATA_DIR ?? join(homedir(), '.local/share/bot');
const out = join(import.meta.dirname, 'ext/lilith-native/assets/skin');
const found = findPortrait(join(data, 'companion/skins'));
if (!found) throw new Error('这台电脑上没有装带头像的皮肤');
const { dir, version } = found;
// 地址和 Bot 给 App 的一样，名字才对得上
const skin = { dir, url: `/api/app/v1/portrait/${version}/` };
const portrait = portraitOf(skin);
if (!portrait) throw new Error('皮肤里没有给 App 用的那一份，重新装一次皮肤');
const ICONS = ['icon.png', 'icon-full.png'];
if (!ICONS.every((icon) => existsSync(join(dir, icon))))
    throw new Error('皮肤里没有图标，重新装一次皮肤');
const icons = join(import.meta.dirname, '.nsh');
mkdirSync(icons, { recursive: true });
for (const icon of ICONS) copyFileSync(join(dir, icon), join(icons, icon));

rmSync(out, { recursive: true, force: true });
if (process.argv.includes('--icons')) process.exit();
const peek = peekOf(skin);
mkdirSync(out, { recursive: true });
const files = [];
/** 放进一个文件，返回它的名字。 */
function pack(url) {
    const name = fileName(url);
    copyFileSync(join(dir, url.slice(skin.url.length)), join(out, name));
    files.push(name);
    return name;
}
const still = pack(`${skin.url}still.png`);
for (const url of [portrait.figure, portrait.script]) pack(url);
if (peek) for (const url of [peek.sheet, peek.paw.image]) pack(url);
const { lines } = JSON.parse(readFileSync(join(dir, 'app/script.json'), 'utf8'));
const voices = Object.values(lines).flatMap((all) => all.flatMap(({ voice }) => voice ?? []));
for (const voice of new Set(voices)) {
    if (existsSync(join(dir, 'app', voice))) pack(`${skin.url}app/${voice}`);
}
writeFileSync(join(out, 'index.json'), JSON.stringify({ still, files }));

// 灵动岛上的样子从探头的她里挑，见 ios/dress.py
if (peek) {
    const described = { ...peek, sheet: fileName(peek.sheet) };
    writeFileSync(join(icons, 'peek.json'), JSON.stringify(described));
}
console.log(`放好了 ${files.length} 个文件，打包 App 时会带上`);

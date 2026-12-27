/**
 * 在 GitHub 的苹果机器上摆好要编译的源码：官方的 nsh 加上我们的改动，和 App 的这一份。只改写变了的文件：没变的
 * 留着上次的时间，Cargo 才认得出不用重编。
 *
 * 用法：node ios/lay-out.mjs <放在哪里>
 */
import { execFileSync } from 'node:child_process';
import {
    chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [work] = process.argv.slice(2);
const here = process.cwd();
const fresh = mkdtempSync(join(tmpdir(), 'nsh-'));
const git = (...args) => execFileSync('git', args, { stdio: 'inherit' });

git('clone', '--quiet', '--depth', '1', '--branch', process.env.NSH_VERSION, 'https://github.com/longbridge/nsh', fresh);
git('-C', fresh, 'apply', '--whitespace=nowarn', resolve(here, 'nsh.patch'));
rmSync(join(fresh, '.git'), { recursive: true });
const nsh = join(work, 'nsh');

const manifest = join(work, 'app/ext/lilith-native/Cargo.toml');
const config = join(work, 'app/nsh.json');
follow(fresh, nsh);
for (const part of ['app', 'src']) follow(join(here, part), join(work, part), ['.nsh', 'target']);
// 图标是素材，回到本机再放
const { icon, ...rest } = JSON.parse(readFileSync(join(here, 'app/nsh.json'), 'utf8'));
write(config, JSON.stringify(rest, null, 4));
// 原生模块按路径引用 nsh，打包工具就整套都用这一份
const plain = readFileSync(join(here, 'app/ext/lilith-native/Cargo.toml'), 'utf8');
const local = plain.replace(/^(nsh-[a-z-]+) = (?:"([^"]+)"|\{ version = "([^"]+)")/gm, (whole, name, only, first) => {
    const from = `version = "${only ?? first}", path = "${nsh}/crates/${name}"`;
    return only ? `${name} = { ${from} }` : `${name} = { ${from}`;
});
write(manifest, `${local}\n[patch.crates-io]\nwgpu-hal = { path = "${nsh}/vendor/wgpu-hal" }\n`);

/** 让 `to` 和 `from` 一样，除了 `kept` 里的名字。 */
function follow(from, to, kept = []) {
    mkdirSync(to, { recursive: true });
    const wanted = readdirSync(from);
    for (const name of readdirSync(to)) {
        if (!wanted.includes(name) && !kept.includes(name)) rmSync(join(to, name), { recursive: true });
    }
    for (const name of wanted) {
        const source = join(from, name);
        const target = join(to, name);
        const kind = lstatSync(source);
        const now = lstatSync(target, { throwIfNoEntry: false });
        if (kind.isDirectory()) {
            if (now && !now.isDirectory()) rmSync(target);
            follow(source, target, kept);
        } else if (kind.isSymbolicLink()) {
            rmSync(target, { recursive: true, force: true });
            symlinkSync(readlinkSync(source), target);
        } else {
            // 稍后改写的那一份不在这里动，免得每次都算变了
            if (target === manifest || target === config) continue;
            if (now && !now.isFile()) rmSync(target, { recursive: true });
            write(target, readFileSync(source));
            chmodSync(target, kind.mode);
        }
    }
}

function write(path, content) {
    const next = Buffer.from(content);
    if (lstatSync(path, { throwIfNoEntry: false })?.isFile() && readFileSync(path).equals(next)) return;
    writeFileSync(path, next);
}

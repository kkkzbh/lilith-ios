#!/usr/bin/env bash
# 打出电脑上用的安装包 app/.nsh/out/lilith-<版本>-1.x86_64.rpm，旁边还有不用装就能运行的一份 Lilith/。她
# 和图标取自这台电脑上的皮肤，要先装好皮肤、构建过 Bot。装和更新都是 sudo dnf install <这个文件>。
#
# 用法：app/scripts/package-linux.sh [给 nsh package 的其他参数]，例如 --run 打完就打开
#
# 里面有莉莉丝的素材，只能在这台电脑上做、自己用。
set -euo pipefail
cd "$(dirname "$0")/.."

node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON pack-skin.mjs

scripts/build-senses.sh

# 版本号的末一段是提交数：每次都比上次大，dnf 才认得出是新的
version=$(node -p "require('./nsh.json').version.split('.', 2).join('.')").$(git rev-list --count HEAD)
scripts/nsh.sh package App.tsx --target linux --format rpm --app-version "$version" "$@"

#!/usr/bin/env bash
# 打出电脑上用的安装包 app/.nsh/out/Lilith-<版本>-linux-x86_64.tar.gz，旁边还有不用装就能运行的一份 Lilith/。她和
# 图标取自这台电脑上的皮肤，要先装好皮肤、构建过 Bot。第一次用 install-linux.sh 装，以后用 publish-linux.sh 放到服务端，
# 在 Lilith 的设置里更新。
#
# 用法：app/scripts/package-linux.sh [给 nsh package 的其他参数]，例如 --run 打完就打开
#
# 里面有莉莉丝的素材，只给自己的设备用。
set -euo pipefail
cd "$(dirname "$0")/.."

node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON pack-skin.mjs

scripts/build-senses.sh

# 版本号的末一段是提交数：每次都比上次大，才认得出是新的
version=$(node -p "require('./nsh.json').version.split('.', 2).join('.')").$(git rev-list --count HEAD)
rm -f .nsh/out/Lilith-*-linux-*.tar.gz
scripts/nsh.sh package App.tsx --target linux --app-version "$version" "$@"

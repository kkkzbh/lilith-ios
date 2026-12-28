#!/usr/bin/env bash
# 把客户端打成网页，放到服务端读它的地方 .runtime/core/dist/host/web。图标取自这台电脑上的皮肤，要先装好皮肤、构建过
# 服务端；她的别的素材不放进去。
#
# 用法：pnpm app:web
#
# 要有 Rust（rustup target add wasm32-unknown-unknown）、binaryen 的 wasm-opt 和我们改过的 nsh，见 nsh.sh。
set -euo pipefail
cd "$(dirname "$0")/.."

node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON pack-skin.mjs --icons

# wasm-bindgen 和编进去的那个库要正好是同一版
tools=${XDG_CACHE_HOME:-$HOME/.cache}/bot/tools
export PATH="$tools/bin:$PATH"
wanted=$(sed -n '/^name = "wasm-bindgen"$/{n;s/version = "\(.*\)"/\1/p}' ext/lilith-native/Cargo.lock)
[[ $(wasm-bindgen --version 2> /dev/null) == "wasm-bindgen $wanted" ]] ||
    cargo install --quiet --locked --root "$tools" --version "$wanted" wasm-bindgen-cli

rm -rf .nsh/out/Lilith
scripts/nsh.sh package App.tsx --target web
web=../.runtime/core/dist/host/web
rm -rf "$web"
cp -r .nsh/out/Lilith "$web"
# nsh 写的是英文，浏览器会问要不要翻译，汉字也可能挑成日文的字形。服务端每次往这一页里写字，不用压好的
sed -i 's/^<html lang="en">/<html lang="zh-CN">/' "$web/index.html"
rm "$web"/index.html.{br,gz}

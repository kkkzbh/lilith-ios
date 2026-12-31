#!/usr/bin/env bash
# 运行我们改过的那份 nsh 的命令行工具：app/scripts/nsh.sh <给 nsh 的参数>
#
# 源码在 NSH_SOURCE，缺省是 ~/.cache/bot/nsh-fork；工具缺了、旧了先编好。它放在源码的 target 里，才会用同一份源码的界面库。
set -euo pipefail
source=$(realpath -e "${NSH_SOURCE:-${XDG_CACHE_HOME:-$HOME/.cache}/bot/nsh-fork}")
# 它自己快不快不要紧，不做最费时间的那种优化。放在 release 里，它打安卓包时才会编正式的那份界面库
cargo build --quiet --release --package nsh-cli --manifest-path "$source/Cargo.toml" --target-dir "$source/target" \
    --config 'profile.release.lto=false' --config 'profile.release.codegen-units=16'
exec "$source/target/release/nsh" "$@"

#!/usr/bin/env bash
# 运行我们改过的那份 nsh 的命令行工具：app/scripts/nsh.sh <给 nsh 的参数>
#
# 源码在 NSH_SOURCE，缺省是 ~/.cache/bot/nsh-fork；工具缺了、旧了先编好。它放在源码的 target 里，才会用同一份源码的界面库。
set -euo pipefail
source=$(realpath -e "${NSH_SOURCE:-${XDG_CACHE_HOME:-$HOME/.cache}/bot/nsh-fork}")
# 它自己快不快不要紧，不做最费时间的那种优化
cargo build --quiet --profile cli --package nsh-cli --manifest-path "$source/Cargo.toml" --target-dir "$source/target" \
    --config 'profile.cli.inherits="release"' --config 'profile.cli.lto=false' --config 'profile.cli.codegen-units=16'
exec "$source/target/cli/nsh" "$@"

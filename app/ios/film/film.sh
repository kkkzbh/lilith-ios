#!/usr/bin/env bash
# 在 GitHub 的苹果机器上开一台模拟器，跑 film.test.tsx，亮和暗各录一段。
#
# 用法：ios/film/film.sh <源码在哪里> <录像放在哪里>
set -euo pipefail
work=$1 out=$2
export CARGO_TARGET_DIR=$work/target
mkdir -p "$out"
beside=$work/nsh/target/release
mkdir -p "$beside"
cp "$(command -v nsh)" "$beside/nsh"
touch "$beside/.cargo-lock"
export PATH=$beside:$PATH
# 最新的一款里有两块屏的，录屏要另说是哪一块；挑一块屏的 Pro
device=$(xcrun simctl list devices available -j |
    python3 -c 'import json,re,sys; print(next(d["udid"] for r,ds in sorted(json.load(sys.stdin)["devices"].items(), reverse=True) if "iOS" in r for d in ds if re.fullmatch(r"iPhone \d+ Pro", d["name"])))')
xcrun simctl boot "$device" || true
xcrun simctl bootstatus "$device" -b >/dev/null
# 连接那一页要用相机，先准许，免得询问的框挡着画面
xcrun simctl privacy "$device" grant camera "$(node -p "require('$work/app/nsh.json').id")" || true
cd "$work/app"
nsh test ios/film/film.test.tsx --target ios -v >"$out/test.log" 2>&1 &
running=$!
film=
while kill -0 $running 2>/dev/null; do
    for scheme in light dark; do
        if [[ -z $film ]] && grep -q "@@ ready $scheme" "$out/test.log" && [[ ! -e $out/$scheme.mp4 ]]; then
            python3 -c 'import time; print("@@ filming", int(time.time() * 1000))' >"$out/$scheme.start"
            xcrun simctl io "$device" recordVideo --codec h264 "$out/$scheme.mp4" >"$out/$scheme.rec" 2>&1 &
            film=$!
            now=$scheme
        fi
    done
    # 没跑完就断了的，换下一段时也停
    if [[ -n $film ]] && grep -qE "@@ done $now|› 录 $now" "$out/test.log"; then
        kill -INT "$film" && wait "$film" || true
        film=
    fi
    sleep 0.2
done
[[ -z $film ]] || { kill -INT "$film" && wait "$film" || true; }
wait $running && passed=0 || passed=$?
grep '@@' "$out/test.log" || true
tail -40 "$out/test.log"
for scheme in light dark; do
    [[ -s $out/$scheme.mp4 ]] || { echo "没录到 $scheme："; cat "$out/$scheme.rec" || true; passed=1; }
done
exit "$passed"

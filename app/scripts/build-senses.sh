#!/usr/bin/env bash
# 编译看游戏的小程序，和它认字用的两个模型一起放进 app/senses/，打包时跟着进安装包。模型是 PaddleOCR 的 PP-OCRv6
# （Apache 2.0），由 RapidOCR 转成 ONNX；下载过的留在缓存里。
#
# 用法：app/scripts/build-senses.sh
set -euo pipefail
cd "$(dirname "$0")/.."
from=https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6
kept=${XDG_CACHE_HOME:-$HOME/.cache}/bot/downloads/PP-OCRv6
out=$PWD/senses

# 取一个模型：放成什么名字，在哪里，内容该是什么
model() {
    local file=$kept/$1
    if ! sha256sum --check --status <<< "$3  $file" 2> /dev/null; then
        curl --fail --location --silent --show-error --create-dirs --output "$file.new" "$from/$2"
        sha256sum --check --quiet <<< "$3  $file.new"
        mv "$file.new" "$file"
    fi
    install -Dm644 "$file" "$out/models/$1"
}
model find.onnx det/PP-OCRv6_det_small.onnx \
    090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f
model read.onnx rec/PP-OCRv6_rec_small.onnx \
    6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884

cd ext/lilith-senses
built=$(cargo metadata --format-version 1 --no-deps | node -p 'JSON.parse(fs.readFileSync(0)).target_directory')
cargo build --release
install -m755 "$built/release/lilith-senses" "$out/lilith-senses"

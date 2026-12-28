#!/usr/bin/env bash
# 打出安卓安装包 app/.nsh/out/Lilith.apk，只含 arm64。这台电脑上装着她的皮肤、构建过 Bot 时带着她。
#
# 用法：app/scripts/package-android.sh [给 nsh package 的其他参数]
#   例如 --build 12 --keystore ~/keys/lilith.jks --key-alias lilith（口令放在 NSH_KEYSTORE_PASSWORD）
#
# 默认用这台电脑的调试密钥（~/.android/debug.keystore）签名：换一把密钥打的包不能覆盖安装，要先卸载。
# 要用的 SDK、NDK、JDK 不在常见的地方时，用 ANDROID_HOME、ANDROID_NDK_HOME、JAVA_HOME 指明。
set -euo pipefail
cd "$(dirname "$0")/.."

# 她的皮肤换过的话，带上新的
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON pack-skin.mjs || echo '没有带上这台电脑上现在的她' >&2

# 从候选里挑第一个里面有 $1 的目录
first_with() {
    local wanted=$1 folder
    shift
    for folder in "$@"; do
        if [[ -n $folder && -e $folder/$wanted ]]; then
            printf '%s\n' "$folder"
            return
        fi
    done
    return 1
}

level=$(node -p 'require("./nsh.json").android.targetSdk')
shopt -s nullglob
ANDROID_HOME=$(first_with build-tools "${ANDROID_HOME:-}" "$HOME/dev/env/android-sdk" "$HOME/Android/Sdk") ||
    { echo '没找到 Android SDK，用 ANDROID_HOME 指明' >&2; exit 1; }
platforms=("$ANDROID_HOME/platforms/android-$level"/android.jar "$ANDROID_HOME/platforms/android-$level".*/android.jar)
((${#platforms[@]})) ||
    { echo "Android SDK 里没有 platforms;android-$level" >&2; exit 1; }
ANDROID_NDK_HOME=$(first_with toolchains/llvm "${ANDROID_NDK_HOME:-}" "$ANDROID_HOME"/ndk/* "$HOME"/.cache/android-ndk/*) ||
    { echo '没找到 Android NDK，用 ANDROID_NDK_HOME 指明' >&2; exit 1; }
# 签名工具不认太新的 JDK 写出的类，优先用 21
JAVA_HOME=$(first_with bin/javac "${JAVA_HOME:-}" /usr/lib/jvm/*21* /usr/lib/jvm/*17* /usr/lib/jvm/*) ||
    { echo '没找到 JDK，用 JAVA_HOME 指明' >&2; exit 1; }
export ANDROID_HOME ANDROID_NDK_HOME JAVA_HOME

icon=.nsh/icon.png
[[ -f $icon ]] || icon=icon.png
nsh package App.tsx --target android --abi arm64-v8a --icon "$icon" "$@"

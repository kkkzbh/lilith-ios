#!/usr/bin/env bash
# 在 GitHub 的苹果机器上编译，结果是 <放在哪里>/<名字>.tar.gz，里面是没有身份签名的 .app。
#
# 用法：ios/build.sh <源码在哪里> <结果放在哪里>；WHAT、FULL、VERSION、BUILD 见 build.yml
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$1 out=$2
export CARGO_TARGET_DIR=$work/target
if [[ $FULL != true ]]; then
    export CARGO_PROFILE_RUNNER_LTO=false CARGO_PROFILE_RUNNER_CODEGEN_UNITS=16
fi
mkdir -p "$out"
# 官方的打包工具放在 nsh 源码的编译目录里，就当自己是那份源码编出来的，App 整套用旁边我们改过的
beside=$work/nsh/target/release
mkdir -p "$beside"
cp "$(command -v nsh)" "$beside/nsh"
touch "$beside/.cargo-lock"
export PATH=$beside:$PATH
cd "$work/app"

# 写错了马上知道，不等编完整个 App
"$here/island/build.sh" --check
nsh package App.tsx --target ios --app-version "$VERSION" --build "$BUILD" -o "$out"

"$here/island/build.sh" "$out/Lilith.app"

# 签一个没有身份的签名：SideStore 重签时照着它带上的权限来
finish() {
    codesign --force --deep --sign - "$out/$1.app"
    codesign --verify --deep --strict "$out/$1.app"
    tar -czf "$out/$1.tar.gz" -C "$out" "$1.app"
}

# 调试用的外壳：界面从电脑上的开发服务来，其余和正式的一样
if [[ " $WHAT " == *" host "* ]]; then
    # 打包时已经写好了各种外壳的源码，只是没编
    made=.nsh/rust-describe
    # 和打包时一样的最低系统版本，否则链接不上
    IPHONEOS_DEPLOYMENT_TARGET=$(plutil -extract MinimumOSVersion raw "$out/Lilith.app/Info.plist")
    export IPHONEOS_DEPLOYMENT_TARGET
    package=$(sed -n 's/^name = "\(.*\)"$/\1/p' "$made/ios-host/Cargo.toml" | head -1)
    cargo build --manifest-path "$made/Cargo.toml" -p "$package" --target aarch64-apple-ios --profile runner
    cp -R "$out/Lilith.app" "$out/Host.app"
    cp "$CARGO_TARGET_DIR/aarch64-apple-ios/runner/$package" "$out/Host.app/Lilith"
    finish Host
fi
if [[ " $WHAT " == *" app "* ]]; then finish Lilith; fi

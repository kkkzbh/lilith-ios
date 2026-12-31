#!/usr/bin/env bash
# 把灵动岛的两样放进编好的 App：画它的扩展，和让 App 叫得出它的动态库。只用系统的编译器，不用 Xcode 工程。
#
# 用法：ios/island/build.sh <Lilith.app>；ios/island/build.sh --check 只看写得对不对
set -euo pipefail
cd "$(dirname "$0")"
app=$1
if [[ $app == --check ]]; then
    for part in Bridge Island; do
        xcrun --sdk iphoneos swiftc -target arm64-apple-ios26.0 -swift-version 5 -parse-as-library \
            -typecheck Shown.swift "$part.swift"
    done
    exit
fi
info() { plutil -extract "$1" raw "$app/Info.plist"; }
os=$(info MinimumOSVersion) id=$(info CFBundleIdentifier)
swift=(xcrun --sdk iphoneos swiftc -target "arm64-apple-ios$os" -O -parse-as-library -swift-version 5)

# 用法：describe <放在哪里> <编号> <名字> <种类>
describe() {
    local plist=$1/Info.plist key
    plutil -create xml1 "$plist"
    plutil -insert CFBundleIdentifier -string "$2" "$plist"
    plutil -insert CFBundleExecutable -string "$3" "$plist"
    plutil -insert CFBundleName -string "$3" "$plist"
    plutil -insert CFBundleDisplayName -string "$(info CFBundleDisplayName)" "$plist"
    plutil -insert CFBundlePackageType -string "$4" "$plist"
    plutil -insert CFBundleInfoDictionaryVersion -string 6.0 "$plist"
    plutil -insert CFBundleSupportedPlatforms -json '["iPhoneOS"]' "$plist"
    plutil -insert UIDeviceFamily -json '[1, 2]' "$plist"
    # 版本要和 App 的一样，否则装不上
    for key in CFBundleShortVersionString CFBundleVersion MinimumOSVersion; do
        plutil -insert "$key" -string "$(info "$key")" "$plist"
    done
}

framework=$app/Frameworks/LilithIsland.framework
rm -rf "$framework" && mkdir -p "$framework"
"${swift[@]}" -module-name LilithIsland -emit-library Shown.swift Bridge.swift -o "$framework/LilithIsland" \
    -Xlinker -install_name -Xlinker @rpath/LilithIsland.framework/LilithIsland
describe "$framework" "$id.island-bridge" LilithIsland FMWK

extension=$app/PlugIns/Island.appex
rm -rf "$extension" && mkdir -p "$extension"
"${swift[@]}" -module-name Island -application-extension Shown.swift Island.swift -o "$extension/Island" \
    -Xlinker -e -Xlinker _NSExtensionMain
describe "$extension" "$id.island" Island 'XPC!'
plutil -insert NSExtension -json '{"NSExtensionPointIdentifier": "com.apple.widgetkit-extension"}' "$extension/Info.plist"

#!/usr/bin/env bash
# 打出 iPhone 上用的安装包 app/.nsh/out/Lilith.ipa，由 SideStore 用使用者自己的账号签名安装。先跑过 `pnpm app:skin`
# 才带着她。只打包已经提交的代码。
#
# 用法：app/scripts/package-ios.sh [--full] [--host ws://电脑的地址:8790/ws]
#   --full  整体优化，编得慢一些，平时用的那份才需要
#   --host  打的是调试用的外壳 Host.ipa：界面从这台电脑上的 `nsh dev App.tsx --server-only` 来，改了就生效
#
# iPhone 的程序只能在苹果的机器上编译，用的是一个私有仓库里的 GitHub Actions（怎么编见 app/ios）。莉莉丝的素材和图标
# 不传上去，编好取回来再在这里放进去。NSH_SOURCE 指明我们改过的那份 nsh 在哪里。
set -euo pipefail
cd "$(dirname "$0")/../.."

repository=${LILITH_IOS_REPOSITORY:-kkkzbh/lilith-ios}
nsh=${NSH_SOURCE:?用 NSH_SOURCE 指明改过的 nsh 源码}
full=false what=app server=()
while (($#)); do
    case $1 in
        --full) full=true ;;
        --host) what=host server=("$2") && shift ;;
        *) echo "不认得 $1" >&2 && exit 2 ;;
    esac
    shift
done

version=$(node -p "require('./app/nsh.json').version.split('.', 2).join('.')").$(git rev-list --count HEAD)
base=$(sed -n 's/^ *NSH_COMMIT: *//p' app/ios/build.yml)
clone=${XDG_CACHE_HOME:-$HOME/.cache}/bot/lilith-ios

# 仓库里只放编译要用的：App、它用到的几个共用文件和 nsh 的改动
[[ -d $clone/.git ]] || gh repo clone "$repository" "$clone" -- --quiet
find "$clone" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -r {} +
shared=$(node_modules/.bin/tsc -p app --listFilesOnly | sed -n "s#^$PWD/\(src/.*\)#\1#p")
# shellcheck disable=SC2086
git archive HEAD app $shared | tar -x -C "$clone"
mkdir -p "$clone/.github/workflows"
mv "$clone/app/ios" "$clone/ios"
mv "$clone/ios/build.yml" "$clone/.github/workflows/build.yml"
git -C "$nsh" diff --binary "$base" HEAD >"$clone/nsh.patch"
git -C "$clone" add -A
git -C "$clone" diff --cached --quiet || git -C "$clone" commit --quiet -m "$version"
git -C "$clone" push --quiet origin HEAD:main

out=app/.nsh/out/ios
rm -rf "$out" && mkdir -p "$out"
url=$(gh workflow run build.yml --repo "$repository" --ref main \
    -f what="$what" -f full="$full" -f version="$version" -f build="$(($(date +%s) / 60))")
run=$(sed -n 's#.*/runs/\([0-9]*\).*#\1#p' <<<"$url")
echo "在编译：https://github.com/$repository/actions/runs/$run"
gh run watch "$run" --repo "$repository" --exit-status --interval 15 >/dev/null ||
    { gh run view "$run" --repo "$repository" --log-failed | tail -60 >&2 && exit 1; }
gh run download "$run" --repo "$repository" --name apps --dir "$out"

name=Lilith
[[ $what == app ]] || name=Host
tar -xzf "$out/$name.tar.gz" -C "$out"
uv run --quiet --script app/ios/dress.py "$out/$name.app" "${server[@]}"
mkdir "$out/Payload" && mv "$out/$name.app" "$out/Payload/Lilith.app"
rm -f "app/.nsh/out/$name.ipa"
(cd "$out" && zip -qry "../$name.ipa" Payload)
rm -rf "$out"
echo "好了：app/.nsh/out/$name.ipa（$version）"
if [[ $what == app ]]; then
    # 本机的 Bot 从这里给手机更新，手机上的首页会说有新版本
    packages=${BOT_CORE_DATA_DIR:-$HOME/.local/share/bot}/packages
    mkdir -p "$packages"
    find "$packages" -name 'Lilith-*.ipa' -delete
    cp "app/.nsh/out/$name.ipa" "$packages/.new" && mv "$packages/.new" "$packages/Lilith-$version.ipa"
fi

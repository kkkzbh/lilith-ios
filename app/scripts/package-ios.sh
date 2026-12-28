#!/usr/bin/env bash
# 打出 iPhone 上用的安装包 app/.nsh/out/Lilith.ipa，还没有签名，由使用者自己的账号签名安装。只打包已经提交的代码。
# 她和图标取自这台电脑上的皮肤，要先装好皮肤、构建过 Bot。
#
# 用法：app/scripts/package-ios.sh [--full] [--host ws://电脑的地址:8790/ws]
#   --full  整体优化，编得慢一些，平时用的那份才需要
#   --host  打的是调试用的外壳 Host.ipa：界面从这台电脑上的 `nsh dev App.tsx --server-only` 来，改了就生效
#
# iPhone 的程序只能在苹果的机器上编译，用的是一个公开仓库里的 GitHub Actions（怎么编见 app/ios）：传上去的代码、编译日志
# 和编好的 App 谁都看得到。莉莉丝的素材和图标不传上去，编好取回来再在这里放进去。我们改过的那份 nsh 和 nsh.sh 用的是同一份。
set -euo pipefail
cd "$(dirname "$0")/../.."

repository=${LILITH_IOS_REPOSITORY:-kkkzbh/lilith-ios}
nsh=${NSH_SOURCE:-${XDG_CACHE_HOME:-$HOME/.cache}/bot/nsh-fork}
full=false what=app server=()
while (($#)); do
    case $1 in
        --full) full=true ;;
        --host) what=host server=("$2") && shift ;;
        *) echo "不认得 $1" >&2 && exit 2 ;;
    esac
    shift
done

node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON app/pack-skin.mjs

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
cp "$nsh/LICENSE-APACHE" "$clone/nsh.LICENSE"
git -C "$clone" add -A
git -C "$clone" diff --cached --quiet || git -C "$clone" commit --quiet -m "$version"
git -C "$clone" push --quiet origin HEAD:main

out=app/.nsh/out/ios
rm -rf "$out" && mkdir -p "$out"
url=$(gh workflow run build.yml --repo "$repository" --ref main \
    -f what="$what" -f full="$full" -f version="$version" -f build="$(($(date +%s) / 60))")
run=$(sed -n 's#.*/runs/\([0-9]*\).*#\1#p' <<<"$url")
echo "在编译：https://github.com/$repository/actions/runs/$run"
# 要等十几分钟，中间网络断一下是常事，问不到就过会儿再问
outcome=
until [[ $outcome == completed* ]]; do
    sleep 15
    outcome=$(gh run view "$run" --repo "$repository" --json status,conclusion --jq '.status + " " + .conclusion' || true)
done
[[ $outcome == "completed success" ]] ||
    { gh run view "$run" --repo "$repository" --log-failed | tail -60 >&2 && exit 1; }
for again in 1 2 3; do
    gh run download "$run" --repo "$repository" --name apps --dir "$out" && break
    ((again < 3)) || exit 1
    sleep 10
done

name=Lilith
[[ $what == app ]] || name=Host
tar -xzf "$out/$name.tar.gz" -C "$out"
uv run --quiet --script app/ios/dress.py "$out/$name.app" "${server[@]}"
mkdir "$out/Payload" && mv "$out/$name.app" "$out/Payload/Lilith.app"
rm -f "app/.nsh/out/$name.ipa"
(cd "$out" && zip -qry "../$name.ipa" Payload)
rm -rf "$out"
echo "好了：app/.nsh/out/$name.ipa（$version）"

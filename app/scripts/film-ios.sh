#!/usr/bin/env bash
# 在 GitHub 的苹果模拟器里点开又关掉几页，录下来取回 app/.nsh/out/film/<提交>/。只录已经提交的代码。
# 推到公开仓库 lilith-ios 的 film 分支，代码、日志和录像谁都看得到，录的是测试里的假数据。
#
# 用法：app/scripts/film-ios.sh [哪一个提交，缺省是 HEAD]
set -euo pipefail
cd "$(dirname "$0")/../.."

repository=${LILITH_IOS_REPOSITORY:-kkkzbh/lilith-ios}
nsh=${NSH_SOURCE:-${XDG_CACHE_HOME:-$HOME/.cache}/bot/nsh-fork}
at=$(git rev-parse "${1:-HEAD}")
base=$(sed -n 's/^ *NSH_COMMIT: *//p' app/ios/film.yml)
clone=${XDG_CACHE_HOME:-$HOME/.cache}/bot/lilith-ios-film

[[ -d $clone/.git ]] || gh repo clone "$repository" "$clone" -- --quiet
git -C "$clone" checkout --quiet -B film
find "$clone" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -r {} +
shared=$(node_modules/.bin/tsc -p app --listFilesOnly | sed -n "s#^$PWD/\(src/.*\)#\1#p")
# shellcheck disable=SC2086
git archive "$at" app $shared | tar -x -C "$clone"
# 录屏用的几样总是现在这一份，旧的提交也录得了
rm -rf "$clone/app/ios/film" && cp -r app/ios/film "$clone/app/ios/film"
mkdir -p "$clone/.github/workflows"
cp app/ios/film.yml "$clone/.github/workflows/film.yml"
cp -r "$clone/app/ios" "$clone/ios"
git -C "$nsh" diff --binary "$base" HEAD >"$clone/nsh.patch"
cp "$nsh/LICENSE-APACHE" "$clone/nsh.LICENSE"
git -C "$clone" add -A
git -C "$clone" commit --quiet --allow-empty -m "$(git rev-parse --short "$at")"
git -C "$clone" push --quiet --force origin film

sleep 8
run=$(gh run list --repo "$repository" --branch film --limit 1 --json databaseId --jq '.[0].databaseId')
echo "在录：https://github.com/$repository/actions/runs/$run"
outcome=
until [[ $outcome == completed* ]]; do
    sleep 15
    outcome=$(gh run view "$run" --repo "$repository" --json status,conclusion --jq '.status + " " + .conclusion' || true)
done
out=app/.nsh/out/film/$(git rev-parse --short "$at")
rm -rf "$out" && mkdir -p "$out"
gh run download "$run" --repo "$repository" --name film --dir "$out"
echo "$outcome：$out"
[[ $outcome == "completed success" ]]

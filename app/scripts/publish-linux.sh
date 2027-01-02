#!/usr/bin/env bash
# 把打好的安装包签名，放到服务端，连着的客户端就会提示更新。服务端不用重启，约定见 src/host/app/releases.ts。
#
# 用法：app/scripts/publish-linux.sh [主机，缺省 km6；local 是这台电脑]
#
# 签名的密钥是 ~/.config/lilith-release/update.secret，和 nsh.json 里的公钥是一对：丢了它，已经装好的客户端就收不了
# 更新，要重新装一次。
set -euo pipefail
cd "$(dirname "$0")/.."
host=${1:-km6}
key=${XDG_CONFIG_HOME:-$HOME/.config}/lilith-release/update.secret
[[ -r $key ]] || { echo "没有签名的密钥 $key" >&2; exit 1; }
archives=(.nsh/out/Lilith-*-linux-x86_64.tar.gz)
[[ ${#archives[@]} == 1 && -f ${archives[0]} ]] ||
    { echo '先用 package-linux.sh 打好安装包' >&2; exit 1; }
archive=${archives[0]}
version=${archive##*/Lilith-}
version=${version%-linux-x86_64.tar.gz}

ready=$(mktemp -d)
cp "$archive" "$ready/"
# 它照 nsh.json 里的版本找安装包，那里没有末一段；旁边没有入口的文件它不认这是一个 App
app=$(mktemp -d)
trap 'rm -rf -- "$ready" "$app"' EXIT
node -p 'JSON.stringify({ ...require("./nsh.json"), version: process.argv[1] })' "$version" > "$app/nsh.json"
touch "$app/App.tsx"
scripts/nsh.sh update-manifest "$ready/${archive##*/}" --entry "$app" --key "$key" --out "$ready"

on() { if [[ $host == local ]]; then bash -s -- "$@"; else ssh "$host" bash -s -- "$@"; fi; }
releases=.local/share/bot/app-releases
# shellcheck disable=SC2016 # 在那边展开
on "$releases/$version" <<< 'cd && mkdir -p -m 700 "$1"'
if [[ $host == local ]]; then to=$HOME/$releases/$version/; else to=$host:$releases/$version/; fi
rsync -a --chmod=F600 "$ready/" "$to"
# 整份放好了才换过去；正在下载上一版的还要用，留着它
on "$releases" "$version" <<'REMOTE'
set -euo pipefail
cd && cd "$1"
sync -f "$2"
previous=$(readlink current || true)
ln -sfnT "$2" next
mv -T next current
for old in */; do
    case ${old%/} in "$2" | "$previous" | current) ;; *) rm -rf -- "${old%/}" ;; esac
done
REMOTE
echo "已放到 $host：$version"

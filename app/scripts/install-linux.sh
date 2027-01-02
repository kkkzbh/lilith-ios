#!/usr/bin/env bash
# 把客户端装进自己的家目录 ~/.local/lib/cn.kkkzbh.lilith，不用管理员权限。装在这里它才能更新自己：以后在设置的“通用”里更新。正开着的
# Lilith 先好好退出，装完重新打开：对话和没发出去的字都在。
#
# 用法：app/scripts/install-linux.sh [安装包，缺省是刚打好的那个]
set -euo pipefail
cd "$(dirname "$0")/.."
id=cn.kkkzbh.lilith
built=(.nsh/out/Lilith-*-linux-x86_64.tar.gz)
archive=$(realpath -e "${1:-${built[0]}}")
data=${XDG_DATA_HOME:-$HOME/.local/share}
home=$HOME/.local/lib/$id

mkdir -p "$HOME/.local/lib" "$data/applications" "$data/icons/hicolor/512x512/apps"
fresh=$(mktemp -d "$HOME/.local/lib/.$id-XXXXXX")
trap 'rm -rf -- "$fresh"' EXIT
tar -xzf "$archive" -C "$fresh"
program=("$fresh"/*/Lilith)
[[ -x ${program[0]} ]] || { echo "$archive 里没有 Lilith" >&2; exit 1; }

# 正开着的，别的地方另外运行的几份不算；换过文件的程序，路径后面会多一截
running=()
for pid in $(pgrep -x Lilith || true); do
    exe=$(readlink "/proc/$pid/exe" || true)
    [[ ${exe% (deleted)} == "$home/Lilith" ]] && running+=("$pid")
done
if ((${#running[@]})); then
    kill "${running[@]}"
    timeout 15 tail --pid="${running[0]}" -f /dev/null || { echo 'Lilith 没有退出，没有装' >&2; exit 1; }
fi

[[ ! -e $home ]] || mv "$home" "$fresh/old"
mv "$(dirname "${program[0]}")" "$home"

# 屏幕录制的权限照启动项里写的程序给，要写完整的路径
sed "s|^Exec=.*|Exec=$home/Lilith %u|" "$home/$id.desktop" > "$data/applications/$id.desktop"
cp "$home/$id.png" "$data/icons/hicolor/512x512/apps/$id.png"
update-desktop-database "$data/applications" 2> /dev/null || true
echo "装好了：$home"
if ((${#running[@]})); then
    systemd-run --user --quiet --collect --slice=app.slice --property=ExitType=cgroup "$home/Lilith"
    echo '重新打开了'
fi

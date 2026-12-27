# /// script
# requires-python = ">=3.12"
# dependencies = ["Pillow"]
# ///
"""
给编好取回来的 iPhone App 放进只留在这台电脑上的东西：莉莉丝的素材、灵动岛上的样子和图标，先跑过 `pnpm app:skin` 才有。

用法：uv run --script dress.py <Lilith.app> [ws://电脑的地址:8790/ws]；给了地址的是调试用的外壳，界面和素材都从那里来。
外壳和正式的是同一个编号，装上就互相替换：免费账号能装的 App 只有几个，配对和数据也接着用。
"""

import json
import plistlib
import shutil
import sys
from pathlib import Path

from PIL import Image

APP = Path(__file__).resolve().parent.parent
SKIN = APP / "ext/lilith-native/assets/skin"
ICON = APP / ".nsh/icon-full.png"
PEEK = APP / ".nsh/peek.json"
# 灵动岛上的几个样子，取探头的哪个动作的第几步
POSES = {"thinking": ("thinking", 0), "working": ("working", 3), "done": ("bye", 0)}
# 主屏、搜索、设置、通知里的图标：边长（点）和倍数。
ICONS = [(60, 3), (60, 2), (40, 3), (40, 2), (29, 3), (29, 2), (20, 3), (20, 2)]


def main() -> None:
    app = Path(sys.argv[1])
    server = sys.argv[2] if len(sys.argv) > 2 else None
    path = app / "Info.plist"
    info = plistlib.loads(path.read_bytes())
    if server:
        info["NSHDevServer"] = server
        info["CFBundleDisplayName"] = "Lilith 调试"
    elif SKIN.is_dir():
        shutil.copytree(SKIN, app / "nsh/assets/@lilith-native/skin", dirs_exist_ok=True)
    if (island := app / "PlugIns/Island.appex").is_dir() and PEEK.exists():
        poses(island)
    if ICON.exists():
        full = Image.open(ICON).convert("RGB")
        for side, scale in ICONS:
            small = full.resize((side * scale, side * scale), Image.Resampling.LANCZOS)
            small.save(app / f"AppIcon{side}x{side}@{scale}x.png", optimize=True)
        names = list(dict.fromkeys(f"AppIcon{side}x{side}" for side, _ in ICONS))
        info["CFBundleIcons"] = {"CFBundlePrimaryIcon": {"CFBundleIconFiles": names}}
    path.write_bytes(plistlib.dumps(info))


def poses(island: Path) -> None:
    """探头的她各个动作里挑一格，灵动岛上不能连着动。"""
    peek = json.loads(PEEK.read_text())
    sheet = Image.open(SKIN / peek["sheet"]).convert("RGBA")
    width = sheet.width // peek["columns"]
    height = round(width * peek["size"][1] / peek["size"][0])
    for name, (act, step) in POSES.items():
        cell = peek["acts"][act]["play"][step]
        x, y = cell % peek["columns"] * width, cell // peek["columns"] * height
        sheet.crop((x, y, x + width, y + height)).save(island / f"{name}.png", optimize=True)


if __name__ == "__main__":
    main()

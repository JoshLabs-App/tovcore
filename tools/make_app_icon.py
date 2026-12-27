"""生成 App 图标与安卓自适应前景图（D-75）：从网页横排 Logo 原图抠出「十字架 + TOV」（去掉 CORE）。
不自己画字——图形完全来自 docs/brand/logo-horizontal-original.png。
用法：uv run --with scipy --with pillow --with numpy python tools/make_app_icon.py [输出目录]
不带参数时同步写进 V2 iOS / 安卓（含 adaptive-icon 前景） / 网页所有图标位置。"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs/brand/logo-horizontal-original.png"
S = 1024
FILL = 0.80  # 方形白底图标中 TOV 占宽度
FG_FILL = 0.54  # Android 108dp adaptive-icon 中占宽（落在 66dp 安全圆内不裁边）


def tov_mark():
    im = np.array(Image.open(SRC).convert("RGBA"))
    lab, _ = ndimage.label(im[..., 3] > 8)
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, lab.max() + 1))
    big = [i + 1 for i, s in enumerate(sizes) if s > 5000]
    objs = ndimage.find_objects(lab)
    keep = min(big, key=lambda i: objs[i - 1][1].start)
    out = im.copy()
    out[lab != keep, 3] = 0
    mark = Image.fromarray(out)
    return mark.crop(mark.getbbox())


def render_square(mark: Image.Image) -> Image.Image:
    w = int(S * FILL)
    h = round(mark.height * w / mark.width)
    resized = mark.resize((w, h), Image.LANCZOS)
    icon = Image.new("RGBA", (S, S), (255, 255, 255, 255))
    icon.alpha_composite(resized, ((S - w) // 2, (S - h) // 2))
    return icon.convert("RGB")


def main():
    mark = tov_mark()
    icon = render_square(mark)
    if len(sys.argv) > 1:
        icon.save(Path(sys.argv[1]) / "icon-1024.png")
        return
    icon.save(ROOT / "v2/shells/apple/ios/Resources/Assets.xcassets/AppIcon.appiconset/icon-1024.png")
    res = ROOT / "v2/shells/android/app/src/main/res"
    for d, px in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        (res / f"mipmap-{d}").mkdir(parents=True, exist_ok=True)
        icon.resize((px, px), Image.LANCZOS).save(res / f"mipmap-{d}/ic_launcher.png")
    for d, px in {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}.items():
        canvas = Image.new("RGBA", (px, px), (0, 0, 0, 0))
        w = round(px * FG_FILL)
        h = round(mark.height * w / mark.width)
        canvas.alpha_composite(mark.resize((w, h), Image.LANCZOS), ((px - w) // 2, (px - h) // 2))
        canvas.save(res / f"mipmap-{d}/ic_launcher_foreground.png")
    pub = ROOT / "web/public"
    for name, px in {"icon-512.png": 512, "icon-192.png": 192, "apple-touch-icon.png": 180, "favicon-64.png": 64}.items():
        icon.resize((px, px), Image.LANCZOS).save(pub / name)
    icon.save(ROOT / "docs/brand/logo-app-tov.png")


if __name__ == "__main__":
    main()

"""从翎的品牌图标生成 Android 启动图标与启动画面。

仅维护 Android 资源时需要 Pillow：python scripts/android-icons.py
运行产物位于 android/app/src/main/res/，Web 端品牌图标 build/icon.png 不在此处修改。
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "android" / "app" / "src" / "main" / "res"
SOURCE = Image.open(ROOT / "build" / "icon.png").convert("RGBA")
BRAND_BG = (18, 55, 46, 255)  # 与引导页/应用主色的深墨绿一致


def resized(size: int) -> Image.Image:
    return SOURCE.resize((size, size), Image.Resampling.LANCZOS)


for density, scale in {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}.items():
    folder = RES / f"mipmap-{density}"
    size = round(48 * scale)
    # 旧式方形图标直接使用品牌图标（源图自带透明圆角与内侧描边）。
    resized(size).save(folder / "ic_launcher.png")
    # 圆形图标在透明画布内放深墨绿色圆底与居中品牌徽记。
    round_icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(round_icon)
    draw.ellipse((0, 0, size - 1, size - 1), fill=BRAND_BG)
    inner = round(size * 0.84)
    patch = resized(inner)
    round_icon.alpha_composite(patch, ((size - inner) // 2, (size - inner) // 2))
    round_icon.save(folder / "ic_launcher_round.png")
    # Android 8+ 自适应图标前景：108dp 画布，品牌徽记居中 72dp 安全区。
    adaptive = Image.new("RGBA", (round(108 * scale), round(108 * scale)), (0, 0, 0, 0))
    inner = round(72 * scale)
    patch = resized(inner)
    adaptive.alpha_composite(patch, ((adaptive.width - inner) // 2, (adaptive.height - inner) // 2))
    adaptive.save(folder / "ic_launcher_foreground.png")

for density, scale in {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}.items():
    for orientation, sizes in {"port": {"mdpi": (320, 480), "hdpi": (480, 800), "xhdpi": (720, 1280), "xxhdpi": (960, 1600), "xxxhdpi": (1280, 1920)}, "land": {"mdpi": (480, 320), "hdpi": (800, 480), "xhdpi": (1280, 720), "xxhdpi": (1600, 960), "xxxhdpi": (1920, 1280)}}.items():
        width, height = sizes[density]
        splash = Image.new("RGBA", (width, height), BRAND_BG)
        icon_size = round(112 * scale)
        splash.alpha_composite(resized(icon_size), ((width - icon_size) // 2, (height - icon_size) // 2))
        splash.convert("RGB").save(RES / f"drawable-{orientation}-{density}" / "splash.png")
    if density == "mdpi":
        width, height = 480, 320
        splash = Image.new("RGBA", (width, height), BRAND_BG)
        splash.alpha_composite(resized(112), ((width - 112) // 2, (height - 112) // 2))
        splash.convert("RGB").save(RES / "drawable" / "splash.png")

print("Android icons and splash screens regenerated from build/icon.png")

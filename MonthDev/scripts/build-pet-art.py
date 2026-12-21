"""生成社区二创鲸鱼娘表情图（去白底 → 透明 → 等比缩放）。

素材来自 Small-tailqwq/dsh-deep-whale 的 maid-atelier 皮肤（表情原图），
形象署名链见 public/pet/NOTICE.md。抠图算法沿用上游 scripts/build-maid-icons.py。

用法：
    python MonthDev/scripts/build-pet-art.py
产物：
    MonthDev/public/pet/whale-girl-{delighted,determined,sleepy}.webp
"""

from collections import deque
from pathlib import Path
import tempfile
from urllib.request import Request, urlopen

import numpy as np
from PIL import Image, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "pet"
# 原图缓存放到系统临时目录，不污染仓库
CACHE = Path(tempfile.gettempdir()) / "monthdev-pet-art"

UPSTREAM = "https://raw.githubusercontent.com/Small-tailqwq/dsh-deep-whale/HEAD"
NAMES = ("delighted", "determined", "sleepy")
TARGET = 512

# 与上游一致：除四角外，还要额外补几个被衣服包住的浅色空洞种子（按相对坐标）
HOLES = {
    "sleepy": [(0.815, 0.596), (0.167, 0.606)],
    "delighted": [(0.079, 0.802), (0.910, 0.734)],
    "determined": [],
}


def download(name: str) -> Path:
    """下载表情原图，缓存到系统临时目录。"""
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"{name}.png"
    if not path.exists():
        url = f"{UPSTREAM}/maid-atelier/assets/icons/source/{name}.png"
        request = Request(url, headers={"User-Agent": "monthdev-pet-art"})
        path.write_bytes(urlopen(request, timeout=120).read())
    return path


def cutout(source: Image.Image, name: str) -> Image.Image:
    """从白色背景里把角色抠出来，并对边缘做一像素过渡去白边。"""
    rgb = np.asarray(source.convert("RGB")).copy()
    height, width = rgb.shape[:2]
    pale = (rgb.min(axis=2) >= 235) & (np.ptp(rgb, axis=2) <= 25)
    seeds = [(0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1)]
    seeds += [(int(x * width), int(y * height)) for x, y in HOLES[name]]
    background = np.zeros((height, width), dtype=bool)
    queue = deque()
    for x, y in seeds:
        if pale[y, x]:
            background[y, x] = True
            queue.append((x, y))
    while queue:
        x, y = queue.popleft()
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < width and 0 <= ny < height and pale[ny, nx] and not background[ny, nx]:
                background[ny, nx] = True
                queue.append((nx, ny))
    bg = Image.fromarray(background.astype("uint8") * 255)
    edge = np.asarray(bg.filter(ImageFilter.MaxFilter(3))) > 0
    alpha = np.full((height, width), 255, dtype="uint8")
    alpha[background] = 0
    transition = edge & ~background
    opacity = np.clip((255 - rgb.min(axis=2).astype(float)) / 64, 0, 1)
    alpha[transition] = np.rint(opacity[transition] * 255).astype("uint8")
    a = alpha.astype(float) / 255
    partial = (alpha > 0) & (alpha < 255)
    safe = a[partial, None]
    rgb[partial] = np.clip((rgb[partial].astype(float) - 255 * (1 - safe)) / safe, 0, 255)
    return Image.fromarray(np.dstack((rgb, alpha)))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name in NAMES:
        with Image.open(download(name)) as source:
            extracted = cutout(source, name)
        content = ImageOps.contain(
            extracted.crop(extracted.getbbox()), (TARGET, TARGET), Image.Resampling.LANCZOS
        )
        # 统一成正方形画布，各表情按底边居中对齐，切换时人物不位移
        canvas = Image.new("RGBA", (TARGET, TARGET))
        canvas.alpha_composite(
            content, ((TARGET - content.width) // 2, TARGET - content.height)
        )
        path = OUT / f"whale-girl-{name}.webp"
        canvas.save(path, "WEBP", quality=88, method=6)
        print(f"{path.relative_to(ROOT)}  {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()

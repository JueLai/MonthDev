"""把桌宠用的 AI 生成图处理成透明底 PNG。

输入：MonthDev/public/pet/source/*.png（白底、无 alpha 的原图）
输出：MonthDev/public/pet/*.png（透明底、裁掉空白、最长边 512，文件名转 ASCII）

处理步骤：
1. 抹掉右下角的水印（与主体不相连的小连通块）；
2. 从四边泛洪抠掉浅色背景（纯白 + 角色脚下的浅灰地面阴影），边缘做一像素过渡；
3. 按内容外接框裁剪，等比缩放到最长边 512。

用法：
    python MonthDev/scripts/process-pet-frames.py
"""

from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "pet"
SOURCE = OUT / "source"
MAX_SIDE = 512
# 背景判定：三个通道都够亮且彼此接近。
# 阀值不能卡得太严：角色脚下的浅灰地面阴影（亮度约 200、几乎无色差）
# 也得算背景，否则沿边泛洪会在阴影处停住，底部留一圈白。
PALE_MIN = 190
PALE_RANGE = 32
# 输出文件名：源图中文名 → 前端引用用的 ASCII 名
OUTPUT_NAMES = {
    "发呆": "daze",
    "工作": "work",
    "爬行1": "crawl-1",
    "爬行2": "crawl-2",
}


def components(mask: np.ndarray):
    """返回四连通块列表：(像素数, minx, miny, maxx, maxy)。"""
    height, width = mask.shape
    seen = np.zeros_like(mask, bool)
    result = []
    for y in range(height):
        row = mask[y]
        for x in range(width):
            if not row[x] or seen[y, x]:
                continue
            queue = deque([(y, x)])
            seen[y, x] = True
            n = 0
            minx = maxx = x
            miny = maxy = y
            while queue:
                cy, cx = queue.popleft()
                n += 1
                minx = min(minx, cx)
                maxx = max(maxx, cx)
                miny = min(miny, cy)
                maxy = max(maxy, cy)
                for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                    if 0 <= ny < height and 0 <= nx < width and mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        queue.append((ny, nx))
            result.append((n, minx, miny, maxx, maxy))
    return result


def erase_watermark(rgb: np.ndarray) -> np.ndarray:
    """抹掉右下角水印：落在右下角、且与主体不相连的连通块整块擦掉。

    判据：只看右下角区域；凡是没碰到该区域上边缘的连通块都属于水印（主体即使
    伸进这块区域，也一定会从上方连进来，因此会碰到上边缘而保留）。
    """
    height, width = rgb.shape[:2]
    # 非白像素，用作连通块判定（阈值放宽一点，避免水印笔画断开）
    ink = (255 - rgb.min(axis=2)) > 25
    x0, y0 = int(width * 0.7), int(height * 0.88)
    region = ink[y0:, x0:]
    cleaned = rgb.copy()
    removed = 0
    for size, minx, miny, maxx, maxy in components(region):
        if miny <= 1:
            # 碰到区域上边缘：视为与主体相连
            continue
        if maxx - minx > width * 0.2:
            # 横向跨度异常大的块不属于水印文字，保守跳过
            continue
        for y in range(miny + y0, maxy + y0 + 1):
            for x in range(minx + x0, maxx + x0 + 1):
                if ink[y, x]:
                    cleaned[y, x] = (255, 255, 255)
                    removed += 1
    if removed:
        print(f"    removed watermark pixels: {removed}")
    return cleaned


def drop_specks(image: Image.Image) -> Image.Image:
    """去掉与主体不相连的零星残留（水印残边、噪点）。"""
    alpha = np.asarray(image)[..., 3] > 0
    comps = components(alpha)
    if not comps:
        return image
    largest = max(comps)[0]
    keep = np.zeros_like(alpha)
    for size, minx, miny, maxx, maxy in comps:
        if size < largest * 0.005:
            continue
        keep[miny : maxy + 1, minx : maxx + 1] |= alpha[miny : maxy + 1, minx : maxx + 1]
    data = np.asarray(image).copy()
    data[~keep] = 0
    return Image.fromarray(data)


def cutout(rgb: np.ndarray) -> Image.Image:
    """从四边泛洪抠掉白底，返回透明底 RGBA 图（未裁剪）。"""
    height, width = rgb.shape[:2]
    pale = (rgb.min(axis=2) >= PALE_MIN) & (np.ptp(rgb, axis=2) <= PALE_RANGE)
    background = np.zeros((height, width), bool)
    queue = deque()
    for x, y in [(0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1)]:
        if pale[y, x]:
            background[y, x] = True
            queue.append((x, y))
    # 四条边上的所有点都作为种子，避免主体贴边时漏抠
    for x in range(width):
        for y in (0, height - 1):
            if pale[y, x] and not background[y, x]:
                background[y, x] = True
                queue.append((x, y))
    for y in range(height):
        for x in (0, width - 1):
            if pale[y, x] and not background[y, x]:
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
    # 紧贴背景的一圈做半透明过渡，避免白边
    transition = edge & ~background
    opacity = np.clip((255 - rgb.min(axis=2).astype(float)) / 64, 0, 1)
    alpha[transition] = np.rint(opacity[transition] * 255).astype("uint8")
    out = rgb.astype(float)
    a = alpha.astype(float) / 255
    partial = (alpha > 0) & (alpha < 255)
    safe = a[partial, None]
    out[partial] = np.clip((out[partial] - 255 * (1 - safe)) / safe, 0, 255)
    return Image.fromarray(np.dstack((out.astype("uint8"), alpha)))


def main() -> None:
    if not SOURCE.exists():
        print(f"no source dir: {SOURCE}")
        return
    for path in sorted(SOURCE.glob("*.png")):
        print(f"[{path.name}]")
        rgb = np.asarray(Image.open(path).convert("RGB")).copy()
        rgb = erase_watermark(rgb)
        image = cutout(rgb)
        image = drop_specks(image)
        bbox = image.getchannel("A").getbbox()
        if not bbox:
            print("    empty, skipped")
            continue
        cropped = image.crop(bbox)
        scale = MAX_SIDE / max(cropped.size)
        if scale < 1:
            cropped = cropped.resize(
                (max(1, round(cropped.width * scale)), max(1, round(cropped.height * scale))),
                Image.Resampling.LANCZOS,
            )
        target = OUT / f"{OUTPUT_NAMES.get(path.stem, path.stem)}.png"
        cropped.save(target, optimize=True)
        print(
            f"    bbox={bbox} -> {target.name} {cropped.size[0]}x{cropped.size[1]}"
            f"  {target.stat().st_size // 1024} KB"
        )


if __name__ == "__main__":
    main()

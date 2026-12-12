# -*- coding: utf-8 -*-
"""HD-2D 像素精灵清洗管线（纯 Pillow + NumPy，无网络、无磁盘 IO）。

职责：
1. Data URI 图像解析与 OOM 防护（长度 / 解码字节 / 像素总数三重校验）；
2. 真像素清洗：紧裁 -> Alpha 去溢色 -> 边缘收缩 -> 逻辑高度等比缩放 ->
   二值 Alpha -> 无抖动限量量化（透明像素不参与聚类）-> NEAREST 整数倍放大；
3. 三视图水平 Alpha 投影切分（谷底法 + 等三等分兜底）、脚底基线对齐、
   3x1 / 4x1 Sprite Sheet 拼装与主调色板提取。

该模块不导入 FastAPI / requests，便于离线单测；所有输入错误统一抛
`Hd2dImageError`，由接口层映射为 400。
"""

from __future__ import annotations

import base64
import io
import re
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

# ------------------------------------------------------------------ 输入护栏
# 前端以 Data URI 传入，字符级上限先挡掉超大请求；解码后字节与像素再做二次校验。
MAX_DATA_URL_CHARS = 15_000_000
MAX_DECODED_BYTES = 10_000_000
MAX_PIXELS = 16_000_000

_DATA_URL_RE = re.compile(
    r"^data:image/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$",
    re.IGNORECASE,
)

ALLOWED_LOGICAL_HEIGHT = (48, 160)
ALLOWED_ALPHA_THRESHOLD = (1, 254)
ALLOWED_PALETTE_COLORS = (8, 64)
ALLOWED_UPSCALE_FACTOR = (1, 8)
ALLOWED_ERODE_PX = (0, 2)

# 极低 Alpha 像素（脚底灰白半透明晕 / 生成图边缘羽化）在扩散回填前直接剥离：
# 只允许高置信度前景参与扩散与回填晋升，避免低 Alpha 阴影像素被硬化成实心脚底。
# 红线：只按 Alpha 通道判定，绝不按颜色（白 / 浅灰）裁切。
HD2D_FAINT_ALPHA_MAX = 64


class Hd2dImageError(ValueError):
    """图像非法 / 全透明 / 解码失败等可预期错误（接口层映射为 400）。"""


# ------------------------------------------------------------------ 基础工具


def _validate_ranges(
    logical_height: int,
    alpha_threshold: int,
    palette_colors: int,
    upscale_factor: int,
    erode_px: int,
) -> None:
    checks = (
        (logical_height, ALLOWED_LOGICAL_HEIGHT, "logical_height"),
        (alpha_threshold, ALLOWED_ALPHA_THRESHOLD, "alpha_threshold"),
        (palette_colors, ALLOWED_PALETTE_COLORS, "palette_colors"),
        (upscale_factor, ALLOWED_UPSCALE_FACTOR, "upscale_factor"),
        (erode_px, ALLOWED_ERODE_PX, "erode_px"),
    )
    for value, (low, high), name in checks:
        if not isinstance(value, int) or value < low or value > high:
            raise Hd2dImageError(f"{name} 必须在 {low}..{high} 之间")


def load_rgba_image(image_data_url: str) -> Image.Image:
    """解析 Data URI 并返回 RGBA 图像；任何非法输入抛 Hd2dImageError。"""
    if not isinstance(image_data_url, str) or not image_data_url.strip():
        raise Hd2dImageError("缺少 image_data_url")
    cleaned = re.sub(r"\s+", "", image_data_url.strip())
    if len(cleaned) > MAX_DATA_URL_CHARS:
        raise Hd2dImageError("图片数据过大（超过 15MB 字符上限），请压缩后重试")
    if not _DATA_URL_RE.match(cleaned):
        raise Hd2dImageError("图片必须是 png / jpeg / webp / gif 的 base64 Data URI")
    b64_part = cleaned.split(",", 1)[1]
    try:
        raw = base64.b64decode(b64_part, validate=True)
    except Exception as exc:  # noqa: BLE001 - 统一转换为业务错误
        raise Hd2dImageError("图片 base64 解码失败，文件可能已损坏") from exc
    if not raw:
        raise Hd2dImageError("图片内容为空")
    if len(raw) > MAX_DECODED_BYTES:
        raise Hd2dImageError("图片解码后过大（超过 10MB 上限），请压缩后重试")
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            width, height = probe.size
            if width <= 0 or height <= 0:
                raise Hd2dImageError("图片尺寸非法")
            if width * height > MAX_PIXELS:
                raise Hd2dImageError("图片像素总数过大，请缩小尺寸后重试")
            probe.load()
            return probe.convert("RGBA")
    except Hd2dImageError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise Hd2dImageError("无法识别图片内容，文件可能已损坏") from exc


def image_to_data_url(image: Image.Image) -> str:
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _alpha_array(image: Image.Image) -> np.ndarray:
    return np.array(image.getchannel("A"), dtype=np.uint8)


def _content_bbox(image: Image.Image) -> Optional[Tuple[int, int, int, int]]:
    """按 Alpha 通道计算内容包围盒；全透明返回 None。"""
    mask = _alpha_array(image) > 0
    if not mask.any():
        return None
    rows = np.flatnonzero(mask.any(axis=1))
    cols = np.flatnonzero(mask.any(axis=0))
    return int(cols[0]), int(rows[0]), int(cols[-1]) + 1, int(rows[-1]) + 1


def _crop_to_content(image: Image.Image) -> Image.Image:
    bbox = _content_bbox(image)
    if bbox is None:
        raise Hd2dImageError("图片为全透明，未检测到可清洗的像素内容")
    return image.crop(bbox)


def _erode_mask(mask: np.ndarray, iterations: int) -> np.ndarray:
    for _ in range(max(0, iterations)):
        if not mask.any():
            break
        eroded = mask.copy()
        eroded[1:, :] &= mask[:-1, :]
        eroded[:-1, :] &= mask[1:, :]
        eroded[:, 1:] &= mask[:, :-1]
        eroded[:, :-1] &= mask[:, 1:]
        mask = eroded
    return mask


def _decontaminate_alpha(
    image: Image.Image, alpha_threshold: int, erode_px: int
) -> Image.Image:
    """低 Alpha 半透明像素用邻域非透明 RGB 多轮扩散回填，再轻度收缩边缘。

    目标：消除抠图 / 生成图常见的白边、灰边；保留完整轮廓与色块。

    脚影防硬化（红线：只按 Alpha 通道判定，绝不按颜色裁切）：
    扩散前先把极低 Alpha 像素（< HD2D_FAINT_ALPHA_MAX）的 RGB 置零并排除出扩散参与集，
    只允许高置信度前景参与扩散与回填晋升。这样半透明灰白脚晕既不会作为种子保留灰白 RGB，
    也不会被扩散回填后并入 known_mask 硬化成实心脚底；紧邻的 alpha=255 像素则完整保留。
    """
    rgb = np.array(image.convert("RGB"), dtype=np.float32)
    alpha = _alpha_array(image)
    visible = alpha > 0
    if not visible.any():
        raise Hd2dImageError("图片为全透明，未检测到可清洗的像素内容")

    faint = visible & (alpha < HD2D_FAINT_ALPHA_MAX)
    # 极低 Alpha 像素只作排除标记：不参与扩散种子 / 回填，也不会进入 known_mask
    participate = visible & ~faint

    known = participate & (alpha >= alpha_threshold)
    if not known.any() and participate.any():
        # 极端输入：所有参与像素都低于阈值时，以参与像素中最大 Alpha 像素作为种子
        peak = int(alpha[participate].max())
        known = participate & (alpha == peak)

    filled = rgb.copy()
    known_mask = known
    height, width = alpha.shape
    for _ in range(8):
        unknown = participate & ~known_mask
        if not unknown.any():
            break
        acc = np.zeros_like(filled)
        count = np.zeros(alpha.shape, dtype=np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dy == 0 and dx == 0:
                    continue
                ys = slice(max(0, dy), height + min(0, dy))
                yt = slice(max(0, -dy), height + min(0, -dy))
                xs = slice(max(0, dx), width + min(0, dx))
                xt = slice(max(0, -dx), width + min(0, -dx))
                neighbour = known_mask[ys, xs]
                acc[yt, xt] += filled[ys, xs] * neighbour[..., None]
                count[yt, xt] += neighbour
        updatable = unknown & (count > 0)
        if not updatable.any():
            break
        filled[updatable] = acc[updatable] / count[updatable][:, None]
        known_mask = known_mask | updatable

    solid = _erode_mask(known_mask, erode_px)
    out = np.zeros((height, width, 4), dtype=np.uint8)
    out[solid, :3] = np.clip(filled[solid], 0, 255).astype(np.uint8)
    out[solid, 3] = 255
    return Image.fromarray(out, "RGBA")


def _resize_to_logical(image: Image.Image, logical_height: int) -> Image.Image:
    width, height = image.size
    if height == logical_height:
        return image
    scale = logical_height / float(height)
    target_width = max(1, int(round(width * scale)))
    # 下采样用 BOX（不做振铃、不引入新颜色），上采样用 NEAREST 保持像素块边界
    resample = Image.Resampling.BOX if scale < 1 else Image.Resampling.NEAREST
    return image.resize((target_width, logical_height), resample)


def _binarize_alpha(image: Image.Image, alpha_threshold: int) -> Image.Image:
    arr = np.array(image.convert("RGBA"), dtype=np.uint8)
    solid = arr[..., 3] >= alpha_threshold
    out = np.zeros_like(arr)
    out[solid, :3] = arr[solid, :3]
    out[solid, 3] = 255
    return Image.fromarray(out, "RGBA")


def _quantize_limited(image: Image.Image, palette_colors: int) -> Image.Image:
    """仅对非透明像素做无抖动中位切分量化，透明像素不参与聚类。"""
    arr = np.array(image.convert("RGBA"), dtype=np.uint8)
    solid = arr[..., 3] > 0
    if not solid.any():
        raise Hd2dImageError("清洗后无可见像素，无法量化")
    colors = arr[solid][:, :3]
    strip = Image.fromarray(colors.reshape(1, -1, 3), "RGB")
    quantized = strip.quantize(
        colors=min(int(palette_colors), 256),
        method=Image.Quantize.MEDIANCUT,
        dither=Image.Dither.NONE,
    )
    palette = np.array(quantized.getpalette() or [], dtype=np.uint8).reshape(-1, 3)
    indices = np.array(quantized, dtype=np.uint8).reshape(-1)
    mapped = palette[indices]

    out = np.zeros_like(arr)
    out[solid, :3] = mapped
    out[solid, 3] = 255
    return Image.fromarray(out, "RGBA")


def _palette_hex(image: Image.Image, limit: int = 8) -> List[str]:
    arr = np.array(image.convert("RGBA"), dtype=np.uint8)
    solid = arr[..., 3] > 0
    if not solid.any():
        return []
    colors = arr[solid][:, :3]
    uniques, counts = np.unique(colors, axis=0, return_counts=True)
    order = np.argsort(-counts, kind="stable")
    result: List[str] = []
    for idx in order[:limit]:
        r, g, b = (int(v) for v in uniques[idx])
        result.append(f"#{r:02X}{g:02X}{b:02X}")
    return result


def _find_runs(flags: np.ndarray) -> List[Tuple[int, int]]:
    runs: List[Tuple[int, int]] = []
    start: Optional[int] = None
    for idx, value in enumerate(flags):
        if value and start is None:
            start = idx
        elif not value and start is not None:
            runs.append((start, idx))
            start = None
    if start is not None:
        runs.append((start, len(flags)))
    return runs


def _slice_by_cuts(
    image: Image.Image, boundaries: List[Tuple[int, int]]
) -> List[Image.Image]:
    return [image.crop((start, 0, end, image.height)) for start, end in boundaries]


def _split_turnaround(image: Image.Image) -> Tuple[List[Image.Image], str]:
    """按水平 Alpha 投影切 3 块：左->右 = front / side / back。

    优先使用连通列区间（天然 3 段），其次在左右两段中央搜索谷底列；
    谷底法仍无法得到 3 个非空块时，退化为等三等分并标注 fallback。
    任何情况下都不抛异常 / 不返回 500。
    """
    alpha = _alpha_array(image) > 0
    width = image.width
    column_counts = alpha.sum(axis=0)
    runs = _find_runs(column_counts > 0)

    if len(runs) == 3:
        boundaries = [
            (max(0, start - 1), min(width, end + 1)) for start, end in runs
        ]
        return _slice_by_cuts(image, boundaries), "auto"

    best: Optional[Tuple[int, int, int]] = None
    low1, high1 = int(width * 0.15), int(width * 0.45)
    low2, high2 = int(width * 0.55), int(width * 0.85)
    for cut1 in range(max(1, low1), min(width - 2, high1) + 1):
        for cut2 in range(max(cut1 + 1, low2), min(width - 1, high2) + 1):
            score = int(column_counts[cut1]) + int(column_counts[cut2])
            if best is None or score < best[0]:
                best = (score, cut1, cut2)

    if best is not None:
        _, cut1, cut2 = best
        boundaries = [(0, cut1), (cut1, cut2), (cut2, width)]
        segments = _slice_by_cuts(image, boundaries)
        if (
            int(column_counts[cut1]) == 0
            and int(column_counts[cut2]) == 0
            and all(segment.getbbox() is not None for segment in segments)
        ):
            return segments, "auto"

    third = max(1, width // 3)
    boundaries = [(0, third), (third, third * 2), (third * 2, width)]
    return _slice_by_cuts(image, boundaries), "fallback"


def _place_on_cell(
    frame: Image.Image, cell_width: int, cell_height: int, pad: int
) -> Image.Image:
    """水平居中、脚底共用同一基线（cell_height - pad 处）。"""
    canvas = Image.new("RGBA", (cell_width, cell_height), (0, 0, 0, 0))
    x = (cell_width - frame.width) // 2
    y = cell_height - pad - frame.height
    canvas.paste(frame, (x, max(0, y)))
    return canvas


def _crop_alpha(image: Image.Image) -> Image.Image:
    bbox = _content_bbox(image)
    if bbox is None:
        return Image.new("RGBA", (2, 2), (0, 0, 0, 0))
    return image.crop(bbox)


def _concat_cells(cells: List[Image.Image]) -> Image.Image:
    cell_width, cell_height = cells[0].size
    sheet = Image.new("RGBA", (cell_width * len(cells), cell_height), (0, 0, 0, 0))
    for index, cell in enumerate(cells):
        sheet.paste(cell, (index * cell_width, 0))
    return sheet


# ------------------------------------------------------------------ 对外入口


def clean_sprite_image(
    image_data_url: str,
    *,
    mode: str = "single",
    logical_height: int = 96,
    alpha_threshold: int = 180,
    palette_colors: int = 40,
    upscale_factor: int = 4,
    erode_px: int = 1,
) -> Dict[str, Any]:
    """清洗单小人或三视图 Sprite，返回结构化结果（Data URL 均为 PNG）。"""
    if mode not in ("single", "turnaround"):
        raise Hd2dImageError("mode 必须为 single 或 turnaround")
    _validate_ranges(
        logical_height, alpha_threshold, palette_colors, upscale_factor, erode_px
    )

    image = load_rgba_image(image_data_url)
    if _content_bbox(image) is None:
        raise Hd2dImageError("图片为全透明，未检测到可清洗的像素内容")

    if mode == "single":
        cropped = _crop_to_content(image)
        decontaminated = _decontaminate_alpha(cropped, alpha_threshold, erode_px)
        logical = _resize_to_logical(decontaminated, logical_height)
        binarized = _binarize_alpha(logical, alpha_threshold)
        quantized = _quantize_limited(binarized, palette_colors)
        final = quantized.resize(
            (quantized.width * upscale_factor, quantized.height * upscale_factor),
            Image.Resampling.NEAREST,
        )
        return {
            "status": "success",
            "mode": "single",
            "image_url": image_to_data_url(final),
            "palette_hex": _palette_hex(final),
            "logical_size": {
                "width": quantized.width,
                "height": quantized.height,
            },
            "size": {"width": final.width, "height": final.height},
            "logical_height": logical_height,
            "upscale_factor": upscale_factor,
        }

    # turnaround：紧裁外圈透明边，但保留三视图之间的水平间距
    cropped = _crop_to_content(image)
    decontaminated = _decontaminate_alpha(cropped, alpha_threshold, erode_px)
    logical = _resize_to_logical(decontaminated, logical_height)
    binarized = _binarize_alpha(logical, alpha_threshold)

    segments, split_confidence = _split_turnaround(binarized)
    frames = [_crop_alpha(segment) for segment in segments]

    inner_width = max(frame.width for frame in frames)
    inner_height = max(frame.height for frame in frames)
    pad = max(1, int(round(inner_height * 0.05)))
    cell_width = inner_width + pad * 2
    cell_height = inner_height + pad * 2
    cells = [
        _place_on_cell(frame, cell_width, cell_height, pad) for frame in frames
    ]

    # 3x1 整体量化（透明区不参与聚类），再切回单元格保证三帧同一调色板
    sheet_3x1 = _concat_cells(cells)
    quantized_sheet = _quantize_limited(sheet_3x1, palette_colors)
    palette_hex = _palette_hex(quantized_sheet)
    quantized_cells = [
        quantized_sheet.crop(
            (index * cell_width, 0, (index + 1) * cell_width, cell_height)
        )
        for index in range(3)
    ]

    final_size = (cell_width * upscale_factor, cell_height * upscale_factor)
    final_cells = [
        cell.resize(final_size, Image.Resampling.NEAREST)
        for cell in quantized_cells
    ]
    mirrored_side = final_cells[1].transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    final_cells_4 = [final_cells[0], final_cells[1], mirrored_side, final_cells[2]]

    return {
        "status": "success",
        "mode": "turnaround",
        "frames": {
            "front": image_to_data_url(final_cells[0]),
            "side": image_to_data_url(final_cells[1]),
            "back": image_to_data_url(final_cells[2]),
        },
        "sheet_3x1_url": image_to_data_url(_concat_cells(final_cells)),
        "sheet_4x1_url": image_to_data_url(_concat_cells(final_cells_4)),
        "cell_size": {
            "width": final_size[0],
            "height": final_size[1],
        },
        "palette_hex": palette_hex,
        "split_confidence": split_confidence,
        "logical_height": logical_height,
        "upscale_factor": upscale_factor,
    }

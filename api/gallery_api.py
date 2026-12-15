# -*- coding: utf-8 -*-
"""作品库只读 API：台账扫描 / 谱系聚合 / 侧车读取 / WebP 缩略图。

与 `api/storage.py` 解耦：
- 正则与媒体类型复用 storage 的 `DATE_FOLDER_RE` / `GALLERY_FILENAME_RE` / `MEDIA_MIME`，
  不再在 index 内重复定义；
- 作品库根目录 `OUTPUT_DIR` 与 index.jsonl 串行锁由宿主经 `configure()` 以 live getter
  注入（`lambda: index.OUTPUT_DIR` / `lambda: index._INDEX_LOG_LOCK`），保证 tests 中对
  `api.index.OUTPUT_DIR` 的 monkeypatch 在调用时实时生效，绝不做 import 时快照。

其余逻辑（台账解析、谱系聚合、缩略图、归档清理）与 `api/index.py` 原实现逐字等价搬移。
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import tempfile
import uuid
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional, Tuple

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

try:
    from PIL import Image, ImageOps
except ImportError:  # 缩略图可选；缺失时优雅回退原图，服务启动不受影响
    Image = None
    ImageOps = None

try:
    from . import security, storage
except ImportError:  # pragma: no cover - 兼容 `python api/index.py` 直接运行
    import security  # type: ignore
    import storage  # type: ignore

logger = logging.getLogger("aigc-m")

router = APIRouter(prefix="/api")

# 正则/媒体类型复用 storage，避免重复定义
DATE_FOLDER_RE = storage.DATE_FOLDER_RE
FILENAME_RE = storage.GALLERY_FILENAME_RE
GALLERY_MEDIA_TYPES = {**storage.MEDIA_MIME, "gif": "image/gif"}
# 作品库缩略图：长边上限 / WebP 编码参数 / 缓存目录名
THUMB_MAX_SIDE = 480
THUMB_WEBP_QUALITY = 82
THUMB_DIR_NAME = ".thumbs"

_ctx: Dict[str, Any] = {
    "output_dir": None,
    "index_lock": None,
}


def configure(**kwargs: Any) -> None:
    """由 index.py 注入宿主运行时目录与 index.jsonl 串行锁（均为 live getter）。"""
    for key in _ctx:
        if key in kwargs:
            _ctx[key] = kwargs[key]


def _output_root() -> str:
    getter: Optional[Callable[[], str]] = _ctx.get("output_dir")
    root = getter() if callable(getter) else ""
    return os.path.realpath(root)


def _index_lock() -> Any:
    getter: Optional[Callable[[], Any]] = _ctx.get("index_lock")
    return getter() if callable(getter) else None


def _gallery_guard(date_folder: str, filename: str) -> None:
    """路径守卫：日期目录 + 图片文件名正则 + 反穿越 + realpath 必须落在 OUTPUT_DIR 内。"""
    if not date_folder or not filename:
        raise HTTPException(status_code=400, detail="路径参数缺失")
    if ".." in date_folder or ".." in filename:
        raise HTTPException(status_code=400, detail="非法路径")
    if not DATE_FOLDER_RE.match(date_folder):
        raise HTTPException(status_code=400, detail="非法日期目录")
    if not FILENAME_RE.match(filename):
        # .json / .jsonl / 其它非图片后缀一律拒绝
        raise HTTPException(status_code=400, detail="仅支持图片文件名")
    root = _output_root()
    target = os.path.realpath(os.path.join(root, date_folder, filename))
    if target != root and not target.startswith(root + os.sep):
        raise HTTPException(status_code=400, detail="非法路径")


def _gallery_image_path(date_folder: str, filename: str) -> str:
    _gallery_guard(date_folder, filename)
    path = os.path.join(_output_root(), date_folder, filename)
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="图片不存在")
    return path


def _gallery_thumbs_root() -> str:
    """缩略图缓存根（output/.thumbs）的 realpath，运行时读取以兼容 monkeypatch。"""
    return os.path.realpath(os.path.join(_output_root(), THUMB_DIR_NAME))


def _gallery_thumb_path(date_folder: str, filename: str) -> str:
    """output/.thumbs/{date_folder}/{stem}.webp；realpath 必须落在 .thumbs 目录树内。"""
    if not date_folder or not filename:
        raise HTTPException(status_code=400, detail="路径参数缺失")
    if ".." in date_folder or ".." in filename:
        raise HTTPException(status_code=400, detail="非法路径")
    if not DATE_FOLDER_RE.match(date_folder) or not FILENAME_RE.match(filename):
        raise HTTPException(status_code=400, detail="非法路径")
    root = _gallery_thumbs_root()
    stem = os.path.splitext(filename)[0]
    target = os.path.realpath(os.path.join(root, date_folder, f"{stem}.webp"))
    if target != root and not target.startswith(root + os.sep):
        raise HTTPException(status_code=400, detail="非法路径")
    return target


def _gallery_ensure_thumb(orig_path: str, thumb_path: str) -> Optional[str]:
    """确保 WebP 缩略图存在且不旧于原图；返回可用缩略图路径，失败返回 None（绝不抛错）。"""
    if Image is None or ImageOps is None:
        return None
    try:
        if not orig_path or not thumb_path:
            return None
        if os.path.isfile(thumb_path) and os.path.getmtime(thumb_path) >= os.path.getmtime(
            orig_path
        ):
            return thumb_path
    except OSError as exc:
        logger.warning("Gallery thumb stat failed %s: %s", thumb_path, exc)
        return None

    tmp_path = ""
    try:
        os.makedirs(os.path.dirname(thumb_path), exist_ok=True)
        with Image.open(orig_path) as im:
            im = ImageOps.exif_transpose(im)
            im.thumbnail((THUMB_MAX_SIDE, THUMB_MAX_SIDE), Image.Resampling.LANCZOS)
            if im.mode in ("P", "LA"):
                im = im.convert("RGBA")
            elif im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGB")
            stem = os.path.splitext(os.path.basename(thumb_path))[0]
            tmp_path = os.path.join(
                os.path.dirname(thumb_path),
                f".{stem}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp.webp",
            )
            im.save(tmp_path, format="WEBP", quality=THUMB_WEBP_QUALITY, method=4)
        # 同目录原子改名：并发下不会出现半截损坏的正式缓存文件
        os.replace(tmp_path, thumb_path)
        tmp_path = ""
        return thumb_path
    except Exception as exc:
        logger.warning("Gallery thumb generation failed %s -> %s: %s", orig_path, thumb_path, exc)
        return None
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def _gallery_sidecar(date_folder: str, filename: str) -> Dict[str, Any]:
    """读取同目录同 stem 的 .json 侧车；缺失或损坏一律返回空字典，不抛错。"""
    stem = os.path.splitext(filename)[0]
    if not stem:
        return {}
    root = _output_root()
    meta_path = os.path.realpath(os.path.join(root, date_folder, f"{stem}.json"))
    if not meta_path.startswith(root + os.sep) or not os.path.isfile(meta_path):
        return {}
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception as exc:
        logger.warning("Gallery sidecar unreadable %s: %s", meta_path, exc)
        return {}
    return data if isinstance(data, dict) else {}


def _gallery_sidecar_derivative(
    date_folder: str, filename: str, derivative_type: str, parent_filename: str
) -> Tuple[str, str]:
    """旧记录兼容：index.jsonl 缺字段时用侧车 metadata 补齐，侧车坏掉按 original。

    性能：台账行已显式带非空 derivative_type（含 "original"）时直接信任，
    绝不读磁盘 .json 侧车 —— 避免每张图多一次 IO（原实现对于
    derivative_type 为空/"original" 的行必然读侧车）。
    """
    has_explicit_type = bool(str(derivative_type or "").strip())
    if has_explicit_type:
        return str(derivative_type).strip(), str(parent_filename or "")
    meta = _gallery_sidecar(date_folder, filename).get("metadata")
    if not isinstance(meta, dict):
        meta = {}
    paired = str(meta.get("paired_a_filename") or "")
    resolved_type = str(meta.get("derivative_type") or "")
    if not resolved_type:
        resolved_type = "contrast_b" if paired else "original"
    resolved_parent = parent_filename or str(meta.get("parent_filename") or "") or paired
    return resolved_type, resolved_parent


def _gallery_sidecar_restyle_label(date_folder: str, filename: str) -> str:
    """旧记录兼容：仅当 style_restyle 成片的 index 行缺 restyle_style_label 时，
    回读侧车 metadata.restyle_style_label 兜底（其余情况绝不触发，避免多余 IO）。"""
    meta = _gallery_sidecar(date_folder, filename).get("metadata")
    if not isinstance(meta, dict):
        return ""
    return str(meta.get("restyle_style_label") or "").strip()


def _enforce_archive_limit() -> None:
    """按 AIGC_M_MAX_OUTPUT_FILES 清理最旧成图（0 = 不删任何历史作品）。

    仅清理 output/YYYY-MM-DD 下的成图、同名侧车 .json 与 .thumbs 缓存，并重写 index.jsonl，
    绝不触碰 output 以外的任何目录；任何失败只告警，不影响出图返回值。
    """
    limit = security.get_max_output_files()
    if limit <= 0:
        return
    root = _output_root()
    if not os.path.isdir(root):
        return

    entries: List[Tuple[float, str, str]] = []
    try:
        date_names = os.listdir(root)
    except OSError as exc:
        logger.warning("Archive limit list output failed: %s", exc)
        return
    for date_name in date_names:
        if not DATE_FOLDER_RE.match(date_name):
            continue
        day_dir = os.path.join(root, date_name)
        if not os.path.isdir(day_dir):
            continue
        try:
            names = os.listdir(day_dir)
        except OSError as exc:
            logger.warning("Archive limit list day failed %s: %s", day_dir, exc)
            continue
        for name in names:
            if not FILENAME_RE.match(name):
                continue
            path = os.path.join(day_dir, name)
            try:
                mtime = os.path.getmtime(path)
            except OSError:
                continue
            entries.append((mtime, date_name, name))

    if len(entries) <= limit:
        return
    entries.sort(key=lambda item: item[0])
    excess = entries[: len(entries) - limit]
    deleted: set = set()
    for _, date_name, filename in excess:
        stem = os.path.splitext(filename)[0]
        deleted.add((date_name, filename))
        for rel in (os.path.join(date_name, filename), os.path.join(date_name, f"{stem}.json")):
            try:
                os.remove(os.path.join(root, rel))
            except OSError:
                pass
        try:
            os.remove(os.path.join(root, THUMB_DIR_NAME, date_name, f"{stem}.webp"))
        except OSError:
            pass

    # 同步维护 index.jsonl：保留未被清理的行，原子替换（与追加共用串行锁）
    index_path = os.path.join(root, "index.jsonl")
    with _index_lock():
        if os.path.isfile(index_path):
            kept_lines: List[str] = []
            try:
                with open(index_path, "r", encoding="utf-8", errors="replace") as fh:
                    raw_lines = fh.readlines()
            except OSError as exc:
                logger.warning("Archive limit read index failed: %s", exc)
                return
            for raw_line in raw_lines:
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    row = json.loads(line)
                except Exception:
                    continue
                image = str((row or {}).get("image") or "").strip()
                parts = os.path.normpath(image).replace("\\", "/").split("/")
                if len(parts) >= 2 and (parts[-2], parts[-1]) in deleted:
                    continue
                kept_lines.append(json.dumps(row, ensure_ascii=False))
            tmp_fd, tmp_path = tempfile.mkstemp(prefix=".index-", suffix=".tmp", dir=root)
            try:
                with os.fdopen(tmp_fd, "w", encoding="utf-8", newline="\n") as fh:
                    fh.write("\n".join(kept_lines))
                    if kept_lines:
                        fh.write("\n")
                os.replace(tmp_path, index_path)
            except OSError as exc:
                logger.warning("Archive limit rewrite index failed: %s", exc)
                try:
                    if os.path.exists(tmp_path):
                        os.remove(tmp_path)
                except OSError:
                    pass


def _gallery_collect_items() -> List[Dict[str, Any]]:
    """读 output/index.jsonl 构造条目；坏行 / 缺图 / 异常 image 字段一律 skip。"""
    root = _output_root()
    index_path = os.path.join(root, "index.jsonl")
    if not os.path.isfile(index_path):
        return []

    items: List[Dict[str, Any]] = []
    seen: set = set()
    try:
        with open(index_path, "r", encoding="utf-8", errors="replace") as f:
            raw_lines = f.readlines()
    except Exception as exc:
        logger.warning("Gallery index.jsonl unreadable: %s", exc)
        return []

    for line_no, raw_line in enumerate(raw_lines, start=1):
        line = raw_line.strip()
        if not line:
            continue
        try:
            row = json.loads(line)
        except Exception as exc:
            logger.warning("Gallery skip broken index line %s: %s", line_no, exc)
            continue
        if not isinstance(row, dict):
            logger.warning("Gallery skip non-object index line %s", line_no)
            continue

        image = str(row.get("image") or "").strip()
        if not image:
            continue
        parts = os.path.normpath(image).replace("\\", "/").split("/")
        if len(parts) < 2:
            logger.warning("Gallery skip malformed image field line %s: %s", line_no, image)
            continue
        date_folder, filename = parts[-2], parts[-1]
        if not DATE_FOLDER_RE.match(date_folder) or not FILENAME_RE.match(filename):
            continue
        if not os.path.isfile(os.path.join(root, date_folder, filename)):
            continue
        key = (date_folder, filename)
        if key in seen:
            continue
        seen.add(key)

        derivative_type = str(row.get("derivative_type") or "")
        parent_filename = str(row.get("parent_filename") or "")
        derivative_type, parent_filename = _gallery_sidecar_derivative(
            date_folder, filename, derivative_type, parent_filename
        )
        restyle_style_id = str(row.get("restyle_style_id") or "").strip()
        restyle_style_label = str(row.get("restyle_style_label") or "").strip()
        # 旧记录兼容：仅 style_restyle 成片缺 label 时回读侧车兜底，避免多余 IO
        if derivative_type == "style_restyle" and not restyle_style_label:
            restyle_style_label = _gallery_sidecar_restyle_label(date_folder, filename)
        items.append(
            {
                "filename": filename,
                "date_folder": date_folder,
                "image_path": f"output/{date_folder}/{filename}",
                "media_url": f"/api/gallery/media/{date_folder}/{filename}",
                "thumb_url": f"/api/gallery/thumb/{date_folder}/{filename}",
                "created_at": str(row.get("created_at") or ""),
                "model": str(row.get("model") or ""),
                "aspect_ratio": str(row.get("aspect_ratio") or ""),
                "resolved_size": str(row.get("resolved_size") or ""),
                "realism_mode": str(row.get("realism_mode") or ""),
                "clothing": str(row.get("clothing") or ""),
                "pose": str(row.get("pose") or ""),
                "scene": str(row.get("scene") or ""),
                "derivative_type": derivative_type or "original",
                "parent_filename": parent_filename,
                "restyle_style_id": restyle_style_id,
                "restyle_style_label": restyle_style_label,
            }
        )
    return items


def _gallery_build_groups(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """按 parent_filename 归到父原图；父图缺失 / 父指针成环的条目降级自成一组。

    group_id 用「日期目录/文件名」唯一标识，跨日期同名图不会撞成同一组。
    """
    by_key: Dict[Tuple[str, str], Dict[str, Any]] = {}
    by_name: Dict[str, Dict[str, Any]] = {}
    for item in items:
        by_key.setdefault((item["date_folder"], item["filename"]), item)
        by_name.setdefault(item["filename"], item)

    # 子图只挂到唯一一个父图条目上（优先同日期目录），避免同一子图挂到两组
    children_map: Dict[int, List[Dict[str, Any]]] = {}
    for item in items:
        parent_name = item.get("parent_filename") or ""
        if not parent_name or parent_name == item["filename"]:
            continue
        parent = by_key.get((item["date_folder"], parent_name)) or by_name.get(parent_name)
        if parent is None or parent is item:
            continue
        children_map.setdefault(id(parent), []).append(item)

    # 自底向上标记一轮：能挂到父图的条目必属于某一组，其余自成 root
    attached = {id(child) for children in children_map.values() for child in children}
    root_items: List[Dict[str, Any]] = [item for item in items if id(item) not in attached]
    reachable = set()
    pending = list(root_items)
    while pending:
        node = pending.pop()
        if id(node) in reachable:
            continue
        reachable.add(id(node))
        pending.extend(children_map.get(id(node), []))
    # 成环（如 a.parent=b 且 b.parent=a）时环内条目谁都不是 root，会整条消失 → 降级为独立 root
    for item in items:
        if id(item) in reachable:
            continue
        children_map[id(item)] = []
        reachable.add(id(item))
        root_items.append(item)

    groups: List[Dict[str, Any]] = []
    for root_item in root_items:
        children = sorted(children_map.get(id(root_item), []), key=lambda i: i["created_at"])
        members = [root_item] + children
        latest_at = max((m["created_at"] for m in members), default=root_item["created_at"])
        groups.append(
            {
                "group_id": f"{root_item['date_folder']}/{root_item['filename']}",
                "latest_at": latest_at,
                "root": root_item,
                "children": children,
            }
        )
    groups.sort(key=lambda g: g["latest_at"], reverse=True)
    return groups


@router.get("/gallery")
def get_gallery(
    page: int = 1,
    page_size: str = "24",
    filter_type: str = "all",
    date: str = "",
    q: str = "",
):
    """只读作品库：按谱系（父原图 + 子衍生图）分组分页返回。"""
    if filter_type not in (
        "all",
        "has_derivatives",
        "contrast_b",
        "pixel_bead",
        "hd2d_diorama",
        "hd2d_turnaround",
        "style_restyle",
    ):
        raise HTTPException(status_code=400, detail="非法 filter_type")
    date = (date or "").strip()
    if date:
        if not DATE_FOLDER_RE.match(date):
            raise HTTPException(status_code=400, detail="非法日期")
        try:
            datetime.strptime(date, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="非法日期")
    page = max(1, int(page or 1))
    try:
        # 显式传 0 钳到 1；非法字符串按缺省 24
        parsed_page_size = int(str(page_size).strip())
    except (TypeError, ValueError):
        parsed_page_size = 24
    page_size = max(1, min(60, parsed_page_size))
    keyword = (q or "").strip().lower()

    items = _gallery_collect_items()
    all_groups = _gallery_build_groups(items)

    available_dates: List[str] = []
    for group in all_groups:
        day = group["root"]["date_folder"]
        if day and day not in available_dates:
            available_dates.append(day)
    available_dates.sort(reverse=True)

    # 先按 q + date 过滤（同时作为 stats 的统计口径）
    scoped: List[Dict[str, Any]] = []
    for group in all_groups:
        if date and group["root"]["date_folder"] != date:
            continue
        if keyword:
            members = [group["root"]] + group["children"]
            haystack = " ".join(
                " ".join(
                    str(m.get(field) or "")
                    for field in ("clothing", "pose", "scene", "filename", "model", "date_folder")
                )
                for m in members
            ).lower()
            if keyword not in haystack:
                continue
        scoped.append(group)

    # stats 口径：q+date 过滤后、filter_type 应用前的全量范围
    stats = {
        "total_groups": len(scoped),
        "total_images": 0,
        "contrast_b_count": 0,
        "pixel_bead_count": 0,
        "style_restyle_count": 0,
    }
    for group in scoped:
        for member in [group["root"]] + group["children"]:
            stats["total_images"] += 1
            if member["derivative_type"] == "contrast_b":
                stats["contrast_b_count"] += 1
            elif member["derivative_type"] == "pixel_bead":
                stats["pixel_bead_count"] += 1
            elif member["derivative_type"] == "style_restyle":
                stats["style_restyle_count"] += 1

    # 组级筛选，保证同一谱系不被拆页
    filtered: List[Dict[str, Any]] = []
    for group in scoped:
        if filter_type == "has_derivatives":
            if len(group["children"]) == 0:
                continue
        elif filter_type in (
            "contrast_b",
            "pixel_bead",
            "hd2d_diorama",
            "hd2d_turnaround",
            "style_restyle",
        ):
            # 组内 root 自身 derivative_type 匹配 OR 任一 child 匹配：
            # 覆盖存量无 parent_filename 的独立成片与无源图上传场景。
            members = [group["root"]] + group["children"]
            if not any(m["derivative_type"] == filter_type for m in members):
                continue
        filtered.append(group)

    total_groups = len(filtered)
    total_pages = (total_groups + page_size - 1) // page_size if total_groups > 0 else 0
    start = (page - 1) * page_size
    paged = filtered[start : start + page_size] if start < total_groups else []

    return {
        "status": "success",
        "page": page,
        "page_size": page_size,
        "total_groups": total_groups,
        "total_pages": total_pages,
        "available_dates": available_dates,
        "stats": stats,
        "groups": paged,
    }


@router.get("/gallery/meta/{date_folder}/{filename}")
def get_gallery_meta(date_folder: str, filename: str):
    """只读读取同 stem 的 .json 侧车；不接受任意文件名拼 .json。"""
    _gallery_image_path(date_folder, filename)
    stem = os.path.splitext(filename)[0]
    meta_path = os.path.join(_output_root(), date_folder, f"{stem}.json")
    if not os.path.isfile(meta_path):
        raise HTTPException(status_code=404, detail="归档侧车不存在")
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            record = json.load(f)
    except Exception as exc:
        logger.warning("Gallery meta unreadable %s: %s", meta_path, exc)
        raise HTTPException(status_code=404, detail="归档侧车不可读")
    return {"status": "success", "record": record}


@router.get("/gallery/media/{date_folder}/{filename}")
def get_gallery_media(date_folder: str, filename: str):
    """只读回源成品图（仅图片后缀，禁止任何写入 / 删除）。"""
    path = _gallery_image_path(date_folder, filename)
    ext = os.path.splitext(filename)[1].lstrip(".").lower()
    media_type = GALLERY_MEDIA_TYPES.get(ext, "application/octet-stream")
    return FileResponse(
        path,
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.get("/gallery/thumb/{date_folder}/{filename}")
async def get_gallery_thumb(date_folder: str, filename: str):
    """只读缩略图回源：优先 output/.thumbs 的 WebP 缓存；无 Pillow / 生成失败一律回退原图。"""
    # 完全复用原图守卫（非法日期目录 / .json / 非图片后缀 / 穿越 → 400 或 404）
    path = _gallery_image_path(date_folder, filename)
    ext = os.path.splitext(filename)[1].lstrip(".").lower()
    original_media_type = GALLERY_MEDIA_TYPES.get(ext, "application/octet-stream")

    def _fallback_response():
        return FileResponse(
            path,
            media_type=original_media_type,
            headers={"Cache-Control": "public, max-age=86400"},
        )

    if Image is None or ImageOps is None:
        return _fallback_response()

    try:
        thumb_path = _gallery_thumb_path(date_folder, filename)
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning("Gallery thumb path resolve failed %s/%s: %s", date_folder, filename, exc)
        return _fallback_response()

    try:
        # Pillow 为阻塞 CPU 计算，放线程池避免堵事件循环
        ready_path = await asyncio.to_thread(_gallery_ensure_thumb, path, thumb_path)
    except Exception as exc:
        logger.warning("Gallery thumb task failed %s/%s: %s", date_folder, filename, exc)
        ready_path = None

    if not ready_path or not os.path.isfile(ready_path):
        return _fallback_response()

    return FileResponse(
        ready_path,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=604800"},
    )

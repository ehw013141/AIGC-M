# -*- coding: utf-8 -*-
"""Phase 2B 存储底座（仅在 api 包内使用）。

职责：
1. `atomic_write_json`：同目录临时文件 + `os.replace()` 原子落盘，禁止直接覆写目标文件；
2. 路径守卫：pack_id / slot / item_id / 文件名 / 媒体相对路径全部正则校验，
   `os.path.realpath` 必须严格落在白名单目录内（packs/{pack_id}/、vault/、作品库 OUTPUT_DIR），
   拒绝 `..`、绝对路径与符号链接逃逸；
3. 包与 Vault 的读取、统计、引用扫描、级联清理等纯数据操作；
4. `archive_linkage`：出图归档元数据 v1（无 pack 上下文）/ v2（有 pack_id、set_id）平滑兼容判定。

该模块不导入 `api/index.py`，避免循环依赖；目录由 `configure()` 在服务装配时注入，
测试可通过 `configure(data_root=..., output_dir=...)` 指向临时目录。
"""

from __future__ import annotations

import json
import os
import re
import secrets
import tempfile
from typing import Any, Dict, Iterable, List, Optional, Tuple

SLOTS: Tuple[str, ...] = (
    "inner_top",
    "outerwear",
    "bottom",
    "hosiery",
    "footwear",
    "accessories",
)
SLOT_ID_PREFIX: Dict[str, str] = {
    "inner_top": "in",
    "outerwear": "ou",
    "bottom": "bo",
    "hosiery": "ho",
    "footwear": "fo",
    "accessories": "ac",
}

PACK_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
ASSET_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
PACK_JSON_FILES = ("manifest.json", "wardrobe.json", "sets.json", "scenes.json")
THUMB_FILENAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\.(?:jpg|jpeg|png|webp)$", re.IGNORECASE)
DATE_FOLDER_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
GALLERY_FILENAME_RE = re.compile(r"^[a-zA-Z0-9_.-]+\.(?:png|jpg|jpeg|webp|gif)$")
MEDIA_MIME = {
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
}

_data_root: Optional[str] = None
_output_dir: Optional[str] = None


class PackDataError(Exception):
    """manifest / 数据文件缺失或损坏（接口层据此跳过，不拖垮列表接口）。"""


# ------------------------------------------------------------------ 配置与根目录


def configure(data_root: str, output_dir: str) -> None:
    """注入运行时根目录（index.py 启动时调用一次；测试可重新指向临时目录）。"""
    global _data_root, _output_dir
    _data_root = os.path.abspath(data_root)
    _output_dir = os.path.abspath(output_dir)


def data_root() -> str:
    if not _data_root:
        raise RuntimeError("storage.configure(data_root=...) 尚未调用")
    return _data_root


def output_dir() -> str:
    if not _output_dir:
        raise RuntimeError("storage.configure(output_dir=...) 尚未调用")
    return _output_dir


def packs_root() -> str:
    return os.path.join(data_root(), "packs")


def vault_root() -> str:
    return os.path.join(data_root(), "vault")


def core_root() -> str:
    return os.path.join(data_root(), "core")


def _within(root: str, target: str) -> bool:
    root_real = os.path.realpath(root)
    target_real = os.path.realpath(target)
    return target_real == root_real or target_real.startswith(root_real + os.sep)


# ------------------------------------------------------------------ 原子写


def atomic_write_json(path: str, data: Any) -> None:
    """同目录临时文件写入后 `os.replace()` 原子替换，失败时清理临时文件。"""
    directory = os.path.dirname(os.path.abspath(path))
    os.makedirs(directory, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".aigc-m-", suffix=".tmp", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        os.replace(tmp_path, path)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except OSError:
            pass
        raise


def atomic_write_bytes(path: str, payload: bytes) -> None:
    directory = os.path.dirname(os.path.abspath(path))
    os.makedirs(directory, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".aigc-m-", suffix=".tmp", dir=directory)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(payload)
        os.replace(tmp_path, path)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except OSError:
            pass
        raise


def read_json(path: str, default: Any = None) -> Any:
    if not os.path.isfile(path):
        return default
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


# ------------------------------------------------------------------ 目录/路径守卫


def guard_pack_id(pack_id: Any) -> str:
    """pack_id 只允许小写字母/数字/下划线/连字符，且不允许 `..` 或路径分隔符。"""
    text = str(pack_id or "").strip()
    if not PACK_ID_RE.match(text) or ".." in text:
        raise PackDataError(f"非法 pack_id: {pack_id!r}")
    return text


def guard_asset_id(asset_id: Any, label: str = "id") -> str:
    text = str(asset_id or "").strip()
    if not ASSET_ID_RE.match(text) or ".." in text:
        raise ValueError(f"非法 {label}: {asset_id!r}")
    return text


def guard_slot(slot: Any) -> str:
    text = str(slot or "").strip()
    if text not in SLOTS:
        raise ValueError(f"非法槽位: {slot!r}")
    return text


def guard_thumb_filename(filename: Any) -> str:
    text = os.path.basename(str(filename or "").strip())
    if not THUMB_FILENAME_RE.match(text):
        raise ValueError(f"非法缩略图文件名: {filename!r}")
    return text


def pack_dir(pack_id: Any) -> str:
    pid = guard_pack_id(pack_id)
    target = os.path.join(packs_root(), pid)
    if not _within(packs_root(), target) or os.path.basename(os.path.realpath(target)) != pid:
        raise PackDataError(f"pack 目录越界: {pack_id!r}")
    return target


def pack_json_path(pack_id: Any, filename: str) -> str:
    if filename not in PACK_JSON_FILES:
        raise PackDataError(f"非法的包内文件名: {filename!r}")
    return os.path.join(pack_dir(pack_id), filename)


def pack_thumbs_dir(pack_id: Any) -> str:
    target = os.path.join(pack_dir(pack_id), "thumbs")
    if not _within(pack_dir(pack_id), target):
        raise PackDataError(f"缩略图目录越界: {pack_id!r}")
    return target


def pack_thumb_path(pack_id: Any, filename: Any) -> str:
    safe = guard_thumb_filename(filename)
    target = os.path.join(pack_thumbs_dir(pack_id), safe)
    if not _within(pack_thumbs_dir(pack_id), target):
        raise PackDataError(f"缩略图路径越界: {filename!r}")
    return target


def guard_media_rel_path(rel_path: Any) -> str:
    """仅允许 `cover.webp` 或 `thumbs/<安全文件名>`；其余一律拒绝。"""
    text = str(rel_path or "").replace("\\", "/").strip()
    if not text or text.startswith("/") or ".." in text.split("/"):
        raise PackDataError(f"非法媒体路径: {rel_path!r}")
    parts = [p for p in text.split("/") if p]
    if parts == ["cover.webp"]:
        return "cover.webp"
    if len(parts) == 2 and parts[0] == "thumbs":
        guard_thumb_filename(parts[1])
        return f"thumbs/{parts[1]}"
    raise PackDataError(f"非法媒体路径: {rel_path!r}")


def pack_media_path(pack_id: Any, rel_path: Any) -> str:
    rel = guard_media_rel_path(rel_path)
    root = pack_dir(pack_id)
    target = os.path.join(root, *rel.split("/"))
    if not _within(root if "/" not in rel else os.path.join(root, rel.split("/")[0]), target):
        raise PackDataError(f"媒体路径越界: {rel_path!r}")
    return target


def vault_json_path(name: str) -> str:
    if name not in ("items.json", "scenes.json"):
        raise ValueError(f"非法的 vault 文件名: {name!r}")
    return os.path.join(vault_root(), name)


def vault_thumbs_dir() -> str:
    return os.path.join(vault_root(), "thumbs")


def vault_thumb_path(filename: Any) -> str:
    safe = guard_thumb_filename(filename)
    target = os.path.join(vault_thumbs_dir(), safe)
    if not _within(vault_thumbs_dir(), target):
        raise ValueError(f"vault 缩略图路径越界: {filename!r}")
    return target


def gallery_guard(date_folder: Any, filename: Any) -> Tuple[str, str]:
    """作品库路径守卫：日期目录 + 图片文件名 + 反穿越 + realpath 落在 OUTPUT_DIR。"""
    df = str(date_folder or "").strip()
    fn = str(filename or "").strip()
    if not df or not fn:
        raise ValueError("路径参数缺失")
    if ".." in df or ".." in fn:
        raise ValueError("非法路径")
    if not DATE_FOLDER_RE.match(df):
        raise ValueError("非法日期目录")
    if not GALLERY_FILENAME_RE.match(fn):
        raise ValueError("仅支持图片文件名")
    root = os.path.realpath(output_dir())
    target = os.path.realpath(os.path.join(root, df, fn))
    if not _within(root, target):
        raise ValueError("非法路径")
    return df, fn


def gallery_image_path(date_folder: Any, filename: Any) -> str:
    df, fn = gallery_guard(date_folder, filename)
    path = os.path.join(os.path.realpath(output_dir()), df, fn)
    if not os.path.isfile(path):
        raise FileNotFoundError(f"图片不存在: {df}/{fn}")
    return path


# ------------------------------------------------------------------ 包数据读取


def list_pack_ids() -> List[str]:
    root = packs_root()
    if not os.path.isdir(root):
        return []
    ids = []
    for entry in sorted(os.listdir(root)):
        if PACK_ID_RE.match(entry) and os.path.isdir(os.path.join(root, entry)):
            ids.append(entry)
    return ids


def load_pack(pack_id: Any) -> Dict[str, Any]:
    """读取 manifest/wardrobe/sets/scenes；任一缺失或损坏抛 PackDataError。"""
    pid = guard_pack_id(pack_id)
    directory = pack_dir(pid)
    if not os.path.isdir(directory):
        raise PackDataError(f"包不存在: {pid}")
    payload: Dict[str, Any] = {"id": pid}
    for name in PACK_JSON_FILES:
        path = os.path.join(directory, name)
        if not os.path.isfile(path):
            raise PackDataError(f"{pid}: 缺少 {name}")
        try:
            payload[name.split(".")[0]] = read_json(path)
        except Exception as exc:
            raise PackDataError(f"{pid}: {name} 解析失败: {exc}") from exc
    manifest = payload.get("manifest")
    if not isinstance(manifest, dict) or manifest.get("id") != pid:
        raise PackDataError(f"{pid}: manifest.id 缺失或不符")
    # 可选 poses.json：存在则解析注入，不存在则置 None；解析失败视为包损坏（不静默吞错）
    poses_path = os.path.join(directory, "poses.json")
    if os.path.isfile(poses_path):
        try:
            payload["poses"] = read_json(poses_path)
        except Exception as exc:
            raise PackDataError(f"{pid}: poses.json 解析失败: {exc}") from exc
    else:
        payload["poses"] = None
    return payload


def pack_stats(pack: Dict[str, Any]) -> Dict[str, int]:
    wardrobe = pack.get("wardrobe") if isinstance(pack.get("wardrobe"), dict) else {}
    slots = wardrobe.get("slots") if isinstance(wardrobe.get("slots"), dict) else {}
    items = 0
    for slot in SLOTS:
        entries = slots.get(slot)
        if isinstance(entries, list):
            items += len(entries)
    sets = (pack.get("sets") or {}).get("sets") if isinstance(pack.get("sets"), dict) else []
    scenes = (pack.get("scenes") or {}).get("scenes") if isinstance(pack.get("scenes"), dict) else []
    return {
        "sets": len(sets) if isinstance(sets, list) else 0,
        "items": items,
        "scenes": len(scenes) if isinstance(scenes, list) else 0,
    }


def cover_url(pack_id: str, manifest: Dict[str, Any]) -> Optional[str]:
    """manifest.cover 指向 cover.webp 时返回带 mtime 的防缓存 URL，否则 null。"""
    if not isinstance(manifest, dict) or not manifest.get("cover"):
        return None
    try:
        path = pack_media_path(pack_id, "cover.webp")
    except PackDataError:
        return None
    if not os.path.isfile(path):
        return None
    version = int(os.path.getmtime(path) * 1000)
    return f"/api/packs/{pack_id}/media/cover.webp?v={version}"


def pack_prefix(pack_id: str) -> str:
    """包内新 ID 前缀：取包名各段首字母（urban_chic -> uc），非法时退化为小写包名。"""
    words = [w for w in re.split(r"[_-]+", str(pack_id or "").lower()) if w]
    prefix = "".join(w[0] for w in words if w[0].isalnum())
    if len(prefix) >= 2 and re.match(r"^[a-z]{2,6}$", prefix):
        return prefix
    slug = re.sub(r"[^a-z0-9]", "", str(pack_id or "").lower())
    return (slug[:2] or "pk")


def make_item_id(pack_id: str, slot: str, existing: Iterable[str]) -> str:
    used = {str(x) for x in existing}
    for _ in range(24):
        candidate = f"{pack_prefix(pack_id)}_{SLOT_ID_PREFIX[slot]}_{secrets.token_hex(3)}"
        if candidate not in used:
            return candidate
    raise RuntimeError("无法生成唯一单品 ID")


def make_scene_id(pack_id: str, existing: Iterable[str]) -> str:
    used = {str(x) for x in existing}
    for _ in range(24):
        candidate = f"{pack_prefix(pack_id)}_scene_{secrets.token_hex(3)}"
        if candidate not in used:
            return candidate
    raise RuntimeError("无法生成唯一场景 ID")


def wardrobe_items(wardrobe: Dict[str, Any], slot: Optional[str] = None) -> List[Dict[str, Any]]:
    slots = (wardrobe or {}).get("slots")
    if not isinstance(slots, dict):
        return []
    result: List[Dict[str, Any]] = []
    for key in ([slot] if slot else SLOTS):
        entries = slots.get(key)
        if isinstance(entries, list):
            result.extend(x for x in entries if isinstance(x, dict))
    return result


def find_item(wardrobe: Dict[str, Any], slot: str, item_id: str) -> Optional[Dict[str, Any]]:
    slots = (wardrobe or {}).get("slots") if isinstance(wardrobe, dict) else {}
    entries = slots.get(slot) if isinstance(slots, dict) else None
    if not isinstance(entries, list):
        return None
    return next((x for x in entries if isinstance(x, dict) and x.get("id") == item_id), None)


def custom_outfits(wardrobe: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = (wardrobe or {}).get("custom_outfits")
    if not isinstance(raw, list):
        return []
    return [x for x in raw if isinstance(x, dict)]


# ------------------------------------------------------------------ 引用扫描与级联清理


def item_references(sets_doc: Dict[str, Any], outfits: List[Dict[str, Any]], slot: str, item_id: str) -> Tuple[List[str], List[str]]:
    """返回 (引用该单品的套装 id 列表, 引用该单品的自定义套组 id 列表)。"""
    set_ids: List[str] = []
    for entry in (sets_doc or {}).get("sets") or []:
        if not isinstance(entry, dict):
            continue
        recipe = entry.get("recipe") if isinstance(entry.get("recipe"), dict) else {}
        if recipe.get(f"{slot}_id") == item_id:
            set_ids.append(str(entry.get("id")))
        elif slot == "accessories" and item_id in [str(x) for x in (recipe.get("accessory_ids") or [])]:
            set_ids.append(str(entry.get("id")))
    outfit_ids: List[str] = []
    for outfit in outfits or []:
        if not isinstance(outfit, dict):
            continue
        if outfit.get(f"{slot}_id") == item_id:
            outfit_ids.append(str(outfit.get("id")))
        elif slot == "accessories" and item_id in [str(x) for x in (outfit.get("accessory_ids") or [])]:
            outfit_ids.append(str(outfit.get("id")))
    return set_ids, outfit_ids


def scene_references(sets_doc: Dict[str, Any], scene_id: str) -> List[str]:
    return [
        str(entry.get("id"))
        for entry in (sets_doc or {}).get("sets") or []
        if isinstance(entry, dict) and entry.get("recommended_scene_id") == scene_id
    ]


def clean_item_references(sets_doc: Dict[str, Any], outfits: List[Dict[str, Any]], slot: str, item_id: str) -> Tuple[int, int]:
    """级联清引用：对应槽位置 null、accessory_ids 移除该 ID；套组外壳保留。"""
    cleaned_sets = 0
    for entry in (sets_doc or {}).get("sets") or []:
        if not isinstance(entry, dict):
            continue
        recipe = entry.get("recipe")
        if not isinstance(recipe, dict):
            continue
        touched = False
        key = f"{slot}_id"
        if recipe.get(key) == item_id:
            recipe[key] = None
            touched = True
        if slot == "accessories":
            current = [str(x) for x in (recipe.get("accessory_ids") or [])]
            kept = [x for x in current if x != item_id]
            if kept != current:
                recipe["accessory_ids"] = kept
                touched = True
        if touched:
            cleaned_sets += 1
    cleaned_outfits = 0
    for outfit in outfits or []:
        if not isinstance(outfit, dict):
            continue
        touched = False
        key = f"{slot}_id"
        if outfit.get(key) == item_id:
            outfit[key] = None
            touched = True
        if slot == "accessories":
            current = [str(x) for x in (outfit.get("accessory_ids") or [])]
            kept = [x for x in current if x != item_id]
            if kept != current:
                outfit["accessory_ids"] = kept
                touched = True
        if touched:
            cleaned_outfits += 1
    return cleaned_sets, cleaned_outfits


def clean_scene_references(sets_doc: Dict[str, Any], scene_id: str) -> int:
    cleaned = 0
    for entry in (sets_doc or {}).get("sets") or []:
        if isinstance(entry, dict) and entry.get("recommended_scene_id") == scene_id:
            entry["recommended_scene_id"] = None
            cleaned += 1
    return cleaned


def thumb_in_use(wardrobe: Dict[str, Any], filename: str) -> bool:
    """缩略图是否仍被同包其他单品 / 自定义套组引用（独占才允许物理删除）。"""
    if not filename:
        return False
    for item in wardrobe_items(wardrobe):
        if str(item.get("thumb") or "") == filename:
            return True
    for outfit in custom_outfits(wardrobe):
        if str(outfit.get("thumb") or "") == filename:
            return True
    return False


# ------------------------------------------------------------------ 归档元数据兼容


SET_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")


def archive_linkage(extra_metadata: Optional[Dict[str, Any]]) -> Tuple[str, Dict[str, str]]:
    """有合法 pack_id 时升级为 aigc-m.archive.v2 并写入关联字段，否则保持 v1 行为。"""
    meta = extra_metadata if isinstance(extra_metadata, dict) else {}
    pack_id = str(meta.get("pack_id") or "").strip()
    if not PACK_ID_RE.match(pack_id):
        return "aigc-m.archive.v1", {}
    fields: Dict[str, str] = {"pack_id": pack_id}
    set_id = str(meta.get("set_id") or "").strip()
    if SET_ID_RE.match(set_id):
        fields["set_id"] = set_id
    return "aigc-m.archive.v2", fields

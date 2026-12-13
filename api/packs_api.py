# -*- coding: utf-8 -*-
"""Phase 2B 插件化资产 API：Core / Packs / Vault / 全局看图说话。

设计约束：
- 所有写操作统一走 `api/storage.py` 的 `atomic_write_json` / 原子字节写与路径守卫；
- 旧资产目录（api/data/assets/**）与旧路由完全不触碰，本模块只读写 core/packs/vault；
- 与 `api/index.py` 解耦：作品库守卫、DeepSeek 用量记账、全局配置读取由 index 在装配时
  通过 `configure()` 注入，避免循环导入。
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import secrets
from datetime import datetime
from typing import Any, Callable, Dict, List, Literal, Optional, Tuple

from fastapi import APIRouter, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

try:
    from PIL import Image
except ImportError:  # 缩略图内容校验可选；缺失时跳过 verify，不阻断上传
    Image = None

try:
    from . import security, storage
    from .deepseek_prior import IMAGE_STORY_TONES, generate_image_story, image_story_tone_options
except ImportError:  # pragma: no cover - 兼容 `python api/index.py` 直接运行
    import security  # type: ignore
    import storage  # type: ignore
    from deepseek_prior import (  # type: ignore
        IMAGE_STORY_TONES,
        generate_image_story,
        image_story_tone_options,
    )

router = APIRouter(prefix="/api")

MAX_ITEM_LABEL = 40
MAX_COVER_BYTES = 10 * 1024 * 1024
MAX_THUMB_BYTES = 3 * 1024 * 1024
COVER_MAX_SIDE = 1280
COVER_WEBP_QUALITY = 86
COVER_FILENAME = "cover.webp"
MANIFEST_PATCH_FIELDS = ("enabled", "name", "subtitle", "description", "order", "default_set_id")

_ctx: Dict[str, Any] = {
    "load_global": None,
    "faces_summary": None,
    "record_usage": None,
    "http_client": None,
    "gallery_image_path": None,
}


def configure(**kwargs: Any) -> None:
    """由 index.py 注入宿主能力（全局配置、人脸摘要、用量记账、httpx 客户端、作品库守卫）。"""
    for key in _ctx:
        if key in kwargs:
            _ctx[key] = kwargs[key]


# ------------------------------------------------------------------ 通用小工具


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _http(status: int, message: str, **extra: Any) -> HTTPException:
    detail: Dict[str, Any] = {"message": message}
    detail.update(extra)
    return HTTPException(status_code=status, detail=detail)


def _pack_id(pack_id: str) -> str:
    try:
        return storage.guard_pack_id(pack_id)
    except storage.PackDataError as exc:
        raise _http(400, str(exc))


def _load_pack(pack_id: str) -> Dict[str, Any]:
    pid = _pack_id(pack_id)
    try:
        return storage.load_pack(pid)
    except storage.PackDataError as exc:
        raise _http(404, str(exc))


def _load_pack_or_409(pack_id: str) -> Dict[str, Any]:
    pid = _pack_id(pack_id)
    try:
        return storage.load_pack(pid)
    except storage.PackDataError as exc:
        raise _http(409, str(exc))


def _save_wardrobe(pack_id: str, wardrobe: Dict[str, Any]) -> None:
    wardrobe["schema_version"] = wardrobe.get("schema_version") or "2.0.0"
    storage.atomic_write_json(storage.pack_json_path(pack_id, "wardrobe.json"), wardrobe)


def _save_sets(pack_id: str, sets_doc: Dict[str, Any]) -> None:
    sets_doc["schema_version"] = sets_doc.get("schema_version") or "2.0.0"
    storage.atomic_write_json(storage.pack_json_path(pack_id, "sets.json"), sets_doc)


def _save_scenes(pack_id: str, scenes_doc: Dict[str, Any]) -> None:
    scenes_doc["schema_version"] = scenes_doc.get("schema_version") or "2.0.0"
    storage.atomic_write_json(storage.pack_json_path(pack_id, "scenes.json"), scenes_doc)


def _save_manifest(pack_id: str, manifest: Dict[str, Any]) -> None:
    manifest["updated_at"] = _now_iso()
    storage.atomic_write_json(storage.pack_json_path(pack_id, "manifest.json"), manifest)


def _pack_payload(pack: Dict[str, Any]) -> Dict[str, Any]:
    pack_id = pack["id"]
    manifest = pack["manifest"]
    payload = {
        "manifest": manifest,
        "sets": pack["sets"],
        "wardrobe": pack["wardrobe"],
        "scenes": pack["scenes"],
        "stats": storage.pack_stats(pack),
        "cover_url": storage.cover_url(pack_id, manifest),
    }
    # 仅当包内存在 poses.json（load_pack 已解析）时才追加键；旧 9 包无此文件，响应键集不变
    if pack.get("poses") is not None:
        payload["poses"] = pack["poses"]
    return payload


def _slot_error(exc: Exception) -> HTTPException:
    return _http(400, str(exc))


def _require_text(raw: Any, label: str, limit: int) -> str:
    text = str(raw or "").strip()
    if not text:
        raise _http(400, f"{label}不能为空")
    return text[:limit]


def _pack_group_ids(sets_doc: Dict[str, Any]) -> set:
    return {
        str(group.get("id"))
        for group in (sets_doc.get("groups") or [])
        if isinstance(group, dict) and group.get("id")
    }


def _scene_group_ids(scenes_doc: Dict[str, Any]) -> set:
    return {
        str(group.get("id"))
        for group in (scenes_doc.get("groups") or [])
        if isinstance(group, dict) and group.get("id")
    }


def _pack_item_ids(pack: Dict[str, Any]) -> Dict[str, set]:
    slots = (pack.get("wardrobe") or {}).get("slots") or {}
    return {
        slot: {str(item.get("id")) for item in slots.get(slot, []) if isinstance(item, dict)}
        for slot in storage.SLOTS
    }


def _scene_ids(pack: Dict[str, Any]) -> set:
    return {
        str(scene.get("id"))
        for scene in (pack.get("scenes") or {}).get("scenes", [])
        if isinstance(scene, dict) and scene.get("id")
    }


def _validate_recipe(pack: Dict[str, Any], raw_recipe: Any) -> Dict[str, Any]:
    """校验 recipe 引用：单槽 ID 必须落在同包同槽，配饰 ID 必须落在包内配饰槽。"""
    recipe = raw_recipe if isinstance(raw_recipe, dict) else {}
    item_ids = _pack_item_ids(pack)
    clean: Dict[str, Any] = {}
    for key, value in recipe.items():
        if key == "accessory_ids":
            continue
        if key.endswith("_id"):
            slot = key[: -len("_id")]
            if slot not in storage.SLOTS:
                raise _http(400, f"recipe 含未知槽位键: {key}")
            if value in (None, ""):
                clean[key] = None
                continue
            target = str(value)
            if target not in item_ids[slot]:
                raise _http(400, f"recipe.{key} 引用了不属于 {slot} 槽的单品: {target}")
            clean[key] = target
        else:
            clean[key] = value

    accessories = recipe.get("accessory_ids")
    if accessories is None:
        clean["accessory_ids"] = []
    else:
        if not isinstance(accessories, list):
            raise _http(400, "recipe.accessory_ids 必须是数组")
        seen: List[str] = []
        for entry in accessories:
            target = str(entry or "").strip()
            if not target:
                continue
            if target not in item_ids["accessories"]:
                raise _http(400, f"recipe.accessory_ids 引用了包外/不存在的配饰: {target}")
            if target not in seen:
                seen.append(target)
        clean["accessory_ids"] = seen

    return clean


def _normalize_item(
    pack_id: str,
    slot: str,
    raw: Dict[str, Any],
    item_id: str,
    previous: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    label = _require_text(raw.get("label"), "单品中文名称", MAX_ITEM_LABEL)
    value = _require_text(raw.get("value"), "单品英文描述", 1200)
    meta = raw.get("meta") if isinstance(raw.get("meta"), dict) else {}
    item: Dict[str, Any] = {"id": item_id, "label": label}

    category = str(raw.get("category") or "").strip()
    if category:
        item["category"] = category[:24]
    elif previous and previous.get("category"):
        item["category"] = previous["category"]

    item["value"] = value
    item["meta"] = meta

    thumb_raw = raw.get("thumb", previous.get("thumb") if previous else None)
    if thumb_raw not in (None, ""):
        try:
            thumb = storage.guard_thumb_filename(thumb_raw)
        except ValueError as exc:
            raise _http(400, str(exc))
        if not os.path.isfile(storage.pack_thumb_path(pack_id, thumb)):
            raise _http(400, f"缩略图不存在于本包 thumbs/: {thumb}")
        item["thumb"] = thumb

    if "atomic_set" in raw or (previous and previous.get("atomic_set")):
        item["atomic_set"] = bool(raw.get("atomic_set", previous.get("atomic_set") if previous else False))
        replaces = raw.get("replaces_slots", previous.get("replaces_slots") if previous else []) or []
        if not isinstance(replaces, list):
            raise _http(400, "replaces_slots 必须是数组")
        invalid = [str(x) for x in replaces if str(x) not in storage.SLOTS]
        if invalid:
            raise _http(400, f"replaces_slots 含非法槽位: {invalid}")
        item["replaces_slots"] = [str(x) for x in replaces]

    if raw.get("source_vault_id"):
        try:
            item["source_vault_id"] = storage.guard_asset_id(raw["source_vault_id"], "source_vault_id")
        except ValueError as exc:
            raise _http(400, str(exc))
    return item


def _touch_categories(wardrobe: Dict[str, Any], slot: str, category: Optional[str]) -> None:
    if not category:
        return
    categories = wardrobe.setdefault("categories", {})
    bucket = categories.setdefault(slot, [])
    if category not in bucket:
        bucket.append(category)


def _encode_cover(payload: bytes) -> bytes:
    if Image is None:
        raise _http(501, "服务端未安装 Pillow，无法转存封面")
    if not payload:
        raise _http(400, "封面文件为空")
    try:
        image = Image.open(io.BytesIO(payload))
        image.load()
    except Exception:
        raise _http(400, "无法解析图片内容，请上传 JPG / PNG / WebP")
    if image.mode not in ("RGB", "RGBA"):
        image = image.convert("RGB")
    if max(image.size) > COVER_MAX_SIDE:
        image.thumbnail((COVER_MAX_SIDE, COVER_MAX_SIDE), Image.LANCZOS)
    out = io.BytesIO()
    image.save(out, format="WEBP", quality=COVER_WEBP_QUALITY, method=6)
    return out.getvalue()


def _write_cover(pack_id: str, manifest: Dict[str, Any], payload: bytes) -> Dict[str, Any]:
    encoded = _encode_cover(payload)
    storage.atomic_write_bytes(storage.pack_media_path(pack_id, COVER_FILENAME), encoded)
    manifest["cover"] = COVER_FILENAME
    _save_manifest(pack_id, manifest)
    return {"status": "success", "cover": COVER_FILENAME, "cover_url": storage.cover_url(pack_id, manifest)}


# ------------------------------------------------------------------ 请求模型


class ManifestPatchRequest(BaseModel):
    enabled: Optional[bool] = None
    name: Optional[str] = None
    subtitle: Optional[str] = None
    description: Optional[str] = None
    order: Optional[int] = None
    default_set_id: Optional[str] = None


class ItemCreateRequest(BaseModel):
    slot: str
    item: Dict[str, Any]


class ItemUpdateRequest(BaseModel):
    item: Dict[str, Any]
    target_slot: Optional[str] = None


class BulkItemsRequest(BaseModel):
    slot: str
    item_ids: List[str] = Field(default_factory=list)
    action: Literal["set_category", "move_slot", "set_favorite", "delete"]
    category: Optional[str] = None
    target_slot: Optional[str] = None
    favorite: Optional[bool] = None


class CategoryPatchRequest(BaseModel):
    slot: str
    action: Literal["add", "rename", "delete"]
    name: str
    new_name: Optional[str] = None


class ThumbUploadRequest(BaseModel):
    image_data_url: str


class SetPayload(BaseModel):
    id: Optional[str] = None
    label: str = ""
    group_id: str = ""
    value: str = ""
    atomic_set: Optional[bool] = None
    replaces_slots: Optional[List[str]] = None
    recommended_scene_id: Optional[str] = None
    recipe: Dict[str, Any] = Field(default_factory=dict)


class OutfitPayload(BaseModel):
    id: Optional[str] = None
    label: str = ""
    category: str = ""
    favorite: bool = False
    thumb: Optional[str] = None
    support_mode: str = "default"
    outerwear_state: str = "none"
    tuck_state: str = "auto"
    inner_top_id: Optional[str] = None
    outerwear_id: Optional[str] = None
    bottom_id: Optional[str] = None
    hosiery_id: Optional[str] = None
    footwear_id: Optional[str] = None
    accessory_ids: List[str] = Field(default_factory=list)
    color_overrides: Optional[Dict[str, Dict[str, Any]]] = None


class ScenePayload(BaseModel):
    id: Optional[str] = None
    label: str = ""
    group_id: str = ""
    value: str = ""
    meta: Dict[str, Any] = Field(default_factory=dict)


class CoverFromGalleryRequest(BaseModel):
    date_folder: str
    filename: str


class VaultItemPayload(BaseModel):
    id: Optional[str] = None
    slot: Optional[str] = None
    label: str = ""
    category: str = ""
    value: str = ""
    meta: Dict[str, Any] = Field(default_factory=dict)
    thumb: Optional[str] = None
    source_pack_id: Optional[str] = None
    # 一体件元数据：copy-to-pack 依赖 source.atomic_set（见 copy_vault_to_pack），
    # 必须在 Vault 落盘，禁止静默降级为 false / []。
    atomic_set: bool = False
    replaces_slots: List[str] = Field(default_factory=list)


class VaultScenePayload(BaseModel):
    id: Optional[str] = None
    label: str = ""
    group_id: str = ""
    value: str = ""
    meta: Dict[str, Any] = Field(default_factory=dict)
    source_pack_id: Optional[str] = None


class CopyToPackRequest(BaseModel):
    target_pack_id: str
    asset_type: str
    asset_ids: List[str] = Field(default_factory=list)
    target_category: Optional[str] = None
    target_group_id: Optional[str] = None


class ImageStoryRequest(BaseModel):
    date_folder: str
    filename: str
    tone_preset: str = "xhs_lifestyle"
    custom_instruction: str = ""
    use_metadata_context: bool = True


# ------------------------------------------------------------------ Core


@router.get("/core")
def get_core():
    load_global: Optional[Callable[[], Any]] = _ctx.get("load_global")
    faces_summary: Optional[Callable[[], Any]] = _ctx.get("faces_summary")
    core: Dict[str, Any] = {}
    for name in ("pose", "makeup", "lighting", "camera", "contrast_b"):
        core[name] = storage.read_json(os.path.join(storage.core_root(), f"{name}.json"), [])
    faces = faces_summary() if callable(faces_summary) else []
    return {
        "global": (load_global() or {}) if callable(load_global) else {},
        "core": core,
        "faces": faces if isinstance(faces, list) else [],
        "story_tones": image_story_tone_options(),
    }


# ------------------------------------------------------------------ Packs 读


@router.get("/packs")
def list_packs(response: Response, include_disabled: bool = Query(False)):
    packs: List[Dict[str, Any]] = []
    invalid: List[Dict[str, str]] = []
    for pack_id in storage.list_pack_ids():
        try:
            pack = storage.load_pack(pack_id)
        except storage.PackDataError as exc:
            invalid.append({"id": pack_id, "error": str(exc)})
            continue
        manifest = pack["manifest"]
        if not include_disabled and not manifest.get("enabled"):
            continue
        packs.append(
            {
                "id": pack_id,
                "manifest": manifest,
                "stats": storage.pack_stats(pack),
                "cover_url": storage.cover_url(pack_id, manifest),
            }
        )
    packs.sort(key=lambda p: (p["manifest"].get("order", 0), p["id"]))
    response.headers["Cache-Control"] = "no-store"
    return {"packs": packs, "invalid_packs": invalid, "total": len(packs)}


@router.get("/packs/{pack_id}")
def get_pack(pack_id: str):
    return _pack_payload(_load_pack(pack_id))


@router.patch("/packs/{pack_id}/manifest")
def patch_pack_manifest(pack_id: str, req: ManifestPatchRequest):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    manifest = pack["manifest"]
    sets_doc = pack["sets"]

    if req.enabled is not None:
        manifest["enabled"] = bool(req.enabled)
    if req.name is not None:
        manifest["name"] = _require_text(req.name, "包名称", 60)
    if req.subtitle is not None:
        manifest["subtitle"] = str(req.subtitle).strip()[:80]
    if req.description is not None:
        manifest["description"] = str(req.description).strip()[:400]
    if req.order is not None:
        if req.order < 0 or req.order > 999:
            raise _http(400, "order 必须在 0-999 之间")
        manifest["order"] = int(req.order)
    if req.default_set_id is not None:
        if req.default_set_id == "":
            manifest["default_set_id"] = None
        else:
            if req.default_set_id not in {str(s.get("id")) for s in sets_doc.get("sets", [])}:
                raise _http(400, f"default_set_id 不在本包套装内: {req.default_set_id}")
            manifest["default_set_id"] = req.default_set_id

    _save_manifest(pid, manifest)
    return {"status": "success", "manifest": manifest}


@router.get("/packs/{pack_id}/media/{rel_path:path}")
def get_pack_media(pack_id: str, rel_path: str):
    pid = _pack_id(pack_id)
    try:
        path = storage.pack_media_path(pid, rel_path)
    except (storage.PackDataError, ValueError) as exc:
        raise _http(400, str(exc))
    if not os.path.isfile(path):
        raise _http(404, "媒体文件不存在")
    return FileResponse(path, headers={"Cache-Control": "public, max-age=3600"})


# ------------------------------------------------------------------ Packs 单品写


@router.post("/packs/{pack_id}/items")
def create_pack_item(pack_id: str, req: ItemCreateRequest):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    try:
        slot = storage.guard_slot(req.slot)
    except ValueError as exc:
        raise _slot_error(exc)
    wardrobe = pack["wardrobe"]
    slots = wardrobe.setdefault("slots", {})
    entries = slots.setdefault(slot, [])
    existing_ids = {str(item.get("id")) for item in entries if isinstance(item, dict)}
    all_ids = set().union(*_pack_item_ids(pack).values())
    raw_id = str(req.item.get("id") or "").strip()
    if raw_id:
        try:
            item_id = storage.guard_asset_id(raw_id, "item id")
        except ValueError as exc:
            raise _http(400, str(exc))
        if item_id in all_ids:
            raise _http(409, f"单品 ID 已存在: {item_id}")
    else:
        item_id = storage.make_item_id(pid, slot, existing_ids)

    item = _normalize_item(pid, slot, req.item, item_id)
    entries.insert(0, item)
    _touch_categories(wardrobe, slot, item.get("category"))
    _save_wardrobe(pid, wardrobe)
    return {"status": "success", "slot": slot, "item": item, "stats": storage.pack_stats(pack)}


@router.put("/packs/{pack_id}/items/{slot}/{item_id}")
def update_pack_item(pack_id: str, slot: str, item_id: str, req: ItemUpdateRequest):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    try:
        slot = storage.guard_slot(slot)
        item_id = storage.guard_asset_id(item_id, "item id")
    except ValueError as exc:
        raise _slot_error(exc)
    wardrobe = pack["wardrobe"]
    slots = wardrobe.setdefault("slots", {})
    entries = slots.get(slot) or []
    index = next((i for i, x in enumerate(entries) if isinstance(x, dict) and x.get("id") == item_id), -1)
    if index < 0:
        raise _http(404, f"未找到单品: {slot}/{item_id}")
    previous = entries[index]
    merged_raw = dict(previous)
    merged_raw.update(req.item or {})

    # 跨槽移动：生成目标槽新 ID、旧槽清理、旧引用同步（旧槽位置置空/移除）
    target_raw = (req.target_slot or "").strip()
    if target_raw:
        try:
            dest_slot = storage.guard_slot(target_raw)
        except ValueError as exc:
            raise _slot_error(exc)
        if dest_slot != slot:
            all_ids = set().union(*_pack_item_ids(pack).values())
            new_id = storage.make_item_id(pid, dest_slot, all_ids)
            moved = _normalize_item(pid, dest_slot, merged_raw, new_id, previous)
            if previous.get("favorite"):
                moved["favorite"] = True
            slots[slot] = [x for i, x in enumerate(entries) if i != index]
            slots[dest_slot] = [moved] + (slots.get(dest_slot) or [])
            _touch_categories(wardrobe, dest_slot, moved.get("category"))
            sets_doc = pack["sets"]
            outfits = storage.custom_outfits(wardrobe)
            cleaned_sets, _ = storage.clean_item_references(sets_doc, outfits, slot, item_id)
            _save_wardrobe(pid, wardrobe)
            if cleaned_sets:
                _save_sets(pid, sets_doc)
            return {
                "status": "success",
                "slot": dest_slot,
                "item": moved,
                "stats": storage.pack_stats(pack),
            }

    updated = _normalize_item(pid, slot, merged_raw, item_id, previous)
    entries[index] = updated
    _touch_categories(wardrobe, slot, updated.get("category"))
    _save_wardrobe(pid, wardrobe)
    return {"status": "success", "slot": slot, "item": updated}


@router.delete("/packs/{pack_id}/items/{slot}/{item_id}")
def delete_pack_item(pack_id: str, slot: str, item_id: str, force: bool = Query(False)):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    try:
        slot = storage.guard_slot(slot)
        item_id = storage.guard_asset_id(item_id, "item id")
    except ValueError as exc:
        raise _slot_error(exc)

    wardrobe = pack["wardrobe"]
    entries = (wardrobe.get("slots") or {}).get(slot) or []
    target = next((x for x in entries if isinstance(x, dict) and x.get("id") == item_id), None)
    if target is None:
        raise _http(404, f"未找到单品: {slot}/{item_id}")

    sets_doc = pack["sets"]
    outfits = storage.custom_outfits(wardrobe)
    ref_sets, ref_outfits = storage.item_references(sets_doc, outfits, slot, item_id)
    if (ref_sets or ref_outfits) and not force:
        raise _http(
            409,
            "该单品仍被套装引用",
            code="ASSET_IN_USE",
            referenced_by_sets=ref_sets,
            referenced_by_outfits=ref_outfits,
        )

    cleaned_sets, cleaned_outfits = storage.clean_item_references(sets_doc, outfits, slot, item_id)
    wardrobe["slots"][slot] = [x for x in entries if not (isinstance(x, dict) and x.get("id") == item_id)]
    old_thumb = str(target.get("thumb") or "")
    _save_wardrobe(pid, wardrobe)
    if cleaned_sets:
        _save_sets(pid, sets_doc)

    removed_thumb = None
    if old_thumb and not storage.thumb_in_use(wardrobe, old_thumb):
        path = storage.pack_thumb_path(pid, old_thumb)
        if os.path.isfile(path):
            try:
                os.remove(path)
                removed_thumb = old_thumb
            except OSError:
                removed_thumb = None
    return {
        "status": "success",
        "deleted_id": item_id,
        "slot": slot,
        "cleaned_sets": cleaned_sets,
        "cleaned_outfits": cleaned_outfits,
        "removed_thumb_file": removed_thumb,
    }


@router.post("/packs/{pack_id}/items/bulk")
def bulk_pack_items(pack_id: str, req: BulkItemsRequest):
    """批量操作（对齐旧 wardrobe 批量四操作语义），返回对象 + stats 瘦契约。"""
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    try:
        slot = storage.guard_slot(req.slot)
    except ValueError as exc:
        raise _slot_error(exc)
    id_set = {str(x).strip() for x in (req.item_ids or []) if str(x).strip()}
    if not id_set:
        raise _http(400, "请至少勾选一件单品")

    wardrobe = pack["wardrobe"]
    slots = wardrobe.setdefault("slots", {})
    src_list = slots.setdefault(slot, [])
    sets_doc = pack["sets"]
    outfits = storage.custom_outfits(wardrobe)
    affected = 0
    removed_thumbs: List[str] = []
    cleaned_sets = 0
    cleaned_outfits = 0

    if req.action == "delete":
        kept: List[Any] = []
        for item in src_list:
            if isinstance(item, dict) and item.get("id") in id_set:
                if item.get("thumb"):
                    removed_thumbs.append(str(item["thumb"]))
                cs, co = storage.clean_item_references(sets_doc, outfits, slot, str(item.get("id")))
                cleaned_sets += cs
                cleaned_outfits += co
                affected += 1
            else:
                kept.append(item)
        slots[slot] = kept
    elif req.action == "set_category":
        cat_val = str(req.category or "").strip()[:24]
        for item in src_list:
            if isinstance(item, dict) and item.get("id") in id_set:
                if cat_val:
                    item["category"] = cat_val
                else:
                    item.pop("category", None)
                affected += 1
        if cat_val:
            _touch_categories(wardrobe, slot, cat_val)
    elif req.action == "set_favorite":
        fav = bool(req.favorite)
        for item in src_list:
            if isinstance(item, dict) and item.get("id") in id_set:
                if fav:
                    item["favorite"] = True
                else:
                    item.pop("favorite", None)
                affected += 1
    elif req.action == "move_slot":
        target_raw = (req.target_slot or "").strip()
        if not target_raw:
            raise _http(400, "请选择目标槽位")
        try:
            dest_slot = storage.guard_slot(target_raw)
        except ValueError as exc:
            raise _slot_error(exc)
        if dest_slot == slot:
            raise _http(400, "请选择不同的目标槽位")
        dest_list = slots.setdefault(dest_slot, [])
        all_ids = set().union(*_pack_item_ids(pack).values())
        kept = []
        moved: List[Dict[str, Any]] = []
        for item in src_list:
            if isinstance(item, dict) and item.get("id") in id_set:
                old_id = str(item.get("id"))
                new_id = storage.make_item_id(pid, dest_slot, all_ids)
                all_ids.add(new_id)
                new_item = _normalize_item(pid, dest_slot, dict(item), new_id, item)
                if item.get("favorite"):
                    new_item["favorite"] = True
                moved.append(new_item)
                _touch_categories(wardrobe, dest_slot, new_item.get("category"))
                cs, co = storage.clean_item_references(sets_doc, outfits, slot, old_id)
                cleaned_sets += cs
                cleaned_outfits += co
                affected += 1
            else:
                kept.append(item)
        slots[slot] = kept
        slots[dest_slot] = moved + dest_list

    _save_wardrobe(pid, wardrobe)
    if cleaned_sets:
        _save_sets(pid, sets_doc)
    for thumb in removed_thumbs:
        if storage.thumb_in_use(wardrobe, thumb):
            continue
        path = storage.pack_thumb_path(pid, thumb)
        if os.path.isfile(path):
            try:
                os.remove(path)
            except OSError:
                pass
    return {
        "status": "success",
        "action": req.action,
        "affected": affected,
        "stats": storage.pack_stats(pack),
    }


@router.put("/packs/{pack_id}/categories")
def manage_pack_categories(pack_id: str, req: CategoryPatchRequest):
    """分类增删改（对齐旧 wardrobe 分类语义），返回分类与 stats。"""
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    try:
        slot = storage.guard_slot(req.slot)
    except ValueError as exc:
        raise _slot_error(exc)
    wardrobe = pack["wardrobe"]
    categories = wardrobe.setdefault("categories", {})
    cat_list = categories.setdefault(slot, [])
    slot_items = (wardrobe.get("slots") or {}).get(slot) or []
    name = (req.name or "").strip()[:24]
    if not name:
        raise _http(400, "分类名称不能为空")

    if req.action == "add":
        if name not in cat_list:
            cat_list.append(name)
    elif req.action == "rename":
        new_name = (req.new_name or "").strip()[:24]
        if not new_name:
            raise _http(400, "新分类名称不能为空")
        if name in cat_list:
            idx = cat_list.index(name)
            if new_name in cat_list and new_name != name:
                cat_list.pop(idx)
            else:
                cat_list[idx] = new_name
        elif new_name not in cat_list:
            cat_list.append(new_name)
        for item in slot_items:
            if isinstance(item, dict) and item.get("category") == name:
                item["category"] = new_name
    else:  # delete
        categories[slot] = [c for c in cat_list if c != name]
        for item in slot_items:
            if isinstance(item, dict) and item.get("category") == name:
                item.pop("category", None)

    _save_wardrobe(pid, wardrobe)
    return {
        "status": "success",
        "slot": slot,
        "categories": wardrobe.get("categories", {}).get(slot, []),
        "stats": storage.pack_stats(pack),
    }


@router.post("/packs/{pack_id}/thumbs")
def upload_pack_thumb(pack_id: str, req: ThumbUploadRequest):
    pid = _pack_id(pack_id)
    _load_pack(pid)
    raw_url = (req.image_data_url or "").strip()
    if not raw_url:
        raise _http(400, "图片数据不能为空")
    head = raw_url.split("base64,", 1)[-1][:16]
    if head.startswith("iVBOR"):
        ext = "png"
    elif head.startswith("/9j/"):
        ext = "jpg"
    elif head.startswith("UklGR"):
        ext = "webp"
    else:
        raise _http(400, "仅支持 JPG / PNG / WebP 缩略图格式")
    try:
        payload = base64.b64decode(raw_url.split("base64,", 1)[-1])
    except Exception:
        raise _http(400, "Base64 图片解码失败")
    if len(payload) > MAX_THUMB_BYTES:
        raise _http(413, "缩略图体积超过 3MB 上限")
    if Image is not None:
        try:
            Image.open(io.BytesIO(payload)).verify()
        except Exception:
            raise _http(400, "缩略图内容损坏或非有效图片")
    thumbs_dir = storage.pack_thumbs_dir(pid)
    os.makedirs(thumbs_dir, exist_ok=True)
    filename = f"th_{datetime.now().strftime('%y%m%d_%H%M%S')}_{secrets.token_hex(3)}.{ext}"
    storage.atomic_write_bytes(storage.pack_thumb_path(pid, filename), payload)
    return {"status": "success", "thumb": filename, "url": f"/api/packs/{pid}/media/thumbs/{filename}"}


# ------------------------------------------------------------------ Packs 套装写


@router.post("/packs/{pack_id}/sets")
def create_pack_set(pack_id: str, req: SetPayload):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    sets_doc = pack["sets"]
    label = _require_text(req.label, "套装名称", 60)
    group_id = str(req.group_id or "").strip()
    if group_id not in _pack_group_ids(sets_doc):
        raise _http(400, f"group_id 不属于本包套组: {group_id}")
    recipe = _validate_recipe(pack, req.recipe)
    if req.atomic_set:
        refs = [v for k, v in recipe.items() if k.endswith("_id") and v]
        if len(refs) != 1:
            raise _http(400, "atomic_set 套装必须且只能引用 1 件原子单品")
    scene_id = req.recommended_scene_id or None
    if scene_id and scene_id not in _scene_ids(pack):
        raise _http(400, f"recommended_scene_id 不属于本包场景: {scene_id}")
    existing_ids = {str(s.get("id")) for s in sets_doc.get("sets", [])}
    if req.id:
        try:
            set_id = storage.guard_asset_id(req.id, "set id")
        except ValueError as exc:
            raise _http(400, str(exc))
        if set_id in existing_ids:
            raise _http(409, f"套装 ID 已存在: {set_id}")
    else:
        set_id = f"{storage.pack_prefix(pid)}_set_{secrets.token_hex(3)}"

    replaces = [str(x) for x in (req.replaces_slots or [])]
    invalid = [x for x in replaces if x not in storage.SLOTS]
    if invalid:
        raise _http(400, f"replaces_slots 含非法槽位: {invalid}")

    entry = {
        "id": set_id,
        "label": label,
        "group_id": group_id,
        "value": str(req.value or "").strip()[:2000],
        "atomic_set": bool(req.atomic_set),
        "replaces_slots": replaces,
        "recommended_scene_id": scene_id,
        "recipe": recipe,
    }
    sets_doc.setdefault("sets", []).insert(0, entry)
    _save_sets(pid, sets_doc)
    return {"status": "success", "set": entry}


@router.put("/packs/{pack_id}/sets/{set_id}")
def update_pack_set(pack_id: str, set_id: str, req: SetPayload):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    sets_doc = pack["sets"]
    try:
        set_id = storage.guard_asset_id(set_id, "set id")
    except ValueError as exc:
        raise _http(400, str(exc))
    entries = sets_doc.get("sets") or []
    index = next((i for i, x in enumerate(entries) if isinstance(x, dict) and x.get("id") == set_id), -1)
    if index < 0:
        raise _http(404, f"未找到套装: {set_id}")

    previous = dict(entries[index])
    if req.label:
        previous["label"] = _require_text(req.label, "套装名称", 60)
    if req.group_id:
        if req.group_id not in _pack_group_ids(sets_doc):
            raise _http(400, f"group_id 不属于本包套组: {req.group_id}")
        previous["group_id"] = req.group_id
    if req.value:
        previous["value"] = str(req.value).strip()[:2000]
    if req.recipe:
        previous["recipe"] = _validate_recipe(pack, req.recipe)
    if req.atomic_set is not None:
        previous["atomic_set"] = bool(req.atomic_set)
    if req.replaces_slots is not None:
        replaces = [str(x) for x in req.replaces_slots]
        if any(x not in storage.SLOTS for x in replaces):
            raise _http(400, "replaces_slots 含非法槽位")
        previous["replaces_slots"] = replaces
    if "recommended_scene_id" in req.model_fields_set:
        new_scene = req.recommended_scene_id
        if new_scene not in (None, ""):
            if new_scene not in _scene_ids(pack):
                raise _http(400, f"recommended_scene_id 不属于本包场景: {new_scene}")
            previous["recommended_scene_id"] = new_scene
        else:
            previous["recommended_scene_id"] = None
    if previous.get("atomic_set"):
        refs = [v for k, v in (previous.get("recipe") or {}).items() if k.endswith("_id") and v]
        if len(refs) != 1:
            raise _http(400, "atomic_set 套装必须且只能引用 1 件原子单品")

    entries[index] = previous
    _save_sets(pid, sets_doc)
    return {"status": "success", "set": previous}


@router.delete("/packs/{pack_id}/sets/{set_id}")
def delete_pack_set(pack_id: str, set_id: str, force: bool = Query(False)):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    sets_doc = pack["sets"]
    manifest = pack["manifest"]
    try:
        set_id = storage.guard_asset_id(set_id, "set id")
    except ValueError as exc:
        raise _http(400, str(exc))

    is_default = str(manifest.get("default_set_id") or "") == set_id
    if is_default and not force:
        raise _http(
            409,
            "该套组为当前风格包默认套组",
            code="ASSET_IN_USE",
            is_default_set=True,
            referenced_by_sets=[],
            referenced_by_outfits=[],
        )

    entries = sets_doc.get("sets") or []
    kept = [x for x in entries if not (isinstance(x, dict) and x.get("id") == set_id)]
    if len(kept) == len(entries):
        raise _http(404, f"未找到套装: {set_id}")
    sets_doc["sets"] = kept
    _save_sets(pid, sets_doc)
    # 包内套装数据结构无缩略图字段，独占缩略图清理为 no-op（如实处理，不臆造字段）。
    switched_default_set_id: Optional[str] = None
    if is_default:
        remaining = [x for x in kept if isinstance(x, dict) and x.get("id")]
        switched_default_set_id = str(remaining[0]["id"]) if remaining else None
        manifest["default_set_id"] = switched_default_set_id
        _save_manifest(pid, manifest)
    return {
        "status": "success",
        "deleted_id": set_id,
        "switched_default_set_id": switched_default_set_id,
    }


# ------------------------------------------------------------------ Packs 自定义套组写


def _outfit_thumb(pack_id: str, thumb: Optional[str]) -> Optional[str]:
    if thumb in (None, ""):
        return None
    try:
        safe = storage.guard_thumb_filename(thumb)
    except ValueError as exc:
        raise _http(400, str(exc))
    if not os.path.isfile(storage.pack_thumb_path(pack_id, safe)):
        raise _http(400, f"缩略图不存在于本包 thumbs/: {safe}")
    return safe


DYE_COLOR_SLOTS: Tuple[str, ...] = ("inner_top", "outerwear", "bottom", "hosiery", "footwear")


def _validate_color_overrides(raw: Any) -> Dict[str, Dict[str, str]]:
    """染色覆盖严格校验：仅 5 染色槽、hex 必须 #[0-9A-F]{6}、必带 promptColor；非法即 400。"""
    if not isinstance(raw, dict):
        raise _http(400, "color_overrides 必须是对象")
    clean: Dict[str, Dict[str, str]] = {}
    for slot_key, cfg in raw.items():
        slot_name = str(slot_key or "").strip()
        if slot_name not in DYE_COLOR_SLOTS:
            raise _http(400, f"color_overrides 含非法染色槽位: {slot_name}")
        if not isinstance(cfg, dict):
            raise _http(400, f"color_overrides.{slot_name} 必须是对象")
        hex_val = str(cfg.get("hex") or "").strip().upper()
        prompt_color = str(cfg.get("promptColor") or "").strip()[:48]
        label_zh = str(cfg.get("labelZh") or "").strip()[:16]
        if not re.fullmatch(r"#[0-9A-F]{6}", hex_val):
            raise _http(400, f"color_overrides.{slot_name} 颜色值必须是 #RRGGBB 格式")
        if not prompt_color:
            raise _http(400, f"color_overrides.{slot_name} 缺少 promptColor")
        clean[slot_name] = {
            "hex": hex_val,
            "promptColor": prompt_color,
            "labelZh": label_zh or hex_val,
        }
    return clean


def _validate_outfit_refs(pack: Dict[str, Any], payload: OutfitPayload) -> Dict[str, Any]:
    item_ids = _pack_item_ids(pack)
    data: Dict[str, Any] = {
        "label": "",
        "category": str(payload.category or "").strip()[:24],
        "favorite": bool(payload.favorite),
        "support_mode": payload.support_mode if payload.support_mode in ("default", "structured_lift", "unstructured_drape") else "default",
        "outerwear_state": payload.outerwear_state if payload.outerwear_state in ("none", "open", "draped", "closed") else "none",
        "tuck_state": payload.tuck_state if payload.tuck_state in ("auto", "tucked", "untucked") else "auto",
    }
    for slot in ("inner_top", "outerwear", "bottom", "hosiery", "footwear"):
        value = getattr(payload, f"{slot}_id", None)
        if value:
            if value not in item_ids[slot]:
                raise _http(400, f"{slot}_id 不属于本包 {slot} 槽: {value}")
            data[f"{slot}_id"] = value
        else:
            data[f"{slot}_id"] = None
    accessories: List[str] = []
    for entry in payload.accessory_ids or []:
        target = str(entry or "").strip()
        if not target:
            continue
        if target not in item_ids["accessories"]:
            raise _http(400, f"accessory_ids 引用了包外/不存在的配饰: {target}")
        if target not in accessories:
            accessories.append(target)
    data["accessory_ids"] = accessories[:4]
    if payload.color_overrides is not None:
        cleaned_colors = _validate_color_overrides(payload.color_overrides)
        if cleaned_colors:
            data["color_overrides"] = cleaned_colors
    return data


@router.post("/packs/{pack_id}/outfits")
def create_pack_outfit(pack_id: str, req: OutfitPayload):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    wardrobe = pack["wardrobe"]
    label = _require_text(req.label, "套装名称", MAX_ITEM_LABEL)
    outfit = _validate_outfit_refs(pack, req)
    outfit["label"] = label
    outfit["thumb"] = _outfit_thumb(pid, req.thumb)
    existing = storage.custom_outfits(wardrobe)
    outfit_id = f"{storage.pack_prefix(pid)}_outfit_{datetime.now().strftime('%y%m%d_%H%M%S')}_{secrets.token_hex(2)}"
    if any(x.get("id") == outfit_id for x in existing):
        raise _http(409, f"套组 ID 冲突: {outfit_id}")
    outfit["id"] = outfit_id
    outfit["created_at"] = _now_iso()
    wardrobe["custom_outfits"] = [{**outfit}] + existing
    _save_wardrobe(pid, wardrobe)
    return {"status": "success", "outfit": outfit}


@router.put("/packs/{pack_id}/outfits/{outfit_id}")
def update_pack_outfit(pack_id: str, outfit_id: str, req: OutfitPayload):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    wardrobe = pack["wardrobe"]
    try:
        outfit_id = storage.guard_asset_id(outfit_id, "outfit id")
    except ValueError as exc:
        raise _http(400, str(exc))
    existing = storage.custom_outfits(wardrobe)
    index = next((i for i, x in enumerate(existing) if x.get("id") == outfit_id), -1)
    if index < 0:
        raise _http(404, f"未找到套组: {outfit_id}")
    previous = existing[index]
    provided = req.model_dump(exclude_unset=True)
    validated = _validate_outfit_refs(pack, req)
    merged = dict(previous)
    # PUT 语义与套装一致：只覆盖显式传入的字段，未传字段保持原值
    for key in (
        "support_mode",
        "outerwear_state",
        "tuck_state",
        "favorite",
        "category",
        "inner_top_id",
        "outerwear_id",
        "bottom_id",
        "hosiery_id",
        "footwear_id",
        "accessory_ids",
        "color_overrides",
    ):
        if key in provided:
            merged[key] = validated.get(key)
    if provided.get("label"):
        merged["label"] = _require_text(req.label, "套装名称", MAX_ITEM_LABEL)
    if "thumb" in provided:
        merged["thumb"] = _outfit_thumb(pid, req.thumb)
    merged["id"] = outfit_id
    existing[index] = merged
    wardrobe["custom_outfits"] = existing
    _save_wardrobe(pid, wardrobe)
    return {"status": "success", "outfit": merged}


@router.delete("/packs/{pack_id}/outfits/{outfit_id}")
def delete_pack_outfit(pack_id: str, outfit_id: str):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    wardrobe = pack["wardrobe"]
    try:
        outfit_id = storage.guard_asset_id(outfit_id, "outfit id")
    except ValueError as exc:
        raise _http(400, str(exc))
    existing = storage.custom_outfits(wardrobe)
    target = next((x for x in existing if x.get("id") == outfit_id), None)
    kept = [x for x in existing if x.get("id") != outfit_id]
    if target is None:
        raise _http(404, f"未找到套组: {outfit_id}")
    removed_thumb_file = ""
    thumb = str(target.get("thumb") or "")
    wardrobe["custom_outfits"] = kept
    # 只有被删套组的缩略图不再被同包其他单品/套组引用时，才物理删除（独占才删）
    if thumb and not storage.thumb_in_use(wardrobe, thumb):
        try:
            safe_thumb = storage.guard_thumb_filename(thumb)
            thumb_path = storage.pack_thumb_path(pid, safe_thumb)
            if os.path.isfile(thumb_path):
                os.remove(thumb_path)
                removed_thumb_file = safe_thumb
        except (ValueError, OSError):
            pass
    _save_wardrobe(pid, wardrobe)
    return {"status": "success", "deleted_id": outfit_id, "removed_thumb_file": removed_thumb_file}


# ------------------------------------------------------------------ Packs 场景写


@router.post("/packs/{pack_id}/scenes")
def create_pack_scene(pack_id: str, req: ScenePayload):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    scenes_doc = pack["scenes"]
    label = _require_text(req.label, "场景名称", 80)
    group_id = str(req.group_id or "").strip()
    if group_id not in _scene_group_ids(scenes_doc):
        raise _http(400, f"group_id 不属于本包场景分组: {group_id}")
    value = _require_text(req.value, "场景英文描述", 2000)
    existing = [x for x in scenes_doc.get("scenes", []) if isinstance(x, dict)]
    existing_ids = {str(x.get("id")) for x in existing}
    if req.id:
        try:
            scene_id = storage.guard_asset_id(req.id, "scene id")
        except ValueError as exc:
            raise _http(400, str(exc))
        if scene_id in existing_ids:
            raise _http(409, f"场景 ID 已存在: {scene_id}")
    else:
        scene_id = storage.make_scene_id(pid, existing_ids)
    scene = {
        "id": scene_id,
        "label": label,
        "group_id": group_id,
        "value": value,
        "meta": req.meta or {},
    }
    scenes_doc.setdefault("scenes", []).insert(0, scene)
    _save_scenes(pid, scenes_doc)
    return {"status": "success", "scene": scene}


@router.put("/packs/{pack_id}/scenes/{scene_id}")
def update_pack_scene(pack_id: str, scene_id: str, req: ScenePayload):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    scenes_doc = pack["scenes"]
    try:
        scene_id = storage.guard_asset_id(scene_id, "scene id")
    except ValueError as exc:
        raise _http(400, str(exc))
    entries = [x for x in scenes_doc.get("scenes", []) if isinstance(x, dict)]
    index = next((i for i, x in enumerate(entries) if x.get("id") == scene_id), -1)
    if index < 0:
        raise _http(404, f"未找到场景: {scene_id}")
    scene = dict(entries[index])
    if req.label:
        scene["label"] = _require_text(req.label, "场景名称", 80)
    if req.group_id:
        if req.group_id not in _scene_group_ids(scenes_doc):
            raise _http(400, f"group_id 不属于本包场景分组: {req.group_id}")
        scene["group_id"] = req.group_id
    if req.value:
        scene["value"] = _require_text(req.value, "场景英文描述", 2000)
    if req.meta:
        scene["meta"] = req.meta
    scene["id"] = scene_id
    entries[index] = scene
    scenes_doc["scenes"] = entries
    _save_scenes(pid, scenes_doc)
    return {"status": "success", "scene": scene}


@router.delete("/packs/{pack_id}/scenes/{scene_id}")
def delete_pack_scene(pack_id: str, scene_id: str, force: bool = Query(False)):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    try:
        scene_id = storage.guard_asset_id(scene_id, "scene id")
    except ValueError as exc:
        raise _http(400, str(exc))
    scenes_doc = pack["scenes"]
    entries = [x for x in scenes_doc.get("scenes", []) if isinstance(x, dict)]
    if not any(x.get("id") == scene_id for x in entries):
        raise _http(404, f"未找到场景: {scene_id}")

    sets_doc = pack["sets"]
    ref_sets = storage.scene_references(sets_doc, scene_id)
    if ref_sets and not force:
        raise _http(
            409,
            "该场景仍被套装设为推荐场景",
            code="ASSET_IN_USE",
            referenced_by_sets=ref_sets,
            referenced_by_outfits=[],
        )
    cleaned = storage.clean_scene_references(sets_doc, scene_id)
    scenes_doc["scenes"] = [x for x in entries if x.get("id") != scene_id]
    _save_scenes(pid, scenes_doc)
    if cleaned:
        _save_sets(pid, sets_doc)
    return {"status": "success", "deleted_id": scene_id, "cleaned_sets": cleaned, "cleaned_outfits": 0}


# ------------------------------------------------------------------ 封面


@router.put("/packs/{pack_id}/cover")
async def upload_pack_cover(pack_id: str, file: UploadFile = File(...)):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    filename = str(file.filename or "").lower()
    ext = os.path.splitext(filename)[1].lstrip(".")
    if ext and ext not in ("jpg", "jpeg", "png", "webp"):
        raise _http(400, "仅支持 JPG / PNG / WebP 封面")
    payload = await file.read()
    if len(payload) > MAX_COVER_BYTES:
        raise _http(413, "封面体积超过 10MB 上限")
    return _write_cover(pid, pack["manifest"], payload)


@router.post("/packs/{pack_id}/cover/from-gallery")
def upload_pack_cover_from_gallery(pack_id: str, req: CoverFromGalleryRequest):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    gallery_image_path: Optional[Callable[[str, str], str]] = _ctx.get("gallery_image_path")
    if not callable(gallery_image_path):
        raise _http(501, "作品库路径守卫未装配")
    try:
        source = gallery_image_path(req.date_folder, req.filename)
    except ValueError as exc:
        raise _http(400, str(exc))
    except FileNotFoundError as exc:
        raise _http(404, str(exc))
    with open(source, "rb") as fh:
        payload = fh.read()
    if len(payload) > MAX_COVER_BYTES:
        raise _http(413, "作品库图片超过 10MB 上限")
    return _write_cover(pid, pack["manifest"], payload)


@router.delete("/packs/{pack_id}/cover")
def delete_pack_cover(pack_id: str):
    pid = _pack_id(pack_id)
    pack = _load_pack(pid)
    path = storage.pack_media_path(pid, COVER_FILENAME)
    if os.path.isfile(path):
        try:
            os.remove(path)
        except OSError as exc:
            # Windows 下若有客户端仍在读取该文件会被独占锁住，返回可重试的 409 而非 500
            raise _http(409, f"封面文件正被占用，稍后重试: {exc}")
    pack["manifest"]["cover"] = None
    _save_manifest(pid, pack["manifest"])
    return {"status": "success", "cover": None, "cover_url": None}


# ------------------------------------------------------------------ Vault


def _vault_items_doc() -> Dict[str, Any]:
    doc = storage.read_json(storage.vault_json_path("items.json"), None)
    if not isinstance(doc, dict):
        doc = {"schema_version": "2.0.0", "items": []}
    if not isinstance(doc.get("items"), list):
        doc["items"] = []
    doc.setdefault("schema_version", "2.0.0")
    return doc


def _vault_scenes_doc() -> Dict[str, Any]:
    doc = storage.read_json(storage.vault_json_path("scenes.json"), None)
    if not isinstance(doc, dict):
        doc = {"schema_version": "2.0.0", "scenes": []}
    if not isinstance(doc.get("scenes"), list):
        doc["scenes"] = []
    doc.setdefault("schema_version", "2.0.0")
    return doc


def _validate_replaces_slots(raw: Any) -> List[str]:
    """一体件覆盖槽位校验：仅接受 storage.SLOTS 内合法槽位，非法槽 400（不清空、不降级）。"""
    clean: List[str] = []
    for entry in raw or []:
        slot = str(entry or "").strip()
        if not slot:
            continue
        if slot not in storage.SLOTS:
            raise _http(400, f"replaces_slots 含非法槽位: {slot}")
        if slot not in clean:
            clean.append(slot)
    return clean


def _vault_thumb_still_referenced(filename: str) -> bool:
    """记录已写盘后调用：检查缩略图是否仍被其他 vault item / scene 引用。"""
    for entry in _vault_items_doc()["items"]:
        if isinstance(entry, dict) and entry.get("thumb") == filename:
            return True
    for entry in _vault_scenes_doc()["scenes"]:
        if isinstance(entry, dict) and entry.get("thumb") == filename:
            return True
    return False


def _unlink_vault_thumb_if_exclusive(filename: Any) -> Optional[str]:
    """独占缩略图才物理删除；缺失 / 共享 / 删除失败一律返回 None。"""
    if not filename:
        return None
    try:
        safe = storage.guard_thumb_filename(filename)
    except ValueError:
        return None
    if _vault_thumb_still_referenced(safe):
        return None
    path = storage.vault_thumb_path(safe)
    if not os.path.isfile(path):
        return None
    try:
        os.remove(path)
    except OSError:
        return None
    return safe


@router.get("/vault")
def get_vault():
    items_doc = _vault_items_doc()
    scenes_doc = _vault_scenes_doc()
    thumbs_dir = storage.vault_thumbs_dir()
    thumbs = []
    if os.path.isdir(thumbs_dir):
        thumbs = sorted(
            name
            for name in os.listdir(thumbs_dir)
            if not name.startswith(".") and os.path.isfile(os.path.join(thumbs_dir, name))
        )
    return {
        "items": items_doc["items"],
        "scenes": scenes_doc["scenes"],
        "thumbs": thumbs,
        "stats": {"items": len(items_doc["items"]), "scenes": len(scenes_doc["scenes"])},
    }


@router.post("/vault/items")
def create_vault_item(req: VaultItemPayload):
    try:
        slot = storage.guard_slot(req.slot)
    except ValueError as exc:
        raise _slot_error(exc)
    doc = _vault_items_doc()
    existing_ids = {str(x.get("id")) for x in doc["items"] if isinstance(x, dict)}
    if req.id:
        try:
            item_id = storage.guard_asset_id(req.id, "vault item id")
        except ValueError as exc:
            raise _http(400, str(exc))
        if item_id in existing_ids:
            raise _http(409, f"Vault 单品 ID 已存在: {item_id}")
    else:
        item_id = f"vault_{storage.SLOT_ID_PREFIX[slot]}_{secrets.token_hex(4)}"
        while item_id in existing_ids:
            item_id = f"vault_{storage.SLOT_ID_PREFIX[slot]}_{secrets.token_hex(4)}"
    item: Dict[str, Any] = {
        "id": item_id,
        "slot": slot,
        "label": _require_text(req.label, "单品中文名称", MAX_ITEM_LABEL),
        "category": str(req.category or "").strip()[:24],
        "value": _require_text(req.value, "单品英文描述", 1200),
        "meta": req.meta if isinstance(req.meta, dict) else {},
        "atomic_set": bool(req.atomic_set),
        "replaces_slots": _validate_replaces_slots(req.replaces_slots),
        "created_at": _now_iso(),
    }
    if req.thumb:
        try:
            item["thumb"] = storage.guard_thumb_filename(req.thumb)
        except ValueError as exc:
            raise _http(400, str(exc))
    if req.source_pack_id:
        try:
            item["source_pack_id"] = storage.guard_pack_id(req.source_pack_id)
        except storage.PackDataError as exc:
            raise _http(400, str(exc))
    doc["items"].insert(0, item)
    storage.atomic_write_json(storage.vault_json_path("items.json"), doc)
    return {"status": "success", "item": item}


@router.put("/vault/items/{item_id}")
def update_vault_item(item_id: str, req: VaultItemPayload):
    try:
        item_id = storage.guard_asset_id(item_id, "vault item id")
    except ValueError as exc:
        raise _http(400, str(exc))
    doc = _vault_items_doc()
    index = next((i for i, x in enumerate(doc["items"]) if isinstance(x, dict) and x.get("id") == item_id), -1)
    if index < 0:
        raise _http(404, f"Vault 单品不存在: {item_id}")
    previous = doc["items"][index]
    item = dict(previous)
    item["id"] = item_id
    if req.slot:
        try:
            item["slot"] = storage.guard_slot(req.slot)
        except ValueError as exc:
            raise _slot_error(exc)
    if req.label:
        item["label"] = _require_text(req.label, "单品中文名称", MAX_ITEM_LABEL)
    if req.category:
        item["category"] = str(req.category).strip()[:24]
    if req.value:
        item["value"] = _require_text(req.value, "单品英文描述", 1200)
    if req.meta:
        item["meta"] = req.meta
    # 一体件字段：仅在显式传入时覆盖，避免局部 PUT 把已有 atomic 元数据清空（禁静默降级）
    provided = req.model_fields_set
    if "atomic_set" in provided:
        item["atomic_set"] = bool(req.atomic_set)
    if "replaces_slots" in provided:
        item["replaces_slots"] = _validate_replaces_slots(req.replaces_slots)
    if req.thumb is not None:
        if req.thumb == "":
            item.pop("thumb", None)
        else:
            try:
                item["thumb"] = storage.guard_thumb_filename(req.thumb)
            except ValueError as exc:
                raise _http(400, str(exc))
    item["updated_at"] = _now_iso()
    doc["items"][index] = item
    storage.atomic_write_json(storage.vault_json_path("items.json"), doc)
    return {"status": "success", "item": item}


@router.delete("/vault/items/{item_id}")
def delete_vault_item(item_id: str):
    """Vault 单品物理删除：先原子写盘移除记录，再仅清理确属独占的缩略图。"""
    try:
        item_id = storage.guard_asset_id(item_id, "vault item id")
    except ValueError as exc:
        raise _http(400, str(exc))
    doc = _vault_items_doc()
    index = next(
        (i for i, x in enumerate(doc["items"]) if isinstance(x, dict) and x.get("id") == item_id),
        -1,
    )
    if index < 0:
        raise _http(404, f"Vault 单品不存在: {item_id}")
    removed = doc["items"].pop(index)
    storage.atomic_write_json(storage.vault_json_path("items.json"), doc)
    removed_thumb = _unlink_vault_thumb_if_exclusive(removed.get("thumb") if isinstance(removed, dict) else None)
    return {"status": "success", "deleted_id": item_id, "removed_thumb_file": removed_thumb}


@router.post("/vault/scenes")
def create_vault_scene(req: VaultScenePayload):
    doc = _vault_scenes_doc()
    existing_ids = {str(x.get("id")) for x in doc["scenes"] if isinstance(x, dict)}
    if req.id:
        try:
            scene_id = storage.guard_asset_id(req.id, "vault scene id")
        except ValueError as exc:
            raise _http(400, str(exc))
        if scene_id in existing_ids:
            raise _http(409, f"Vault 场景 ID 已存在: {scene_id}")
    else:
        scene_id = f"vault_scene_{secrets.token_hex(4)}"
        while scene_id in existing_ids:
            scene_id = f"vault_scene_{secrets.token_hex(4)}"
    scene: Dict[str, Any] = {
        "id": scene_id,
        "label": _require_text(req.label, "场景名称", 80),
        "group_id": str(req.group_id or "").strip()[:64],
        "value": _require_text(req.value, "场景英文描述", 2000),
        "meta": req.meta if isinstance(req.meta, dict) else {},
        "created_at": _now_iso(),
    }
    if req.source_pack_id:
        try:
            scene["source_pack_id"] = storage.guard_pack_id(req.source_pack_id)
        except storage.PackDataError as exc:
            raise _http(400, str(exc))
    doc["scenes"].insert(0, scene)
    storage.atomic_write_json(storage.vault_json_path("scenes.json"), doc)
    return {"status": "success", "scene": scene}


@router.put("/vault/scenes/{scene_id}")
def update_vault_scene(scene_id: str, req: VaultScenePayload):
    try:
        scene_id = storage.guard_asset_id(scene_id, "vault scene id")
    except ValueError as exc:
        raise _http(400, str(exc))
    doc = _vault_scenes_doc()
    index = next((i for i, x in enumerate(doc["scenes"]) if isinstance(x, dict) and x.get("id") == scene_id), -1)
    if index < 0:
        raise _http(404, f"Vault 场景不存在: {scene_id}")
    scene = dict(doc["scenes"][index])
    scene["id"] = scene_id
    if req.label:
        scene["label"] = _require_text(req.label, "场景名称", 80)
    if req.group_id:
        scene["group_id"] = str(req.group_id).strip()[:64]
    if req.value:
        scene["value"] = _require_text(req.value, "场景英文描述", 2000)
    if req.meta:
        scene["meta"] = req.meta
    scene["updated_at"] = _now_iso()
    doc["scenes"][index] = scene
    storage.atomic_write_json(storage.vault_json_path("scenes.json"), doc)
    return {"status": "success", "scene": scene}


@router.delete("/vault/scenes/{scene_id}")
def delete_vault_scene(scene_id: str):
    """Vault 场景物理删除：与单品同构，缩略图共享判定后独占才 unlink。"""
    try:
        scene_id = storage.guard_asset_id(scene_id, "vault scene id")
    except ValueError as exc:
        raise _http(400, str(exc))
    doc = _vault_scenes_doc()
    index = next(
        (i for i, x in enumerate(doc["scenes"]) if isinstance(x, dict) and x.get("id") == scene_id),
        -1,
    )
    if index < 0:
        raise _http(404, f"Vault 场景不存在: {scene_id}")
    removed = doc["scenes"].pop(index)
    storage.atomic_write_json(storage.vault_json_path("scenes.json"), doc)
    removed_thumb = _unlink_vault_thumb_if_exclusive(removed.get("thumb") if isinstance(removed, dict) else None)
    return {"status": "success", "deleted_id": scene_id, "removed_thumb_file": removed_thumb}


@router.post("/vault/thumbs")
def upload_vault_thumb(req: ThumbUploadRequest):
    raw_url = (req.image_data_url or "").strip()
    if not raw_url:
        raise _http(400, "图片数据不能为空")
    head = raw_url.split("base64,", 1)[-1][:16]
    if head.startswith("iVBOR"):
        ext = "png"
    elif head.startswith("/9j/"):
        ext = "jpg"
    elif head.startswith("UklGR"):
        ext = "webp"
    else:
        raise _http(400, "仅支持 JPG / PNG / WebP 缩略图格式")
    try:
        payload = base64.b64decode(raw_url.split("base64,", 1)[-1])
    except Exception:
        raise _http(400, "Base64 图片解码失败")
    if len(payload) > MAX_THUMB_BYTES:
        raise _http(413, "缩略图体积超过 3MB 上限")
    if Image is not None:
        try:
            Image.open(io.BytesIO(payload)).verify()
        except Exception:
            raise _http(400, "缩略图内容损坏或非有效图片")
    os.makedirs(storage.vault_thumbs_dir(), exist_ok=True)
    filename = f"th_{datetime.now().strftime('%y%m%d_%H%M%S')}_{secrets.token_hex(3)}.{ext}"
    storage.atomic_write_bytes(storage.vault_thumb_path(filename), payload)
    return {"status": "success", "thumb": filename, "url": f"/api/vault/thumbs/{filename}"}


@router.get("/vault/thumbs/{filename}")
def get_vault_thumb(filename: str):
    try:
        path = storage.vault_thumb_path(filename)
    except ValueError as exc:
        raise _http(400, str(exc))
    if not os.path.isfile(path):
        raise _http(404, "缩略图不存在")
    return FileResponse(path, headers={"Cache-Control": "public, max-age=86400"})


def _copy_thumb_to_pack(pack_id: str, filename: str) -> Optional[str]:
    """把 Vault 缩略图物理复制成目标包内独立文件，母本删除不影响包内副本。"""
    try:
        source = storage.vault_thumb_path(filename)
    except ValueError:
        return None
    if not os.path.isfile(source):
        return None
    ext = os.path.splitext(filename)[1].lower().lstrip(".") or "jpg"
    os.makedirs(storage.pack_thumbs_dir(pack_id), exist_ok=True)
    new_name = f"th_{datetime.now().strftime('%y%m%d_%H%M%S')}_{secrets.token_hex(3)}.{ext}"
    with open(source, "rb") as fh:
        payload = fh.read()
    storage.atomic_write_bytes(storage.pack_thumb_path(pack_id, new_name), payload)
    return new_name


@router.post("/vault/copy-to-pack")
def copy_vault_to_pack(req: CopyToPackRequest):
    pid = _pack_id(req.target_pack_id)
    pack = _load_pack(pid)
    if req.asset_type not in ("item", "scene"):
        raise _http(400, "asset_type 只支持 item / scene")
    ids = [str(x or "").strip() for x in (req.asset_ids or []) if str(x or "").strip()]
    if not ids:
        raise _http(400, "asset_ids 不能为空")

    copied: List[Dict[str, Any]] = []
    skipped: List[Dict[str, str]] = []
    wardrobe = pack["wardrobe"]
    scenes_doc = pack["scenes"]

    if req.asset_type == "item":
        vault_doc = _vault_items_doc()
        vault_map = {str(x.get("id")): x for x in vault_doc["items"] if isinstance(x, dict)}
        slots = wardrobe.setdefault("slots", {})
        for source_id in ids:
            source = vault_map.get(source_id)
            if not source:
                skipped.append({"id": source_id, "reason": "Vault 中不存在该单品"})
                continue
            try:
                slot = storage.guard_slot(source.get("slot"))
            except ValueError:
                skipped.append({"id": source_id, "reason": "源单品槽位非法"})
                continue
            entries = slots.setdefault(slot, [])
            existing_ids = {str(item.get("id")) for item in entries if isinstance(item, dict)}
            new_id = storage.make_item_id(pid, slot, existing_ids)
            item = {
                "id": new_id,
                "label": str(source.get("label") or "").strip()[:MAX_ITEM_LABEL] or "未命名单品",
                "category": str(req.target_category or source.get("category") or "").strip()[:24],
                "value": str(source.get("value") or "").strip()[:1200],
                "meta": source.get("meta") if isinstance(source.get("meta"), dict) else {},
                "source_vault_id": source_id,
            }
            if not item["value"]:
                skipped.append({"id": source_id, "reason": "源单品描述为空"})
                continue
            thumb = source.get("thumb")
            if thumb:
                new_thumb = _copy_thumb_to_pack(pid, str(thumb))
                if new_thumb:
                    item["thumb"] = new_thumb
            if source.get("atomic_set"):
                item["atomic_set"] = True
                item["replaces_slots"] = [str(x) for x in (source.get("replaces_slots") or []) if str(x) in storage.SLOTS]
            entries.insert(0, item)
            _touch_categories(wardrobe, slot, item.get("category"))
            copied.append({"asset_type": "item", "source_id": source_id, "new_id": new_id, "slot": slot})
    else:
        vault_doc = _vault_scenes_doc()
        vault_map = {str(x.get("id")): x for x in vault_doc["scenes"] if isinstance(x, dict)}
        entries = [x for x in scenes_doc.get("scenes", []) if isinstance(x, dict)]
        existing_ids = {str(x.get("id")) for x in entries}
        target_group = str(req.target_group_id or "").strip()
        valid_groups = _scene_group_ids(scenes_doc)
        if target_group and target_group not in valid_groups:
            raise _http(400, f"target_group_id 不属于目标包场景分组: {target_group}")
        fallback_group = next(iter(valid_groups), "scene_group_01")
        for source_id in ids:
            source = vault_map.get(source_id)
            if not source:
                skipped.append({"id": source_id, "reason": "Vault 中不存在该场景"})
                continue
            value = str(source.get("value") or "").strip()
            if not value:
                skipped.append({"id": source_id, "reason": "源场景描述为空"})
                continue
            new_id = storage.make_scene_id(pid, existing_ids)
            existing_ids.add(new_id)
            scene = {
                "id": new_id,
                "label": str(source.get("label") or "").strip()[:80] or "未命名场景",
                "group_id": target_group or fallback_group,
                "value": value[:2000],
                "meta": source.get("meta") if isinstance(source.get("meta"), dict) else {},
                "source_vault_id": source_id,
            }
            entries.insert(0, scene)
            copied.append({"asset_type": "scene", "source_id": source_id, "new_id": new_id})
        scenes_doc["scenes"] = entries

    if copied:
        if req.asset_type == "item":
            _save_wardrobe(pid, wardrobe)
        else:
            _save_scenes(pid, scenes_doc)
    return {"status": "success", "copied": copied, "skipped": skipped}


# ------------------------------------------------------------------ 全局看图说话


def _story_metadata(date_folder: str, filename: str) -> Dict[str, Any]:
    """读取作品库侧车 .json（若存在）并裁剪为精简上下文，绝不外带本地绝对路径。"""
    root = os.path.realpath(storage.output_dir())
    stem = os.path.splitext(filename)[0]
    sidecar = os.path.join(root, date_folder, f"{stem}.json")
    if not os.path.isfile(sidecar):
        return {}
    try:
        with open(sidecar, "r", encoding="utf-8") as fh:
            record = json.load(fh)
    except Exception:
        return {}
    if not isinstance(record, dict):
        return {}
    meta = record.get("metadata") if isinstance(record.get("metadata"), dict) else {}
    context: Dict[str, Any] = {}
    prompt = str(record.get("final_prompt") or "").strip()
    if prompt:
        context["final_prompt"] = prompt[:1200]
    for key in ("clothing_label", "pose_label", "scene_label", "model"):
        value = meta.get(key) if key != "model" else record.get("model")
        if value:
            context[key] = str(value)[:120]
    return context


@router.post("/prior/image-story")
async def prior_image_story(req: ImageStoryRequest, request: Request):
    if req.tone_preset not in IMAGE_STORY_TONES:
        raise _http(400, f"未知语气档位: {req.tone_preset}")
    gallery_image_path: Optional[Callable[[str, str], str]] = _ctx.get("gallery_image_path")
    if not callable(gallery_image_path):
        raise _http(501, "作品库路径守卫未装配")
    try:
        path = gallery_image_path(req.date_folder, req.filename)
    except ValueError as exc:
        raise _http(400, str(exc))
    except FileNotFoundError as exc:
        raise _http(404, str(exc))

    with open(path, "rb") as fh:
        payload = fh.read()
    if len(payload) > MAX_COVER_BYTES:
        raise _http(413, "图片超过 10MB 上限")
    ext = os.path.splitext(req.filename)[1].lower().lstrip(".")
    mime = storage.MEDIA_MIME.get(ext, "image/jpeg")
    image_uri = f"data:{mime};base64,{base64.b64encode(payload).decode('ascii')}"

    context = _story_metadata(req.date_folder, req.filename) if req.use_metadata_context else {}
    http_client_getter = _ctx.get("http_client")
    http_client = http_client_getter() if callable(http_client_getter) else None
    result = await generate_image_story(
        image_uri,
        tone_preset=req.tone_preset,
        metadata_context=context,
        custom_instruction=req.custom_instruction,
        http_client=http_client,
        api_key_override=security.resolve_deepseek_key(request.headers),
    )
    recorder = _ctx.get("record_usage")
    if callable(recorder):
        recorder(result)

    source_image = {"date_folder": req.date_folder, "filename": req.filename}
    if result.get("status") != "success":
        return {
            "status": result.get("status", "fallback"),
            "tone_preset": req.tone_preset,
            "reason": result.get("reason", "生成失败"),
            "detail": result.get("detail"),
            "source_image": source_image,
        }
    story = result.get("story") or {}
    return {
        "status": "success",
        "tone_preset": result.get("tone_preset", req.tone_preset),
        "title": story.get("title", ""),
        "content": story.get("content", ""),
        "tags": story.get("tags", []),
        "model": result.get("model"),
        "source_image": source_image,
    }

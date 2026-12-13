# -*- coding: utf-8 -*-
"""人脸人设库 API：CRUD / 图片上传 / 路径守卫 / 孤儿图清理。

解耦约定：
- 人设库根目录 `FACES_DIR` 由宿主经 `configure(host_dir=lambda: index.FACES_DIR)` 以
  live getter 注入，调用时读取，绝不做 import 时快照；
- `sniff_image_mime` 亦由宿主注入（`lambda: index.sniff_image_mime`），与生图链路共用同一实现；
- 写盘统一走 `api/storage.py` 的 `atomic_write_json`。
"""

from __future__ import annotations

import base64
import json
import os
import re
import uuid
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

try:
    from . import storage
except ImportError:  # pragma: no cover - 兼容 `python api/index.py` 直接运行
    import storage  # type: ignore

router = APIRouter(prefix="/api")

FACES_DATA_VERSION = 1
FACE_IMAGE_MAX_BYTES = 15 * 1024 * 1024
FACE_IMAGE_MAX_COUNT = 5
FACE_NAME_MAX_LEN = 32
FACE_NOTE_MAX_LEN = 120
FACE_TAGS_MAX_COUNT = 6
FACE_TAG_MAX_LEN = 16
FACE_IMAGE_FILENAME_RE = re.compile(r"[a-zA-Z0-9_.-]+\.(?:jpg|jpeg|png|webp)", re.IGNORECASE)
FACE_IMAGE_EXT_BY_MIME = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}

_ctx: Dict[str, Any] = {
    "host_dir": None,
    "sniff_image_mime": None,
}


def configure(**kwargs: Any) -> None:
    """由 index.py 注入宿主运行时目录与图片 MIME 嗅探函数（均为 live getter）。"""
    for key in _ctx:
        if key in kwargs:
            _ctx[key] = kwargs[key]


def _faces_dir() -> str:
    getter: Optional[Callable[[], str]] = _ctx.get("host_dir")
    return getter() if callable(getter) else ""


def _sniff_image_mime(raw: str):
    getter: Optional[Callable[[], Callable[[str], Any]]] = _ctx.get("sniff_image_mime")
    sniff = getter() if callable(getter) else None
    if not callable(sniff):
        raise HTTPException(status_code=500, detail="图片解析能力未装配")
    return sniff(raw)


def _faces_images_dir() -> str:
    return os.path.join(_faces_dir(), "images")


def _faces_meta_path() -> str:
    return os.path.join(_faces_dir(), "faces.json")


def _safe_face_filename(name: Any) -> str:
    s = os.path.basename(str(name or "").strip())
    if FACE_IMAGE_FILENAME_RE.fullmatch(s):
        return s
    return ""


def _face_image_url(filename: str) -> str:
    return f"/api/faces/images/{filename}"


def _resolve_face_image_path(filename: Any) -> str:
    """文件名白名单 + realpath 前缀包含双重校验，防目录穿越。"""
    safe_name = _safe_face_filename(filename)
    if not safe_name:
        raise HTTPException(status_code=400, detail="人脸图片文件名不合法")
    images_dir = _faces_images_dir()
    root = os.path.realpath(images_dir)
    full_path = os.path.realpath(os.path.join(images_dir, safe_name))
    try:
        inside = os.path.commonpath([root, full_path]) == root
    except ValueError:
        inside = False
    if not inside:
        raise HTTPException(status_code=400, detail="人脸图片路径越界")
    return full_path


def _normalize_face_record(rec: Dict[str, Any]) -> Dict[str, Any]:
    images: List[str] = []
    for img in rec.get("images") or []:
        s = _safe_face_filename(img)
        if s and s not in images:
            images.append(s)
    tags: List[str] = []
    for tag in rec.get("tags") or []:
        t = str(tag or "").strip()[:FACE_TAG_MAX_LEN]
        if t and t not in tags:
            tags.append(t)
    return {
        "id": str(rec.get("id") or "").strip(),
        "name": str(rec.get("name") or "").strip(),
        "note": str(rec.get("note") or ""),
        "tags": tags[:FACE_TAGS_MAX_COUNT],
        "favorite": bool(rec.get("favorite")),
        "images": images[:FACE_IMAGE_MAX_COUNT],
        "default_unlock_hairstyle": bool(rec.get("default_unlock_hairstyle")),
        "created_at": str(rec.get("created_at") or ""),
        "updated_at": str(rec.get("updated_at") or ""),
    }


def _load_faces_data() -> Dict[str, Any]:
    faces: List[Dict[str, Any]] = []
    path = _faces_meta_path()
    if os.path.isfile(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                raw = json.load(f)
        except Exception:
            raw = None
        raw_faces = raw.get("faces") if isinstance(raw, dict) else raw
        if isinstance(raw_faces, list):
            faces = [_normalize_face_record(x) for x in raw_faces if isinstance(x, dict)]
    faces = [f for f in faces if f.get("id")]
    return {"version": FACES_DATA_VERSION, "faces": faces}


def _save_faces_data(data: Dict[str, Any]) -> None:
    os.makedirs(_faces_dir(), exist_ok=True)
    payload = {"version": FACES_DATA_VERSION, "faces": data.get("faces") or []}
    storage.atomic_write_json(_faces_meta_path(), payload)


def _face_public(face: Dict[str, Any]) -> Dict[str, Any]:
    images = [s for s in (_safe_face_filename(x) for x in (face.get("images") or [])) if s]
    return {
        "id": face.get("id") or "",
        "name": face.get("name") or "",
        "note": face.get("note") or "",
        "tags": list(face.get("tags") or []),
        "favorite": bool(face.get("favorite")),
        "images": images,
        "media_urls": [_face_image_url(fn) for fn in images],
        "default_unlock_hairstyle": bool(face.get("default_unlock_hairstyle")),
        "created_at": face.get("created_at") or "",
        "updated_at": face.get("updated_at") or "",
    }


def _sorted_public_faces(data: Dict[str, Any]) -> List[Dict[str, Any]]:
    items = [_face_public(f) for f in data.get("faces") or []]
    items.sort(key=lambda f: f.get("updated_at") or "", reverse=True)
    items.sort(key=lambda f: bool(f.get("favorite")), reverse=True)
    return items


def _cleanup_orphan_face_images(data: Dict[str, Any], only: Optional[set] = None) -> None:
    """删除 images/ 下未被任何 face.images 引用的合法文件名文件；异常静默忽略。

    only 不为 None 时只在该集合内挑候选文件，即只删「曾经被某条人设引用、现在
    已不再被任何 face 引用」的图；已上传但还没写进 faces.json 的草稿图因此永不被
    误删。only 为 None 时保持原全盘扫描语义（供无引用调用点使用）。
    """
    images_dir = _faces_images_dir()
    if not os.path.isdir(images_dir):
        return
    in_use: set = set()
    for face in data.get("faces") or []:
        if not isinstance(face, dict):
            continue
        for img in face.get("images") or []:
            s = _safe_face_filename(img)
            if s:
                in_use.add(s)
    if only is None:
        try:
            raw_candidates = os.listdir(images_dir)
        except OSError:
            return
    else:
        raw_candidates = list(only)
    for fname in [s for s in (_safe_face_filename(x) for x in raw_candidates) if s]:
        if fname in in_use:
            continue
        try:
            fp = os.path.join(images_dir, fname)
            if os.path.isfile(fp):
                os.remove(fp)
        except OSError:
            pass


def _clean_face_name(raw: Optional[str]) -> str:
    name = str(raw or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="人设名称不能为空")
    if len(name) > FACE_NAME_MAX_LEN:
        raise HTTPException(status_code=400, detail=f"人设名称最多 {FACE_NAME_MAX_LEN} 个字")
    return name


def _clean_face_note(raw: Optional[str]) -> str:
    note = str(raw or "").strip()
    if len(note) > FACE_NOTE_MAX_LEN:
        raise HTTPException(status_code=400, detail=f"人设备注最多 {FACE_NOTE_MAX_LEN} 个字")
    return note


def _clean_face_tags(raw: Optional[List[str]]) -> List[str]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail="人设标签必须是字符串数组")
    tags: List[str] = []
    for tag in raw:
        t = str(tag or "").strip()
        if t and t not in tags:
            tags.append(t[:FACE_TAG_MAX_LEN])
    if len(tags) > FACE_TAGS_MAX_COUNT:
        raise HTTPException(status_code=400, detail=f"人设标签最多 {FACE_TAGS_MAX_COUNT} 个")
    return tags


def _validate_face_images(raw: Any) -> List[str]:
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail="请至少上传 1 张人脸图片")
    cleaned: List[str] = []
    for img in raw:
        s = _safe_face_filename(img)
        if not s:
            raise HTTPException(status_code=400, detail="人脸图片文件名不合法")
        if s in cleaned:
            continue
        cleaned.append(s)
    if not cleaned:
        raise HTTPException(status_code=400, detail="请至少上传 1 张人脸图片")
    if len(cleaned) > FACE_IMAGE_MAX_COUNT:
        raise HTTPException(status_code=400, detail=f"人脸图片最多 {FACE_IMAGE_MAX_COUNT} 张")
    for s in cleaned:
        if not os.path.isfile(_resolve_face_image_path(s)):
            raise HTTPException(status_code=400, detail="人脸图片不存在，请重新上传")
    return cleaned


class UploadFaceImageRequest(BaseModel):
    image_data_url: Optional[str] = None


class CreateFaceRequest(BaseModel):
    name: Optional[str] = None
    images: Optional[List[str]] = None
    note: Optional[str] = None
    tags: Optional[List[str]] = None
    favorite: Optional[bool] = None
    default_unlock_hairstyle: Optional[bool] = None


class UpdateFaceRequest(BaseModel):
    name: Optional[str] = None
    images: Optional[List[str]] = None
    note: Optional[str] = None
    tags: Optional[List[str]] = None
    favorite: Optional[bool] = None
    default_unlock_hairstyle: Optional[bool] = None


@router.get("/faces")
def list_faces():
    data = _load_faces_data()
    return {"status": "success", "faces": _sorted_public_faces(data)}


@router.post("/faces/images")
def upload_face_image(req: UploadFaceImageRequest):
    raw_url = str(req.image_data_url or "").strip()
    if not raw_url:
        raise HTTPException(status_code=400, detail="人脸图片数据不能为空")
    if not (raw_url.startswith("data:") and ";base64," in raw_url):
        raise HTTPException(status_code=400, detail="人脸图片数据必须是 base64 Data URL")

    mime, clean_b64 = _sniff_image_mime(raw_url)
    ext = FACE_IMAGE_EXT_BY_MIME.get((mime or "").lower())
    if not ext:
        raise HTTPException(status_code=400, detail="仅支持 JPG / PNG / WebP 人脸图片")
    try:
        img_bytes = base64.b64decode(clean_b64)
    except Exception:
        raise HTTPException(status_code=400, detail="人脸图片 Base64 解码失败")
    if not img_bytes:
        raise HTTPException(status_code=400, detail="人脸图片数据为空")
    if len(img_bytes) > FACE_IMAGE_MAX_BYTES:
        raise HTTPException(status_code=413, detail="人脸图片体积超过 15MB 上限")

    images_dir = _faces_images_dir()
    os.makedirs(images_dir, exist_ok=True)
    filename = f"face_{uuid.uuid4().hex[:8]}.{ext}"
    with open(os.path.join(images_dir, filename), "wb") as f:
        f.write(img_bytes)
    return {"status": "success", "filename": filename, "url": _face_image_url(filename)}


@router.get("/faces/images/{filename}")
def get_face_image(filename: str):
    full_path = _resolve_face_image_path(filename)
    if not os.path.isfile(full_path):
        raise HTTPException(status_code=404, detail="人脸图片不存在")
    return FileResponse(full_path, headers={"Cache-Control": "public, max-age=86400"})


@router.post("/faces")
def create_face(req: CreateFaceRequest):
    data = _load_faces_data()
    name = _clean_face_name(req.name)
    images = _validate_face_images(req.images)
    note = _clean_face_note(req.note)
    tags = _clean_face_tags(req.tags)

    existing = {f.get("id") for f in data["faces"]}
    face_id = f"face_{uuid.uuid4().hex[:8]}"
    while face_id in existing:
        face_id = f"face_{uuid.uuid4().hex[:8]}"

    now = datetime.now().isoformat(timespec="seconds")
    face: Dict[str, Any] = {
        "id": face_id,
        "name": name,
        "note": note,
        "tags": tags,
        "favorite": bool(req.favorite),
        "images": images,
        "default_unlock_hairstyle": bool(req.default_unlock_hairstyle),
        "created_at": now,
        "updated_at": now,
    }
    data["faces"].append(face)
    _save_faces_data(data)
    return {
        "status": "success",
        "face": _face_public(face),
        "faces": _sorted_public_faces(data),
    }


@router.put("/faces/{face_id}")
def update_face(face_id: str, req: UpdateFaceRequest):
    data = _load_faces_data()
    target = next((f for f in data["faces"] if f.get("id") == face_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail="未找到指定人脸人设")

    # 记录更新前该人设引用的图片，用于保存后只清理「本条人设曾引用、现已不引用」的孤儿图
    old_images = set(target.get("images") or [])
    provided = getattr(req, "model_fields_set", None) or set()
    if "name" in provided:
        target["name"] = _clean_face_name(req.name)
    if "images" in provided:
        target["images"] = _validate_face_images(req.images)
    if "note" in provided:
        target["note"] = _clean_face_note(req.note)
    if "tags" in provided:
        target["tags"] = _clean_face_tags(req.tags)
    if "favorite" in provided:
        target["favorite"] = bool(req.favorite)
    if "default_unlock_hairstyle" in provided:
        target["default_unlock_hairstyle"] = bool(req.default_unlock_hairstyle)

    target["updated_at"] = datetime.now().isoformat(timespec="seconds")
    _save_faces_data(data)
    _cleanup_orphan_face_images(data, only=old_images - set(target.get("images") or []))
    return {
        "status": "success",
        "face": _face_public(target),
        "faces": _sorted_public_faces(data),
    }


@router.delete("/faces/{face_id}")
def delete_face(face_id: str):
    data = _load_faces_data()
    kept = [f for f in data["faces"] if f.get("id") != face_id]
    if len(kept) == len(data["faces"]):
        raise HTTPException(status_code=404, detail="未找到指定人脸人设")

    # 只清理被删这条人设自己的图片，不触碰草稿图/其他人设的图
    removed_images = set()
    for f in data["faces"]:
        if f.get("id") == face_id:
            removed_images = set(f.get("images") or [])
            break
    data["faces"] = kept
    _save_faces_data(data)
    _cleanup_orphan_face_images(data, only=removed_images)
    return {
        "status": "success",
        "deleted_id": face_id,
        "faces": _sorted_public_faces(data),
    }

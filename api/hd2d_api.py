# -*- coding: utf-8 -*-
"""HD-2D 箱庭后端链路：`/api/hd2d/extract`、`/api/hd2d/clean-sprite`、`/api/hd2d/save-composite`。

自 `api/index.py` 逐字搬移（批次 C 第二轮），差异仅两处：
- 路由改挂 `APIRouter(prefix="/api")`，由 index.py 装配；
- 宿主符号（`http_client` / `_record_deepseek_usage`）经 `_host()` 按调用时回读 `api.index`，
  保证 tests 中对 `api.index.http_client` 的 monkeypatch 实时生效，绝不做 import 时快照。

归档统一复用 `api.image_generation.archive_and_embed_metadata`（归档 Schema 零漂移）。
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import sys
from typing import Any, Dict, Literal, Optional

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

try:
    from . import security
    from .hd2d_pipeline import Hd2dImageError, clean_sprite_image, load_rgba_image
    from .hd2d_prompts import Hd2dExtractRequest, extract_hd2d_prompts
    from .image_generation import archive_and_embed_metadata
except ImportError:  # pragma: no cover - 兼容 `python api/index.py` 直接运行
    import security  # type: ignore
    from hd2d_pipeline import Hd2dImageError, clean_sprite_image, load_rgba_image  # type: ignore
    from hd2d_prompts import Hd2dExtractRequest, extract_hd2d_prompts  # type: ignore
    from image_generation import archive_and_embed_metadata  # type: ignore

logger = logging.getLogger("aigc-m")

router = APIRouter(prefix="/api")

# 宿主模块（api.index）：被 monkeypatch 的符号一律按调用时回读，不做快照
_ctx: Dict[str, Any] = {"host": None}


def configure(host: Any) -> None:
    """由 index.py 注入宿主模块对象（`sys.modules[__name__]`），调用时实时读取。"""
    _ctx["host"] = host


def _host() -> Any:
    host = _ctx.get("host")
    return host if host is not None else sys.modules[__name__]


def _host_client() -> Any:
    """调用时读取宿主共享 httpx 客户端（tests 会 monkeypatch api.index.http_client）。"""
    return getattr(_host(), "http_client", None)


# ==================== HD-2D 箱庭 M1 后端链路 ====================
class Hd2dCleanSpriteRequest(BaseModel):
    image_data_url: str
    mode: Literal["single", "turnaround"] = "single"
    logical_height: int = 96
    alpha_threshold: int = 180
    palette_colors: int = 40
    upscale_factor: int = 4
    erode_px: int = 1


class Hd2dSaveCompositeRequest(BaseModel):
    image_data_url: str
    derivative_type: Literal["hd2d_diorama", "hd2d_turnaround"]
    source_filename: Optional[str] = None
    metadata: Optional[Dict[str, Any]] = None


# extract 错误码 -> HTTP 状态：参数/Key 400、上游 502、超时 504、结构异常 422
HD2D_EXTRACT_ERROR_STATUS: Dict[str, int] = {
    "IMAGE_INVALID": 400,
    "AUTH_INVALID": 400,
    "INVALID_PARAM": 400,
    "UPSTREAM_ERROR": 502,
    "NETWORK_ERROR": 502,
    "BAD_RESPONSE": 502,
    "TIMEOUT": 504,
    "JSON_INVALID": 422,
    "SCHEMA_INVALID": 422,
}
# 归档专用文件名白名单：仅允许纯文件名，拒绝目录分隔符与穿越片段
HD2D_SOURCE_FILENAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
HD2D_METADATA_MAX_CHARS = 20_000


@router.post("/hd2d/extract")
async def hd2d_extract(req: Hd2dExtractRequest, request: Request):
    res = await extract_hd2d_prompts(
        req,
        http_client=_host_client(),
        api_key_override=security.resolve_deepseek_key(request.headers),
    )
    _host()._record_deepseek_usage(res)
    if res.get("status") == "error":
        status = HD2D_EXTRACT_ERROR_STATUS.get(str(res.get("error_code") or ""), 502)
        return JSONResponse(status_code=status, content=res)
    return res


@router.post("/hd2d/clean-sprite")
async def hd2d_clean_sprite(req: Hd2dCleanSpriteRequest):
    try:
        return await asyncio.to_thread(
            clean_sprite_image,
            req.image_data_url,
            mode=req.mode,
            logical_height=req.logical_height,
            alpha_threshold=req.alpha_threshold,
            palette_colors=req.palette_colors,
            upscale_factor=req.upscale_factor,
            erode_px=req.erode_px,
        )
    except Hd2dImageError as exc:
        return JSONResponse(
            status_code=400,
            content={
                "status": "error",
                "error_code": "IMAGE_INVALID",
                "message": str(exc),
            },
        )


@router.post("/hd2d/save-composite")
async def hd2d_save_composite(req: Hd2dSaveCompositeRequest):
    source_name = ""
    if req.source_filename:
        raw_name = req.source_filename.strip()
        base_name = os.path.basename(raw_name.replace("\\", "/"))
        if base_name != raw_name or not HD2D_SOURCE_FILENAME_RE.match(base_name) or ".." in base_name:
            return JSONResponse(
                status_code=400,
                content={
                    "status": "error",
                    "error_code": "INVALID_FILENAME",
                    "message": "source_filename 非法：仅允许纯文件名，禁止目录分隔符与路径穿越。",
                },
            )
        source_name = base_name

    metadata = dict(req.metadata or {})
    try:
        serialized_meta = json.dumps(metadata, ensure_ascii=False)
    except (TypeError, ValueError):
        return JSONResponse(
            status_code=400,
            content={
                "status": "error",
                "error_code": "INVALID_METADATA",
                "message": "metadata 必须可 JSON 序列化。",
            },
        )
    if len(serialized_meta) > HD2D_METADATA_MAX_CHARS:
        return JSONResponse(
            status_code=400,
            content={
                "status": "error",
                "error_code": "INVALID_METADATA",
                "message": "metadata 过大，请精简后重试。",
            },
        )

    try:
        image = load_rgba_image(req.image_data_url)
    except Hd2dImageError as exc:
        return JSONResponse(
            status_code=400,
            content={
                "status": "error",
                "error_code": "IMAGE_INVALID",
                "message": str(exc),
            },
        )

    extra_metadata: Dict[str, Any] = {
        key: value
        for key, value in metadata.items()
        if key not in ("derivative_type", "source_filename", "final_prompt")
    }
    extra_metadata["derivative_type"] = req.derivative_type
    extra_metadata["source_filename"] = source_name
    # 已校验 source_name 非空时同步写入 parent_filename，使成片挂回源图谱系；
    # 不改前端入参（前端仍只传 source_filename）。
    if source_name:
        extra_metadata["parent_filename"] = source_name

    final_prompt = str(metadata.get("final_prompt") or f"HD-2D composite ({req.derivative_type})")
    model_name = str(metadata.get("model") or "hd2d-composite")
    try:
        image_uri, archive_info = archive_and_embed_metadata(
            image_uri=req.image_data_url,
            final_prompt=final_prompt,
            model_name=model_name,
            aspect_ratio="",
            image_size="",
            resolved_size=f"{image.width}x{image.height}",
            extra_metadata=extra_metadata,
        )
    except Exception as exc:  # noqa: BLE001 - 归档异常统一结构化返回
        logger.warning("HD-2D save-composite failed: %s", exc)
        return JSONResponse(
            status_code=500,
            content={
                "status": "error",
                "error_code": "ARCHIVE_FAILED",
                "message": f"成片归档失败：{exc}",
            },
        )

    if not archive_info.get("archived_path"):
        return JSONResponse(
            status_code=500,
            content={
                "status": "error",
                "error_code": "ARCHIVE_FAILED",
                "message": "成片归档失败：output/ 目录不可写或磁盘异常。",
            },
        )

    return {
        "status": "success",
        "url": image_uri,
        "filename": archive_info.get("filename"),
        "archived_path": archive_info.get("archived_path"),
        "archived_meta_path": archive_info.get("archived_meta_path"),
    }

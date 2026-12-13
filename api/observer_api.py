# -*- coding: utf-8 -*-
"""观察者片场 M1 路由层：世界观物理注册表 CRUD + 结构化世界观编译器。

装配约定（与 `hd2d_api.py` 一致）：
- `APIRouter(prefix="/api")` 由 `api/index.py` 装配，index 保持纯装配入口；
- 宿主能力（共享 httpx 客户端 / 用量记账）经 `_host()` 按调用时回读 `api.index`，
  tests 对 `api.index.http_client` 的 monkeypatch 实时生效，绝不做 import 时快照；
- 写盘统一 `storage.atomic_write_json`，路径以 `storage.data_root()` 拼接，
  支持测试 monkeypatch 运行时 DATA_ROOT；
- 错误码统一映射：参数 / Key 400、上游 502、超时 504、JSON / Schema 422，绝不抛未捕获 500。
"""

from __future__ import annotations

import sys
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

try:
    from . import security
    from .observer_compiler import (
        RESERVED_WORLD_ID,
        WORLD_ID_RE,
        ObserverCompileRequest,
        WorldStoreError,
        compile_observer_blueprint,
        find_world,
        load_worlds_doc,
        save_worlds_doc,
        validate_world_payload,
    )
except ImportError:  # pragma: no cover - 兼容 `python api/index.py` 直接运行
    import security  # type: ignore
    from observer_compiler import (  # type: ignore
        RESERVED_WORLD_ID,
        WORLD_ID_RE,
        ObserverCompileRequest,
        WorldStoreError,
        compile_observer_blueprint,
        find_world,
        load_worlds_doc,
        save_worlds_doc,
        validate_world_payload,
    )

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
    return getattr(_host(), "http_client", None)


# 编译器错误码 -> HTTP 状态（与 hd2d 同一口径）
OBSERVER_COMPILE_ERROR_STATUS: Dict[str, int] = {
    "INVALID_PARAM": 400,
    "WORLD_NOT_FOUND": 400,
    "DEEPSEEK_KEY_REQUIRED": 400,
    "UPSTREAM_ERROR": 502,
    "NETWORK_ERROR": 502,
    "TIMEOUT": 504,
    "JSON_INVALID": 422,
    "SCHEMA_INVALID": 422,
}

# 自定义世界观可写字段（world_id 由路径或请求体提供；builtin 一律强制 False）
class WorldUpsertRequest(BaseModel):
    world_id: str = ""
    display_name: str = ""
    subtitle: str = ""
    medium_tier: str = ""
    strip_ip_name: bool = False
    strip_terms: List[str] = Field(default_factory=list)
    cinema_anchor: str = ""
    lighting_palette: str = ""
    material_rules: List[str] = Field(default_factory=list)
    character_anchors: List[Dict[str, Any]] = Field(default_factory=list)
    forbidden_priors: List[str] = Field(default_factory=list)


def _world_error(message: str, status_code: int = 400, error_code: str = "INVALID_WORLD") -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"status": "error", "error_code": error_code, "message": message},
    )


def _guard_world_id(world_id: str) -> Optional[JSONResponse]:
    """路径 ID 守卫：保留值 custom 与任何路径片段一律 400。"""
    text = str(world_id or "").strip()
    if text == RESERVED_WORLD_ID:
        return _world_error("world_id 不能使用保留值 custom。")
    if not WORLD_ID_RE.match(text) or ".." in text:
        return _world_error("world_id 非法：仅允许小写字母、数字、下划线与连字符，且不得含路径片段。")
    return None


# ==================== 世界观注册表 CRUD ====================


@router.get("/observer/worlds")
def observer_list_worlds():
    """列出全部世界观；内置 5 条 + 用户自定义条目，并附带 custom 编译入口标识。"""
    doc = load_worlds_doc()
    return {
        "status": "success",
        "schema_version": doc.get("schema_version"),
        "worlds": doc.get("worlds") or [],
        "custom_entry": {
            "world_id": RESERVED_WORLD_ID,
            "requires_hint": True,
            "title": "自定义世界观",
        },
    }


@router.post("/observer/worlds")
def observer_create_world(req: WorldUpsertRequest):
    doc = load_worlds_doc()
    worlds = doc.get("worlds") or []
    try:
        world = validate_world_payload(req.model_dump())
    except WorldStoreError as exc:
        return _world_error(str(exc))
    if find_world(worlds, world["world_id"]) is not None:
        return _world_error(f"world_id 已存在：{world['world_id']}，请换一个 ID。")
    worlds.append(world)
    try:
        save_worlds_doc({"schema_version": doc.get("schema_version") or "1.0.0", "worlds": worlds})
    except Exception as exc:  # noqa: BLE001 - 落盘失败结构化返回
        return _world_error(f"世界观写入失败：{exc}", status_code=500, error_code="STORE_WRITE_FAILED")
    return {"status": "success", "world": world, "worlds": worlds}


@router.put("/observer/worlds/{world_id}")
def observer_update_world(world_id: str, req: WorldUpsertRequest):
    guard = _guard_world_id(world_id)
    if guard is not None:
        return guard
    doc = load_worlds_doc()
    worlds = doc.get("worlds") or []
    target = find_world(worlds, world_id)
    if target is None:
        return _world_error(f"未找到世界观：{world_id}。", status_code=404, error_code="WORLD_NOT_FOUND")
    if target.get("builtin"):
        return _world_error(f"内置世界观「{target.get('display_name') or world_id}」不可修改，请复制为自定义世界观后再编辑。")
    body_id = str(req.world_id or "").strip()
    if body_id and body_id != world_id:
        return _world_error("请求体 world_id 与路径不一致；自定义世界观 ID 创建后不可修改。")
    try:
        world = validate_world_payload(req.model_dump(), world_id=world_id)
    except WorldStoreError as exc:
        return _world_error(str(exc))
    index = worlds.index(target)
    worlds[index] = world
    try:
        save_worlds_doc({"schema_version": doc.get("schema_version") or "1.0.0", "worlds": worlds})
    except Exception as exc:  # noqa: BLE001
        return _world_error(f"世界观写入失败：{exc}", status_code=500, error_code="STORE_WRITE_FAILED")
    return {"status": "success", "world": world, "worlds": worlds}


@router.delete("/observer/worlds/{world_id}")
def observer_delete_world(world_id: str):
    guard = _guard_world_id(world_id)
    if guard is not None:
        return guard
    doc = load_worlds_doc()
    worlds = doc.get("worlds") or []
    target = find_world(worlds, world_id)
    if target is None:
        return _world_error(f"未找到世界观：{world_id}。", status_code=404, error_code="WORLD_NOT_FOUND")
    if target.get("builtin"):
        return _world_error(f"内置世界观「{target.get('display_name') or world_id}」不可删除。")
    remaining = [w for w in worlds if w is not target]
    try:
        save_worlds_doc({"schema_version": doc.get("schema_version") or "1.0.0", "worlds": remaining})
    except Exception as exc:  # noqa: BLE001
        return _world_error(f"世界观写入失败：{exc}", status_code=500, error_code="STORE_WRITE_FAILED")
    return {"status": "success", "deleted": world_id, "worlds": remaining}


# ==================== 世界观物理编译器 ====================


@router.post("/prior/observer-compile")
async def prior_observer_compile(req: ObserverCompileRequest, request: Request):
    res = await compile_observer_blueprint(
        req,
        http_client=_host_client(),
        api_key_override=security.resolve_deepseek_key(request.headers),
    )
    _host()._record_deepseek_usage(res)
    if res.get("status") == "error":
        status = OBSERVER_COMPILE_ERROR_STATUS.get(str(res.get("error_code") or ""), 502)
        return JSONResponse(status_code=status, content=res)
    return res

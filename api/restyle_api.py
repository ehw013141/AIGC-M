# -*- coding: utf-8 -*-
"""后置成片转绘（Style Restyle）只读路由：`GET /api/restyle/styles`。

设计约束：
- 纯只读：零写盘、零外部调用、零计费；不读写 output/ 与 index.jsonl；
- 画风预设落盘于 `api/data/restyle/styles.json`，端点每次请求实时读取（改 JSON 即生效），
  绝不做 import 时缓存；
- 宿主符号（`DATA_ROOT`）经 `_host()` 按调用时回读 `api.index`，不做 import 时快照，
  保证 tests 对 `api.index.DATA_ROOT` 的 monkeypatch 实时生效；宿主未注入时回退
  `storage.data_root()`；
- 文件缺失 / JSON 损坏 / 结构非法一律返回结构化 500 JSON 错误，绝不吞异常；
- GET 请求天然不在管理员口令锁保护范围（见 `api/security.py::is_protected_write`）。
"""

from __future__ import annotations

import json
import logging
import os
import re
import sys
from typing import Any, Dict, List

from fastapi import APIRouter
from fastapi.responses import JSONResponse

try:
    from . import storage
except ImportError:  # pragma: no cover - 兼容 `python api/index.py` 直接运行
    import storage  # type: ignore

logger = logging.getLogger("aigc-m")

router = APIRouter(prefix="/api")

# 相对数据根（api/data）的画风预设路径
RESTYLE_STYLES_REL_PATH = os.path.join("restyle", "styles.json")
# 画风 ID 白名单正则（与落盘数据契约一致）
RESTYLE_STYLE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_]{0,47}$")
RESTYLE_STYLE_TEXT_FIELDS = ("label", "subtitle", "axis_tag", "prompt_zh")

# 宿主模块（api.index）：被 monkeypatch 的符号一律按调用时回读，不做快照
_ctx: Dict[str, Any] = {"host": None}


def configure(host: Any) -> None:
    """由 index.py 注入宿主模块对象（`sys.modules[__name__]`），调用时实时读取。"""
    _ctx["host"] = host


def _host() -> Any:
    host = _ctx.get("host")
    return host if host is not None else sys.modules[__name__]


def _data_root() -> str:
    """调用时实时解析数据根：优先宿主 `api.index.DATA_ROOT`（tests 可 monkeypatch），
    宿主未提供时回退 `storage.data_root()`。"""
    host_root = getattr(_host(), "DATA_ROOT", None)
    if isinstance(host_root, str) and host_root.strip():
        return host_root.strip()
    return str(storage.data_root())


def _restyle_styles_path() -> str:
    return os.path.join(_data_root(), RESTYLE_STYLES_REL_PATH)


def _error_response(status_code: int, error_code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "status": "error",
            "error_code": error_code,
            "message": message,
        },
    )


def _validate_styles_payload(payload: Any) -> Dict[str, Any]:
    """校验 styles.json 结构；非法时抛 ValueError（由端点映射为结构化 500）。"""
    if not isinstance(payload, dict):
        raise ValueError("顶层必须是 JSON 对象")
    schema_version = payload.get("schema_version")
    if not isinstance(schema_version, str) or not schema_version.strip():
        raise ValueError("schema_version 缺失或非字符串")
    styles = payload.get("styles")
    if not isinstance(styles, list):
        raise ValueError("styles 缺失或非数组")
    seen_ids = set()
    for index, entry in enumerate(styles):
        if not isinstance(entry, dict):
            raise ValueError(f"styles[{index}] 非对象")
        style_id = entry.get("id")
        if not isinstance(style_id, str) or not style_id.strip():
            raise ValueError(f"styles[{index}].id 缺失或非字符串")
        if not RESTYLE_STYLE_ID_RE.match(style_id):
            raise ValueError(f"styles[{index}].id 不符合命名规范：{style_id}")
        if style_id in seen_ids:
            raise ValueError(f"styles[{index}].id 重复：{style_id}")
        seen_ids.add(style_id)
        for field in RESTYLE_STYLE_TEXT_FIELDS:
            value = entry.get(field)
            if not isinstance(value, str) or not value.strip():
                raise ValueError(f"styles[{index}].{field} 缺失或为空")
    return {"schema_version": schema_version.strip(), "styles": styles}


@router.get("/restyle/styles")
def get_restyle_styles():
    """只读返回转绘画风预设清单；每次请求实时读取 restyle/styles.json。"""
    path = _restyle_styles_path()
    if not os.path.isfile(path):
        return _error_response(
            500,
            "RESTYLE_STYLES_NOT_FOUND",
            "转绘画风预设文件缺失：api/data/restyle/styles.json",
        )
    try:
        with open(path, "r", encoding="utf-8") as fh:
            payload = json.load(fh)
    except Exception as exc:  # noqa: BLE001 - 解析异常统一结构化返回
        logger.warning("Restyle styles.json unreadable %s: %s", path, exc)
        return _error_response(
            500,
            "RESTYLE_STYLES_INVALID_JSON",
            "转绘画风预设文件无法解析为合法 JSON",
        )
    try:
        validated = _validate_styles_payload(payload)
    except ValueError as exc:
        logger.warning("Restyle styles.json schema invalid %s: %s", path, exc)
        return _error_response(
            500,
            "RESTYLE_STYLES_INVALID_SCHEMA",
            f"转绘画风预设文件结构非法：{exc}",
        )

    styles: List[Dict[str, Any]] = validated["styles"]
    return {
        "status": "success",
        "schema_version": validated["schema_version"],
        "styles": styles,
    }

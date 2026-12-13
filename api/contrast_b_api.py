# -*- coding: utf-8 -*-
"""反差 B 母版预设 CRUD API（`/api/contrast-b/presets`）。

解耦约定：
- `load_json` 与 `DATA_ROOT` 由宿主经 `configure()` 以 live getter 注入
  （`lambda rel: index.load_json(rel)` / `lambda: index.DATA_ROOT`），调用时读取，
  绝不做 import 时快照；
- 写盘统一走 `api/storage.py` 的 `atomic_write_json`；
- 高危词扫描复用 `api/deepseek_prior.py` 的 `_scan_contrast_b_forbidden`。
"""

from __future__ import annotations

import os
import re
import secrets
from typing import Any, Callable, Dict, List, Optional, Tuple

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

try:
    from . import storage
    from .deepseek_prior import _scan_contrast_b_forbidden
except ImportError:  # pragma: no cover - 兼容 `python api/index.py` 直接运行
    import storage  # type: ignore
    from deepseek_prior import _scan_contrast_b_forbidden  # type: ignore

router = APIRouter(prefix="/api")

CONTRAST_B_PRESETS_REL = "core/contrast_b.json"
CONTRAST_B_TAB_KEYS: Tuple[str, ...] = ("eat", "travel", "live")

_ctx: Dict[str, Any] = {
    "load_json": None,
    "data_root": None,
}


def configure(**kwargs: Any) -> None:
    """由 index.py 注入宿主 JSON 读取器与数据根目录（均为 live getter）。"""
    for key in _ctx:
        if key in kwargs:
            _ctx[key] = kwargs[key]


def _load_json(relative_path: str) -> Any:
    getter: Optional[Callable[[str], Any]] = _ctx.get("load_json")
    if not callable(getter):
        return None
    return getter(relative_path)


def _data_root() -> str:
    getter: Optional[Callable[[], str]] = _ctx.get("data_root")
    return getter() if callable(getter) else ""


def _contrast_b_presets_path() -> str:
    """运行时按宿主 DATA_ROOT 拼路径，便于离线测试 monkeypatch。"""
    return os.path.join(_data_root(), CONTRAST_B_PRESETS_REL)


def _normalize_contrast_b_tabs(raw: Any) -> List[Dict[str, Any]]:
    tabs: List[Dict[str, Any]] = []
    if isinstance(raw, list):
        for tab in raw:
            if not isinstance(tab, dict):
                continue
            tab_key = tab.get("tab")
            tab_label = tab.get("label")
            options = tab.get("options")
            if not isinstance(tab_key, str) or not tab_key.strip():
                continue
            if not isinstance(tab_label, str) or not tab_label.strip():
                continue
            if not isinstance(options, list):
                continue
            clean_options: List[Dict[str, str]] = []
            for opt in options:
                if not isinstance(opt, dict):
                    continue
                opt_id = opt.get("id")
                opt_value = opt.get("value")
                if not isinstance(opt_id, str) or not opt_id.strip():
                    continue
                if not isinstance(opt_value, str) or not opt_value.strip():
                    continue
                clean_options.append(
                    {
                        "id": opt_id.strip(),
                        "label": str(opt.get("label") or "").strip(),
                        "value": opt_value,
                        "desc": str(opt.get("desc") or "").strip(),
                    }
                )
            if not clean_options:
                continue
            tabs.append({"tab": tab_key.strip(), "label": tab_label, "options": clean_options})
    return tabs


def _read_contrast_b_presets_raw() -> List[Dict[str, Any]]:
    raw = _load_json(CONTRAST_B_PRESETS_REL)
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail="反差母版数据文件缺失或格式异常，无法写入")
    return raw


def _save_contrast_b_presets_raw(raw: List[Dict[str, Any]]) -> None:
    storage.atomic_write_json(_contrast_b_presets_path(), raw)


def _locate_contrast_b_option(raw: List[Any], option_id: str) -> Tuple[Optional[Dict[str, Any]], Optional[List[Any]], int]:
    target = (option_id or "").strip()
    if not target:
        return None, None, -1
    for tab in raw:
        if not isinstance(tab, dict):
            continue
        options = tab.get("options")
        if not isinstance(options, list):
            continue
        for idx, opt in enumerate(options):
            if isinstance(opt, dict) and str(opt.get("id") or "").strip() == target:
                return tab, options, idx
    return None, None, -1


def _find_contrast_b_tab(raw: List[Any], tab_key: str) -> Optional[Dict[str, Any]]:
    for tab in raw:
        if isinstance(tab, dict) and str(tab.get("tab") or "").strip() == tab_key:
            if isinstance(tab.get("options"), list):
                return tab
    return None


def _assert_unique_contrast_b_ids(raw: List[Any]) -> None:
    seen: set = set()
    dups: set = set()
    for tab in raw:
        if not isinstance(tab, dict):
            continue
        options = tab.get("options")
        if not isinstance(options, list):
            continue
        for opt in options:
            if not isinstance(opt, dict):
                continue
            opt_id = str(opt.get("id") or "").strip()
            if not opt_id:
                continue
            if opt_id in seen:
                dups.add(opt_id)
            seen.add(opt_id)
    if dups:
        raise HTTPException(
            status_code=400,
            detail="母版 ID 重复：{}，已阻止写入".format("、".join(sorted(dups))),
        )


def _forbidden_hit_label(pattern: str) -> str:
    """把命中项的正则写法还原成可读词，便于前端直接展示。"""
    return str(pattern or "").replace("\\b", "").strip() or str(pattern or "")


def _reject_contrast_b_forbidden_text(*parts: Optional[str]) -> None:
    text = " ".join(str(p or "").strip() for p in parts if str(p or "").strip())
    hits = _scan_contrast_b_forbidden(text)
    if hits:
        raise HTTPException(
            status_code=400,
            detail=f"母版内容命中高危词：{_forbidden_hit_label(hits[0])}",
        )


def _clean_contrast_b_label(raw: Optional[str]) -> str:
    label = str(raw or "").strip()
    if not label:
        raise HTTPException(status_code=400, detail="母版标题不能为空")
    if len(label) > 24:
        raise HTTPException(status_code=400, detail="母版标题最多 24 个字")
    return label


def _clean_contrast_b_value(raw: Optional[str]) -> str:
    value = str(raw or "").strip()
    if not value:
        raise HTTPException(status_code=400, detail="母版内容不能为空")
    return value


def _clean_contrast_b_desc(raw: Optional[str]) -> str:
    desc = str(raw or "").strip()
    if len(desc) > 80:
        raise HTTPException(status_code=400, detail="母版说明最多 80 个字")
    return desc


def _new_contrast_b_option_id(tab_key: str, raw: List[Any]) -> str:
    used: set = set()
    for tab in raw:
        if not isinstance(tab, dict):
            continue
        for opt in tab.get("options") or []:
            if isinstance(opt, dict):
                used.add(str(opt.get("id") or "").strip())
    for _ in range(50):
        candidate = f"cb_{tab_key}_{secrets.token_hex(3)}"
        if candidate not in used:
            return candidate
    raise HTTPException(status_code=500, detail="母版 ID 生成失败，请重试")


class CreateContrastBPresetRequest(BaseModel):
    tab: Optional[str] = None
    label: Optional[str] = None
    value: Optional[str] = None
    desc: Optional[str] = None


class UpdateContrastBPresetRequest(BaseModel):
    tab: Optional[str] = None
    label: Optional[str] = None
    value: Optional[str] = None
    desc: Optional[str] = None


@router.get("/contrast-b/presets")
def get_contrast_b_presets():
    raw = _load_json(CONTRAST_B_PRESETS_REL)
    if raw is None:
        return {"status": "error", "message": "contrast_b.json 缺失", "tabs": []}

    return {"status": "success", "tabs": _normalize_contrast_b_tabs(raw)}


@router.post("/contrast-b/presets")
def create_contrast_b_preset(req: CreateContrastBPresetRequest):
    tab_key = str(req.tab or "").strip()
    if tab_key not in CONTRAST_B_TAB_KEYS:
        raise HTTPException(status_code=400, detail="母版分类仅支持 eat / travel / live")
    label = _clean_contrast_b_label(req.label)
    value = _clean_contrast_b_value(req.value)
    desc = _clean_contrast_b_desc(req.desc)
    _reject_contrast_b_forbidden_text(label, value, desc)

    raw = _read_contrast_b_presets_raw()
    tab = _find_contrast_b_tab(raw, tab_key)
    if tab is None:
        raise HTTPException(status_code=400, detail=f"目标分类不存在：{tab_key}")

    option_id = _new_contrast_b_option_id(tab_key, raw)
    option: Dict[str, str] = {"id": option_id, "label": label, "value": value}
    if desc:
        option["desc"] = desc
    tab["options"].append(option)

    _assert_unique_contrast_b_ids(raw)
    _save_contrast_b_presets_raw(raw)
    return {
        "status": "success",
        "option_id": option_id,
        "tabs": _normalize_contrast_b_tabs(raw),
    }


@router.put("/contrast-b/presets/{option_id}")
def update_contrast_b_preset(option_id: str, req: UpdateContrastBPresetRequest):
    label = _clean_contrast_b_label(req.label)
    value = _clean_contrast_b_value(req.value)
    desc = _clean_contrast_b_desc(req.desc)
    _reject_contrast_b_forbidden_text(label, value, desc)

    raw = _read_contrast_b_presets_raw()
    tab, options, idx = _locate_contrast_b_option(raw, option_id)
    if tab is None or options is None or idx < 0:
        raise HTTPException(status_code=404, detail="未找到指定母版")

    current_tab_key = str(tab.get("tab") or "").strip()
    target_tab_key = str(req.tab or "").strip() or current_tab_key
    if target_tab_key not in CONTRAST_B_TAB_KEYS:
        raise HTTPException(status_code=400, detail="母版分类仅支持 eat / travel / live")

    patch: Dict[str, str] = {"label": label, "value": value}
    if desc:
        patch["desc"] = desc

    if target_tab_key == current_tab_key:
        options[idx].update(patch)
        if not desc:
            options[idx].pop("desc", None)
        option = options[idx]
    else:
        if len(options) <= 1:
            raise HTTPException(status_code=400, detail="源分类至少保留 1 条母版")
        target_tab = _find_contrast_b_tab(raw, target_tab_key)
        if target_tab is None:
            raise HTTPException(status_code=400, detail=f"目标分类不存在：{target_tab_key}")
        option = dict(options[idx])
        option.update(patch)
        if not desc:
            option.pop("desc", None)
        options.pop(idx)
        target_tab["options"].append(option)

    _assert_unique_contrast_b_ids(raw)
    _save_contrast_b_presets_raw(raw)
    return {
        "status": "success",
        "option_id": str(option.get("id") or "").strip(),
        "tabs": _normalize_contrast_b_tabs(raw),
    }


@router.delete("/contrast-b/presets/{option_id}")
def delete_contrast_b_preset(option_id: str):
    raw = _read_contrast_b_presets_raw()
    tab, options, idx = _locate_contrast_b_option(raw, option_id)
    if tab is None or options is None or idx < 0:
        raise HTTPException(status_code=404, detail="未找到指定母版")
    if len(options) <= 1:
        raise HTTPException(status_code=400, detail="每个分类至少保留 1 条母版")

    deleted = options.pop(idx)
    _assert_unique_contrast_b_ids(raw)
    _save_contrast_b_presets_raw(raw)
    return {
        "status": "success",
        "deleted_id": str((deleted or {}).get("id") or "").strip(),
        "tabs": _normalize_contrast_b_tabs(raw),
    }

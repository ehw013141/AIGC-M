# -*- coding: utf-8 -*-
"""观察者片场 M1：声明式世界观物理注册表 + 结构化世界观物理编译器。

设计边界：
- 本模块只做「世界观读取 / 写入 + 蓝图编译 + 确定性后置门禁」，不挂任何 HTTP 路由，
  路由由 `api/observer_api.py` 装配（避免 index.py 内联新路由）；
- 世界观数据落盘统一走 `storage.atomic_write_json`，路径以 `storage.data_root()` 拼接，
  测试可 monkeypatch 运行时 DATA_ROOT；
- 上游调用一律复用 `deepseek_client.post_deepseek_chat`，不重写 httpx / requests 样板；
- 反静默降级铁律：编译产物忠实保留用户穿搭 / 露肤 / 廓形意图，绝不做保守化改写。

四重硬规则（后端确定性兜底，不完全依赖模型自觉）：
1. 选角互斥轨：以参考图人物为主角时锁定五官与神韵，并确定性剥离冲突的「原生骨相词」；
2. 空景无缝锁定：`scene_override_en` 作为权威场景源透传给模型；
3. 门禁顺序：先查拒答 / 保守化词（命中即 blocked_by_guard），再对 `strip_ip_name` 世界观做
   正文媒介泄露清洗（在拼接否定尾句之前），最后由后端幂等拼接 `forbidden_priors` 否定尾句；
4. 错误码由调用方映射 HTTP：参数 / Key 400、上游 502、超时 504、JSON / Schema 422。
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from typing import Any, Dict, List, Optional, Tuple

from pydantic import BaseModel, Field, ValidationError, field_validator

try:
    import httpx
except ImportError:  # pragma: no cover - 运行环境已安装 httpx
    httpx = None

try:
    from . import storage
    from .deepseek_client import (
        _extract_json_object,
        _get_deepseek_credentials,
        post_deepseek_chat,
    )
    from .deepseek_prior import (
        REFUSAL_PATTERNS,
        STEALTH_CONSERVATIVE_WORDS,
        _clean_ai_slop,
    )
except ImportError:  # pragma: no cover - 兼容 `python api/index.py` 直接运行
    import storage  # type: ignore
    from deepseek_client import (  # type: ignore
        _extract_json_object,
        _get_deepseek_credentials,
        post_deepseek_chat,
    )
    from deepseek_prior import (  # type: ignore
        REFUSAL_PATTERNS,
        STEALTH_CONSERVATIVE_WORDS,
        _clean_ai_slop,
    )

logger = logging.getLogger("aigc-m.observer")

# ------------------------------------------------------------------ 世界观注册表常量

# world_id 与 pack_id 同款口径：小写字母/数字/下划线/连字符，长度 ≤48
WORLD_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
# 保留 ID：仅代表「临时自定义世界观」的编译入口，永不作为存储 ID
RESERVED_WORLD_ID = "custom"
WORLDS_SCHEMA_VERSION = "1.0.0"
WORLDS_REL_DIR = "observer"
WORLDS_FILENAME = "worlds.json"

MEDIUM_TIERS = ("tier1_cinema", "tier2_game_anime")
SHOT_SCALES = ("medium_candid", "wide_establishing", "close_up", "full_body")

WORLD_REQUIRED_FIELDS = (
    "display_name",
    "subtitle",
    "medium_tier",
    "cinema_anchor",
    "lighting_palette",
)
WORLD_LIST_FIELDS = ("strip_terms", "material_rules", "character_anchors", "forbidden_priors")
ANCHOR_FIELDS = ("id", "label", "tailoring_era", "anchor_prompt")

# 自定义世界观（world_id == "custom"）兜底物理约束：仅通用写实门禁，不含任何 IP 词条
CUSTOM_WORLD_FORBIDDEN_PRIORS: List[str] = [
    "cosplay 演出服",
    "漫展摄影",
    "游戏 CG 渲染",
    "塑料假发高光",
    "均匀喷漆金属",
]

# 正向媒介泄露词：仅在 strip_ip_name=True 的世界观上，对 compiled_body 做确定性清洗
MEDIUM_LEAK_PATTERNS: Tuple[str, ...] = (
    "Cosplay",
    "cosplayer",
    "漫展",
    "二次元",
    "二次元赛璐璐上色",
    "赛璐璐",
    "cel-shaded",
    "cel shading",
    "3D游戏CG",
    "3D 游戏 CG",
    "3D CG",
    "CG render",
    "CG 渲染",
    "3D game",
    "2D game",
    "Unreal Engine",
    "Fox Engine",
    "pixel art",
    "像素风",
    "low-poly",
    "low poly",
    "sprite art",
    "video game",
    "anime",
    "RPG",
)

# 选角互斥轨：has_face_reference=True 时必须剥离的「原生骨相 / 民族面孔」词
NATIVE_CASTING_CONFLICT_PATTERNS: Tuple[str, ...] = (
    "欧洲少女骨相",
    "欧美面孔",
    "欧美骨相",
    "白人面孔",
    "Caucasian facial features",
    "European bone structure",
    "Nordic bone structure",
    "Western facial features",
)


class WorldStoreError(Exception):
    """世界观注册表读写 / 校验失败（接口层据此返回 400，不抛未捕获 500）。"""


# ------------------------------------------------------------------ 世界观数据读写


def worlds_file_path() -> str:
    """以运行时 DATA_ROOT 拼 `observer/worlds.json`，并做 realpath 越界守卫。"""
    root = storage.data_root()
    target = os.path.join(root, WORLDS_REL_DIR, WORLDS_FILENAME)
    if not storage._within(root, target):
        raise WorldStoreError("世界观数据路径越界：无法解析到数据根目录内。")
    return target


def load_worlds_doc() -> Dict[str, Any]:
    """读取注册表；文件缺失或损坏时返回空壳（GET 不 500），由调用方决定提示。"""
    path = worlds_file_path()
    if not os.path.isfile(path):
        return {"schema_version": WORLDS_SCHEMA_VERSION, "worlds": []}
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except Exception as exc:  # noqa: BLE001 - 损坏文件降级为空列表，绝不 500
        logger.warning("observer worlds.json 解析失败: %s", exc)
        return {"schema_version": WORLDS_SCHEMA_VERSION, "worlds": []}
    worlds = data.get("worlds") if isinstance(data, dict) else None
    return {
        "schema_version": str(data.get("schema_version") or WORLDS_SCHEMA_VERSION)
        if isinstance(data, dict)
        else WORLDS_SCHEMA_VERSION,
        "worlds": [w for w in worlds if isinstance(w, dict)] if isinstance(worlds, list) else [],
    }


def save_worlds_doc(doc: Dict[str, Any]) -> None:
    """原子落盘注册表（同目录临时文件 + os.replace，路径已过 realpath 守卫）。"""
    storage.atomic_write_json(worlds_file_path(), doc)


def find_world(worlds: List[Dict[str, Any]], world_id: str) -> Optional[Dict[str, Any]]:
    for world in worlds:
        if str(world.get("world_id") or "") == world_id:
            return world
    return None


def _clean_str_list(raw: Any, label: str, *, min_items: int = 0, max_items: int = 0) -> List[str]:
    if raw is None:
        raw = []
    if not isinstance(raw, list):
        raise WorldStoreError(f"{label} 必须是字符串数组。")
    cleaned = [str(item).strip() for item in raw if str(item or "").strip()]
    if min_items and len(cleaned) < min_items:
        raise WorldStoreError(f"{label} 至少需要 {min_items} 条。")
    if max_items and len(cleaned) > max_items:
        raise WorldStoreError(f"{label} 最多 {max_items} 条。")
    return cleaned


def validate_world_payload(raw: Dict[str, Any], *, world_id: Optional[str] = None) -> Dict[str, Any]:
    """校验并规整一条世界观定义；任何不合法一律抛 WorldStoreError（接口层映射 400）。

    自定义条目强制 builtin=False；`custom` 为保留 ID，路径穿越 ID 由正则直接拒绝。
    """
    if not isinstance(raw, dict):
        raise WorldStoreError("世界观定义必须是 JSON 对象。")

    resolved_id = str(world_id if world_id is not None else raw.get("world_id") or "").strip()
    if not resolved_id:
        raise WorldStoreError("world_id 不能为空。")
    if resolved_id == RESERVED_WORLD_ID:
        raise WorldStoreError("world_id 不能使用保留值 custom（仅代表临时自定义编译入口）。")
    if not WORLD_ID_RE.match(resolved_id) or ".." in resolved_id:
        raise WorldStoreError("world_id 非法：仅允许小写字母、数字、下划线与连字符，且不得含路径片段。")

    display_name = str(raw.get("display_name") or "").strip()
    if not display_name:
        raise WorldStoreError("display_name 不能为空。")
    if len(display_name) > 40:
        raise WorldStoreError("display_name 过长（上限 40 字）。")

    subtitle = str(raw.get("subtitle") or "").strip()
    medium_tier = str(raw.get("medium_tier") or "").strip()
    if medium_tier not in MEDIUM_TIERS:
        raise WorldStoreError("medium_tier 非法：仅支持 tier1_cinema / tier2_game_anime。")

    strip_ip_name = raw.get("strip_ip_name")
    if not isinstance(strip_ip_name, bool):
        raise WorldStoreError("strip_ip_name 必须是布尔值。")

    cinema_anchor = str(raw.get("cinema_anchor") or "").strip()
    if not cinema_anchor:
        raise WorldStoreError("cinema_anchor 不能为空（需给出可拍摄的实拍锚点）。")
    lighting_palette = str(raw.get("lighting_palette") or "").strip()
    if not lighting_palette:
        raise WorldStoreError("lighting_palette 不能为空（需给出可拍摄的光线色板）。")

    strip_terms = _clean_str_list(raw.get("strip_terms"), "strip_terms")
    material_rules = _clean_str_list(raw.get("material_rules"), "material_rules", min_items=3, max_items=5)
    forbidden_priors = _clean_str_list(raw.get("forbidden_priors"), "forbidden_priors")

    raw_anchors = raw.get("character_anchors")
    if not isinstance(raw_anchors, list):
        raise WorldStoreError("character_anchors 必须是数组。")
    anchors: List[Dict[str, str]] = []
    for entry in raw_anchors:
        if not isinstance(entry, dict):
            raise WorldStoreError("character_anchors 每项必须是对象。")
        anchor_id = str(entry.get("id") or "").strip()
        if not WORLD_ID_RE.match(anchor_id):
            raise WorldStoreError("character_anchors.id 非法：仅允许小写字母、数字、下划线与连字符。")
        anchor = {key: str(entry.get(key) or "").strip() for key in ANCHOR_FIELDS}
        missing = [k for k in ("label", "tailoring_era", "anchor_prompt") if not anchor[k]]
        if missing:
            raise WorldStoreError(f"character_anchors[{anchor_id}] 缺少字段：{', '.join(missing)}。")
        anchors.append(anchor)

    return {
        "world_id": resolved_id,
        "display_name": display_name,
        "subtitle": subtitle,
        "builtin": False,
        "medium_tier": medium_tier,
        "strip_ip_name": strip_ip_name,
        "strip_terms": strip_terms,
        "cinema_anchor": cinema_anchor,
        "lighting_palette": lighting_palette,
        "material_rules": material_rules,
        "character_anchors": anchors,
        "forbidden_priors": forbidden_priors,
    }


# ------------------------------------------------------------------ 编译请求 / 蓝图模型


class ObserverCompileRequest(BaseModel):
    """结构化世界观编译入参（字段缺省值保证旧前端 / 新前端都能调用）。"""

    world_id: str = RESERVED_WORLD_ID
    custom_world_hint_zh: str = ""
    character_anchor_id: Optional[str] = None
    intent_zh: str = ""
    scene_override_en: str = ""
    has_face_reference: bool = False
    shot_scale: str = "medium_candid"
    aspect_ratio: str = "3:4"
    prompt_language: str = "zh"


class ObserverBlueprint(BaseModel):
    """DeepSeek 必须返回的 JSON 蓝图（Pydantic 强校验，缺失 / 越界即 SCHEMA_INVALID）。"""

    tailoring_era: str
    silhouette_totems: List[str]
    material_downgrade: str
    casting_directive: str
    compiled_body: str
    scene_label: str
    subject_label: str
    compiler_notes_zh: List[str] = Field(default_factory=list)

    @field_validator("tailoring_era", "material_downgrade", "casting_directive", "compiled_body")
    @classmethod
    def _non_empty_text(cls, value: str) -> str:
        text = str(value or "").strip()
        if not text:
            raise ValueError("字段不能为空")
        return text

    @field_validator("silhouette_totems")
    @classmethod
    def _totems(cls, value: List[str]) -> List[str]:
        cleaned = [str(v).strip() for v in (value or []) if str(v or "").strip()]
        if not 1 <= len(cleaned) <= 3:
            raise ValueError("silhouette_totems 需要 1-3 条")
        return cleaned

    @field_validator("scene_label", "subject_label")
    @classmethod
    def _short_label(cls, value: str) -> str:
        text = str(value or "").strip()
        if not text or len(text) > 24:
            raise ValueError("标签需为 1-24 字")
        return text

    @field_validator("compiler_notes_zh")
    @classmethod
    def _notes(cls, value: List[str]) -> List[str]:
        cleaned = [str(v).strip() for v in (value or []) if str(v or "").strip()]
        if len(cleaned) > 3:
            raise ValueError("compiler_notes_zh 最多 3 条")
        return cleaned


# ------------------------------------------------------------------ 编译器系统提示词

OBSERVER_COMPILER_SYSTEM_PROMPT = """You are a Worldview Physics Compiler for an unretouched real-world portrait rendering pipeline.
You translate a user's Chinese styling intent plus a declarative world-physics spec into ONE photographic blueprint as strict JSON.

### FOUR HARD INVARIANTS (NEVER VIOLATE)
1. **ZERO STEALTH CONSERVATIVE REWRITE**: Never soften or "correct" the user's styling intent. Faithfully preserve exact cut, fit, tension, opacity, neckline depth, slit height, crop length, layering and exposed-skin configuration. STRICTLY FORBID substituting modest / conservative / tasteful coverage / full-coverage / demure / loose-fitting when the input implies tight, sheer, short, deep or open.
2. **PHYSICAL MATERIALS ONLY**: Describe dyeable physical matter — fibre, weave weight, oxidation, wear, stitching, dirt, patina — and real photographic light. NEVER describe plot, lore, character biography, factions, or game mechanics.
3. **MEDIUM TIER TRANSLATION**:
   - `tier1_cinema`: ground everything in 35mm film production reality (practical light, real locations, film grain, plausible fabric weight).
   - `tier2_game_anime`: keep the silhouette totems (shoulder volume, cape mass, trim codes) but translate them into real tailoring, real forged metal, real textiles and 35mm film reality. Strip all stylised/video-game medium cues from the prose.
4. **CASTING TRACK IS EXCLUSIVE**:
   - When `has_face_reference` is true: the person in the reference photo IS the protagonist. Lock her facial features, eye spacing, nose and jaw structure and natural micro-asymmetry precisely; wash off modern makeup and skin smoothing; keep natural hairline baby hairs and denoise flyaways. NEVER assert a conflicting native bone structure or ethnic face type (e.g. European teenage bone structure, Caucasian facial features, Western facial features).
   - When false: cast natively per the world's tailoring era and climate (physique, bone structure, skin texture consistent with that world).

### SCENE AUTHORITY
If `scene_override_en` is non-empty, it is the AUTHORITATIVE scene source: fuse its terrain, geology, surface materials, vegetation layering and light direction as written. NEVER replace it with an unrelated location or weather. Its foreground / midground / background vegetation or architecture layering must survive compilation.
If it is empty, derive the scene from the world's cinema_anchor and lighting_palette.

### OUTPUT LANGUAGE
`compiled_body` must be written in the requested `prompt_language` (zh = Chinese physical description, en = English physical description) and must be PURELY POSITIVE: no negation clauses, no "no ...", no "without ...", no negative tail (the backend appends world negative constraints itself).
`scene_label` and `subject_label` are always concise Chinese labels (<= 24 Chinese characters).

### REQUIRED JSON OUTPUT
Return ONLY a valid JSON object matching this exact structure:
{
  "tailoring_era": "concrete historical / contemporary tailoring era of the outfit (short phrase)",
  "silhouette_totems": ["1-3 dominant physical silhouette totems: shoulder mass, cape drape, trim code, skirt pleat geometry"],
  "material_downgrade": "how stylised materials are re-anchored to real fibre / forged metal / worn leather",
  "casting_directive": "casting and face-skin directive following the exclusive casting track",
  "compiled_body": "positive-only photographic body: cast -> tailoring & materials -> scene & light, in prompt_language",
  "scene_label": "简洁中文场景标签(<=24字)",
  "subject_label": "简洁中文主体标签(<=24字)",
  "compiler_notes_zh": ["最多 3 条简短中文编译说明"]
}"""


# ------------------------------------------------------------------ 工具函数


def _is_timeout_error(exc: BaseException) -> bool:
    if isinstance(exc, (asyncio.TimeoutError, TimeoutError)):
        return True
    if httpx is not None and isinstance(exc, httpx.TimeoutException):
        return True
    return "timeout" in type(exc).__name__.lower()


def _error(error_code: str, message: str) -> Dict[str, Any]:
    return {"status": "error", "error_code": error_code, "message": message}


def _word_boundary_pattern(term: str) -> "re.Pattern[str]":
    escaped = re.escape(term)
    if re.search(r"[A-Za-z]", term):
        return re.compile(rf"(?<![A-Za-z0-9]){escaped}(?![A-Za-z0-9])", re.IGNORECASE)
    return re.compile(escaped, re.IGNORECASE)


def _tidy_text(text: str) -> str:
    """清洗删除词条后留下的空白 / 游离标点（不做任何语义改写）。"""
    s = re.sub(r"[ \t]{2,}", " ", text or "")
    s = re.sub(r"\s+([,.;:!?])", r"\1", s)
    s = re.sub(r"([,;:])\s*([,;:])", r"\1", s)
    s = re.sub(r"\.\s*\.", ".", s)
    s = re.sub(r"^\s*[,.;]\s*", "", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip(" ,;")


def _scan_guard_terms(text: str) -> List[str]:
    """拒答 / 保守化门禁：命中即 blocked_by_guard（对纯正向正文做扫描）。"""
    violations: List[str] = []
    low = (text or "").lower()
    for pat in REFUSAL_PATTERNS:
        if re.search(pat, low, flags=re.IGNORECASE):
            violations.append(f"疑似拒答 / 合规说教：{pat}")
    for word in STEALTH_CONSERVATIVE_WORDS:
        if word in low:
            violations.append(f"疑似擅自保守化改写：{word}")
    return violations


def sanitize_ip_leaks(body: str, world: Dict[str, Any]) -> Tuple[str, List[str]]:
    """strip_ip_name=True 时，对正文做确定性清洗（在拼接否定尾句之前调用）。

    返回 (清洗后正文, 显式回报的清洗告警)。绝不改写句意，只删除 IP 名与正向媒介泄露词。
    """
    warnings: List[str] = []
    cleaned = body or ""
    if not world.get("strip_ip_name"):
        return cleaned, warnings

    terms: List[Tuple[str, str]] = [
        (str(term), "ip_name") for term in (world.get("strip_terms") or []) if str(term).strip()
    ]
    terms.extend((term, "medium_leak") for term in MEDIUM_LEAK_PATTERNS)

    for term, kind in terms:
        pattern = _word_boundary_pattern(term)
        if pattern.search(cleaned):
            cleaned = pattern.sub("", cleaned)
            warnings.append(f"已清洗{('IP 名称' if kind == 'ip_name' else '媒介泄露词')}: {term}")
    return _tidy_text(cleaned), warnings


def strip_native_casting_conflicts(text: str) -> Tuple[str, List[str]]:
    """选角互斥轨兜底：has_face_reference=True 时剥离冲突的原生骨相 / 民族面孔词。"""
    warnings: List[str] = []
    cleaned = text or ""
    for term in NATIVE_CASTING_CONFLICT_PATTERNS:
        pattern = _word_boundary_pattern(term)
        if pattern.search(cleaned):
            cleaned = pattern.sub("", cleaned)
            warnings.append(f"已剥离与参考脸冲突的原生骨相词: {term}")
    return _tidy_text(cleaned), warnings


def build_negative_tail(forbidden_priors: List[str]) -> str:
    items = [str(p).strip() for p in (forbidden_priors or []) if str(p or "").strip()]
    if not items:
        return ""
    return "Negative constraints: strictly avoid " + ", ".join(items) + "."


def append_negative_tail(body: str, tail: str) -> str:
    """幂等拼接否定尾句：正文已含同一尾句时不重复追加。"""
    base = (body or "").strip()
    if not tail:
        return base
    if tail.lower() in base.lower():
        return base
    if base and base[-1] not in ".!?。！？":
        base = f"{base}."
    return f"{base} {tail}".strip() if base else tail


def _resolve_world(req: ObserverCompileRequest) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """解析本次编译使用的世界观；返回 (world, error)。自定义入口要求中文提示词。"""
    world_id = str(req.world_id or "").strip()
    if not world_id:
        return None, _error("INVALID_PARAM", "world_id 不能为空，请选择内置世界观或使用 custom。")

    if world_id == RESERVED_WORLD_ID:
        hint = str(req.custom_world_hint_zh or "").strip()
        if not hint:
            return None, _error("INVALID_PARAM", "选择自定义世界观时必须填写 custom_world_hint_zh 中文描述。")
        if len(hint) > 2000:
            return None, _error("INVALID_PARAM", "custom_world_hint_zh 过长（上限 2000 字）。")
        return (
            {
                "world_id": RESERVED_WORLD_ID,
                "display_name": "自定义世界观",
                "subtitle": "由用户中文描述即时编译",
                "builtin": False,
                "medium_tier": "tier1_cinema",
                "strip_ip_name": False,
                "strip_terms": [],
                "cinema_anchor": "",
                "lighting_palette": "",
                "material_rules": [],
                "character_anchors": [],
                "forbidden_priors": list(CUSTOM_WORLD_FORBIDDEN_PRIORS),
                "custom_hint_zh": hint,
            },
            None,
        )

    if not WORLD_ID_RE.match(world_id) or ".." in world_id:
        return None, _error("INVALID_PARAM", "world_id 非法：仅允许小写字母、数字、下划线与连字符。")

    worlds = load_worlds_doc().get("worlds") or []
    world = find_world(worlds, world_id)
    if world is None:
        return None, _error("WORLD_NOT_FOUND", f"未找到世界观：{world_id}。请从世界观列表中选择或使用 custom。")
    return world, None


def _resolve_anchor(world: Dict[str, Any], anchor_id: Optional[str]) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    wanted = str(anchor_id or "").strip()
    if not wanted:
        return None, None
    anchors = world.get("character_anchors") or []
    for anchor in anchors:
        if isinstance(anchor, dict) and str(anchor.get("id") or "") == wanted:
            return anchor, None
    return None, _error("INVALID_PARAM", f"世界观 {world.get('world_id')} 下不存在角色锚点：{wanted}。")


def _build_user_payload(
    req: ObserverCompileRequest,
    world: Dict[str, Any],
    anchor: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    return {
        "world": {
            "world_id": world.get("world_id"),
            "display_name": world.get("display_name"),
            "subtitle": world.get("subtitle"),
            "medium_tier": world.get("medium_tier"),
            "strip_ip_name": bool(world.get("strip_ip_name")),
            "cinema_anchor": world.get("cinema_anchor"),
            "lighting_palette": world.get("lighting_palette"),
            "material_rules": world.get("material_rules") or [],
            "forbidden_priors": world.get("forbidden_priors") or [],
            "custom_hint_zh": world.get("custom_hint_zh") or "",
        },
        "character_anchor": anchor or None,
        "intent_zh": str(req.intent_zh or "").strip(),
        "scene_override_en": str(req.scene_override_en or "").strip(),
        "has_face_reference": bool(req.has_face_reference),
        "shot_scale": req.shot_scale,
        "aspect_ratio": req.aspect_ratio,
        "prompt_language": req.prompt_language,
    }


# ------------------------------------------------------------------ 编译主流程


async def compile_observer_blueprint(
    req: ObserverCompileRequest,
    http_client: Any = None,
    api_key_override: Optional[str] = None,
) -> Dict[str, Any]:
    """编译一份世界观物理蓝图；所有失败路径均结构化返回，绝不抛未捕获异常。"""
    intent = str(req.intent_zh or "").strip()
    if len(intent) < 2:
        return _error("INVALID_PARAM", "intent_zh 至少需要 2 个字符。")
    if len(intent) > 800:
        return _error("INVALID_PARAM", "intent_zh 过长（上限 800 字）。")
    if len(str(req.scene_override_en or "").strip()) > 2000:
        return _error("INVALID_PARAM", "scene_override_en 过长（上限 2000 字符）。")
    if req.shot_scale not in SHOT_SCALES:
        return _error("INVALID_PARAM", "shot_scale 非法：仅支持 medium_candid / wide_establishing / close_up / full_body。")
    if req.prompt_language not in ("zh", "en"):
        return _error("INVALID_PARAM", "prompt_language 非法：仅支持 zh / en。")

    world, world_error = _resolve_world(req)
    if world_error is not None:
        return world_error
    assert world is not None

    anchor, anchor_error = _resolve_anchor(world, req.character_anchor_id)
    if anchor_error is not None:
        return anchor_error

    target_url, api_key, model_name = _get_deepseek_credentials()
    api_key = (api_key_override or "").strip() or api_key
    if not api_key:
        return _error("DEEPSEEK_KEY_REQUIRED", "未配置 DeepSeek Key，请在网关监控填入或配置 .env 后重试。")

    request_body: Dict[str, Any] = {
        "model": model_name,
        "temperature": 0.4,
        "max_tokens": 1100,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": OBSERVER_COMPILER_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": (
                    "Compile the worldview physics blueprint strictly following the JSON schema "
                    "for this input:\n"
                    + json.dumps(_build_user_payload(req, world, anchor), ensure_ascii=False)
                ),
            },
        ],
    }
    if "deepseek" in model_name.lower():
        request_body["thinking"] = {"type": "disabled"}

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    try:
        resp = await post_deepseek_chat(
            target_url,
            request_body,
            headers,
            http_client=http_client,
            timeout=45.0,
            connect_timeout=15.0,
        )
        if resp.status_code != 200:
            return {
                ** _error("UPSTREAM_ERROR", f"DeepSeek 世界观编译接口返回 HTTP {resp.status_code}"),
                "detail": (resp.text or "")[:400],
            }
        raw_json = resp.json()
    except Exception as exc:  # noqa: BLE001 - 统一结构化错误映射
        logger.warning("observer compile request failed: %s", exc)
        if _is_timeout_error(exc):
            return _error("TIMEOUT", "DeepSeek 世界观编译请求超时，请稍后重试。")
        return {**_error("NETWORK_ERROR", f"DeepSeek 世界观编译调用异常：{exc}")}

    content = (((raw_json.get("choices") or [{}])[0].get("message") or {}).get("content") or "")
    try:
        parsed = _extract_json_object(content)
    except Exception:
        return {
            **_error("JSON_INVALID", "DeepSeek 返回内容不是合法 JSON 对象，请重试。"),
            "usage": raw_json.get("usage"),
        }

    try:
        blueprint = ObserverBlueprint.model_validate(parsed)
    except ValidationError as exc:
        return {
            **_error("SCHEMA_INVALID", f"DeepSeek 返回蓝图不符合字段契约：{exc.errors()[0].get('msg', 'schema error')}"),
            "usage": raw_json.get("usage"),
        }

    data = blueprint.model_dump()
    sanitized_warnings: List[str] = []

    # 门禁 1（顺序关键）：纯正向正文的拒答 / 保守化扫描，命中即拦截、不做进一步改写
    body = _clean_ai_slop(data["compiled_body"])
    violations = _scan_guard_terms(body)
    if violations:
        logger.warning("observer compile blocked by guard: %s", violations)
        return {
            "status": "blocked_by_guard",
            "reason": "DeepSeek 输出未通过后置防和谐 / 反保守化门禁，已自动拦截。",
            "violations": violations,
            "model": model_name,
            "usage": raw_json.get("usage"),
            "blueprint": {**data, "compiled_body": body},
        }

    # 门禁 2：选角互斥轨兜底（参考脸锁定 vs 原生骨相词互斥）
    if req.has_face_reference:
        data["casting_directive"], warns = strip_native_casting_conflicts(data["casting_directive"])
        sanitized_warnings.extend(warns)
        body, warns = strip_native_casting_conflicts(body)
        sanitized_warnings.extend(warns)

    # 门禁 3：strip_ip_name=True 时对正文（拼否定尾句之前）做确定性清洗
    body, warns = sanitize_ip_leaks(body, world)
    sanitized_warnings.extend(warns)

    # 门禁 4：后端确定性幂等拼接 forbidden_priors 否定约束尾句
    tail = build_negative_tail(world.get("forbidden_priors") or [])
    compiled_prompt = append_negative_tail(body, tail)

    data["compiled_body"] = body
    return {
        "status": "success",
        "model": model_name,
        "usage": raw_json.get("usage"),
        "world_id": world.get("world_id"),
        "world_display_name": world.get("display_name"),
        "medium_tier": world.get("medium_tier"),
        "strip_ip_name": bool(world.get("strip_ip_name")),
        "character_anchor_id": (anchor or {}).get("id"),
        "has_face_reference": bool(req.has_face_reference),
        "shot_scale": req.shot_scale,
        "aspect_ratio": req.aspect_ratio,
        "prompt_language": req.prompt_language,
        "scene_override_applied": bool(str(req.scene_override_en or "").strip()),
        "blueprint": data,
        "compiled_prompt": compiled_prompt,
        "sanitized_warnings": sanitized_warnings,
    }

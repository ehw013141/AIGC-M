# -*- coding: utf-8 -*-
"""生图执行与归档：`/api/compile`、`/api/generate` 与 4 路 provider 分支。

自 `api/index.py` 逐字搬移（批次 C），差异仅两处：
- 路由改挂 `APIRouter(prefix="/api")`，由 index.py 装配；
- 宿主符号（`http_client` / `_http_post` / `_http_get` / `_http_post_multipart` /
  `_generate_image_minimax` / `SESSION_USAGE` / `OUTPUT_DIR` / `_INDEX_LOG_LOCK` /
  `_enforce_archive_limit`）一律经 `_host()` 按调用时回读 `api.index`，
  保证 tests 中对 `api.index.*` 的 monkeypatch 实时生效，绝不做 import 时快照。

4 路生图分支（seedream_5_5 / minimax_h3 / nanobanana_3 / gpt_image）全部保留，零裁剪。
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import os
import re
import secrets
import struct
import sys
import zlib
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

import requests
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

try:
    import httpx
except ImportError:
    httpx = None

# Pillow 仅用于归档后缩略图静默预热；缺失时优雅降级，绝不影响出图
try:
    from PIL import Image, ImageOps
except ImportError:
    Image = None
    ImageOps = None

try:
    from . import gateway_providers, storage
    from .gallery_api import _gallery_ensure_thumb, _gallery_thumb_path
except ImportError:  # pragma: no cover - 兼容 `python api/index.py` 直接运行
    import gateway_providers  # type: ignore
    import storage  # type: ignore
    from gallery_api import _gallery_ensure_thumb, _gallery_thumb_path  # type: ignore

logger = logging.getLogger("aigc-m")

router = APIRouter(prefix="/api")

# 原生火山方舟生图端点默认值（实际端点由 gateway_providers.ark_images_endpoint() 解析，支持 ARK_BASE_URL 覆写）
ARK_IMAGES_ENDPOINT = "https://ark.cn-beijing.volces.com/api/v3/images/generations"
DEFAULT_ARK_MODEL = "doubao-seedream-5-5-261028"

# 宿主模块（api.index）：所有被 monkeypatch 的符号一律按调用时回读，不做快照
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


def _session_usage() -> Dict[str, Any]:
    """调用时读取宿主会话用量台账，保证网关概览与生图计数共用同一份数据。"""
    return _host().SESSION_USAGE


def _output_dir() -> str:
    """调用时读取宿主作品库根目录（tests 会 monkeypatch api.index.OUTPUT_DIR）。"""
    return _host().OUTPUT_DIR


def _index_lock() -> Any:
    return _host()._INDEX_LOG_LOCK


async def _host_post(url, headers, payload, timeout=None):
    """按调用时解析宿主 `_http_post`，兼容 tests 对 api.index._http_post 的替换。"""
    return await _host()._http_post(url, headers, payload, timeout=timeout)


async def _host_post_multipart(url, headers, data, files, timeout=180.0):
    return await _host()._http_post_multipart(url, headers, data, files, timeout=timeout)


async def _host_get(url, headers=None):
    return await _host()._http_get(url, headers)


def _enforce_limit() -> None:
    _host()._enforce_archive_limit()


def get_ark_credentials() -> Tuple[str, Optional[str]]:
    """
    读取原生火山方舟生图端点与 API Key。

    端点经 gateway_providers.ark_images_endpoint() 解析：优先 .env 的 ARK_BASE_URL，
    缺省回落在原生默认端点 `https://ark.cn-beijing.volces.com/api/v3/images/generations`；
    Key 读取 ARK_API_KEY，缺失返回 None（端点绝不接受客户端传入 URL，也不使用旧版 Agent Plan 专属端点）。
    """
    endpoint = gateway_providers.ark_images_endpoint()
    api_key = (os.getenv("ARK_API_KEY") or "").strip()
    return endpoint, (api_key or None)


def sniff_image_mime(b64_str: str) -> Tuple[str, str]:
    raw = (b64_str or "").strip()
    mime = "image/png"
    if raw.startswith("data:") and ";base64," in raw:
        mime = raw.split(";", 1)[0][5:].strip().lower()
        raw = raw.split("base64,", 1)[1].strip()
    elif "base64," in raw:
        raw = raw.split("base64,", 1)[1].strip()

    head = raw[:16]
    if head.startswith("iVBOR"):
        mime = "image/png"
    elif head.startswith("/9j/"):
        mime = "image/jpeg"
    elif head.startswith("R0lGOD"):
        mime = "image/gif"
    elif head.startswith("UklGR"):
        mime = "image/webp"
    return mime.lower(), raw


def to_data_uri(b64_or_url: str) -> str:
    """
    火山方舟官方规范要求：Base64 图片的 <图片格式> 必须为小写字母，
    例如 data:image/png;base64,<base64_image>。
    """
    s = (b64_or_url or "").strip()
    if s.startswith("http://") or s.startswith("https://"):
        return s
    mime, clean_b64 = sniff_image_mime(s)
    return f"data:{mime};base64,{clean_b64}"


def _shorten(s: str, n: int = 800) -> str:
    s = s or ""
    return s if len(s) <= n else s[:n] + "…"


def classify_upstream_error(status_code: int, raw_text: str) -> Tuple[str, str]:
    """
    返回 (error_code, friendly_message)，与前端 App.vue 错误诊断卡片枚举 100% 对齐。
    """
    lower_raw = (raw_text or "").lower()

    # 1. 账户欠费 / 余额或额度不足
    if status_code == 402 or any(
        k in lower_raw
        for k in [
            "accountoverdue",
            "insufficient_quota",
            "insufficient_balance",
            "overdue",
            "余额不足",
            "额度不足",
            "欠费",
            "billing",
        ]
    ):
        return (
            "INSUFFICIENT_BALANCE",
            "火山方舟账户余额或额度不足：请前往火山引擎控制台核对账户余额、欠费状态与资源包用量。",
        )

    # 2. 内容安全审核拦截（涵盖方舟 Input/OutputImageSensitiveContentDetected）
    if any(
        k in lower_raw
        for k in [
            "sensitivecontentdetected",
            "sensitive",
            "safety",
            "moderation",
            "policy",
            "content_filter",
            "prohibited",
            "unsafe",
            "blocked",
        ]
    ):
        return (
            "SAFETY_BLOCKED",
            f"内容触发火山方舟安全审核拦截（HTTP {status_code}）：输入提示词、参考图或输出画面未通过安全审查，请调整敏感描述后重试。",
        )

    # 3. 垫图体积超限（>30MB）或像素/格式不合规
    if status_code == 413 or any(
        k in lower_raw
        for k in ["too large", "entity too large", "image_size", "invalid image", "image format"]
    ):
        return (
            "IMAGE_INVALID",
            "参考图体积超限或格式异常：方舟要求单图不超过 30 MB、宽高 > 14px 且总像素 ≤ 6000×6000，请压缩后重试。",
        )

    # 4. API Key 鉴权或模型未开通
    if status_code in (401, 403):
        return (
            "AUTH_INVALID",
            f"火山方舟 API Key 鉴权失败或无权限（HTTP {status_code}）：请核对 .env 中的 ARK_API_KEY，并确认该 Key 已开通对应原生模型或推理接入点的调用权限。",
        )

    # 5. IPM 限流
    if status_code == 429 or "ratelimit" in lower_raw or "too many requests" in lower_raw:
        return (
            "RATE_LIMITED",
            "触发火山方舟 IPM 并发限流（HTTP 429）：每分钟生成张数已达上限，请等待 5–10 秒后重试。",
        )

    # 6. 模型 ID 或推理接入点不存在
    if status_code == 404 or "invalidendpointormodel" in lower_raw:
        return (
            "MODEL_UNAVAILABLE",
            "模型或推理接入点未开通（HTTP 404）：请检查 .env 中的 ARK_MODEL（原生模型 ID 如 doubao-seedream-5-5-261028 或接入点 ep-...）及账户开通状态。",
        )

    # 7. 参数校验未通过
    if status_code == 400:
        return (
            "INVALID_PARAM",
            "请求参数校验未通过（HTTP 400）：请检查分辨率、透明背景与输出格式（transparent 仅支持 png）或垫图数量组合。",
        )

    # 8. 网关超时
    if status_code == 504:
        return (
            "TIMEOUT",
            "火山方舟上游推理响应超时（HTTP 504）：建议稍后重试。",
        )

    # 9. 上游服务繁忙
    if 500 <= status_code <= 599:
        return (
            "UPSTREAM_BUSY",
            f"火山方舟推理服务暂时繁忙（HTTP {status_code}）：请稍后重试。",
        )

    return (
        "UNKNOWN_ERROR",
        f"火山方舟生图请求失败（HTTP {status_code}）：请展开技术详情排查参数或账户状态。",
    )


def _provider_friendly_error(
    provider_label: str, status_code: int, raw_text: str
) -> Tuple[str, str]:
    """BYOK 第三方 provider 的独立中文文案：复用 error_code，但绝不提火山方舟 / ARK_API_KEY。"""
    error_code, _ark_msg = classify_upstream_error(status_code, raw_text)
    neutral = {
        "INSUFFICIENT_BALANCE": f"{provider_label} 账户额度不足或已用尽，请在对应开放平台控制台核对余额后重试。",
        "SAFETY_BLOCKED": f"{provider_label} 内容触发安全审核拦截，请调整提示词或参考图后重试。",
        "IMAGE_INVALID": f"{provider_label} 参考图体积超限或格式异常，请压缩或更换图片后重试。",
        "AUTH_INVALID": f"{provider_label} API Key 鉴权失败或无权访问，请检查 Key 是否正确。",
        "RATE_LIMITED": f"{provider_label} 触发上游限流（HTTP 429），请稍后重试。",
        "MODEL_UNAVAILABLE": f"{provider_label} 模型或接入点未开通（HTTP 404），请检查模型名与账户权益。",
        "INVALID_PARAM": f"{provider_label} 请求参数校验未通过（HTTP 400），请检查分辨率与图片组合。",
        "TIMEOUT": f"{provider_label} 上游响应超时，请稍后重试。",
        "UPSTREAM_BUSY": f"{provider_label} 上游服务暂时繁忙（HTTP {status_code}），请稍后重试。",
    }.get(error_code)
    if neutral is None:
        neutral = f"{provider_label} 生图失败（HTTP {status_code}），请检查账户状态与请求参数后重试。"
    return error_code, neutral


def classify_exception(e: Exception) -> Tuple[str, str]:
    msg = str(e).lower()
    if "timeout" in msg or "timed out" in msg:
        return (
            "TIMEOUT",
            "生图请求超时：高分辨率或图层拆分任务耗时较长，请检查网络稳定性或稍后重试。",
        )
    if "connection" in msg or "connect" in msg or "dns" in msg or "unreachable" in msg:
        return (
            "NETWORK_ERROR",
            f"网络连接失败：无法连接至火山方舟原生生图端点 ({gateway_providers.ark_images_endpoint()})，请检查本机网络或代理配置。",
        )
    return (
        "UNKNOWN_ERROR",
        "后端服务处理异常：请稍后重试，或展开技术详情查看具体报错原因。",
    )


FRAME_INTEGRITY_MIDTHIGH_BLOCK = """### FRAME INTEGRITY (MID-THIGH / AMERICAN SHOT CROP LOCK)
CRITICAL FRAMING & CROPPING RULES:
- Frame the subject strictly from the top of the head down to the mid-thighs (classic 3/4 American portrait shot).
- The bottom edge of the canvas MUST cut horizontally across the mid-thighs (above the knees).
- Knees, calves, ankles, feet, shoes, and the floor beneath the feet MUST be 100% outside the bottom edge of the frame (strictly cropped out).
- Do NOT zoom out to show the full length of a long dress/kimono or the ground plane; let the lower skirt extend past the bottom edge of the frame.
- Frame the subject at a natural conversational distance (~1.5m, occupying roughly 70%–80% of the vertical frame height) with comfortable breathing room around the head and shoulders."""


def sanitize_midthigh_blueprint(text: str) -> str:
    """
    自动修复并锁定七分身 (Mid-Thigh / American Shot) 蓝图：
    自动清除误加的 FULL-BODY LOCK、鞋履描述与广角镜头降级，并注入 MID-THIGH CROP LOCK。
    """
    lower = text.lower()
    is_closer_crop = (
        "frame integrity (close-up" in lower
        or "frame integrity (waist-up" in lower
    )
    is_midthigh = (not is_closer_crop) and (
        "mid-thigh" in lower
        or "mid thigh" in lower
        or "american shot" in lower
        or "cowboy shot" in lower
        or "feet out of frame" in lower
    )

    text = re.sub(
        r"\bprofessional studio softbox lighting\b",
        "soft large-source diffused key light from scene-justified window or warm interior fixtures",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\baward-winning photography\b",
        "authentic unretouched medium-format candid photography",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\bperfect lighting and composition\b",
        "organic available light and natural optical framing",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\b8k resolution\b",
        "natural optical resolution with organic silver-halide grain",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\bbalanced facial proportions\b",
        "natural human facial micro-asymmetry",
        text,
        flags=re.IGNORECASE,
    )

    if not is_midthigh:
        return text

    text = re.sub(
        r"\s*\(CRITICAL:\s*head-to-toe,\s*do not crop feet\.\)",
        " (CRITICAL CROP RULE: Cut the bottom edge of the frame at the mid-thighs above the knees; NEVER show knees, lower legs, feet, shoes, or floor under feet.)",
        text,
        flags=re.IGNORECASE,
    )

    text = re.sub(
        r"### FRAME INTEGRITY \(FULL-BODY LOCK\)[\s\S]*?(?=\n\n|\n\*\*Equipment:\*\*)",
        FRAME_INTEGRITY_MIDTHIGH_BLOCK,
        text,
        flags=re.IGNORECASE,
    )

    if ("MID-THIGH / AMERICAN SHOT CROP LOCK" not in text) and ("FRAME INTEGRITY (MID-THIGH" not in text):
        text = re.sub(
            r"(\*\*Framing:\*\*[^\n]*\n)",
            r"\1" + FRAME_INTEGRITY_MIDTHIGH_BLOCK + "\n",
            text,
            count=1,
        )

    is_phone_capture = any(
        k in lower
        for k in ["standard photo mode", "iphone", "xperia", "galaxy s25", "smartphone"]
    )
    if not is_phone_capture:
        text = re.sub(
            r"- Lens(?: & Aperture)?:\s*A lens suitable for wide environmental coverage \(resolve conflicting focal-length cues\)\.",
            "- Lens & Aperture: 85mm f/1.4 portrait prime lens (operated at f/2.0–f/2.8), natural portrait depth of field",
            text,
            flags=re.IGNORECASE,
        )

    text = re.sub(
        r"\*\*Footwear:\*\*[^\n]*",
        "**Lower Frame Crop (Hard Rule):** Cropped strictly at mid-thigh above the knees; knees, calves, ankles, feet, shoes, and floor beneath feet are completely outside the bottom frame edge.",
        text,
        flags=re.IGNORECASE,
    )

    text = text.replace(
        "cinematic mood with realistic lighting",
        "cinematic lighting",
    )

    midthigh_neg_additions = (
        "full body, full-length shot, head-to-toe, knees in frame, calves in frame, "
        "ankles in frame, feet in frame, visible shoes, visible footwear, sneakers, "
        "slippers, tabi socks, visible floor under feet, long shot, wide shot, distant figure"
    )
    if "knees in frame" not in text.lower():
        if "### 5. Negative Constraints" in text and "Avoid:" in text:
            text = re.sub(
                r"(### 5\. Negative Constraints\s*\nAvoid:\s*[^\n]*)",
                r"\1, " + midthigh_neg_additions,
                text,
                count=1,
            )
        else:
            text = f"{text.rstrip()}\n\n### 5. Negative Constraints\nAvoid: {midthigh_neg_additions}\n"

    return text


def build_blueprint(
    prompt: str,
    style_config: dict,
    has_images: bool,
    aspect_ratio: str = None,
    disable_backend_physics: bool = False,
):
    user_prompt = prompt or ""
    lower_prompt = user_prompt.lower()

    # Seedream 5.5 紧凑自然语言编译模式：前端已完成主体置顶、裁切锁与物理编译（含手动自由编辑），直接透传不退回旧版包装
    if disable_backend_physics or any(
        marker in lower_prompt
        for marker in ("shot & subject:", "attire, skin & pose:", "scene & lighting:", "hard boundaries:")
    ):
        return user_prompt.strip()

    role = (style_config or {}).get("role", "You are a professional photographer.")
    role_lower = (role or "").lower()
    neg = (style_config or {}).get("negative_prompt", "")

    is_anime = (
        ("anime illustration" in lower_prompt)
        or ("anime style" in lower_prompt)
        or ("anime concept artist" in role_lower)
    )

    if is_anime:
        extra_neg_parts = []
    else:
        extra_neg_parts = [
            "studio lighting",
            "rim light",
            "hard rimlight",
            "spotlight backlight",
            "invisible light source",
            "fake backlight behind subject",
        ]

    wants_rim = any(
        k in lower_prompt
        for k in [
            "rim light",
            "rim lighting",
            "rimlight",
            "backlit",
            "backlight",
            "sunset",
            "golden hour",
            "solar hair-rim",
        ]
    )
    if wants_rim and extra_neg_parts:
        extra_neg_parts = [
            p
            for p in extra_neg_parts
            if p not in ["rim light", "hard rimlight", "spotlight backlight"]
        ]

    extra_neg = ", ".join(extra_neg_parts).strip()
    if extra_neg:
        neg = f"{neg}, {extra_neg}" if neg else extra_neg

    has_role_in_prompt = lower_prompt.strip().startswith("you are ")
    has_blueprint_in_prompt = (
        "### generation blueprint" in lower_prompt
        or "### 1. subject description" in lower_prompt
        or "**render priority:**" in lower_prompt
    )

    if has_blueprint_in_prompt:
        if neg and ("negative constraints" not in lower_prompt) and ("avoid:" not in lower_prompt):
            user_prompt = f"{user_prompt.rstrip()}\n\n### 5. Negative Constraints\nAvoid: {neg}"
        return sanitize_midthigh_blueprint(user_prompt)

    is_midthigh = any(
        k in lower_prompt
        for k in ["mid-thigh", "mid thigh", "american shot", "cowboy shot", "feet out of frame"]
    )
    is_fullbody = (not is_midthigh) and any(
        k in lower_prompt
        for k in ["full body", "full-body", "wide shot", "establishing shot", "head-to-toe"]
    )

    lod_lines = []
    if has_images:
        lod_lines.append(
            "IMPORTANT: Strictly maintain the facial features and identity of the source reference image."
        )

    if is_fullbody:
        lod_lines.append(
            "(Render Priority: Maintain correct head-to-body proportions. Simplify facial micro-details to prevent noise.)"
        )
    elif any(k in lower_prompt for k in ["close-up", "portrait", "face", "eyes", "mid-thigh", "american"]):
        lod_lines.append(
            "(Render Priority: Focus on high-frequency skin details, pores, and eye reflections.)"
        )

    frame_integrity_lines = []
    if is_midthigh:
        frame_integrity_lines = [FRAME_INTEGRITY_MIDTHIGH_BLOCK]
    elif is_fullbody:
        if aspect_ratio in ["16:9", "21:9"]:
            frame_integrity_lines = [
                "### FRAME INTEGRITY (FULL-BODY LOCK — WIDE COMPOSITION)",
                "- Full body must be visible from head to toe.",
                "- Entire subject must be fully inside the frame.",
                "- Feet visible and clearly grounded on the surface.",
                "- No cropping: do not cut off head, feet, or limbs.",
            ]
        else:
            frame_integrity_lines = [
                "### FRAME INTEGRITY (FULL-BODY LOCK)",
                "- Full body must be visible from head to toe.",
                "- Entire subject must be fully inside the frame.",
                "- Feet visible, shoes visible, and ground visible under the feet.",
                "- No cropping: do not cut off head, feet, legs, arms, hands, or any body part.",
            ]

    physics_notes = []
    if not disable_backend_physics:
        if any(k in lower_prompt for k in ["bikini", "monokini", "swimsuit", "swimwear"]):
            physics_notes.append(
                "Render high-elasticity Lycra tension across the bust hemispheres, crisp strap edge indentation, and realistic water droplets beading on skin."
            )
        if any(k in lower_prompt for k in ["knit", "sweater", "cardigan", "wool", "fleece"]):
            physics_notes.append("Focus on the fluffy, fuzzy texture of the knit fabric.")
        if any(k in lower_prompt for k in ["silk", "satin", "slip dress", "viscose", "qipao", "cheongsam"]):
            physics_notes.append("Render the liquid-like sheen and fluid drape of the material.")
        if any(k in lower_prompt for k in ["tight", "bodycon", "yoga", "latex", "leather"]):
            physics_notes.append("Fabric should appear stretching tightly over body curves. Render distinct texture highlights.")
        if any(k in lower_prompt for k in ["lace", "sheer", "translucent", "tulle", "chiffon"]):
            physics_notes.append("Render delicate transparency, intricate embroidery texture, and soft interaction between fabric and skin tone.")

    physics_str = " ".join(physics_notes)

    blocks = []
    if role and not has_role_in_prompt:
        blocks.append(role)

    blocks.append("### GENERATION BLUEPRINT")
    if lod_lines:
        blocks.append("**1. STRATEGY & LOD:**\n" + "\n".join(lod_lines))
    if frame_integrity_lines:
        blocks.append("\n".join(frame_integrity_lines))

    blocks.append(f"**2. SCENE & ACTION:**\n{user_prompt}")

    if physics_str:
        blocks.append(
            f"**3. REALISM ENHANCERS (PHYSICS & MATERIAL):**\n{physics_str}\n(Subtle realism enhancer only; do not dominate composition.)"
        )
    if neg:
        blocks.append(f"**4. NEGATIVE CONSTRAINTS:**\nAvoid: {neg}")

    return sanitize_midthigh_blueprint("\n\n".join(blocks))


# ==================== 火山方舟官方模型映射与分辨率表 ====================
LEGACY_MODEL_ALIAS = {
    # 旧版 Dola / 普通方舟快照 ID → 当前方舟快照 ID
    "dola-seedream-5-0-pro-260628": "doubao-seedream-5-0-pro-260628",
    "dola-seedream-5-0-flash-260915": "doubao-seedream-5-0-flash-260915",
    "seedream-5-0-260128": "doubao-seedream-5-0-flash-260915",
}

# 旧 Agent Plan 模型名（历史缓存 / 旧归档复现）→ 映射到当前配置的原生方舟模型 ID
LEGACY_AGENT_PLAN_MODELS = ("doubao-seedream-5.5", "doubao-seedream-5-5")


def _configured_ark_model() -> str:
    """ARK_MODEL 为首选原生模型；空/纯空白回落内置原生默认模型 ID。"""
    return (os.getenv("ARK_MODEL") or "").strip() or DEFAULT_ARK_MODEL


def normalize_ark_model(model_name: Optional[str]) -> str:
    """
    ARK_MODEL 作为默认/首选原生模型；空值返回 ARK_MODEL 或默认原生模型 ID。
    旧 Agent Plan 模型名兼容映射到当前配置的 ARK_MODEL（保证旧缓存 / 旧归档复现可用）；
    其余原生模型 ID 与自定义接入点 ep-* 原样透传。
    """
    m = (model_name or "").strip()
    if not m:
        return _configured_ark_model()
    low = m.lower()
    if low in LEGACY_AGENT_PLAN_MODELS:
        return _configured_ark_model()
    return LEGACY_MODEL_ALIAS.get(low, m)


def resolve_ark_seedream_size(
    aspect_ratio: str,
    image_size: str = "1.5K",
    layer_decomposition: bool = False,
) -> str:
    """
    严格按火山方舟 Seedream 5.5 / 5.0 Pro 官方文档映射：
    - 图层拆分模式：仅允许档位词 1K / 1.5K / 2K / auto（默认 auto），严禁传像素值。
    - 常规生图模式：映射至官方参考像素表（1.5K 全画幅严格 ≤ 261 万像素）。
    """
    tier = (image_size or ("auto" if layer_decomposition else "1.5K")).strip()
    if layer_decomposition:
        return tier if tier in ("1K", "1.5K", "2K", "auto") else "auto"

    tier_upper = tier.upper()
    size_table = {
        "1K": {
            "1:1": "1024x1024",
            "4:3": "1152x864",
            "3:4": "864x1152",
            "4:5": "928x1160",
            "16:9": "1424x800",
            "9:16": "800x1424",
            "3:2": "1248x832",
            "2:3": "832x1248",
            "21:9": "1568x672",
        },
        "1.5K": {
            "1:1": "1536x1536",
            "4:3": "1792x1344",
            "3:4": "1344x1792",
            "4:5": "1376x1720",
            "16:9": "2048x1152",
            "9:16": "1152x2048",
            "3:2": "1872x1248",
            "2:3": "1248x1872",
            "21:9": "2352x1008",
        },
        "2K": {
            "1:1": "2048x2048",
            "4:3": "2368x1776",
            "3:4": "1776x2368",
            "4:5": "1824x2280",
            "16:9": "2816x1584",
            "9:16": "1584x2816",
            "3:2": "2496x1664",
            "2:3": "1664x2496",
            "21:9": "3136x1344",
        },
    }
    ar_map = size_table.get(tier_upper, size_table["1.5K"])
    return ar_map.get(aspect_ratio or "3:4", ar_map["3:4"])


# ==================== MiniMax 开放平台（H3-Image）接入 ====================
MINIMAX_DEFAULT_BASE_URL = "https://api.minimax.cn"
MINIMAX_DEFAULT_MODEL = "MiniMax-H3-Image"
# 单张失败/整体失败返回的业务码 → 前端错误枚举（与 classify_upstream_error 同一套）
MINIMAX_ERROR_CODE_MAP = {
    "1002": "RATE_LIMITED",          # 超过 IPM 限流
    "2056": "RATE_LIMITED",          # M Plan 用量达到上限
    "1004": "AUTH_INVALID",          # 鉴权失败
    "1008": "INSUFFICIENT_BALANCE",  # 余额不足
    "2053": "INSUFFICIENT_BALANCE",  # 积分不足
    "2067": "INSUFFICIENT_BALANCE",  # 套餐额度用完
    "2068": "INSUFFICIENT_BALANCE",  # 套餐等级不支持该模型
    "1026": "SAFETY_BLOCKED",        # 输入 prompt 未通过安全审核
    "1027": "SAFETY_BLOCKED",        # 输出图片未通过安全审核
    "2013": "INVALID_PARAM",         # 参数异常
    "1001": "TIMEOUT",               # 单张等待超时
    "1000": "UPSTREAM_BUSY",         # 生成失败 / 服务端错误
}


def get_minimax_credentials() -> Tuple[str, Optional[str]]:
    """读取 MiniMax CN 凭证，base 统一规范化为根域名（不含 /v1）。"""
    raw_url = (os.getenv("MINIMAX_BASE_URL") or MINIMAX_DEFAULT_BASE_URL).strip()
    u = raw_url.rstrip("/")
    for suffix in ("/v1/images/generations", "/v1/images/edits", "/v1/image_generation", "/v1"):
        if u.endswith(suffix):
            u = u[: -len(suffix)].rstrip("/")
    api_key = os.getenv("MINIMAX_API_KEY") or os.getenv("MINIMAX_API_KEY_CN")
    return (u or MINIMAX_DEFAULT_BASE_URL), (api_key.strip() if api_key else None)


def _parse_minimax_biz_code(raw_text: str) -> str:
    """从 MiniMax 错误文案末尾的括号中提取业务码，如 '... (2013)'。"""
    m = re.search(r"\((\d{4})\)", raw_text or "")
    return m.group(1) if m else ""


def classify_minimax_error(status_code: int, raw_text: str) -> Tuple[str, str]:
    """返回 (error_code, friendly_message)，error_code 与前端诊断卡片枚举对齐。"""
    code = _parse_minimax_biz_code(raw_text)
    if code in MINIMAX_ERROR_CODE_MAP:
        err_code = MINIMAX_ERROR_CODE_MAP[code]
    elif status_code in (401, 403):
        err_code = "AUTH_INVALID"
    elif status_code == 402:
        err_code = "INSUFFICIENT_BALANCE"
    elif status_code == 422:
        err_code = "SAFETY_BLOCKED"
    elif status_code == 429:
        err_code = "RATE_LIMITED"
    elif status_code == 404:
        err_code = "MODEL_UNAVAILABLE"
    elif status_code == 400:
        err_code = "INVALID_PARAM"
    elif status_code == 504:
        err_code = "TIMEOUT"
    elif 500 <= status_code <= 599:
        err_code = "UPSTREAM_BUSY"
    else:
        err_code = "UNKNOWN_ERROR"

    messages = {
        "AUTH_INVALID": f"MiniMax API Key 鉴权失败或无权限（HTTP {status_code}）：请核对 .env 中的 MINIMAX_API_KEY。",
        "INSUFFICIENT_BALANCE": "MiniMax 账户余额、积分或套餐额度不足：请前往 MiniMax 开放平台控制台充值或检查套餐。",
        "SAFETY_BLOCKED": f"内容触发 MiniMax 安全审核拦截（HTTP {status_code}）：请调整敏感描述或更换参考图后重试。",
        "RATE_LIMITED": "触发 MiniMax 限流（HTTP 429）：每分钟生成张数已达上限，请等待 5–10 秒后重试。",
        "MODEL_UNAVAILABLE": "MiniMax 模型或接口不存在（HTTP 404）：请确认模型 ID（如 MiniMax-H3-Image）与账户权限。",
        "INVALID_PARAM": f"MiniMax 请求参数校验未通过（HTTP {status_code}）：请检查输出尺寸（面积 65.5 万–2000 万像素、比例 1:3–3:1）与参考图数量（1–16 张）。",
        "TIMEOUT": "MiniMax 生图响应超时：请稍后重试，或降低输出档位（如 1K）后再试。",
        "UPSTREAM_BUSY": f"MiniMax 推理服务暂时繁忙（HTTP {status_code}）：请稍后重试。",
    }
    friendly = messages.get(err_code) or f"MiniMax 生图请求失败（HTTP {status_code}）：请展开技术详情排查参数或账户状态。"
    return err_code, friendly


def _minimax_item_error_code(item: Dict[str, Any]) -> str:
    err = item.get("error") if isinstance(item, dict) else None
    if not isinstance(err, dict):
        return ""
    return str(err.get("code") or "")


async def _http_post(url: str, headers: dict, payload: dict, timeout: Optional[float] = None):
    """timeout 为空沿用共享客户端 300s；MiniMax 服务端最长等待 600s，需显式传 600。"""
    shared = _host_client()
    if shared is not None:
        kwargs = {"timeout": timeout} if timeout else {}
        return await shared.post(url, json=payload, headers=headers, **kwargs)
    eff_timeout = timeout or 300
    if httpx is not None:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(eff_timeout, connect=20.0), follow_redirects=True
        ) as fresh:
            return await fresh.post(url, json=payload, headers=headers)
    return await asyncio.to_thread(
        requests.post, url, json=payload, headers=headers, timeout=eff_timeout
    )


async def _http_get(url: str, headers: Optional[dict] = None):
    shared = _host_client()
    if shared is not None:
        return await shared.get(url, headers=headers)
    if httpx is not None:
        async with httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=20.0), follow_redirects=True) as fresh:
            return await fresh.get(url, headers=headers)
    return await asyncio.to_thread(
        requests.get, url, headers=headers, timeout=120
    )


async def _http_get_timeout(url: str, headers: Optional[dict] = None, timeout: float = 8.0):
    """网关探针专用：显式短超时（≤8s），失败即返回，不拖住请求。"""
    shared = _host_client()
    if shared is not None:
        return await shared.get(url, headers=headers, timeout=timeout)
    if httpx is not None:
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=timeout), follow_redirects=True) as fresh:
            return await fresh.get(url, headers=headers)
    return await asyncio.to_thread(requests.get, url, headers=headers, timeout=timeout)


async def _http_post_multipart(url: str, headers: dict, data: dict, files: list, timeout: float = 180.0):
    """OpenAI gpt-image-1 参考图编辑走 multipart；文件仅在内存中组装，不落盘。"""
    shared = _host_client()
    if shared is not None:
        return await shared.post(url, headers=headers, data=data, files=files, timeout=timeout)
    if httpx is not None:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(timeout, connect=20.0), follow_redirects=True
        ) as fresh:
            return await fresh.post(url, headers=headers, data=data, files=files)
    return await asyncio.to_thread(
        requests.post, url, headers=headers, data=data, files=files, timeout=timeout
    )


async def _hydrate_remote_image_url(img_url: str) -> str:
    """
    若上游返回临时签名 URL（如 Volcengine / OpenAI 的 data[0].url，通常 24 小时过期），
    自动在后端拉取并编码为 Base64 Data URI，确保前端预览与一键下载永久有效且不受跨域限制。
    """
    if not img_url or img_url.startswith("data:"):
        return img_url
    try:
        resp = await _host_get(img_url)
        if resp.status_code == 200 and resp.content:
            b64 = base64.b64encode(resp.content).decode("ascii")
            sniffed_mime, clean_b64 = sniff_image_mime(b64)
            header_mime = resp.headers.get("content-type", "").split(";")[0].strip().lower()
            allowed_mimes = {"image/png", "image/jpeg", "image/webp", "image/gif"}
            content_type = header_mime if header_mime in allowed_mimes else sniffed_mime
            return f"data:{content_type};base64,{clean_b64}"
        logger.warning("Hydrate remote image returned HTTP %s", resp.status_code)
    except Exception as exc:
        logger.warning("Failed to hydrate remote image URL: %s", exc)
    return img_url


async def _extract_image_from_json(result: Any) -> Optional[str]:
    """
    统一解析火山方舟（及兼容格式）返回的图片数据：
    - Volcengine Ark / OpenAI: data[0].b64_json / data[0].url / data[0].base64
    - 兼容扩展字段: candidates / images[0].url / image
    """
    if not isinstance(result, dict):
        return None

    # 1. OpenAI / Volcengine Ark 标准: {"data": [{"b64_json": "..."} or {"url": "..."}]}
    data_field = result.get("data")
    if isinstance(data_field, list) and len(data_field) > 0:
        first = data_field[0]
        if isinstance(first, dict):
            b64_val = first.get("b64_json") or first.get("base64") or first.get("b64")
            if b64_val:
                return to_data_uri(b64_val)
            url_val = first.get("url") or first.get("image_url")
            if url_val:
                return await _hydrate_remote_image_url(url_val)
        elif isinstance(first, str):
            return await _hydrate_remote_image_url(to_data_uri(first))

    # 2. Gemini Vendor-Native 标准: {"candidates": [{"content": {"parts": [{"inline_data": ...}]}}]}
    candidates = result.get("candidates")
    if isinstance(candidates, list) and len(candidates) > 0:
        cand_parts = candidates[0].get("content", {}).get("parts", [])
        for part in cand_parts:
            if not isinstance(part, dict):
                continue
            if "inline_data" in part and isinstance(part["inline_data"], dict):
                b64_data = part["inline_data"].get("data")
                mime_out = part["inline_data"].get("mime_type", "image/png")
                if b64_data:
                    if "base64," in b64_data:
                        b64_data = b64_data.split("base64,", 1)[1]
                    return f"data:{mime_out};base64,{b64_data}"
            elif "inlineData" in part and isinstance(part["inlineData"], dict):
                b64_data = part["inlineData"].get("data")
                mime_out = part["inlineData"].get("mimeType", "image/png")
                if b64_data:
                    if "base64," in b64_data:
                        b64_data = b64_data.split("base64,", 1)[1]
                    return f"data:{mime_out};base64,{b64_data}"

    # 3. 通用 images 数组或直接字段: {"images": [{"url": "..."}]} 或 {"image": "..."}
    images_list = result.get("images")
    if isinstance(images_list, list) and len(images_list) > 0:
        first_img = images_list[0]
        if isinstance(first_img, dict) and first_img.get("url"):
            return await _hydrate_remote_image_url(first_img["url"])
        if isinstance(first_img, str):
            return await _hydrate_remote_image_url(to_data_uri(first_img))

    if isinstance(result.get("image"), str) and result["image"]:
        return await _hydrate_remote_image_url(to_data_uri(result["image"]))

    if isinstance(data_field, dict):
        nested = await _extract_image_from_json(data_field)
        if nested:
            return nested

    return None


def _preview_filename(image_uri: str) -> str:
    """skip_archive 预览模式：仅生成虚拟文件名，绝不落盘。"""
    mime, _ = sniff_image_mime(image_uri)
    ext = {
        "image/jpeg": "jpg",
        "image/webp": "webp",
        "image/gif": "gif",
    }.get(mime, "png")
    return f"AIGC-M_preview_{datetime.now().strftime('%y%m%d_%H%M%S')}_{secrets.token_hex(2)}.{ext}"


def _finalize_generated_image(
    req: "GenerateRequest",
    image_uri: str,
    final_prompt: str,
    model_name: str,
    resolved_size: str,
) -> Tuple[str, Dict[str, str]]:
    """统一归档入口；skip_archive=True 时返回虚拟文件名且零磁盘写入。"""
    if req.skip_archive:
        return image_uri, {"filename": _preview_filename(image_uri)}
    return archive_and_embed_metadata(
        image_uri=image_uri,
        final_prompt=final_prompt,
        model_name=model_name,
        aspect_ratio=req.aspect_ratio,
        image_size=req.image_size,
        resolved_size=resolved_size,
        extra_metadata=req.metadata,
    )


async def _generate_image_minimax(req: "GenerateRequest", api_key_override: Optional[str] = None) -> Dict[str, Any]:
    """
    MiniMax 开放平台 H3-Image 分支（文生图 / 参考图编辑），独立于火山方舟流程：
    - 无参考图 → POST /v1/images/generations
    - 有参考图（1–16 张）→ POST /v1/images/edits（data URI 直传，无需公网托管）
    输出尺寸沿用 Seedream 像素表（实测 MiniMax 接受精确宽高），保证两模型同画幅可直接对比。
    """
    base_url, api_key = get_minimax_credentials()
    api_key = (api_key_override or "").strip() or api_key
    if not api_key:
        return {
            "status": "error",
            "error_code": "AUTH_INVALID",
            "message": "后端未配置 MiniMax API Key：请在根目录 .env 中设置 MINIMAX_API_KEY（CN 站默认 https://api.minimax.cn）。",
            "detail": "Missing MINIMAX_API_KEY in environment",
        }

    if req.layer_decomposition:
        return {
            "status": "error",
            "error_code": "INVALID_PARAM",
            "message": "MiniMax H3-Image 不支持图层拆分：请切回 Doubao Seedream 5.5 使用该功能。",
            "detail": "layer_decomposition is not supported by minimax provider",
        }

    model_name = (req.model or MINIMAX_DEFAULT_MODEL).strip()
    if "highspeed" in model_name.lower():
        return {
            "status": "error",
            "error_code": "INVALID_PARAM",
            "message": "MiniMax-H3-Image-Highspeed 暂未开放（成本考虑），请改用 MiniMax-H3-Image。",
            "detail": "minimax highspeed model is disabled",
        }
    final_prompt = build_blueprint(
        req.prompt,
        req.style_config,
        bool(req.images),
        req.aspect_ratio,
        req.disable_backend_physics,
    )
    if not final_prompt.strip():
        return {
            "status": "error",
            "error_code": "INVALID_PARAM",
            "message": "MiniMax 生图必须提供非空提示词。",
            "detail": "empty prompt for minimax provider",
        }

    try:
        output_fmt = (req.output_format or "png").strip().lower()
        if output_fmt not in ("png", "jpeg", "webp"):
            output_fmt = "png"

        resolved_size = resolve_ark_seedream_size(req.aspect_ratio, req.image_size)

        payload: Dict[str, Any] = {
            "model": model_name,
            "prompt": final_prompt,
            "size": resolved_size,
            "n": 1,
            "output_format": output_fmt,
            "response_format": "b64_json",
            "aigc_watermark": bool(req.watermark),
        }
        # 提示词增强：默认沿用 MiniMax 服务端增强；可用 env 或请求参数强制关闭（增强会重写 prompt）
        disable_enhanced = os.getenv("MINIMAX_DISABLE_PROMPT_ENHANCED", "").strip().lower() in ("1", "true", "yes")
        if not disable_enhanced and (req.optimize_prompt_mode or "").strip().lower() in ("off", "none", "disable", "disabled"):
            disable_enhanced = True
        if disable_enhanced:
            payload["disable_prompt_enhanced"] = True

        path = "/v1/images/generations"
        if req.images:
            payload["images"] = [{"image_url": to_data_uri(img)} for img in req.images[:16]]
            path = "/v1/images/edits"

        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        }
        response = await _host_post(f"{base_url}{path}", headers, payload, timeout=600)

        if response.status_code != 200:
            err_code, friendly = classify_minimax_error(response.status_code, response.text)
            return {
                "status": "error",
                "error_code": err_code,
                "http_status": response.status_code,
                "message": friendly,
                "detail": _shorten(response.text),
            }

        result = response.json()
        raw_items = result.get("data") if isinstance(result, dict) else None
        items = raw_items if isinstance(raw_items, list) else []
        success_item = next(
            (
                x
                for x in items
                if isinstance(x, dict) and (x.get("b64_json") or x.get("url"))
            ),
            None,
        )

        if success_item is None:
            # 全部失败（HTTP 200 时也须逐项判定）：取首个业务码映射为前端错误枚举
            first_error_item = next(
                (x for x in items if isinstance(x, dict) and isinstance(x.get("error"), dict)),
                None,
            )
            biz_code = _minimax_item_error_code(first_error_item) if first_error_item else ""
            err_code = MINIMAX_ERROR_CODE_MAP.get(biz_code, "UNKNOWN_ERROR")
            if not first_error_item and not biz_code:
                # 典型 data:[] 空返回：既无错误项也无业务码，用中性文案，避免误报「繁忙」
                friendly = (
                    f"MiniMax 未返回可用图片数据（HTTP {response.status_code}）："
                    "可能被安全策略拦截或上游返回为空，请调整提示词或稍后重试。"
                )
            else:
                # friendly 基于真实 HTTP 状态码生成，不再硬编码 500
                _, friendly = classify_minimax_error(
                    response.status_code, f"({biz_code})" if biz_code else ""
                )
            return {
                "status": "error",
                "error_code": err_code,
                "message": friendly,
                "detail": _shorten(json.dumps(result, ensure_ascii=False)),
            }

        raw_image = success_item.get("b64_json") or success_item.get("url") or ""
        image_uri = (
            to_data_uri(raw_image)
            if success_item.get("b64_json")
            else await _hydrate_remote_image_url(raw_image)
        )

        image_uri, archive_info = _finalize_generated_image(
            req, image_uri, final_prompt, model_name, resolved_size
        )
        _session_usage()["minimax"]["requests"] += 1
        _session_usage()["minimax"]["images"] += 1
        _session_usage()["minimax"]["last_model"] = model_name
        return {
            "status": "success",
            "url": image_uri,
            "usage": result.get("usage") if isinstance(result, dict) else None,
            "final_prompt": final_prompt,
            "revised_prompt": success_item.get("revised_prompt"),
            "resolved_size": resolved_size,
            "protocol": "minimax_h3",
            "model": model_name,
            "filename": archive_info.get("filename"),
            "archived_path": archive_info.get("archived_path"),
            "archived_meta_path": archive_info.get("archived_meta_path"),
        }

    except Exception as e:
        err_code, friendly = classify_exception(e)
        if err_code == "NETWORK_ERROR":
            friendly = f"网络连接失败：无法连接至 MiniMax 开放平台（{base_url}），请检查本机网络或代理配置。"
        return {
            "status": "error",
            "error_code": err_code,
            "message": friendly,
            "detail": _shorten(str(e)),
        }


async def _generate_image_openai(req: "GenerateRequest", api_key: str) -> Dict[str, Any]:
    """OpenAI gpt-image-1 适配（文生图 / 参考图编辑），错误统一中文映射，绝不 500。"""
    spec = gateway_providers.PROVIDER_SPECS["gpt_image"]
    if req.layer_decomposition:
        return {
            "status": "error",
            "error_code": "INVALID_PARAM",
            "message": "GPT-Image-1 不支持图层拆分：请切换到 Doubao Seedream 5.5 使用该功能。",
            "detail": "layer_decomposition is not supported by gpt_image provider",
        }
    images = list(req.images or [])
    if len(images) > spec.max_reference_images:
        return {
            "status": "error",
            "error_code": "INVALID_PARAM",
            "message": f"GPT-Image-1 最多支持 {spec.max_reference_images} 张参考图，当前传入 {len(images)} 张，请精简后重试。",
            "detail": "too many reference images for gpt_image",
        }
    final_prompt = build_blueprint(
        req.prompt,
        req.style_config,
        bool(images),
        req.aspect_ratio,
        req.disable_backend_physics,
    )
    if not final_prompt.strip():
        return {
            "status": "error",
            "error_code": "INVALID_PARAM",
            "message": "GPT-Image-1 生图必须提供非空提示词。",
            "detail": "empty prompt for gpt_image provider",
        }

    model_name = (os.getenv(spec.model_env) or spec.default_model).strip()
    try:
        built = gateway_providers.build_openai_image_request(final_prompt, req, api_key)
        if built.get("kind") == "multipart":
            response = await _host_post_multipart(
                built["url"], built["headers"], built["data"], built["files"], timeout=180
            )
        else:
            response = await _host_post(
                built["url"], built["headers"], built["payload"], timeout=180
            )
        if response.status_code != 200:
            err_code, friendly = _provider_friendly_error("GPT-Image-1", response.status_code, response.text)
            return {
                "status": "error",
                "error_code": err_code,
                "http_status": response.status_code,
                "message": friendly,
                "detail": _shorten(response.text),
                "protocol": "openai_image",
                "model": model_name,
            }
        result = response.json()
        image_uri = await _extract_image_from_json(result)
        if not image_uri:
            return {
                "status": "error",
                "error_code": "SAFETY_BLOCKED",
                "message": "GPT-Image-1 未返回图片数据（可能触发输出端安全过滤），请调整提示词后重试。",
                "detail": _shorten(json.dumps(result, ensure_ascii=False)),
                "protocol": "openai_image",
                "model": model_name,
            }
        resolved_size = _openai_resolved_size(req.aspect_ratio)
        image_uri, archive_info = _finalize_generated_image(
            req, image_uri, final_prompt, model_name, resolved_size
        )
        _session_usage()["gpt_image"]["requests"] += 1
        _session_usage()["gpt_image"]["images"] += 1
        _session_usage()["gpt_image"]["last_model"] = model_name
        return {
            "status": "success",
            "url": image_uri,
            "usage": result.get("usage") if isinstance(result, dict) else None,
            "final_prompt": final_prompt,
            "resolved_size": resolved_size,
            "protocol": "openai_image",
            "model": model_name,
            "filename": archive_info.get("filename"),
            "archived_path": archive_info.get("archived_path"),
            "archived_meta_path": archive_info.get("archived_meta_path"),
        }
    except Exception as e:
        err_code, friendly = classify_exception(e)
        return {
            "status": "error",
            "error_code": err_code,
            "message": f"GPT-Image-1 生图请求失败：{friendly}",
            "detail": _shorten(str(e)),
            "protocol": "openai_image",
            "model": model_name,
        }


def _openai_resolved_size(aspect_ratio: str) -> str:
    ar = (aspect_ratio or "3:4").strip()
    if ar in {"3:4", "4:5", "9:16", "2:3"}:
        return "1024x1536"
    if ar in {"4:3", "16:9", "3:2", "21:9"}:
        return "1536x1024"
    return "1024x1024"


def _image_dimensions_from_uri(image_uri: str) -> str:
    """从 data URI 用 Pillow 读取真实像素宽高（`WxH`）；任一步失败返回 `unknown`，绝不抛错。"""
    try:
        if Image is None or not image_uri or not image_uri.startswith("data:"):
            return "unknown"
        _mime, clean_b64 = sniff_image_mime(image_uri)
        raw = base64.b64decode(clean_b64)
        with Image.open(io.BytesIO(raw)) as im:
            width, height = im.size
        if width and height:
            return f"{width}x{height}"
    except Exception:
        pass
    return "unknown"


async def _generate_image_gemini(req: "GenerateRequest", api_key: str) -> Dict[str, Any]:
    """Google Gemini / Nano Banana 适配：Key 走 Header，能力差异显式中文提示。"""
    spec = gateway_providers.PROVIDER_SPECS["nanobanana_3"]
    if req.layer_decomposition:
        return {
            "status": "error",
            "error_code": "INVALID_PARAM",
            "message": "Nano Banana 3 不支持图层拆分：请切换到 Doubao Seedream 5.5 使用该功能。",
            "detail": "layer_decomposition is not supported by nanobanana provider",
        }
    images = list(req.images or [])
    if len(images) > spec.max_reference_images:
        return {
            "status": "error",
            "error_code": "INVALID_PARAM",
            "message": f"Nano Banana 3 最多支持 {spec.max_reference_images} 张参考图，当前传入 {len(images)} 张，请精简后重试。",
            "detail": "too many reference images for nanobanana provider",
        }
    final_prompt = build_blueprint(
        req.prompt,
        req.style_config,
        bool(images),
        req.aspect_ratio,
        req.disable_backend_physics,
    )
    if not final_prompt.strip():
        return {
            "status": "error",
            "error_code": "INVALID_PARAM",
            "message": "Nano Banana 3 生图必须提供非空提示词。",
            "detail": "empty prompt for nanobanana provider",
        }

    model_name = (os.getenv(spec.model_env) or spec.default_model).strip()
    try:
        built = gateway_providers.build_gemini_image_request(final_prompt, req, api_key)
        response = await _host_post(
            built["url"], built["headers"], built["payload"], timeout=180
        )
        if response.status_code != 200:
            err_code, friendly = _provider_friendly_error("Nano Banana 3", response.status_code, response.text)
            return {
                "status": "error",
                "error_code": err_code,
                "http_status": response.status_code,
                "message": friendly,
                "detail": _shorten(response.text),
                "protocol": "gemini_image",
                "model": model_name,
            }
        result = response.json()
        image_uri = await _extract_image_from_json(result)
        if not image_uri:
            return {
                "status": "error",
                "error_code": "SAFETY_BLOCKED",
                "message": "Nano Banana 3 未返回图片数据（可能触发输出端安全过滤），请调整提示词后重试。",
                "detail": _shorten(json.dumps(result, ensure_ascii=False)),
                "protocol": "gemini_image",
                "model": model_name,
            }
        resolved_size = _image_dimensions_from_uri(image_uri)
        image_uri, archive_info = _finalize_generated_image(
            req, image_uri, final_prompt, model_name, resolved_size
        )
        _session_usage()["nanobanana_3"]["requests"] += 1
        _session_usage()["nanobanana_3"]["images"] += 1
        _session_usage()["nanobanana_3"]["last_model"] = model_name
        return {
            "status": "success",
            "url": image_uri,
            "usage": result.get("usageMetadata") if isinstance(result, dict) else None,
            "final_prompt": final_prompt,
            "resolved_size": resolved_size,
            "protocol": "gemini_image",
            "model": model_name,
            "filename": archive_info.get("filename"),
            "archived_path": archive_info.get("archived_path"),
            "archived_meta_path": archive_info.get("archived_meta_path"),
        }
    except Exception as e:
        err_code, friendly = classify_exception(e)
        return {
            "status": "error",
            "error_code": err_code,
            "message": f"Nano Banana 3 生图请求失败：{friendly}",
            "detail": _shorten(str(e)),
            "protocol": "gemini_image",
            "model": model_name,
        }


def _make_png_itxt_chunk(keyword: str, text: str) -> bytes:
    kw_bytes = keyword.encode("latin-1", errors="ignore")[:79]
    text_bytes = (text or "").encode("utf-8")
    # PNG 1.2 iTXt: keyword + \0 + comp_flag(0) + comp_method(0) + lang("") + \0 + trans_kw("") + \0 + utf8_text
    data = kw_bytes + b"\x00\x00\x00\x00\x00" + text_bytes
    chunk_type = b"iTXt"
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def _embed_image_metadata(raw_bytes: bytes, mime: str, record: Dict[str, Any]) -> bytes:
    """
    无损向 PNG (iTXt) 或 JPEG (COM) 注入完整提示词与参数元数据，不重新压缩像素。
    """
    meta_json = json.dumps(record, ensure_ascii=False)
    extra = record.get("metadata") if isinstance(record.get("metadata"), dict) else {}
    params_text = (
        f"{record.get('final_prompt', '')}\n"
        f"Model: {record.get('model', '')} | Size: {record.get('resolved_size', '')} | "
        f"AspectRatio: {record.get('aspect_ratio', '')} | Realism: {extra.get('realism_mode', '')} | "
        f"GeneratedAt: {record.get('created_at', '')}"
    )

    # PNG: 在 IHDR 之后无损插入 iTXt 元数据块
    if mime == "image/png" and len(raw_bytes) > 33 and raw_bytes[:8] == b"\x89PNG\r\n\x1a\n":
        ihdr_len = struct.unpack(">I", raw_bytes[8:12])[0]
        if raw_bytes[12:16] == b"IHDR" and (20 + ihdr_len) <= len(raw_bytes):
            insert_pos = 20 + ihdr_len
            chunks = (
                _make_png_itxt_chunk("parameters", params_text)
                + _make_png_itxt_chunk("aigc_m_meta", meta_json)
                + _make_png_itxt_chunk("Software", "AIGC-M Studio")
            )
            return raw_bytes[:insert_pos] + chunks + raw_bytes[insert_pos:]

    # JPEG: 在 SOI (\xff\xd8) 后插入标准 COM 注释段
    if mime in ("image/jpeg", "image/jpg") and len(raw_bytes) > 4 and raw_bytes[:2] == b"\xff\xd8":
        payload = meta_json.encode("utf-8")[:65000]
        com_seg = b"\xff\xfe" + struct.pack(">H", len(payload) + 2) + payload
        return raw_bytes[:2] + com_seg + raw_bytes[2:]

    return raw_bytes


def archive_and_embed_metadata(
    image_uri: str,
    final_prompt: str,
    model_name: str,
    aspect_ratio: str,
    image_size: str,
    resolved_size: str,
    extra_metadata: Optional[Dict[str, Any]] = None,
) -> Tuple[str, Dict[str, str]]:
    """
    1. 将提示词与前端配置快照无损写入图片元数据；
    2. 自动归档至 output/YYYY-MM-DD/ (同名图片 + .json 侧车) 并追加 output/index.jsonl 台账；
    3. 磁盘不可写时安全降级，仅返回带元数据的 Data URI，绝不阻断出图。
    """
    if not image_uri or not image_uri.startswith("data:"):
        return image_uri, {}

    now = datetime.now()
    date_folder = now.strftime("%Y-%m-%d")
    ts_part = now.strftime("%y%m%d_%H%M%S")
    rand4 = secrets.token_hex(2)

    mime, clean_b64 = sniff_image_mime(image_uri)
    ext_map = {
        "image/png": "png",
        "image/jpeg": "jpg",
        "image/webp": "webp",
        "image/gif": "gif",
    }
    ext = ext_map.get(mime, "png")
    stem = f"AIGC-M_photo_{ts_part}_{rand4}"
    filename = f"{stem}.{ext}"
    meta_filename = f"{stem}.json"

    record: Dict[str, Any] = {
        "schema": "aigc-m.archive.v1",
        "created_at": now.isoformat(timespec="seconds"),
        "filename": filename,
        "model": model_name,
        "aspect_ratio": aspect_ratio,
        "image_size": image_size,
        "resolved_size": resolved_size,
        "final_prompt": final_prompt,
        "metadata": extra_metadata or {},
    }
    # 有 pack_id 时升级为 aigc-m.archive.v2 并写入关联字段；旧调用方保持 v1 不变
    schema, linkage = storage.archive_linkage(extra_metadata)
    record["schema"] = schema
    if linkage:
        record.update(linkage)

    try:
        raw_bytes = base64.b64decode(clean_b64)
        tagged_bytes = _embed_image_metadata(raw_bytes, mime, record)
        new_uri = f"data:{mime};base64,{base64.b64encode(tagged_bytes).decode('ascii')}"
    except Exception as exc:
        logger.warning("Failed to embed image metadata: %s", exc)
        return image_uri, {}

    archive_info: Dict[str, str] = {"filename": filename}
    try:
        day_dir = os.path.join(_output_dir(), date_folder)
        os.makedirs(day_dir, exist_ok=True)

        img_path = os.path.join(day_dir, filename)
        meta_path = os.path.join(day_dir, meta_filename)
        with open(img_path, "wb") as f_img:
            f_img.write(tagged_bytes)
        with open(meta_path, "w", encoding="utf-8") as f_meta:
            json.dump(record, f_meta, ensure_ascii=False, indent=2)

        rel_img = f"output/{date_folder}/{filename}"
        rel_meta = f"output/{date_folder}/{meta_filename}"
        index_line = {
            "created_at": record["created_at"],
            "image": rel_img,
            "meta": rel_meta,
            "model": model_name,
            "aspect_ratio": aspect_ratio,
            "resolved_size": resolved_size,
            "realism_mode": (extra_metadata or {}).get("realism_mode", ""),
            "clothing": (extra_metadata or {}).get("clothing_label", ""),
            "pose": (extra_metadata or {}).get("pose_label", ""),
            "scene": (extra_metadata or {}).get("scene_label", ""),
            # 作品库 Gallery 用：文件名 + 衍生谱系标记（不影响 PNG iTXt 与侧车 .json）
            "filename": filename,
            "derivative_type": str(
                (extra_metadata or {}).get("derivative_type")
                or ("contrast_b" if (extra_metadata or {}).get("paired_a_filename") else "original")
            ),
            "parent_filename": str(
                (extra_metadata or {}).get("parent_filename")
                or (extra_metadata or {}).get("paired_a_filename")
                or ""
            ),
        }
        # 后置成片转绘（Style Restyle）谱系：仅非空时写入，非转绘条目 index_line 结构零变化
        restyle_style_id = str((extra_metadata or {}).get("restyle_style_id") or "").strip()
        restyle_style_label = str((extra_metadata or {}).get("restyle_style_label") or "").strip()
        if restyle_style_id:
            index_line["restyle_style_id"] = restyle_style_id
        if restyle_style_label:
            index_line["restyle_style_label"] = restyle_style_label
        with _index_lock():
            with open(os.path.join(_output_dir(), "index.jsonl"), "a", encoding="utf-8") as f_idx:
                f_idx.write(json.dumps(index_line, ensure_ascii=False) + "\n")

        archive_info["archived_path"] = rel_img
        archive_info["archived_meta_path"] = rel_meta
    except Exception as exc:
        logger.warning("Failed to archive generated image to output/: %s", exc)

    # 缩略图静默预热（作品库首屏秒开）：失败仅告警，绝不影响出图 / 归档 / 返回值
    try:
        if Image is not None and ImageOps is not None:
            prewarm_img_path = os.path.join(_output_dir(), date_folder, filename)
            if os.path.isfile(prewarm_img_path):
                _gallery_ensure_thumb(
                    prewarm_img_path, _gallery_thumb_path(date_folder, filename)
                )
    except Exception as exc:
        logger.warning(
            "Gallery thumb prewarm failed for %s/%s: %s", date_folder, filename, exc
        )

    # 归档滚动上限：默认 0 不删；设正整数时按时间清理最旧成图并同步 index.jsonl
    try:
        _enforce_limit()
    except Exception as exc:
        logger.warning("Archive limit enforcement failed: %s", exc)

    return new_uri, archive_info


class GenerateRequest(BaseModel):
    prompt: str = ""
    model: Optional[str] = None
    images: List[str] = []
    aspect_ratio: str = "3:4"
    image_size: str = "1.5K"
    style_config: Optional[dict] = None
    disable_backend_physics: bool = False
    # 火山方舟 Seedream 5.5 / 5.0 Pro 官方扩展参数（全部可选，零破坏旧版前端）
    output_format: str = "png"  # "png" | "jpeg"
    background: Optional[str] = None  # "auto"(仅5.5) | "opaque" | "transparent"
    watermark: bool = False
    optimize_prompt_mode: Optional[str] = None  # "standard" | "fast"(仅5.0 pro)
    layer_decomposition: bool = False
    layer_max_images: Optional[int] = None  # 2-100（仅5.5图层拆分）
    text_recognition: bool = False  # 富文本OCR（仅5.5图层拆分）
    metadata: Optional[Dict[str, Any]] = None  # 前端创作参数快照（写入图片元数据与归档 JSON）
    # HD-2D M1 预览链路：True 时仅返回 Base64 / 虚拟文件名，不写 output/ 与 index.jsonl
    skip_archive: bool = False


@router.post("/compile")
async def compile_prompt(req: GenerateRequest):
    blueprint = build_blueprint(
        req.prompt,
        req.style_config,
        bool(req.images),
        req.aspect_ratio,
        req.disable_backend_physics,
    )
    return {"status": "success", "blueprint": blueprint}


@router.post("/generate")
async def generate_image(req: GenerateRequest, request: Request):
    # 多模 BYOK：provider_id 只认后端白名单，Key 走 Header 优先、.env 回退（零落盘）
    provider_header = request.headers.get("x-image-provider", "")
    provider_id = gateway_providers.resolve_provider_id(provider_header, req.model)
    if provider_id is None:
        allowed = "、".join(gateway_providers.list_provider_ids())
        safe_header = gateway_providers.sanitize_provider_input(provider_header)
        return JSONResponse(
            status_code=400,
            content={
                "status": "error",
                "error_code": "PROVIDER_INVALID",
                "message": f"不支持的生图模型提供方：{safe_header}。可选值：{allowed}。",
                "detail": "unknown image provider_id rejected",
            },
        )
    api_key, _key_source = gateway_providers.resolve_image_key(
        provider_id, request.headers.get("x-image-api-key")
    )
    if not api_key:
        spec = gateway_providers.get_provider(provider_id)
        label = spec.label if spec else provider_id
        return {
            "status": "error",
            "error_code": "AUTH_INVALID",
            "message": f"未配置 {label} API Key：请在顶部「网关监控」填入，或在根目录 .env 中配置对应变量。",
            "detail": f"Missing API key for image provider {provider_id}",
        }

    if provider_id == "minimax_h3":
        return await _host()._generate_image_minimax(req, api_key_override=api_key)
    if provider_id == "nanobanana_3":
        return await _host()._generate_image_gemini(req, api_key)
    if provider_id == "gpt_image":
        return await _host()._generate_image_openai(req, api_key)

    endpoint, _env_api_key = get_ark_credentials()

    model_name = normalize_ark_model(req.model)
    m_lower = model_name.lower()
    is_5_5 = "5-5" in m_lower or "5.5" in m_lower
    is_5_0_pro = "5-0-pro" in m_lower or "5.0-pro" in m_lower

    # 图层拆分模式：官方要求必传且仅传 1 张图，prompt 可选（不走人像蓝图包装）
    if req.layer_decomposition:
        if not req.images:
            return {
                "status": "error",
                "error_code": "IMAGE_INVALID",
                "message": "图层拆分模式必须上传 1 张待拆分图片。",
                "detail": "layer_decomposition requires exactly 1 input image",
            }
        final_prompt = (req.prompt or "").strip()
    else:
        final_prompt = build_blueprint(
            req.prompt,
            req.style_config,
            bool(req.images),
            req.aspect_ratio,
            req.disable_backend_physics,
        )

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }
    target_url = endpoint

    try:
        output_fmt = (req.output_format or "png").strip().lower()
        if output_fmt not in ("png", "jpeg"):
            output_fmt = "png"

        # 原生火山方舟生图统一优先使用 url 响应（现有下载解析与归档链路可复用）
        response_fmt = "url"
        resolved_size = resolve_ark_seedream_size(
            req.aspect_ratio,
            req.image_size,
            layer_decomposition=req.layer_decomposition,
        )

        ark_payload: Dict[str, Any] = {
            "model": model_name,
            "size": resolved_size,
            "output_format": output_fmt,
            "response_format": response_fmt,
            "watermark": bool(req.watermark),
        }

        if final_prompt:
            ark_payload["prompt"] = final_prompt

        if req.images:
            if req.layer_decomposition:
                ark_payload["image"] = to_data_uri(req.images[0])
            elif len(req.images) == 1:
                ark_payload["image"] = to_data_uri(req.images[0])
            else:
                ark_payload["image"] = [to_data_uri(img) for img in req.images[:10]]

        if req.layer_decomposition:
            # 官方约束：图层拆分场景严禁传 background，否则报错
            ark_payload["layer_decomposition"] = True
            if is_5_5:
                layer_opts: Dict[str, Any] = {}
                if req.layer_max_images is not None:
                    layer_opts["max_images"] = max(2, min(100, int(req.layer_max_images)))
                if req.text_recognition:
                    layer_opts["text_recognition"] = True
                if layer_opts:
                    ark_payload["layer_decomposition_options"] = layer_opts
        else:
            # 背景透明通道规则校验
            bg = (req.background or "").strip().lower()
            if bg == "transparent":
                ark_payload["background"] = "transparent"
                ark_payload["output_format"] = "png"  # 官方硬性约束：transparent 必须配 png
            elif bg == "opaque":
                ark_payload["background"] = "opaque"
            elif bg == "auto" and is_5_5:
                ark_payload["background"] = "auto"

            # 提示词优化模式（fast 仅 Seedream 5.0 Pro 支持）
            opt_mode = (req.optimize_prompt_mode or "").strip().lower()
            if opt_mode == "fast" and is_5_0_pro:
                ark_payload["optimize_prompt_options"] = {"mode": "fast"}
            elif opt_mode == "standard":
                ark_payload["optimize_prompt_options"] = {"mode": "standard"}

        response = await _host_post(target_url, headers, ark_payload)

        # 精确像素尺寸触发 400 时，自动降级为官方档位词（1K / 1.5K / 2K）重试一次
        if (
            response.status_code == 400
            and not req.layer_decomposition
            and ark_payload.get("size") not in ("1K", "1.5K", "2K")
        ):
            fallback_payload = dict(ark_payload)
            fallback_tier = (req.image_size or "1.5K").strip().upper()
            fallback_payload["size"] = fallback_tier if fallback_tier in ("1K", "1.5K", "2K") else "1.5K"
            response2 = await _host_post(target_url, headers, fallback_payload)
            if response2.status_code == 200:
                response = response2

        if response.status_code != 200:
            err_code, friendly = classify_upstream_error(response.status_code, response.text)
            return {
                "status": "error",
                "error_code": err_code,
                "http_status": response.status_code,
                "message": friendly,
                "detail": _shorten(response.text),
            }

        result = response.json()

        # 图层拆分结果透传（同时兼容主画布展示底图 z_index=0）
        if req.layer_decomposition and isinstance(result, dict) and isinstance(result.get("data"), list):
            items = result["data"]
            base_item = next((x for x in items if isinstance(x, dict) and x.get("z_index") == 0), items[0] if items else None)
            base_url = ""
            if isinstance(base_item, dict):
                raw_base = base_item.get("b64_json") or base_item.get("url") or ""
                base_url = await _hydrate_remote_image_url(to_data_uri(raw_base)) if raw_base else ""
            _session_usage()["ark"]["requests"] += 1
            _session_usage()["ark"]["images"] += len(items)
            _session_usage()["ark"]["last_model"] = model_name
            return {
                "status": "success",
                "url": base_url,
                "layers": items,
                "usage": result.get("usage"),
                "final_prompt": final_prompt,
                "protocol": "volcengine_ark",
                "model": model_name,
            }

        image_uri = await _extract_image_from_json(result)
        if image_uri:
            image_uri, archive_info = _finalize_generated_image(
                req, image_uri, final_prompt, model_name, resolved_size
            )
            _session_usage()["ark"]["requests"] += 1
            _session_usage()["ark"]["images"] += 1
            _session_usage()["ark"]["last_model"] = model_name
            return {
                "status": "success",
                "url": image_uri,
                "usage": result.get("usage") if isinstance(result, dict) else None,
                "final_prompt": final_prompt,
                "protocol": "volcengine_ark",
                "model": model_name,
                "filename": archive_info.get("filename"),
                "archived_path": archive_info.get("archived_path"),
                "archived_meta_path": archive_info.get("archived_meta_path"),
            }

        return {
            "status": "error",
            "error_code": "SAFETY_BLOCKED",
            "message": "火山方舟未返回图片数据（可能触发输出端安全过滤）。",
            "detail": _shorten(json.dumps(result, ensure_ascii=False)),
        }

    except Exception as e:
        err_code, friendly = classify_exception(e)
        return {
            "status": "error",
            "error_code": err_code,
            "message": friendly,
            "detail": _shorten(str(e)),
        }

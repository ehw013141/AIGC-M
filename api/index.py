import asyncio
import base64
from datetime import datetime
import io
import json
import logging
import os
import re
import secrets
import struct
import tempfile
import threading
import uuid
import zlib
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Literal, Optional, Tuple

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

try:
    import httpx
except ImportError:
    httpx = None

# Pillow 仅用于作品库缩略图；缺失时优雅降级为直接回源原图，服务启动不受影响
try:
    from PIL import Image, ImageOps
except ImportError:
    Image = None
    ImageOps = None

load_dotenv()

try:
    from .deepseek_prior import (
        CompileContrastBRequest,
        DeconstructImageRequest,
        DeconstructItemRequest,
        DeconstructSceneRequest,
        WardrobeArbitrateRequest,
        arbitrate_wardrobe_prior,
        compile_contrast_b_prompt,
        deconstruct_scene_asset,
        deconstruct_wardrobe_image,
        deconstruct_wardrobe_item,
        _scan_contrast_b_forbidden,
    )
except ImportError:
    from deepseek_prior import (
        CompileContrastBRequest,
        DeconstructImageRequest,
        DeconstructItemRequest,
        DeconstructSceneRequest,
        WardrobeArbitrateRequest,
        arbitrate_wardrobe_prior,
        compile_contrast_b_prompt,
        deconstruct_scene_asset,
        deconstruct_wardrobe_image,
        deconstruct_wardrobe_item,
        _scan_contrast_b_forbidden,
    )

try:
    from . import gateway_providers, packs_api, security, storage
except ImportError:
    import gateway_providers
    import packs_api
    import security
    import storage

try:
    from .hd2d_pipeline import Hd2dImageError, clean_sprite_image, load_rgba_image
    from .hd2d_prompts import (
        Hd2dExtractRequest,
        extract_hd2d_prompts,
    )
except ImportError:
    from hd2d_pipeline import Hd2dImageError, clean_sprite_image, load_rgba_image
    from hd2d_prompts import Hd2dExtractRequest, extract_hd2d_prompts

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(BASE_DIR)
DATA_ROOT = os.path.join(BASE_DIR, "data")
PUBLIC_DIR = os.path.join(PROJECT_ROOT, "public")
OUTPUT_DIR = os.path.join(PROJECT_ROOT, "output")
# 人脸人设库根目录（原图 images/ + 元数据 faces.json）；仅在函数内按模块级变量解析，便于测试 monkeypatch
FACES_DIR = os.path.join(DATA_ROOT, "faces")
# Phase 2B 存储底座：注入数据根与作品库根目录（路径守卫/原子写的唯一入口）
storage.configure(DATA_ROOT, OUTPUT_DIR)

# Agent Plan 专属生图端点（固定，不读取普通 /api/v3 地址，也不回退普通付费通道）
AGENT_PLAN_IMAGES_ENDPOINT = "https://ark.cn-beijing.volces.com/api/plan/v3/images/generations"
DEFAULT_AGENT_PLAN_MODEL = "doubao-seedream-5.5"
# 默认仅监听本机回环地址，避免服务默认暴露到局域网
DEFAULT_LOCAL_HOST = "127.0.0.1"
# CORS 仅放行本地单端口（8000）与 Vite 开发端口（5173）的 localhost / 127.0.0.1 来源
LOCAL_ALLOWED_ORIGINS = [
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]
logger = logging.getLogger("aigc-m")
http_client = None

SESSION_USAGE: Dict[str, Any] = {
    "ark": {"requests": 0, "images": 0, "last_model": ""},
    "minimax": {"requests": 0, "images": 0, "last_model": ""},
    "gpt_image": {"requests": 0, "images": 0, "last_model": ""},
    "nanobanana_3": {"requests": 0, "images": 0, "last_model": ""},
    "deepseek": {
        "requests": 0,
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "cached_tokens": 0,
        "total_tokens": 0,
        "last_model": "",
    },
}

# output/index.jsonl 追加与滚动重写的进程内串行锁，避免并发出图时台账交错写坏
_INDEX_LOG_LOCK = threading.Lock()


def _record_deepseek_usage(resp_dict: Any) -> None:
    if not isinstance(resp_dict, dict):
        return
    usage = resp_dict.get("usage")
    status = resp_dict.get("status")
    # 仅在真正请求上游产生用量或成功/触发后置门禁时计数，防止本地报错或未配 Key 虚增调用次数
    if not isinstance(usage, dict) and status not in ("success", "blocked_by_guard"):
        return
    SESSION_USAGE["deepseek"]["requests"] += 1
    if resp_dict.get("model"):
        SESSION_USAGE["deepseek"]["last_model"] = str(resp_dict["model"])
    if isinstance(usage, dict):
        SESSION_USAGE["deepseek"]["prompt_tokens"] += int(usage.get("prompt_tokens") or 0)
        SESSION_USAGE["deepseek"]["completion_tokens"] += int(usage.get("completion_tokens") or 0)
        SESSION_USAGE["deepseek"]["total_tokens"] += int(usage.get("total_tokens") or 0)
        cached = (
            usage.get("prompt_cache_hit_tokens")
            or (usage.get("prompt_tokens_details") or {}).get("cached_tokens")
            or 0
        )
        SESSION_USAGE["deepseek"]["cached_tokens"] += int(cached)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global http_client
    if httpx is not None:
        timeout = httpx.Timeout(300.0, connect=20.0)
        limits = httpx.Limits(max_keepalive_connections=15, max_connections=30)
        http_client = httpx.AsyncClient(timeout=timeout, limits=limits, follow_redirects=True)
    yield
    if http_client is not None:
        await http_client.aclose()


app = FastAPI(title="AIGC-M API (Volcengine Ark Agent Plan Gateway)", version="1.0.0-preview", lifespan=lifespan)

# Phase 2B 插件化资产路由：宿主能力（全局配置/人脸摘要/用量记账/httpx 客户端/作品库守卫）
packs_api.configure(
    load_global=lambda: load_json("global.json"),
    faces_summary=lambda: _sorted_public_faces(_load_faces_data()),
    record_usage=_record_deepseek_usage,
    http_client=lambda: http_client,
    gallery_image_path=lambda date_folder, filename: _gallery_image_path(date_folder, filename),
)
app.include_router(packs_api.router)


@app.middleware("http")
async def security_guard_middleware(request: Request, call_next):
    """Phase 3D 三道安全盾统一入口：管理员口令锁 / 限流 / 生图并发护栏。"""
    path = request.url.path
    method = request.method.upper()

    # 1) 管理员口令锁：仅写盘/删改端点生效；AIGC_M_ADMIN_TOKEN 未设置时全部放行
    if security.admin_lock_enabled() and security.is_protected_write(method, path):
        if not security.verify_admin_token(request.headers.get("x-admin-token")):
            return JSONResponse(
                status_code=403,
                content={
                    "code": "ADMIN_AUTH_REQUIRED",
                    "message": "需要管理员口令以解锁资产编辑",
                },
            )

    # 1.5) 口令锁的 BYOK 旁路（选项 A）：启用锁时，生图 / prior 接口需「口令或自有 Key」二选一
    if security.admin_lock_enabled() and method == "POST":
        if path == "/api/generate":
            has_admin = security.verify_admin_token(request.headers.get("x-admin-token"))
            has_key = bool(gateway_providers.clean_api_key(request.headers.get("x-image-api-key")))
            if not has_admin and not has_key:
                return JSONResponse(
                    status_code=403,
                    content={
                        "code": "ADMIN_AUTH_REQUIRED",
                        "message": "已开启管理员口令锁：请输入管理员口令，或填入自有生图 API Key 后使用",
                    },
                )
        elif path.startswith("/api/prior/"):
            has_admin = security.verify_admin_token(request.headers.get("x-admin-token"))
            has_key = bool(security._clean_api_key(request.headers.get("x-deepseek-api-key")))
            if not has_admin and not has_key:
                return JSONResponse(
                    status_code=403,
                    content={
                        "code": "ADMIN_AUTH_REQUIRED",
                        "message": "已开启管理员口令锁：请输入管理员口令，或填入自有 DeepSeek Key 后使用",
                    },
                )
        elif path == "/api/hd2d/extract":
            # 与 /api/prior/* 同一口径：口令 或 自带 DeepSeek Key（不认 .env 服务端 Key）
            has_admin = security.verify_admin_token(request.headers.get("x-admin-token"))
            has_key = bool(security._clean_api_key(request.headers.get("x-deepseek-api-key")))
            if not has_admin and not has_key:
                return JSONResponse(
                    status_code=403,
                    content={
                        "code": "ADMIN_AUTH_REQUIRED",
                        "message": "已开启管理员口令锁：请输入管理员口令，或填入自有 DeepSeek Key 后使用",
                    },
                )
        elif path == "/api/hd2d/clean-sprite":
            # 纯本地图像处理：口令 或 任一 BYOK Key（生图 / DeepSeek）二选一
            has_admin = security.verify_admin_token(request.headers.get("x-admin-token"))
            has_image_key = bool(gateway_providers.clean_api_key(request.headers.get("x-image-api-key")))
            has_deepseek_key = bool(security._clean_api_key(request.headers.get("x-deepseek-api-key")))
            if not has_admin and not has_image_key and not has_deepseek_key:
                return JSONResponse(
                    status_code=403,
                    content={
                        "code": "ADMIN_AUTH_REQUIRED",
                        "message": "已开启管理员口令锁：请输入管理员口令，或填入自有生图 / DeepSeek API Key 后使用",
                    },
                )

    # 2) 内存滑动窗口限流：触发返回 429 + 中文提示 + Retry-After
    bucket = security.rate_bucket(method, path)
    if bucket:
        allowed, retry_after = security.check_rate_limit(bucket, security.client_identity(request))
        if not allowed:
            return JSONResponse(
                status_code=429,
                content={"code": "RATE_LIMITED", "message": "请求过于频繁，请稍后再试"},
                headers={"Retry-After": str(retry_after)},
            )

    # 3) DeepSeek 可选降级：客户端与 .env 均无 Key 时，AI 辅助接口返回 400 而非 500
    if method == "POST" and path.startswith("/api/prior/"):
        if not security.resolve_deepseek_key(request.headers):
            return JSONResponse(
                status_code=400,
                content={
                    "code": "DEEPSEEK_KEY_REQUIRED",
                    "message": "未配置 DeepSeek Key，请点击顶部「网关监控」填入后启用 AI 辅助功能",
                },
            )

    # 4) 全局生图并发护栏（Semaphore(4)），按事件循环惰性创建
    if method == "POST" and path == "/api/generate":
        async with security.get_image_semaphore():
            return await call_next(request)

    return await call_next(request)


# CORS 最后注册 -> 成为最外层中间件，确保安全盾返回的 403 / 429 也带跨域响应头
app.add_middleware(
    CORSMiddleware,
    allow_origins=LOCAL_ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def load_json(relative_path: str):
    full_path = os.path.join(DATA_ROOT, relative_path)
    if not os.path.exists(full_path):
        return None
    try:
        with open(full_path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def get_agent_plan_credentials() -> Tuple[str, Optional[str]]:
    """
    读取 Agent Plan 专属生图端点与专属 Key。

    端点固定为 AGENT_PLAN_IMAGES_ENDPOINT；Key 复用 ARK_API_KEY，其语义即 Agent Plan 专属 Key。
    缺少该 Key 时返回空，绝不回退普通 /api/v3 端点，也不回退普通付费 Ark 通道。
    """
    api_key = (os.getenv("ARK_API_KEY") or "").strip()
    return AGENT_PLAN_IMAGES_ENDPOINT, (api_key or None)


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
            "Agent Plan 套餐额度不足或已用尽：请前往火山引擎控制台核对 Agent Plan 套餐额度与抵扣情况。",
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
            f"Agent Plan 专属 API Key 鉴权失败或无权限（HTTP {status_code}）：请核对 .env 中的 ARK_API_KEY（Agent Plan 专属 Key）及套餐是否已开通该模型。",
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
            "模型或推理接入点未开通（HTTP 404）：请检查 Agent Plan 模型 ID（如 doubao-seedream-5.5）或套餐权益状态。",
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


def humanize_upstream_error(status_code: int, raw_text: str) -> str:
    _, msg = classify_upstream_error(status_code, raw_text)
    return msg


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
            f"网络连接失败：无法连接至火山方舟 Agent Plan 端点 ({AGENT_PLAN_IMAGES_ENDPOINT})，请检查本机网络或代理配置。",
        )
    return (
        "UNKNOWN_ERROR",
        "后端服务处理异常：请稍后重试，或展开技术详情查看具体报错原因。",
    )


def humanize_exception(e: Exception) -> str:
    _, msg = classify_exception(e)
    return msg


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
    # 旧版普通方舟快照 ID → Agent Plan 模型 ID
    "doubao-seedream-5-5-261028": "doubao-seedream-5.5",
    "doubao-seedream-5-5": "doubao-seedream-5.5",
    "dola-seedream-5-0-pro-260628": "doubao-seedream-5-0-pro-260628",
    "dola-seedream-5-0-flash-260915": "doubao-seedream-5-0-flash-260915",
    "seedream-5-0-260128": "doubao-seedream-5-0-flash-260915",
}


def normalize_ark_model(model_name: Optional[str]) -> str:
    """
    兼容历史前端缓存或错误卡片快捷切换传入的旧版模型名，
    同时原样透传 Agent Plan 模型 ID 与自定义接入点 ep-*。
    """
    m = (model_name or "").strip()
    if not m:
        m = (os.getenv("ARK_MODEL") or DEFAULT_AGENT_PLAN_MODEL).strip()
    return LEGACY_MODEL_ALIAS.get(m.lower(), m)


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


# 该分支已休眠：MiniMax H3-Image 实测不达标，已从 global.json 下架；保留实现以便后续模型换代复测。
def is_minimax_model(model_name: Optional[str]) -> bool:
    """模型名以 minimax 开头即路由至 MiniMax 开放平台，无需改动火山方舟分支。"""
    return (model_name or "").strip().lower().startswith("minimax")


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
    if http_client is not None:
        kwargs = {"timeout": timeout} if timeout else {}
        return await http_client.post(url, json=payload, headers=headers, **kwargs)
    eff_timeout = timeout or 300
    if httpx is not None:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(eff_timeout, connect=20.0), follow_redirects=True
        ) as client:
            return await client.post(url, json=payload, headers=headers)
    return await asyncio.to_thread(
        requests.post, url, json=payload, headers=headers, timeout=eff_timeout
    )


async def _http_get(url: str, headers: Optional[dict] = None):
    if http_client is not None:
        return await http_client.get(url, headers=headers)
    if httpx is not None:
        async with httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=20.0), follow_redirects=True) as client:
            return await client.get(url, headers=headers)
    return await asyncio.to_thread(
        requests.get, url, headers=headers, timeout=120
    )


async def _http_get_timeout(url: str, headers: Optional[dict] = None, timeout: float = 8.0):
    """网关探针专用：显式短超时（≤8s），失败即返回，不拖住请求。"""
    if http_client is not None:
        return await http_client.get(url, headers=headers, timeout=timeout)
    if httpx is not None:
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=timeout), follow_redirects=True) as client:
            return await client.get(url, headers=headers)
    return await asyncio.to_thread(requests.get, url, headers=headers, timeout=timeout)


async def _http_post_multipart(url: str, headers: dict, data: dict, files: list, timeout: float = 180.0):
    """OpenAI gpt-image-1 参考图编辑走 multipart；文件仅在内存中组装，不落盘。"""
    if http_client is not None:
        return await http_client.post(url, headers=headers, data=data, files=files, timeout=timeout)
    if httpx is not None:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(timeout, connect=20.0), follow_redirects=True
        ) as client:
            return await client.post(url, headers=headers, data=data, files=files)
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
        resp = await _http_get(img_url)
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
        response = await _http_post(f"{base_url}{path}", headers, payload, timeout=600)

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
        SESSION_USAGE["minimax"]["requests"] += 1
        SESSION_USAGE["minimax"]["images"] += 1
        SESSION_USAGE["minimax"]["last_model"] = model_name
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
            response = await _http_post_multipart(
                built["url"], built["headers"], built["data"], built["files"], timeout=180
            )
        else:
            response = await _http_post(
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
        SESSION_USAGE["gpt_image"]["requests"] += 1
        SESSION_USAGE["gpt_image"]["images"] += 1
        SESSION_USAGE["gpt_image"]["last_model"] = model_name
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
        response = await _http_post(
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
        SESSION_USAGE["nanobanana_3"]["requests"] += 1
        SESSION_USAGE["nanobanana_3"]["images"] += 1
        SESSION_USAGE["nanobanana_3"]["last_model"] = model_name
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
        day_dir = os.path.join(OUTPUT_DIR, date_folder)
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
        with _INDEX_LOG_LOCK:
            with open(os.path.join(OUTPUT_DIR, "index.jsonl"), "a", encoding="utf-8") as f_idx:
                f_idx.write(json.dumps(index_line, ensure_ascii=False) + "\n")

        archive_info["archived_path"] = rel_img
        archive_info["archived_meta_path"] = rel_meta
    except Exception as exc:
        logger.warning("Failed to archive generated image to output/: %s", exc)

    # 缩略图静默预热（作品库首屏秒开）：失败仅告警，绝不影响出图 / 归档 / 返回值
    try:
        if Image is not None and ImageOps is not None:
            prewarm_img_path = os.path.join(OUTPUT_DIR, date_folder, filename)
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
        _enforce_archive_limit()
    except Exception as exc:
        logger.warning("Archive limit enforcement failed: %s", exc)

    return new_uri, archive_info

# ==================== 作品库 Gallery 只读路由（守卫 + 辅助） ====================
DATE_FOLDER_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
FILENAME_RE = re.compile(r"^[a-zA-Z0-9_.-]+\.(?:png|jpg|jpeg|webp|gif)$")
GALLERY_MEDIA_TYPES = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "gif": "image/gif",
}
# 作品库缩略图：长边上限 / WebP 编码参数 / 缓存目录名
THUMB_MAX_SIDE = 480
THUMB_WEBP_QUALITY = 82
THUMB_DIR_NAME = ".thumbs"


def _gallery_output_root() -> str:
    """运行时读取 OUTPUT_DIR，便于测试 monkeypatch，且保证 realpath 前缀比较统一。"""
    return os.path.realpath(OUTPUT_DIR)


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
    root = _gallery_output_root()
    target = os.path.realpath(os.path.join(root, date_folder, filename))
    if target != root and not target.startswith(root + os.sep):
        raise HTTPException(status_code=400, detail="非法路径")


def _gallery_image_path(date_folder: str, filename: str) -> str:
    _gallery_guard(date_folder, filename)
    path = os.path.join(_gallery_output_root(), date_folder, filename)
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="图片不存在")
    return path


def _gallery_thumbs_root() -> str:
    """缩略图缓存根（output/.thumbs）的 realpath，运行时读取以兼容 monkeypatch。"""
    return os.path.realpath(os.path.join(_gallery_output_root(), THUMB_DIR_NAME))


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
    root = _gallery_output_root()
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


def _enforce_archive_limit() -> None:
    """按 AIGC_M_MAX_OUTPUT_FILES 清理最旧成图（0 = 不删任何历史作品）。

    仅清理 output/YYYY-MM-DD 下的成图、同名侧车 .json 与 .thumbs 缓存，并重写 index.jsonl，
    绝不触碰 output 以外的任何目录；任何失败只告警，不影响出图返回值。
    """
    limit = security.get_max_output_files()
    if limit <= 0:
        return
    root = _gallery_output_root()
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
    with _INDEX_LOG_LOCK:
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
    root = _gallery_output_root()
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


# ==================== GET 接口 ====================
@app.get("/api/gallery")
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
    }
    for group in scoped:
        for member in [group["root"]] + group["children"]:
            stats["total_images"] += 1
            if member["derivative_type"] == "contrast_b":
                stats["contrast_b_count"] += 1
            elif member["derivative_type"] == "pixel_bead":
                stats["pixel_bead_count"] += 1

    # 组级筛选，保证同一谱系不被拆页
    filtered: List[Dict[str, Any]] = []
    for group in scoped:
        if filter_type == "has_derivatives":
            if len(group["children"]) == 0:
                continue
        elif filter_type in ("contrast_b", "pixel_bead", "hd2d_diorama", "hd2d_turnaround"):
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


@app.get("/api/gallery/meta/{date_folder}/{filename}")
def get_gallery_meta(date_folder: str, filename: str):
    """只读读取同 stem 的 .json 侧车；不接受任意文件名拼 .json。"""
    _gallery_image_path(date_folder, filename)
    stem = os.path.splitext(filename)[0]
    meta_path = os.path.join(_gallery_output_root(), date_folder, f"{stem}.json")
    if not os.path.isfile(meta_path):
        raise HTTPException(status_code=404, detail="归档侧车不存在")
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            record = json.load(f)
    except Exception as exc:
        logger.warning("Gallery meta unreadable %s: %s", meta_path, exc)
        raise HTTPException(status_code=404, detail="归档侧车不可读")
    return {"status": "success", "record": record}


@app.get("/api/gallery/media/{date_folder}/{filename}")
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


@app.get("/api/gallery/thumb/{date_folder}/{filename}")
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


@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.get("/api/init")
def get_global_config():
    return load_json("global.json")


@app.get("/api/gateway/models")
async def list_ark_models():
    """
    返回 Agent Plan 模型清单及专属 Key 配置状态。
    """
    endpoint, api_key = get_agent_plan_credentials()
    global_cfg = load_json("global.json") or {}
    return {
        "status": "success" if api_key else "unconfigured",
        "provider": "volcengine_agent_plan",
        "gateway_root": endpoint,
        "data": global_cfg.get("models", []),
    }


@app.get("/api/gateway/balance")
async def check_ark_gateway_status():
    """
    Agent Plan 不提供第三方余额查询接口，这里仅校验 ARK_API_KEY（Agent Plan 专属 Key）
    是否已配置，不代表端点连通性或套餐余额。
    """
    endpoint, api_key = get_agent_plan_credentials()
    if not api_key:
        raise HTTPException(status_code=400, detail="Missing ARK_API_KEY in .env")
    return {
        "success": True,
        "provider": "volcengine_agent_plan",
        "gateway_root": endpoint,
        "message": "已检测到 ARK_API_KEY（Agent Plan 专属 Key）配置；未校验连通性，套餐额度与抵扣请在火山引擎控制台查看。",
    }

@app.get("/api/gateway/overview")
async def get_gateway_overview(request: Request):
    """
    聚合查询所有已接入网关（Agent Plan + DeepSeek）的配置状态与本会话用量。
    """
    ark_root, ark_key = get_agent_plan_credentials()
    ark_status = {
        "configured": bool(ark_key),
        "status": "ready" if ark_key else "unconfigured",
        "gateway_root": ark_root,
        "default_model": normalize_ark_model(None),
        "balance_note": "Agent Plan 按套餐额度抵扣，额度与账单请在火山引擎控制台查看",
        "usage": SESSION_USAGE["ark"],
    }

    mm_base, mm_key = get_minimax_credentials()
    minimax_status: Dict[str, Any] = {
        "configured": bool(mm_key),
        "status": "ready" if mm_key else "unconfigured",
        "gateway_root": mm_base,
        "default_model": (os.getenv("MINIMAX_MODEL") or MINIMAX_DEFAULT_MODEL).strip(),
        "balance_note": "MiniMax 按 token 计费，余额与套餐请在 MiniMax 开放平台控制台查看",
        "usage": SESSION_USAGE["minimax"],
    }

    ds_base = (os.getenv("DEEPSEEK_BASE_URL") or "https://api.deepseek.com").strip().rstrip("/")
    for suffix in ("/v1/chat/completions", "/chat/completions", "/v1"):
        if ds_base.endswith(suffix):
            ds_base = ds_base[: -len(suffix)].rstrip("/")
    ds_key = (os.getenv("DEEPSEEK_API_KEY") or "").strip()
    ds_model = (os.getenv("DEEPSEEK_MODEL") or "deepseek-chat").strip()
    ds_vision = (os.getenv("DEEPSEEK_VISION_MODEL") or "deepseek-flash").strip()

    ds_status: Dict[str, Any] = {
        "configured": bool(ds_key),
        "status": "unconfigured",
        "base_url": ds_base,
        "model": ds_model,
        "vision_model": ds_vision,
        "balance": None,
        "error": None,
        "usage": SESSION_USAGE["deepseek"],
    }

    if ds_key:
        try:
            resp = await _http_get_timeout(
                f"{ds_base}/user/balance",
                headers={"Authorization": f"Bearer {ds_key}", "Accept": "application/json"},
                timeout=8.0,
            )
            if resp.status_code == 200:
                payload = resp.json()
                infos = payload.get("balance_infos") or []
                primary = next((x for x in infos if x.get("currency") == "CNY"), infos[0] if infos else None)
                ds_status["status"] = "ready" if payload.get("is_available", True) else "insufficient"
                ds_status["balance"] = {
                    "is_available": bool(payload.get("is_available", True)),
                    "currency": (primary or {}).get("currency", "CNY"),
                    "total_balance": (primary or {}).get("total_balance", "0.00"),
                    "granted_balance": (primary or {}).get("granted_balance", "0.00"),
                    "topped_up_balance": (primary or {}).get("topped_up_balance", "0.00"),
                }
            else:
                ds_status["status"] = "error"
                ds_status["error"] = f"HTTP {resp.status_code}"
        except Exception as exc:
            ds_status["status"] = "error"
            ds_status["error"] = _shorten(str(exc), 120)

    # Phase 3D：4 款预置生图 provider 状态（env_configured 只看 .env，不含 Header）
    requested_provider = (request.headers.get("x-image-provider") or "").strip()
    if requested_provider in gateway_providers.PROVIDER_SPECS:
        active_provider = requested_provider
    else:
        active_provider = next(
            (
                pid
                for pid in gateway_providers.PROVIDER_ORDER
                if gateway_providers.provider_env_configured(pid)
            ),
            gateway_providers.DEFAULT_PROVIDER_ID,
        )
    image_connected = gateway_providers.provider_env_configured(active_provider)
    image_key_source = "env" if image_connected else "none"

    return {
        "status": "success",
        "ark": ark_status,
        "minimax": minimax_status,
        "deepseek": ds_status,
        "providers": gateway_providers.build_providers_overview(active_provider),
        "active_provider": active_provider,
        "image_connected": image_connected,
        "image_key_source": image_key_source,
        "deepseek_connected": bool(ds_key),
        "deepseek_key_source": "env" if ds_key else "none",
        "admin_lock_enabled": security.admin_lock_enabled(),
    }

# ==================== POST 接口 ====================
class GatewayTestRequest(BaseModel):
    target: Literal["image", "deepseek"]
    provider_id: Optional[str] = None


class AdminVerifyRequest(BaseModel):
    token: str = ""


@app.post("/api/gateway/test")
async def gateway_test(req: GatewayTestRequest, request: Request):
    """白名单上游低成本/零计费鉴权探针；超时 ≤8s，响应体绝不回显 Key。"""
    import time

    if req.target == "deepseek":
        key = security.resolve_deepseek_key(request.headers)
        provider_label = "DeepSeek"
        provider_id = "deepseek"
        if not key:
            return {
                "ok": False,
                "provider_id": provider_id,
                "latency_ms": 0,
                "message": "未配置 DeepSeek Key，请在顶部「网关监控」填入或配置 .env 后重试。",
            }
        base = (os.getenv("DEEPSEEK_BASE_URL") or "https://api.deepseek.com").strip().rstrip("/")
        for suffix in ("/v1/chat/completions", "/chat/completions", "/v1"):
            if base.endswith(suffix):
                base = base[: -len(suffix)].rstrip("/")
        url = f"{base}/models"
        headers = {"Authorization": f"Bearer {key}", "Accept": "application/json"}
    else:
        provider_id = (req.provider_id or "").strip() or gateway_providers.DEFAULT_PROVIDER_ID
        spec = gateway_providers.get_provider(provider_id)
        if spec is None:
            safe_pid = gateway_providers.sanitize_provider_input(req.provider_id)
            return JSONResponse(
                status_code=400,
                content={
                    "ok": False,
                    "provider_id": safe_pid,
                    "latency_ms": 0,
                    "message": f"不支持的生图模型提供方：{safe_pid}。",
                },
            )
        provider_label = spec.label
        key, _source = gateway_providers.resolve_image_key(
            provider_id, request.headers.get("x-image-api-key")
        )
        if not key:
            return {
                "ok": False,
                "provider_id": provider_id,
                "latency_ms": 0,
                "message": f"未配置 {provider_label} API Key，请填入后重试。",
            }
        probe = gateway_providers.build_probe_request(provider_id)
        if probe is None:
            return {
                "ok": False,
                "probe_supported": False,
                "provider_id": provider_id,
                "latency_ms": 0,
                "message": f"{provider_label} 暂不支持连通性探针，已校验 Key 已配置。",
            }
        url = probe[0]
        headers = {**probe[1], **gateway_providers.probe_headers(provider_id, key)}

    started = time.monotonic()
    try:
        response = await _http_get_timeout(url, headers, timeout=8.0)
        latency_ms = int((time.monotonic() - started) * 1000)
        if response.status_code < 400:
            return {
                "ok": True,
                "provider_id": provider_id,
                "latency_ms": latency_ms,
                "message": f"{provider_label} 鉴权成功（探针 HTTP {response.status_code}）。",
            }
        if response.status_code in (401, 403):
            message = f"{provider_label} API Key 鉴权失败或无权访问（HTTP {response.status_code}）。"
        else:
            message = f"{provider_label} 探针返回 HTTP {response.status_code}，请检查端点与账户状态。"
        return {
            "ok": False,
            "provider_id": provider_id,
            "latency_ms": latency_ms,
            "message": message,
        }
    except Exception:
        latency_ms = int((time.monotonic() - started) * 1000)
        return {
            "ok": False,
            "provider_id": provider_id,
            "latency_ms": latency_ms,
            "message": f"{provider_label} 连通性探针失败：网络异常或超时（≤8s）。",
        }


@app.post("/api/admin/verify")
async def admin_verify(req: AdminVerifyRequest, request: Request):
    """管理员口令校验（受 admin_verify 限流）；只返回结果，不回显口令。"""
    provided = (req.token or "").strip() or (request.headers.get("x-admin-token") or "").strip()
    if security.verify_admin_token(provided):
        return {
            "ok": True,
            "admin_lock_enabled": security.admin_lock_enabled(),
            "message": "管理员口令校验通过。",
        }
    return JSONResponse(
        status_code=403,
        content={
            "code": "ADMIN_AUTH_REQUIRED",
            "message": "需要管理员口令以解锁资产编辑",
        },
    )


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


@app.post("/api/compile")
async def compile_prompt(req: GenerateRequest):
    blueprint = build_blueprint(
        req.prompt,
        req.style_config,
        bool(req.images),
        req.aspect_ratio,
        req.disable_backend_physics,
    )
    return {"status": "success", "blueprint": blueprint}


@app.post("/api/generate")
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
        return await _generate_image_minimax(req, api_key_override=api_key)
    if provider_id == "nanobanana_3":
        return await _generate_image_gemini(req, api_key)
    if provider_id == "gpt_image":
        return await _generate_image_openai(req, api_key)

    endpoint, _env_api_key = get_agent_plan_credentials()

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

        # Agent Plan 生图统一优先使用 url 响应（现有下载解析与归档链路可复用）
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

        response = await _http_post(target_url, headers, ark_payload)

        # 精确像素尺寸触发 400 时，自动降级为官方档位词（1K / 1.5K / 2K）重试一次
        if (
            response.status_code == 400
            and not req.layer_decomposition
            and ark_payload.get("size") not in ("1K", "1.5K", "2K")
        ):
            fallback_payload = dict(ark_payload)
            fallback_tier = (req.image_size or "1.5K").strip().upper()
            fallback_payload["size"] = fallback_tier if fallback_tier in ("1K", "1.5K", "2K") else "1.5K"
            response2 = await _http_post(target_url, headers, fallback_payload)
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
            SESSION_USAGE["ark"]["requests"] += 1
            SESSION_USAGE["ark"]["images"] += len(items)
            SESSION_USAGE["ark"]["last_model"] = model_name
            return {
                "status": "success",
                "url": base_url,
                "layers": items,
                "usage": result.get("usage"),
                "final_prompt": final_prompt,
                "protocol": "volcengine_agent_plan",
                "model": model_name,
            }

        image_uri = await _extract_image_from_json(result)
        if image_uri:
            image_uri, archive_info = _finalize_generated_image(
                req, image_uri, final_prompt, model_name, resolved_size
            )
            SESSION_USAGE["ark"]["requests"] += 1
            SESSION_USAGE["ark"]["images"] += 1
            SESSION_USAGE["ark"]["last_model"] = model_name
            return {
                "status": "success",
                "url": image_uri,
                "usage": result.get("usage") if isinstance(result, dict) else None,
                "final_prompt": final_prompt,
                "protocol": "volcengine_agent_plan",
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


@app.post("/api/hd2d/extract")
async def hd2d_extract(req: Hd2dExtractRequest, request: Request):
    res = await extract_hd2d_prompts(
        req,
        http_client=http_client,
        api_key_override=security.resolve_deepseek_key(request.headers),
    )
    _record_deepseek_usage(res)
    if res.get("status") == "error":
        status = HD2D_EXTRACT_ERROR_STATUS.get(str(res.get("error_code") or ""), 502)
        return JSONResponse(status_code=status, content=res)
    return res


@app.post("/api/hd2d/clean-sprite")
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


@app.post("/api/hd2d/save-composite")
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


@app.post("/api/prior/arbitrate")
async def prior_arbitrate_endpoint(req: WardrobeArbitrateRequest, request: Request):
    res = await arbitrate_wardrobe_prior(
        req, http_client=http_client, api_key_override=security.resolve_deepseek_key(request.headers)
    )
    _record_deepseek_usage(res)
    return res


CONTRAST_B_PRESETS_REL = "core/contrast_b.json"
CONTRAST_B_TAB_KEYS: Tuple[str, ...] = ("eat", "travel", "live")


def _contrast_b_presets_path() -> str:
    """运行时按模块级 DATA_ROOT 拼路径，便于离线测试 monkeypatch。"""
    return os.path.join(DATA_ROOT, CONTRAST_B_PRESETS_REL)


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
    raw = load_json(CONTRAST_B_PRESETS_REL)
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


@app.get("/api/contrast-b/presets")
def get_contrast_b_presets():
    raw = load_json(CONTRAST_B_PRESETS_REL)
    if raw is None:
        return {"status": "error", "message": "contrast_b.json 缺失", "tabs": []}

    return {"status": "success", "tabs": _normalize_contrast_b_tabs(raw)}


@app.post("/api/contrast-b/presets")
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


@app.put("/api/contrast-b/presets/{option_id}")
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


@app.delete("/api/contrast-b/presets/{option_id}")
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


@app.post("/api/prior/compile-contrast-b")
async def prior_compile_contrast_b(req: CompileContrastBRequest, request: Request):
    res = await compile_contrast_b_prompt(
        req, http_client=http_client, api_key_override=security.resolve_deepseek_key(request.headers)
    )
    _record_deepseek_usage(res)
    return res


@app.post("/api/prior/deconstruct-item")
async def prior_deconstruct_item_endpoint(req: DeconstructItemRequest, request: Request):
    res = await deconstruct_wardrobe_item(
        req, http_client=http_client, api_key_override=security.resolve_deepseek_key(request.headers)
    )
    _record_deepseek_usage(res)
    return res


@app.post("/api/prior/deconstruct-image")
async def prior_deconstruct_image_endpoint(req: DeconstructImageRequest, request: Request):
    res = await deconstruct_wardrobe_image(
        req, http_client=http_client, api_key_override=security.resolve_deepseek_key(request.headers)
    )
    _record_deepseek_usage(res)
    return res


@app.post("/api/prior/deconstruct-scene")
async def prior_deconstruct_scene_endpoint(req: DeconstructSceneRequest, request: Request):
    res = await deconstruct_scene_asset(
        req, http_client=http_client, api_key_override=security.resolve_deepseek_key(request.headers)
    )
    _record_deepseek_usage(res)
    return res


# ============================================================
# 人脸人设库（Face Profiles）
# ============================================================

FACES_DATA_VERSION = 1
FACE_IMAGE_MAX_BYTES = 15 * 1024 * 1024
FACE_IMAGE_MAX_COUNT = 5
FACE_NAME_MAX_LEN = 32
FACE_NOTE_MAX_LEN = 120
FACE_TAGS_MAX_COUNT = 6
FACE_TAG_MAX_LEN = 16
FACE_IMAGE_FILENAME_RE = re.compile(r"[a-zA-Z0-9_.-]+\.(?:jpg|jpeg|png|webp)", re.IGNORECASE)
FACE_IMAGE_EXT_BY_MIME = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


def _faces_dir() -> str:
    return FACES_DIR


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


@app.get("/api/faces")
def list_faces():
    data = _load_faces_data()
    return {"status": "success", "faces": _sorted_public_faces(data)}


@app.post("/api/faces/images")
def upload_face_image(req: UploadFaceImageRequest):
    raw_url = str(req.image_data_url or "").strip()
    if not raw_url:
        raise HTTPException(status_code=400, detail="人脸图片数据不能为空")
    if not (raw_url.startswith("data:") and ";base64," in raw_url):
        raise HTTPException(status_code=400, detail="人脸图片数据必须是 base64 Data URL")

    mime, clean_b64 = sniff_image_mime(raw_url)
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


@app.get("/api/faces/images/{filename}")
def get_face_image(filename: str):
    full_path = _resolve_face_image_path(filename)
    if not os.path.isfile(full_path):
        raise HTTPException(status_code=404, detail="人脸图片不存在")
    return FileResponse(full_path, headers={"Cache-Control": "public, max-age=86400"})


@app.post("/api/faces")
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


@app.put("/api/faces/{face_id}")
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


@app.delete("/api/faces/{face_id}")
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


if os.path.exists(PUBLIC_DIR) and os.path.isfile(os.path.join(PUBLIC_DIR, "index.html")):
    assets_dir = os.path.join(PUBLIC_DIR, "assets")
    if os.path.exists(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/vite.svg")
    async def serve_vite_svg():
        svg_path = os.path.join(PUBLIC_DIR, "vite.svg")
        if os.path.isfile(svg_path):
            return FileResponse(svg_path, media_type="image/svg+xml")
        from fastapi.responses import Response
        minimal_svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#6366f1"/></svg>'
        return Response(content=minimal_svg, media_type="image/svg+xml")

    @app.get("/")
    async def serve_spa_index():
        return FileResponse(
            os.path.join(PUBLIC_DIR, "index.html"),
            headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
        )


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("AIGC_HOST", DEFAULT_LOCAL_HOST)
    port = int(os.getenv("AIGC_PORT", "8000"))
    uvicorn.run(app, host=host, port=port)

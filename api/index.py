import asyncio
import base64
import json
import os
import re
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional, Tuple

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

try:
    import httpx
except ImportError:
    httpx = None

load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(BASE_DIR)
DATA_ROOT = os.path.join(BASE_DIR, "data")
PUBLIC_DIR = os.path.join(PROJECT_ROOT, "public")

# 4SToken AI Gateway 默认网关根地址（参见 https://www.4stoken.cn/docs）
DEFAULT_4STOKEN_BASE_URL = "https://api.4stoken.cn"

http_client = None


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


app = FastAPI(title="AIGC-M API (4SToken Multi-Protocol Gateway)", version="0.2.2", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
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


def normalize_gateway_root(raw_url: str) -> str:
    """
    将 .env 中的网关地址规范化为根域名（例如 https://api.4stoken.cn 或 https://www.4stoken.cn），
    自动剥离末尾可能误带的 /v1、/api/v3 或 /v1beta，确保四大协议路径拼接绝对准确。
    """
    u = (raw_url or DEFAULT_4STOKEN_BASE_URL).strip().rstrip("/")
    for suffix in ("/api/v3", "/v1beta", "/v1"):
        if u.endswith(suffix):
            u = u[: -len(suffix)].rstrip("/")
    return u or DEFAULT_4STOKEN_BASE_URL


def get_gateway_credentials() -> Tuple[str, Optional[str]]:
    """
    同时兼容 FOURSTOKEN_API_URL / GEMINI_API_URL 与 FOURSTOKEN_API_KEY / GEMINI_API_KEY。
    """
    raw_url = (
        os.getenv("FOURSTOKEN_API_URL")
        or os.getenv("GEMINI_API_URL")
        or DEFAULT_4STOKEN_BASE_URL
    )
    api_key = (
        os.getenv("FOURSTOKEN_API_KEY")
        or os.getenv("GEMINI_API_KEY")
        or os.getenv("OPENAI_API_KEY")
    )
    return normalize_gateway_root(raw_url), (api_key.strip() if api_key else None)


def sniff_image_mime(b64_str: str) -> Tuple[str, str]:
    raw = (b64_str or "").strip()
    mime = "image/png"
    if raw.startswith("data:") and ";base64," in raw:
        mime = raw.split(";", 1)[0][5:]
        raw = raw.split("base64,", 1)[1]
    elif "base64," in raw:
        raw = raw.split("base64,", 1)[1]

    head = raw[:16]
    if head.startswith("iVBOR"):
        mime = "image/png"
    elif head.startswith("/9j/"):
        mime = "image/jpeg"
    elif head.startswith("R0lGOD"):
        mime = "image/gif"
    elif head.startswith("UklGR"):
        mime = "image/webp"
    return mime, raw


def to_data_uri(b64_or_url: str) -> str:
    s = (b64_or_url or "").strip()
    if s.startswith("http://") or s.startswith("https://") or s.startswith("data:"):
        return s
    mime, clean_b64 = sniff_image_mime(s)
    return f"data:{mime};base64,{clean_b64}"


def _shorten(s: str, n: int = 800) -> str:
    s = s or ""
    return s if len(s) <= n else s[:n] + "…"


def classify_upstream_error(status_code: int, raw_text: str) -> Tuple[str, str]:
    """
    返回 (error_code, friendly_message)，供前端画布渲染结构化错误诊断卡片。
    """
    lower_raw = (raw_text or "").lower()

    # 1. 账户余额不足 / 配额耗尽
    if status_code == 402 or any(
        k in lower_raw
        for k in [
            "insufficient_quota",
            "insufficient_balance",
            "quota",
            "balance",
            "余额不足",
            "额度不足",
            "欠费",
            "credit",
            "billing",
        ]
    ):
        return (
            "INSUFFICIENT_BALANCE",
            "账户余额或令牌额度不足：当前 4SToken 令牌可用额度已耗尽，请前往 4SToken 控制台充值或调整令牌限额。",
        )

    # 2. 内容安全审核拦截
    if any(
        k in lower_raw
        for k in [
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
            f"内容触发安全审核拦截（HTTP {status_code}）：当前模型拦截了高张力或敏感描述，建议切换至 Dola Seedream 5.0 Pro (官方NSFW渠道) 重试。",
        )

    # 3. 垫图体积过大或格式错误
    if status_code == 413 or any(
        k in lower_raw for k in ["too large", "entity too large", "image_size", "invalid image"]
    ):
        return (
            "IMAGE_INVALID",
            "参考垫图体积超限或格式异常：请减少单次上传的参考图数量或压缩图片分辨率后重试。",
        )

    # 4. API 密钥鉴权失败
    if status_code in (401, 403):
        return (
            "AUTH_INVALID",
            f"API 密钥鉴权失败（HTTP {status_code}）：FOURSTOKEN_API_KEY 无效、已过期或无权访问当前模型通道。",
        )

    # 5. 并发限流
    if status_code == 429:
        return (
            "RATE_LIMITED",
            "请求过于频繁或触发并发限流（HTTP 429）：当前模型通道请求拥挤，请等待 5–10 秒后重试。",
        )

    # 6. 模型或通道不存在
    if status_code == 404:
        return (
            "MODEL_UNAVAILABLE",
            "模型通道不存在或未开通（HTTP 404）：请核对 4SToken 控制台中的模型 ID 是否正确。",
        )

    # 7. 参数错误
    if status_code == 400:
        return (
            "INVALID_PARAM",
            "请求参数校验未通过（HTTP 400）：当前模型不支持所选分辨率、画幅或垫图参数组合。",
        )

    # 8. 网关超时
    if status_code == 504:
        return (
            "TIMEOUT",
            "上游推理网关响应超时（HTTP 504）：深度推理模型耗时较长，建议稍后重试或切换至 5.0 Flash / Lite 模型。",
        )

    # 9. 上游服务器繁忙
    if 500 <= status_code <= 599:
        return (
            "UPSTREAM_BUSY",
            f"4SToken 上游模型节点繁忙（HTTP {status_code}）：上游算力集群暂时拥堵，请稍后重试。",
        )

    return (
        "UNKNOWN_ERROR",
        f"上游生图请求失败（HTTP {status_code}）：请检查参数或稍后重试。",
    )


def humanize_upstream_error(status_code: int, raw_text: str) -> str:
    _, msg = classify_upstream_error(status_code, raw_text)
    return msg


def classify_exception(e: Exception) -> Tuple[str, str]:
    msg = str(e).lower()
    if "timeout" in msg or "timed out" in msg:
        return (
            "TIMEOUT",
            "生图请求超时：Dola Seedream 5.0 Pro 等深度推理模型单张约需 110–130 秒，请检查网络稳定性或切换至 Flash/Lite 模型。",
        )
    if "connection" in msg or "connect" in msg or "dns" in msg or "unreachable" in msg:
        return (
            "NETWORK_ERROR",
            "网络连接失败：无法连接至 4SToken 网关 (https://api.4stoken.cn)，请检查本机网络连接或代理配置。",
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
- Subject fills 75%–85% of the vertical frame height to showcase facial skin micro-texture, bust-to-waist S-curve, and fabric tension at close-to-medium range."""


def sanitize_midthigh_blueprint(text: str) -> str:
    """
    自动修复并锁定七分身 (Mid-Thigh / American Shot) 蓝图：
    自动清除误加的 FULL-BODY LOCK、鞋履描述与广角镜头降级，并注入 MID-THIGH CROP LOCK。
    """
    lower = text.lower()
    is_midthigh = (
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

    if "MID-THIGH / AMERICAN SHOT CROP LOCK" not in text:
        text = re.sub(
            r"(\*\*Framing:\*\*[^\n]*\n)",
            r"\1" + FRAME_INTEGRITY_MIDTHIGH_BLOCK + "\n",
            text,
            count=1,
        )

    text = re.sub(
        r"- Lens:\s*A lens suitable for wide environmental coverage \(resolve conflicting focal-length cues\)\.",
        "- Lens: 85mm f/1.4 portrait prime lens, shallow depth of field, creamy background bokeh",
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

    wants_rim = any(k in lower_prompt for k in ["rim light", "rim lighting", "rimlight"])
    if wants_rim and extra_neg_parts:
        extra_neg_parts = [p for p in extra_neg_parts if p not in ["rim light", "hard rimlight"]]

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


# ==================== 4SToken 多协议路由与尺寸映射 ====================
def detect_protocol(model_name: str) -> str:
    """
    根据 https://www.4stoken.cn/docs 四大标准协议自动路由：
    1. Volcengine standard: POST /api/v3/images/generations (Seedream 系列)
    2. Vendor-native standard: POST /v1beta/models/{model}:generateContent (Gemini 原生图像系列)
    3. OpenAI-compatible standard: POST /v1/images/generations & /v1/images/edits (GPT-Image / Flux / Grok 等)
    """
    m = (model_name or "").lower().strip()
    if any(k in m for k in ["seedream", "dola-", "doubao-"]):
        return "volcengine_seedream"
    if any(k in m for k in ["gemini", "nano-banana", "imagen"]):
        return "gemini_native"
    return "openai_images"


def resolve_seedream_size(aspect_ratio: str, image_size: str = "2K") -> str:
    """
    将画幅比例映射为 Seedream 5.0 / 4.5 支持的 2K 级精确像素尺寸（总数 ∈ [1280x720, 4096x4096]）。
    """
    ar_map_2k = {
        "3:4": "1728x2304",
        "2:3": "1664x2496",
        "4:5": "1824x2272",
        "9:16": "1440x2560",
        "1:1": "2048x2048",
        "16:9": "2560x1440",
        "21:9": "2720x1168",
        "4:3": "2304x1728",
        "3:2": "2496x1664",
    }
    return ar_map_2k.get(aspect_ratio or "3:4", "1728x2304")


def resolve_openai_size(aspect_ratio: str) -> str:
    """
    将画幅比例映射为 OpenAI Images (/v1/images/generations) 通用尺寸。
    """
    if aspect_ratio in ("3:4", "2:3", "4:5", "9:16"):
        return "1024x1536"
    if aspect_ratio in ("16:9", "21:9", "4:3", "3:2"):
        return "1536x1024"
    return "1024x1024"


async def _http_post(url: str, headers: dict, payload: dict):
    if http_client is not None:
        return await http_client.post(url, json=payload, headers=headers)
    if httpx is not None:
        async with httpx.AsyncClient(timeout=httpx.Timeout(300.0, connect=20.0), follow_redirects=True) as client:
            return await client.post(url, json=payload, headers=headers)
    return await asyncio.to_thread(
        requests.post, url, json=payload, headers=headers, timeout=300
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
            content_type = resp.headers.get("content-type", "image/png").split(";")[0].strip()
            if not content_type.startswith("image/"):
                content_type = "image/png"
            b64 = base64.b64encode(resp.content).decode(" ascii")
            return f"data:{content_type};base64,{b64}"
    except Exception:
        pass
    return img_url


async def _extract_image_from_json(result: Any) -> Optional[str]:
    """
    统一解析 4SToken 四大协议返回的图片数据：
    - Volcengine / OpenAI: data[0].b64_json / data[0].url / data[0].base64
    - Gemini Native: candidates[0].content.parts[].inline_data / inlineData
    - Gateway 扩展: image / images[0].url / output.image_url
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


async def _poll_4stoken_async_task(gateway_root: str, headers: dict, task_id: str) -> Optional[str]:
    """
    4SToken Gateway extension standard (https://www.4stoken.cn/docs):
    - GET /v1/images/tasks/{taskId}
    - GET /v1/abilities/tasks/{taskId}
    当上游返回异步 taskId 时自动轮询直至出图。
    """
    poll_urls = [
        f"{gateway_root}/v1/images/tasks/{task_id}",
        f"{gateway_root}/v1/abilities/tasks/{task_id}",
    ]
    for _ in range(80):
        await asyncio.sleep(3.0)
        for poll_url in poll_urls:
            try:
                resp = await _http_get(poll_url, headers=headers)
                if resp.status_code != 200:
                    continue
                data = resp.json()
                img = await _extract_image_from_json(data)
                if img:
                    return img
                status_str = str(
                    data.get("status")
                    or (data.get("data") or {}).get("status")
                    or ""
                ).lower()
                if status_str in ("failed", "error", "cancelled", "canceled"):
                    return None
            except Exception:
                continue
    return None


# ==================== GET 接口 ====================
@app.get("/api/init")
def get_global_config():
    return load_json("global.json")


@app.get("/api/styles")
def get_style_list():
    styles = []
    styles_dir = os.path.join(DATA_ROOT, "styles")
    if os.path.exists(styles_dir):
        for filename in sorted(os.listdir(styles_dir)):
            if filename.endswith(".json"):
                data = load_json(os.path.join("styles", filename))
                if data:
                    styles.append(
                        {
                            "id": data.get("id"),
                            "name": data.get("name"),
                            "description": data.get("description", ""),
                        }
                    )
    return styles


@app.get("/api/styles/{style_id}")
def get_style_detail(style_id: str):
    manifest = None
    styles_dir = os.path.join(DATA_ROOT, "styles")
    if os.path.exists(styles_dir):
        for filename in os.listdir(styles_dir):
            data = load_json(os.path.join("styles", filename))
            if data and data.get("id") == style_id:
                manifest = data
                break
    if not manifest:
        raise HTTPException(status_code=404, detail="Style not found")

    assembled_slots = {}
    slots_config = manifest.get("slots", {})
    for slot_key, config in slots_config.items():
        source_file = config.get("source")
        slot_data = {
            "label": config.get("label", slot_key),
            "disabled": False,
            "options": [],
        }
        if source_file is None:
            slot_data["disabled"] = True
        else:
            assets_path = os.path.join("assets", source_file)
            content = load_json(assets_path)
            slot_data["options"] = content if content else []
        assembled_slots[slot_key] = slot_data
    return {"manifest": manifest, "slots_data": assembled_slots}


@app.get("/api/gateway/models")
async def list_4stoken_remote_models():
    gateway_root, api_key = get_gateway_credentials()
    if not api_key:
        return {"status": "error", "error_code": "AUTH_INVALID", "message": "未配置 API Key"}
    headers = {"Authorization": f"Bearer {api_key}"}
    try:
        resp = await _http_get(f"{gateway_root}/v1/models", headers=headers)
        return resp.json()
    except Exception as e:
        return {"status": "error", "message": humanize_exception(e), "detail": _shorten(str(e))}


@app.get("/api/gateway/balance")
async def get_4stoken_account_balance():
    gateway_root, api_key = get_gateway_credentials()
    if not api_key:
        return {"status": "error", "error_code": "AUTH_INVALID", "message": "未配置 API Key"}
    headers = {"Authorization": f"Bearer {api_key}"}
    try:
        resp = await _http_get(f"{gateway_root}/api/user/self", headers=headers)
        if resp.status_code == 200:
            return resp.json()
        # 若子令牌不支持 /api/user/self，自动回退通过 /v1/models 探活验证连通性
        ping = await _http_get(f"{gateway_root}/v1/models", headers=headers)
        if ping.status_code == 200:
            return {"status": "connected", "message": "4SToken 网关已连通"}
        return {"status": "error", "http_status": resp.status_code, "detail": _shorten(resp.text)}
    except Exception as e:
        return {"status": "error", "message": humanize_exception(e), "detail": _shorten(str(e))}


# ==================== POST 接口 ====================
class GenerateRequest(BaseModel):
    prompt: str
    model: str = "dola-seedream-5-0-pro-260628"
    images: List[str] = []
    aspect_ratio: str = "3:4"
    image_size: str = "2K"
    style_config: Optional[dict] = None
    disable_backend_physics: bool = False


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
async def generate_image(req: GenerateRequest):
    gateway_root, api_key = get_gateway_credentials()
    if not api_key:
        return {
            "status": "error",
            "error_code": "AUTH_INVALID",
            "message": "后端未配置 API Key：请在根目录 .env 中设置 FOURSTOKEN_API_KEY（或 GEMINI_API_KEY）。",
            "detail": "Missing API Key in environment",
        }

    model_name = os.getenv("FOURSTOKEN_MODEL") or os.getenv("GEMINI_MODEL") or req.model
    protocol = detect_protocol(model_name)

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

    try:
        # =========================================================================
        # 分支 1: Volcengine Standard (4SToken 火山方舟 Seedream 标准协议)
        # 文档路径: POST /api/v3/images/generations (自动兼容回退 /v1/images/generations)
        # =========================================================================
        if protocol == "volcengine_seedream":
            volc_url = f"{gateway_root}/api/v3/images/generations"
            openai_fallback_url = f"{gateway_root}/v1/images/generations"

            pixel_size = resolve_seedream_size(req.aspect_ratio, req.image_size or "2K")
            seedream_payload: Dict[str, Any] = {
                "model": model_name,
                "prompt": final_prompt,
                "size": pixel_size,
                "response_format": "b64_json",
                "watermark": False,
            }

            # 若前端上传了参考垫图（最多支持 10 张多图融合），组装为 Data URI 数组传入 image 字段
            # 注意：5.0-pro 与 5.0-flash 严禁传 sequential_image_generation 或 stream 字段
            if req.images:
                seedream_payload["image"] = [to_data_uri(img) for img in req.images[:10]]
                m_lower = model_name.lower()
                if ("5-0-pro" not in m_lower) and ("5-0-flash" not in m_lower) and ("5.0-pro" not in m_lower):
                    seedream_payload["sequential_image_generation"] = "disabled"

            response = await _http_post(volc_url, headers, seedream_payload)

            # 若 /api/v3/images/generations 返回 404/405，自动切至 OpenAI 兼容端点 /v1/images/generations
            if response.status_code in (404, 405):
                response = await _http_post(openai_fallback_url, headers, seedream_payload)

            # 若精确像素尺寸触发 400（部分子版本仅接受档位词 "2K"），自动回退为 preset "2K" 重试
            if response.status_code == 400 and classify_upstream_error(400, response.text)[0] != "SAFETY_BLOCKED":
                fallback_payload = dict(seedream_payload)
                fallback_payload["size"] = "2K"
                response2 = await _http_post(volc_url, headers, fallback_payload)
                if response2.status_code in (404, 405):
                    response2 = await _http_post(openai_fallback_url, headers, fallback_payload)
                if response2.status_code == 200:
                    response = response2

        # =========================================================================
        # 分支 2: OpenAI-Compatible Standard (4SToken OpenAI 图像生成与编辑标准协议)
        # 文档路径: POST /v1/images/generations & POST /v1/images/edits
        # =========================================================================
        elif protocol == "openai_images":
            target_url = f"{gateway_root}/v1/images/generations"
            openai_payload: Dict[str, Any] = {
                "model": model_name,
                "prompt": final_prompt,
                "n": 1,
                "size": resolve_openai_size(req.aspect_ratio),
                "response_format": "b64_json",
            }
            if req.images:
                openai_payload["image"] = [to_data_uri(img) for img in req.images[:10]]

            response = await _http_post(target_url, headers, openai_payload)
            if response.status_code != 200:
                # 兼容不支持 response_format: b64_json 的上游渠道
                fallback_payload = {
                    "model": model_name,
                    "prompt": final_prompt,
                    "n": 1,
                    "size": "1024x1024",
                }
                if req.images:
                    fallback_payload["image"] = [to_data_uri(img) for img in req.images[:10]]
                response2 = await _http_post(target_url, headers, fallback_payload)
                if response2.status_code == 200:
                    response = response2

        # =========================================================================
        # 分支 3: Vendor-Native Standard (4SToken Gemini 原生图像协议)
        # 文档路径: POST /v1beta/models/{model}:{action}
        # =========================================================================
        else:
            target_url = f"{gateway_root}/v1beta/models/{model_name}:generateContent"
            parts: List[Dict[str, Any]] = [{"text": final_prompt}]
            for img in req.images or []:
                mime, clean_b64 = sniff_image_mime(img)
                parts.append({"inline_data": {"mime_type": mime, "data": clean_b64}})

            gemini_payload = {
                "contents": [{"parts": parts}],
                "generationConfig": {
                    "responseModalities": ["TEXT", "IMAGE"],
                    "imageConfig": {
                        "aspectRatio": req.aspect_ratio,
                        "imageSize": req.image_size or "2K",
                    },
                    "temperature": 0.9,
                },
            }
            response = await _http_post(target_url, headers, gemini_payload)
            if response.status_code != 200:
                body_text = response.text or ""
                if ("do_request_failed" in body_text) or (
                    response.status_code in (400, 500, 502, 503, 504)
                ):
                    fallback_payload = {
                        "contents": [{"parts": parts}],
                        "generationConfig": {
                            "imageConfig": {"aspectRatio": req.aspect_ratio},
                            "temperature": 0.9,
                        },
                    }
                    response2 = await _http_post(target_url, headers, fallback_payload)
                    if response2.status_code == 200:
                        response = response2

        # =========================================================================
        # 统一响应解析与异步任务轮询 (Gateway Extension Standard)
        # =========================================================================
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
        image_uri = await _extract_image_from_json(result)

        # 若返回的是 4SToken 网关异步任务 ID (taskId / task_id)，自动轮询 /v1/images/tasks/{taskId}
        if not image_uri and isinstance(result, dict):
            task_id = (
                result.get("taskId")
                or result.get("task_id")
                or (result.get("data") if isinstance(result.get("data"), dict) else {}).get("taskId")
                or (result.get("data") if isinstance(result.get("data"), dict) else {}).get("task_id")
            )
            if task_id:
                image_uri = await _poll_4stoken_async_task(gateway_root, headers, str(task_id))

        if image_uri:
            return {
                "status": "success",
                "url": image_uri,
                "final_prompt": final_prompt,
                "protocol": protocol,
                "model": model_name,
            }

        return {
            "status": "error",
            "error_code": "SAFETY_BLOCKED",
            "message": "上游未返回图片数据（通常因生成画面触发了输出端安全过滤或仅返回了文本说明）。",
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


if os.path.exists(PUBLIC_DIR) and os.path.isfile(os.path.join(PUBLIC_DIR, "index.html")):
    assets_dir = os.path.join(PUBLIC_DIR, "assets")
    if os.path.exists(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/")
    async def serve_spa_index():
        return FileResponse(os.path.join(PUBLIC_DIR, "index.html"))


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
# -*- coding: utf-8 -*-
"""Phase 3D 多模 BYOK 网关：4 款预置生图 provider 白名单与请求构建。

安全边界：
- 上游端点与模型全部后端内置 / `.env` 覆写，客户端只能传 `provider_id`，绝不接受任意 URL；
- UI 传入的 Header Key 仅在内存中参与本次请求构建，本模块不写盘、不记录日志。
"""

from __future__ import annotations

import base64
import os
import re
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple


@dataclass(frozen=True)
class ProviderSpec:
    id: str
    label: str
    env_keys: Tuple[str, ...]
    default_model: str
    model_env: str
    default_endpoint: str
    endpoint_env: str
    supports_reference_images: bool
    max_reference_images: int
    supports_layer_decomposition: bool
    supports_transparent_background: bool
    size_labels: Tuple[str, ...]
    protocol: str


PROVIDER_SPECS: Dict[str, ProviderSpec] = {
    "seedream_5_5": ProviderSpec(
        id="seedream_5_5",
        label="Doubao Seedream 5.5",
        env_keys=("ARK_API_KEY",),
        default_model="doubao-seedream-5-5-261028",
        model_env="ARK_MODEL",
        default_endpoint="https://ark.cn-beijing.volces.com/api/v3/images/generations",
        endpoint_env="ARK_BASE_URL",
        supports_reference_images=True,
        max_reference_images=10,
        supports_layer_decomposition=True,
        supports_transparent_background=True,
        size_labels=("1K", "1.5K", "2K"),
        protocol="volcengine_ark",
    ),
    "minimax_h3": ProviderSpec(
        id="minimax_h3",
        label="MiniMax H3-Image",
        env_keys=("MINIMAX_API_KEY", "MINIMAX_API_KEY_CN"),
        default_model="MiniMax-H3-Image",
        model_env="MINIMAX_MODEL",
        default_endpoint="https://api.minimax.cn",
        endpoint_env="MINIMAX_BASE_URL",
        supports_reference_images=True,
        max_reference_images=16,
        supports_layer_decomposition=False,
        supports_transparent_background=False,
        size_labels=("1K", "1.5K", "2K"),
        protocol="minimax_h3",
    ),
    "nanobanana_3": ProviderSpec(
        id="nanobanana_3",
        label="Nano Banana 3 (Gemini Image)",
        env_keys=("GEMINI_API_KEY", "GOOGLE_API_KEY", "NANOBANANA_API_KEY"),
        default_model="gemini-2.5-flash-image-preview",
        model_env="NANOBANANA_MODEL",
        default_endpoint="https://generativelanguage.googleapis.com/v1beta",
        endpoint_env="NANOBANANA_BASE_URL",
        supports_reference_images=True,
        max_reference_images=3,
        supports_layer_decomposition=False,
        supports_transparent_background=False,
        size_labels=("1K", "1.5K", "2K"),
        protocol="gemini_image",
    ),
    "gpt_image": ProviderSpec(
        id="gpt_image",
        label="OpenAI GPT-Image-1",
        env_keys=("OPENAI_API_KEY",),
        default_model="gpt-image-1",
        model_env="GPT_IMAGE_MODEL",
        default_endpoint="https://api.openai.com/v1",
        endpoint_env="OPENAI_BASE_URL",
        supports_reference_images=True,
        max_reference_images=4,
        supports_layer_decomposition=False,
        supports_transparent_background=True,
        size_labels=("1024x1024", "1536x1024", "1024x1536"),
        protocol="openai_image",
    ),
}

PROVIDER_ORDER: Tuple[str, ...] = ("seedream_5_5", "minimax_h3", "nanobanana_3", "gpt_image")
DEFAULT_PROVIDER_ID = "seedream_5_5"


def list_provider_ids() -> Tuple[str, ...]:
    return PROVIDER_ORDER


_BEARER_PREFIX = re.compile(r"^bearer\s+", re.IGNORECASE)


def clean_api_key(value: Optional[str]) -> str:
    """清洗用户粘贴的 Key：去空白 / 成对引号 / 误带的 `Bearer ` 前缀（防重复 Bearer）。

    只返回内存字符串，不记录任何日志；空或纯空白返回 ""。
    """
    raw = str(value or "").strip()
    for _ in range(2):
        if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in ("'", '"'):
            raw = raw[1:-1].strip()
        raw = _BEARER_PREFIX.sub("", raw).strip()
        if raw.lower() == "bearer":
            raw = ""
    return raw


def get_provider(provider_id: Optional[str]) -> Optional[ProviderSpec]:
    return PROVIDER_SPECS.get((provider_id or "").strip())


def resolve_provider_id(header_provider: Optional[str], model: Optional[str] = None) -> Optional[str]:
    """Header X-Image-Provider 优先；缺省按模型名兼容旧 MiniMax 分流，最后回落 Seedream。

    返回 None 表示客户端显式传入了白名单之外的 provider_id（应拒绝，防 SSRF）。
    """
    requested = (header_provider or "").strip()
    if requested:
        return requested if requested in PROVIDER_SPECS else None
    if (model or "").strip().lower().startswith("minimax"):
        return "minimax_h3"
    return DEFAULT_PROVIDER_ID


def resolve_image_key(provider_id: str, header_key: Optional[str]) -> Tuple[Optional[str], str]:
    """Header X-Image-Api-Key 优先，其次 .env 对应变量；返回 (key, source)。

    Header 会先做 Key 清洗，空/纯空白严格回退 .env。
    """
    cleaned = clean_api_key(header_key)
    if cleaned:
        return cleaned, "header"
    spec = get_provider(provider_id)
    if spec is None:
        return None, "none"
    for env_name in spec.env_keys:
        value = clean_api_key(os.getenv(env_name))
        if value:
            return value, "env"
    return None, "none"


def provider_env_configured(provider_id: str) -> bool:
    _, source = resolve_image_key(provider_id, None)
    return source == "env"


def sanitize_provider_input(value: Optional[str], max_len: int = 48) -> str:
    """清洗客户端传入的 provider_id 用于错误消息拼接（去控制字符 + 截断，防注入/超长回显）。"""
    raw = "".join(ch for ch in str(value or "") if ch.isprintable())
    return raw[:max_len]


def provider_capabilities(spec: ProviderSpec) -> Dict[str, Any]:
    return {
        "reference_images": spec.supports_reference_images,
        "max_reference_images": spec.max_reference_images,
        "layer_decomposition": spec.supports_layer_decomposition,
        "transparent_background": spec.supports_transparent_background,
        "sizes": list(spec.size_labels),
        "protocol": spec.protocol,
    }


def build_providers_overview(active_provider: Optional[str] = None) -> List[Dict[str, Any]]:
    active = active_provider or DEFAULT_PROVIDER_ID
    out: List[Dict[str, Any]] = []
    for pid in PROVIDER_ORDER:
        spec = PROVIDER_SPECS[pid]
        out.append(
            {
                "id": spec.id,
                "label": spec.label,
                "env_configured": provider_env_configured(pid),
                "capabilities": provider_capabilities(spec),
                "active": pid == active,
            }
        )
    return out


# ------------------------------------------------------------------ 纯请求构建


def split_data_uri(value: str) -> Tuple[str, str]:
    raw = (value or "").strip()
    mime = "image/png"
    if raw.startswith("data:") and ";base64," in raw:
        mime = raw.split(";", 1)[0][5:].strip().lower() or "image/png"
        raw = raw.split("base64,", 1)[1].strip()
    elif "base64," in raw:
        raw = raw.split("base64,", 1)[1].strip()
    return mime, raw


def _openai_size(aspect_ratio: str) -> str:
    ar = (aspect_ratio or "3:4").strip()
    if ar in {"3:4", "4:5", "9:16", "2:3"}:
        return "1024x1536"
    if ar in {"4:3", "16:9", "3:2", "21:9"}:
        return "1536x1024"
    return "1024x1024"


def _openai_base() -> str:
    spec = PROVIDER_SPECS["gpt_image"]
    base = (os.getenv(spec.endpoint_env) or spec.default_endpoint).strip().rstrip("/")
    for suffix in ("/images/generations", "/images/edits", "/v1"):
        if base.endswith(suffix):
            base = base[: -len(suffix)].rstrip("/")
    if not base:
        base = spec.default_endpoint
    if not base.endswith("/v1"):
        base = base + "/v1"
    return base


def build_openai_image_request(
    prompt: str, req: Any, api_key: str
) -> Dict[str, Any]:
    """构建 gpt-image-1 文生图 / 参考图编辑请求（编辑走 multipart，仅在内存中解码）。"""
    spec = PROVIDER_SPECS["gpt_image"]
    model = (os.getenv(spec.model_env) or spec.default_model).strip()
    base = _openai_base()
    size = _openai_size(getattr(req, "aspect_ratio", "3:4"))
    headers = {"Authorization": f"Bearer {api_key}"}
    images = list(getattr(req, "images", None) or [])
    if images:
        data: Dict[str, Any] = {
            "model": model,
            "prompt": prompt,
            "n": "1",
            "size": size,
        }
        files: List[Tuple[str, Tuple[str, bytes, str]]] = []
        for idx, image in enumerate(images[: spec.max_reference_images]):
            mime, b64 = split_data_uri(image)
            try:
                payload = base64.b64decode(b64)
            except Exception as exc:  # pragma: no cover - 非法 base64 由上层统一报错
                raise ValueError("参考图 Base64 解码失败") from exc
            ext = mime.rsplit("/", 1)[-1] or "png"
            files.append(("image[]", (f"reference_{idx}.{ext}", payload, mime)))
        return {
            "kind": "multipart",
            "url": f"{base}/images/edits",
            "headers": headers,
            "data": data,
            "files": files,
        }
    payload = {
        "model": model,
        "prompt": prompt,
        "n": 1,
        "size": size,
    }
    return {
        "kind": "json",
        "url": f"{base}/images/generations",
        "headers": headers,
        "payload": payload,
    }


def ark_images_endpoint() -> str:
    """原生火山方舟生图端点：读取 `ARK_BASE_URL`，去空白/末尾斜杠后补齐 `/images/generations`。

    - 已带 `/images/generations` 时不重复拼接；
    - 空值回落内置原生默认端点 `https://ark.cn-beijing.volces.com/api/v3/images/generations`；
    - 仅接受后端默认或 `.env`，绝不接受客户端传入 URL。
    """
    spec = PROVIDER_SPECS["seedream_5_5"]
    base = (os.getenv(spec.endpoint_env) or "").strip().rstrip("/")
    if not base:
        return spec.default_endpoint
    if base.endswith("/images/generations"):
        return base
    return f"{base}/images/generations"


def _gemini_base() -> str:
    spec = PROVIDER_SPECS["nanobanana_3"]
    base = (os.getenv(spec.endpoint_env) or spec.default_endpoint).strip().rstrip("/")
    for suffix in (":generateContent", "/models"):
        if base.endswith(suffix):
            base = base[: -len(suffix)].rstrip("/")
    return base or spec.default_endpoint


def build_gemini_image_request(prompt: str, req: Any, api_key: str) -> Dict[str, Any]:
    """构建 Google Gemini / Nano Banana 生图请求（Key 走 Header，不进 URL）。"""
    spec = PROVIDER_SPECS["nanobanana_3"]
    model = (os.getenv(spec.model_env) or spec.default_model).strip()
    base = _gemini_base()
    parts: List[Dict[str, Any]] = [{"text": prompt}]
    for image in list(getattr(req, "images", None) or [])[: spec.max_reference_images]:
        mime, b64 = split_data_uri(image)
        parts.append({"inline_data": {"mime_type": mime, "data": b64}})
    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"responseModalities": ["IMAGE"]},
    }
    return {
        "kind": "json",
        "url": f"{base}/models/{model}:generateContent",
        "headers": {"Content-Type": "application/json", "x-goog-api-key": api_key},
        "payload": payload,
    }


# ------------------------------------------------------------------ 连通性探针


def build_probe_request(provider_id: str) -> Optional[Tuple[str, Dict[str, str]]]:
    """低/零计费鉴权探针端点（全部后端内置或 .env 覆写，绝不接受客户端 URL）。

    seedream_5_5 走原生火山方舟图片 API（`/api/v3/images/generations`），官方无
    零计费鉴权探针，故返回 None 交由上层兜底（仅校验 Key 已配置），与基线语义一致。
    """
    if provider_id == "seedream_5_5":
        return None
    if provider_id == "minimax_h3":
        spec = PROVIDER_SPECS["minimax_h3"]
        base = (os.getenv(spec.endpoint_env) or spec.default_endpoint).strip().rstrip("/")
        return f"{base}/v1/models", {}
    if provider_id == "nanobanana_3":
        return f"{_gemini_base()}/models", {}
    if provider_id == "gpt_image":
        return f"{_openai_base()}/models", {}
    return None


def probe_headers(provider_id: str, api_key: str) -> Dict[str, str]:
    if provider_id == "nanobanana_3":
        return {"x-goog-api-key": api_key, "Accept": "application/json"}
    return {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}

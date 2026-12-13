# -*- coding: utf-8 -*-
"""DeepSeek HTTP 调用统一收口层。

集中维护 DeepSeek Chat Completions 的：
- 凭据解析（`_get_deepseek_credentials`）与 URL 归一化（`_normalize_deepseek_url`）；
- 模型响应 JSON 提取（`_extract_json_object`）与图片 data URL 校验（`_validate_image_data_url`）；
- 异步 HTTP 发送（`post_deepseek_chat`）：兼容宿主注入的 `http_client`（测试 mock 走此路径）、
  临时 `httpx.AsyncClient` 与 `requests` 同步回退，连接 / 读取超时按调用方显式传入。

`request_body` 与 `headers` 原样透传：调用方自行放入 `thinking` 参数、并把
`api_key_override` 解析进 `Authorization` 头后传入，本层不做任何改写或裁剪。
"""

from __future__ import annotations

import asyncio
import json
import os
import re
from typing import Any, Dict, Optional, Tuple

import requests

try:
    import httpx
except ImportError:  # pragma: no cover - 运行环境已安装 httpx
    httpx = None

DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com"
DEFAULT_DEEPSEEK_MODEL = "deepseek-chat"
DEFAULT_DEEPSEEK_VISION_MODEL = "deepseek-flash"


def _normalize_deepseek_url(raw_url: str) -> str:
    u = (raw_url or DEFAULT_DEEPSEEK_BASE_URL).strip().rstrip("/")
    for suffix in ("/v1/chat/completions", "/chat/completions", "/v1"):
        if u.endswith(suffix):
            u = u[: -len(suffix)].rstrip("/")
    return f"{u or DEFAULT_DEEPSEEK_BASE_URL}/chat/completions"


def _get_deepseek_credentials() -> Tuple[str, Optional[str], str]:
    base_url = os.getenv("DEEPSEEK_BASE_URL") or DEFAULT_DEEPSEEK_BASE_URL
    api_key = os.getenv("DEEPSEEK_API_KEY")
    model = (os.getenv("DEEPSEEK_MODEL") or DEFAULT_DEEPSEEK_MODEL).strip()
    return (
        _normalize_deepseek_url(base_url),
        api_key.strip() if api_key else None,
        model,
    )


def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    text = (raw_text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass
    match = re.search(r"\{[\s\S]*\}", text)
    if match:
        parsed = json.loads(match.group(0))
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("DeepSeek response did not contain a valid JSON object")


def _validate_image_data_url(data_url: str) -> Optional[str]:
    cleaned = re.sub(r"\s+", "", (data_url or "").strip())
    if len(cleaned) > 15_000_000:
        return None
    if not re.match(
        r"^data:image/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$",
        cleaned,
        flags=re.IGNORECASE,
    ):
        return None
    return cleaned


async def post_deepseek_chat(
    target_url: str,
    request_body: Dict[str, Any],
    headers: Dict[str, str],
    *,
    http_client: Any = None,
    timeout: float,
    connect_timeout: float = 15.0,
):
    """向 DeepSeek Chat Completions 发送一次异步请求并返回响应对象。

    - 注入 `http_client`（宿主共享连接池 / 测试 mock）时优先复用，透传 `timeout`；
    - 否则在临时 `httpx.AsyncClient` 内发送，读取超时 `timeout`、连接超时 `connect_timeout`；
    - 无 httpx 时回退到线程内 `requests.post`。

    `request_body`（含 `thinking` 等厂商参数）与 `headers`（含已解析的
    `api_key_override`）均原样透传，本层不做篡改，只负责传输与超时控制。
    """
    if http_client is not None:
        return await http_client.post(
            target_url, json=request_body, headers=headers, timeout=timeout
        )
    if httpx is not None:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(timeout, connect=connect_timeout)
        ) as client:
            return await client.post(target_url, json=request_body, headers=headers)
    return await asyncio.to_thread(
        requests.post,
        target_url,
        json=request_body,
        headers=headers,
        timeout=timeout,
    )

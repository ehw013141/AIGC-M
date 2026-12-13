# -*- coding: utf-8 -*-
"""Phase 3D 安全底座：管理员口令锁、内存滑动窗口限流、生图并发护栏。

设计约束：
- 纯 Python 进程内实现，零 Redis / 零外部依赖，测试可显式重置；
- 口令比对使用 hmac.compare_digest，常量时间；
- 本模块只做判定，不记录、不回显任何 Key / 口令明文。
"""

from __future__ import annotations

import asyncio
import hmac
import math
import os
import re
import threading
import time
import weakref
from typing import Any, Dict, List, Mapping, Optional, Tuple

ADMIN_TOKEN_ENV = "AIGC_M_ADMIN_TOKEN"
MAX_OUTPUT_FILES_ENV = "AIGC_M_MAX_OUTPUT_FILES"

# 写盘 / 删改端点前缀（GET 浏览永远免密）
PROTECTED_WRITE_PREFIXES: Tuple[str, ...] = (
    "/api/packs",
    "/api/vault",
    "/api/faces",
    "/api/contrast-b",
    # 观察者片场：世界观注册表写盘端点（GET 浏览免密）
    "/api/observer",
    # HD-2D 成片写盘端点：仅口令锁，无 BYOK 旁路
    "/api/hd2d/save-composite",
)
WRITE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
# 管理员口令自检接口本身不再套口令锁（否则无法解锁）
ADMIN_VERIFY_PATH = "/api/admin/verify"

# 限流参数：bucket -> (每分钟次数上限, 窗口秒数)
RATE_LIMITS: Dict[str, Tuple[int, float]] = {
    "gateway_test": (10, 60.0),
    "admin_verify": (10, 60.0),
    "generate": (15, 60.0),
    "prior": (15, 60.0),
}

IMAGE_CONCURRENCY_LIMIT = 4

_rate_lock = threading.Lock()
_rate_events: Dict[str, List[float]] = {}
_clock = time.monotonic


# ------------------------------------------------------------------ 管理员口令锁


def get_admin_token() -> str:
    return (os.getenv(ADMIN_TOKEN_ENV) or "").strip()


def admin_lock_enabled() -> bool:
    return bool(get_admin_token())


def verify_admin_token(provided: Optional[str]) -> bool:
    """未设置口令 -> 全部放行；设置后常量时间比对 X-Admin-Token。"""
    expected = get_admin_token()
    if not expected:
        return True
    if not provided:
        return False
    # 统一编码为 bytes 再比对，避免非 ASCII 口令触发 compare_digest TypeError -> 500
    return hmac.compare_digest(str(provided).encode("utf-8"), expected.encode("utf-8"))


def is_protected_write(method: str, path: str) -> bool:
    if method.upper() not in WRITE_METHODS:
        return False
    if path == ADMIN_VERIFY_PATH:
        return False
    return any(path == prefix or path.startswith(prefix + "/") for prefix in PROTECTED_WRITE_PREFIXES)


# ------------------------------------------------------------------ 限流


def set_clock(clock) -> None:
    """测试注入时钟（默认 time.monotonic）。"""
    global _clock
    _clock = clock


def reset_rate_limits() -> None:
    with _rate_lock:
        _rate_events.clear()


def rate_bucket(method: str, path: str) -> Optional[str]:
    """返回命中的限流桶名；未命中返回 None。"""
    if method.upper() != "POST":
        return None
    if path == "/api/gateway/test":
        return "gateway_test"
    if path == ADMIN_VERIFY_PATH:
        return "admin_verify"
    if path == "/api/generate":
        return "generate"
    if path.startswith("/api/prior/"):
        return "prior"
    # HD-2D 视觉提取 / 精灵清洗复用 prior 配额（外部模型调用与重算开销同级）
    if path in ("/api/hd2d/extract", "/api/hd2d/clean-sprite"):
        return "prior"
    return None


def check_rate_limit(bucket: str, identity: str, limit: Optional[int] = None) -> Tuple[bool, int]:
    """滑动窗口限流；返回 (是否放行, 命中时的 Retry-After 秒数)。"""
    max_hits, window = RATE_LIMITS[bucket]
    if limit is not None:
        max_hits = limit
    key = f"{bucket}:{identity or 'anonymous'}"
    now = _clock()
    with _rate_lock:
        events = _rate_events.setdefault(key, [])
        cutoff = now - window
        if events:
            events[:] = [t for t in events if t > cutoff]
        if len(events) >= max_hits:
            oldest = events[0]
            retry = max(1, int(math.ceil(window - (now - oldest))))
            return False, retry
        events.append(now)
    return True, 0


def client_identity(request: Any) -> str:
    client = getattr(request, "client", None)
    host = getattr(client, "host", None) if client is not None else None
    return str(host or "anonymous")


# ------------------------------------------------------------------ 生图并发护栏

_image_semaphores: "weakref.WeakKeyDictionary[Any, asyncio.Semaphore]" = weakref.WeakKeyDictionary()


def get_image_semaphore() -> asyncio.Semaphore:
    """按运行中的事件循环惰性创建 Semaphore(4)，避免跨事件循环绑定报错。"""
    loop = asyncio.get_running_loop()
    sem = _image_semaphores.get(loop)
    if sem is None:
        sem = asyncio.Semaphore(IMAGE_CONCURRENCY_LIMIT)
        _image_semaphores[loop] = sem
    return sem


def reset_image_semaphores() -> None:
    _image_semaphores.clear()


# ------------------------------------------------------------------ DeepSeek Key 解析

_BEARER_PREFIX = re.compile(r"^bearer\s+", re.IGNORECASE)


def _clean_api_key(value: Optional[str]) -> str:
    """清洗用户粘贴的 Key：去空白 / 成对引号 / 误带的 `Bearer ` 前缀（防重复 Bearer）。"""
    raw = str(value or "").strip()
    for _ in range(2):
        if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in ("'", '"'):
            raw = raw[1:-1].strip()
        raw = _BEARER_PREFIX.sub("", raw).strip()
        if raw.lower() == "bearer":
            raw = ""
    return raw


def resolve_deepseek_key(headers: Optional[Mapping[str, str]]) -> Optional[str]:
    """Header X-Deepseek-Api-Key 优先，回退 .env DEEPSEEK_API_KEY；只返回内存值。

    Header 先做 Key 清洗（去空白 / 成对引号 / 误带的 `Bearer ` 前缀），
    空或纯空白严格回退 .env。
    """
    if headers is not None:
        header_key = headers.get("x-deepseek-api-key") or headers.get("X-Deepseek-Api-Key")
        cleaned = _clean_api_key(header_key)
        if cleaned:
            return cleaned
    env_key = _clean_api_key(os.getenv("DEEPSEEK_API_KEY"))
    return env_key or None


def deepseek_key_source(headers: Optional[Mapping[str, str]]) -> str:
    if headers is not None:
        header_key = headers.get("x-deepseek-api-key") or headers.get("X-Deepseek-Api-Key")
        if _clean_api_key(header_key):
            return "header"
    return "env" if _clean_api_key(os.getenv("DEEPSEEK_API_KEY")) else "none"


# ------------------------------------------------------------------ 归档滚动上限


def get_max_output_files() -> int:
    raw = (os.getenv(MAX_OUTPUT_FILES_ENV) or "0").strip()
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return 0
    return max(0, value)

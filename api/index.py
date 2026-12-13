import json
import logging
import os
import sys
import threading
from contextlib import asynccontextmanager
from typing import Any, Dict, Literal, Optional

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
    )

try:
    from . import (
        contrast_b_api,
        faces_api,
        gallery_api,
        gateway_providers,
        hd2d_api,
        image_generation,
        observer_api,
        packs_api,
        security,
        storage,
    )
    from .faces_api import _load_faces_data, _sorted_public_faces
    from .gallery_api import (
        _enforce_archive_limit,
        _gallery_image_path,
    )
except ImportError:
    import contrast_b_api
    import faces_api
    import gallery_api
    import gateway_providers
    import hd2d_api
    import image_generation
    import observer_api
    import packs_api
    import security
    import storage
    from faces_api import _load_faces_data, _sorted_public_faces  # type: ignore
    from gallery_api import _enforce_archive_limit, _gallery_image_path  # type: ignore

# 批次 C 兼容再导出：被 tests / 外部按 `api.index.<name>` 直接调用或 monkeypatch 的符号，
# 一律保留在 index 命名空间；image_generation 内部经 `_host()` 调用时回读这里的最新对象。
try:
    from .image_generation import (
        AGENT_PLAN_IMAGES_ENDPOINT,
        MINIMAX_DEFAULT_MODEL,
        _generate_image_gemini,
        _generate_image_minimax,
        _generate_image_openai,
        _http_get,
        _http_get_timeout,
        _http_post,
        _http_post_multipart,
        _provider_friendly_error,
        _shorten,
        archive_and_embed_metadata,
        get_agent_plan_credentials,
        get_minimax_credentials,
        normalize_ark_model,
        sniff_image_mime,
    )
except ImportError:
    from image_generation import (  # type: ignore
        AGENT_PLAN_IMAGES_ENDPOINT,
        MINIMAX_DEFAULT_MODEL,
        _generate_image_gemini,
        _generate_image_minimax,
        _generate_image_openai,
        _http_get,
        _http_get_timeout,
        _http_post,
        _http_post_multipart,
        _provider_friendly_error,
        _shorten,
        archive_and_embed_metadata,
        get_agent_plan_credentials,
        get_minimax_credentials,
        normalize_ark_model,
        sniff_image_mime,
    )

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(BASE_DIR)
DATA_ROOT = os.path.join(BASE_DIR, "data")
PUBLIC_DIR = os.path.join(PROJECT_ROOT, "public")
OUTPUT_DIR = os.path.join(PROJECT_ROOT, "output")
# 人脸人设库根目录（原图 images/ + 元数据 faces.json）；仅在函数内按模块级变量解析，便于测试 monkeypatch
FACES_DIR = os.path.join(DATA_ROOT, "faces")
# Phase 2B 存储底座：注入数据根与作品库根目录（路径守卫/原子写的唯一入口）
storage.configure(DATA_ROOT, OUTPUT_DIR)

# Agent Plan 专属生图端点由 image_generation 定义并再导出（tests 断言 api.index 上可见）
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
# 批次 B 拆出模块：运行时目录与宿主能力一律以 live getter 注入，保证 monkeypatch 实时生效
faces_api.configure(host_dir=lambda: FACES_DIR, sniff_image_mime=lambda: sniff_image_mime)
gallery_api.configure(output_dir=lambda: OUTPUT_DIR, index_lock=lambda: _INDEX_LOG_LOCK)
contrast_b_api.configure(load_json=lambda rel: load_json(rel), data_root=lambda: DATA_ROOT)
# 批次 C 拆出模块：生图执行与归档；宿主模块对象注入后，子模块按调用时回读被 monkeypatch 的符号
image_generation.configure(host=sys.modules[__name__])
# 批次 C 拆出模块：HD-2D 箱庭后端链路（归档复用 image_generation.archive_and_embed_metadata）
hd2d_api.configure(host=sys.modules[__name__])
# 观察者片场 M1：世界观物理注册表 + 结构化世界观编译器（宿主注入共享 http_client / 用量记账）
observer_api.configure(host=sys.modules[__name__])
app.include_router(packs_api.router)
app.include_router(faces_api.router)
app.include_router(gallery_api.router)
app.include_router(contrast_b_api.router)
app.include_router(image_generation.router)
app.include_router(hd2d_api.router)
app.include_router(observer_api.router)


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


@app.post("/api/prior/arbitrate")
async def prior_arbitrate_endpoint(req: WardrobeArbitrateRequest, request: Request):
    res = await arbitrate_wardrobe_prior(
        req, http_client=http_client, api_key_override=security.resolve_deepseek_key(request.headers)
    )
    _record_deepseek_usage(res)
    return res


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

# -*- coding: utf-8 -*-
"""Phase 3D Batch 1：多模 BYOK 网关 + 三道安全盾测试（全 Mock、零真实外部调用）。"""
import base64
import io
import json
import os
import time
from types import SimpleNamespace

from PIL import Image

from api import gateway_providers, index as api_index, security


def _png_data_uri() -> str:
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), (120, 80, 40)).save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _raw_png_b64() -> str:
    return _png_data_uri().split("base64,", 1)[1]


class FakeResponse:
    def __init__(self, payload=None, status_code=200):
        self.payload = payload if payload is not None else {}
        self.status_code = status_code
        self.text = json.dumps(self.payload, ensure_ascii=False)
        self.headers = {}
        self.content = b""

    def json(self):
        return self.payload


# ------------------------------------------------------------------ 适配器构建与 Key 优先级


def test_four_provider_specs_and_key_priority(monkeypatch):
    assert set(gateway_providers.list_provider_ids()) == {
        "seedream_5_5",
        "minimax_h3",
        "nanobanana_3",
        "gpt_image",
    }

    # header 覆写优先于 .env
    monkeypatch.setenv("ARK_API_KEY", "env-ark")
    monkeypatch.setenv("MINIMAX_API_KEY", "env-mm")
    monkeypatch.setenv("GEMINI_API_KEY", "env-gemini")
    monkeypatch.setenv("OPENAI_API_KEY", "env-openai")
    for pid in gateway_providers.list_provider_ids():
        key, source = gateway_providers.resolve_image_key(pid, "header-key")
        assert (key, source) == ("header-key", "header")
        key, source = gateway_providers.resolve_image_key(pid, None)
        assert source == "env" and key.startswith("env-"), pid

    # 无 header 且无 env -> none
    for env_name in ("ARK_API_KEY", "MINIMAX_API_KEY", "MINIMAX_API_KEY_CN", "GEMINI_API_KEY",
                     "GOOGLE_API_KEY", "NANOBANANA_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(env_name, raising=False)
    assert gateway_providers.resolve_image_key("seedream_5_5", None) == (None, "none")


def test_gpt_image_request_builder_and_env_override(monkeypatch):
    req = SimpleNamespace(aspect_ratio="3:4", images=[])
    built = gateway_providers.build_openai_image_request("a prompt", req, "k-123")
    assert built["kind"] == "json"
    assert built["url"].endswith("/images/generations")
    assert built["headers"] == {"Authorization": "Bearer k-123"}
    assert built["payload"]["model"] == "gpt-image-1"
    assert built["payload"]["size"] == "1024x1536"
    # gpt-image-1 恒返回 b64_json，官方已要求移除 response_format 参数
    assert "response_format" not in built["payload"]

    monkeypatch.setenv("GPT_IMAGE_MODEL", "gpt-image-custom")
    edited = gateway_providers.build_openai_image_request(
        "edit prompt", SimpleNamespace(aspect_ratio="16:9", images=[_png_data_uri()]), "k-123"
    )
    assert edited["kind"] == "multipart"
    assert edited["url"].endswith("/images/edits")
    assert edited["data"]["model"] == "gpt-image-custom"
    assert edited["data"]["size"] == "1536x1024"
    assert "response_format" not in edited["data"]
    assert len(edited["files"]) == 1
    assert edited["files"][0][0] == "image[]"


def test_gemini_request_builder_carries_key_in_header(monkeypatch):
    built = gateway_providers.build_gemini_image_request(
        "a prompt", SimpleNamespace(images=[_png_data_uri()]), "gem-key"
    )
    assert ":generateContent" in built["url"]
    assert built["headers"]["x-goog-api-key"] == "gem-key"
    assert "gem-key" not in built["url"]
    parts = built["payload"]["contents"][0]["parts"]
    assert parts[0] == {"text": "a prompt"}
    assert parts[1]["inline_data"]["mime_type"] == "image/png"
    assert parts[1]["inline_data"]["data"]


# ------------------------------------------------------------------ /api/generate 分发


def test_generate_rejects_unknown_provider_without_network(tmp_env, monkeypatch):
    async def explode(*args, **kwargs):
        raise AssertionError("非法 provider 不应发起任何请求")

    monkeypatch.setattr(api_index, "_http_post", explode)
    r = tmp_env["client"].post(
        "/api/generate",
        json={"prompt": "x"},
        headers={"X-Image-Provider": "http://evil.example", "X-Image-Api-Key": "k"},
    )
    assert r.status_code == 400
    body = r.json()
    assert body["error_code"] == "PROVIDER_INVALID"
    assert "不支持" in body["message"]


def test_generate_dispatches_minimax_with_header_key(tmp_env, monkeypatch):
    captured = {}

    async def fake_minimax(req, api_key_override=None):
        captured["key"] = api_key_override
        return {"status": "success", "model": "MiniMax-H3-Image"}

    monkeypatch.setattr(api_index, "_generate_image_minimax", fake_minimax)
    r = tmp_env["client"].post(
        "/api/generate",
        json={"prompt": "x"},
        headers={"X-Image-Provider": "minimax_h3", "X-Image-Api-Key": "mm-header"},
    )
    assert r.status_code == 200 and r.json()["status"] == "success"
    assert captured["key"] == "mm-header"


def test_generate_seedream_uses_header_key_and_native_endpoint(tmp_env, monkeypatch):
    captured = {}

    async def fake_post(url, headers, payload, timeout=None):
        captured.update({"url": url, "headers": headers, "payload": payload})
        return FakeResponse({"data": [{"b64_json": _raw_png_b64()}]})

    monkeypatch.setattr(api_index, "_http_post", fake_post)
    monkeypatch.delenv("ARK_BASE_URL", raising=False)
    monkeypatch.delenv("ARK_MODEL", raising=False)
    r = tmp_env["client"].post(
        "/api/generate",
        json={"prompt": "a portrait", "model": "doubao-seedream-5-5-261028", "aspect_ratio": "3:4"},
        headers={"X-Image-Provider": "seedream_5_5", "X-Image-Api-Key": "ark-header"},
    )
    assert r.status_code == 200 and r.json()["status"] == "success"
    assert r.json()["protocol"] == "volcengine_ark"
    assert captured["url"] == api_index.ARK_IMAGES_ENDPOINT
    assert captured["url"] == "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    assert captured["payload"]["model"] == "doubao-seedream-5-5-261028"
    assert captured["headers"]["Authorization"] == "Bearer ark-header"


def test_seedream_metadata_native_ark_endpoint_and_probe_none():
    spec = gateway_providers.get_provider("seedream_5_5")
    assert spec is not None
    assert spec.env_keys == ("ARK_API_KEY",)
    assert spec.model_env == "ARK_MODEL"
    assert spec.endpoint_env == "ARK_BASE_URL"
    assert spec.default_model == "doubao-seedream-5-5-261028"
    assert spec.protocol == "volcengine_ark"
    assert spec.default_endpoint == "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    assert spec.default_endpoint == api_index.ARK_IMAGES_ENDPOINT
    # 原生方舟图片 API 无官方零计费鉴权探针，故探针返回 None
    assert gateway_providers.build_probe_request("seedream_5_5") is None


def test_seedream_generate_uses_ark_env_key_and_model(tmp_env, monkeypatch):
    captured = {}

    async def fake_post(url, headers, payload, timeout=None):
        captured.update({"url": url, "headers": headers, "payload": payload})
        return FakeResponse({"data": [{"b64_json": _raw_png_b64()}]})

    monkeypatch.setattr(api_index, "_http_post", fake_post)
    monkeypatch.setenv("ARK_API_KEY", "env-ark-native")
    monkeypatch.setenv("ARK_MODEL", "doubao-seedream-5-5-261028")
    monkeypatch.delenv("ARK_BASE_URL", raising=False)
    r = tmp_env["client"].post(
        "/api/generate",
        json={"prompt": "a portrait", "aspect_ratio": "3:4"},
        headers={"X-Image-Provider": "seedream_5_5"},
    )
    assert r.status_code == 200 and r.json()["status"] == "success"
    assert captured["url"] == api_index.ARK_IMAGES_ENDPOINT
    assert captured["url"] == "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    assert "/api/plan/v3" not in captured["url"]
    assert captured["headers"]["Authorization"] == "Bearer env-ark-native"
    assert captured["payload"]["model"] == "doubao-seedream-5-5-261028"


def test_ark_base_url_override_and_no_duplicate_suffix(monkeypatch):
    monkeypatch.setenv("ARK_API_KEY", "k")
    # 未配置 ARK_BASE_URL -> 内置原生默认端点
    monkeypatch.delenv("ARK_BASE_URL", raising=False)
    assert gateway_providers.ark_images_endpoint() == (
        "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    )
    assert api_index.get_ark_credentials() == (
        "https://ark.cn-beijing.volces.com/api/v3/images/generations",
        "k",
    )
    # 自定义根地址（含空白 / 末尾斜杠）-> 自动补齐 /images/generations
    monkeypatch.setenv("ARK_BASE_URL", "  https://ark.cn-shanghai.volces.com/api/v3/  ")
    assert gateway_providers.ark_images_endpoint() == (
        "https://ark.cn-shanghai.volces.com/api/v3/images/generations"
    )
    # 已带 /images/generations（含末尾斜杠）-> 不重复拼接
    monkeypatch.setenv(
        "ARK_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3/images/generations/"
    )
    assert gateway_providers.ark_images_endpoint() == (
        "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    )
    # 空 / 纯空白 -> 回落默认端点；缺 Key 返回 None
    monkeypatch.setenv("ARK_BASE_URL", "   ")
    monkeypatch.delenv("ARK_API_KEY", raising=False)
    assert gateway_providers.ark_images_endpoint() == (
        "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    )
    assert api_index.get_ark_credentials()[1] is None


def test_seedream_generate_uses_ark_base_url_override(tmp_env, monkeypatch):
    captured = {}

    async def fake_post(url, headers, payload, timeout=None):
        captured.update({"url": url, "headers": headers, "payload": payload})
        return FakeResponse({"data": [{"b64_json": _raw_png_b64()}]})

    monkeypatch.setattr(api_index, "_http_post", fake_post)
    monkeypatch.setenv("ARK_API_KEY", "env-ark-native")
    monkeypatch.setenv("ARK_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3/")
    monkeypatch.setenv("ARK_MODEL", "ep-2026-custom-001")
    r = tmp_env["client"].post(
        "/api/generate",
        json={"prompt": "a portrait", "aspect_ratio": "3:4"},
        headers={"X-Image-Provider": "seedream_5_5"},
    )
    assert r.status_code == 200 and r.json()["status"] == "success"
    assert captured["url"] == "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    assert captured["url"].count("/images/generations") == 1
    assert captured["payload"]["model"] == "ep-2026-custom-001"


def test_normalize_ark_model_defaults_and_legacy_aliases(monkeypatch):
    monkeypatch.delenv("ARK_MODEL", raising=False)
    # 空值 -> 内置原生默认模型 ID
    assert api_index.normalize_ark_model(None) == "doubao-seedream-5-5-261028"
    assert api_index.normalize_ark_model("   ") == "doubao-seedream-5-5-261028"
    # 旧 Agent Plan 模型名 -> 映射到默认原生模型 ID
    assert api_index.normalize_ark_model("doubao-seedream-5.5") == "doubao-seedream-5-5-261028"
    assert api_index.normalize_ark_model("doubao-seedream-5-5") == "doubao-seedream-5-5-261028"
    # 原生模型 ID / 接入点 ep-* 原样透传
    assert api_index.normalize_ark_model("doubao-seedream-5-5-261028") == "doubao-seedream-5-5-261028"
    assert api_index.normalize_ark_model("ep-2026-abc") == "ep-2026-abc"
    # 旧 dola / seedream-5-0 别名保留
    assert api_index.normalize_ark_model("dola-seedream-5-0-flash-260915") == "doubao-seedream-5-0-flash-260915"
    assert api_index.normalize_ark_model("dola-seedream-5-0-pro-260628") == "doubao-seedream-5-0-pro-260628"
    assert api_index.normalize_ark_model("seedream-5-0-260128") == "doubao-seedream-5-0-flash-260915"
    # ARK_MODEL 生效：作为默认模型与旧 Agent Plan 别名的映射目标
    monkeypatch.setenv("ARK_MODEL", "ep-2026-configured")
    assert api_index.normalize_ark_model(None) == "ep-2026-configured"
    assert api_index.normalize_ark_model("doubao-seedream-5.5") == "ep-2026-configured"
    assert api_index.normalize_ark_model("doubao-seedream-5-5") == "ep-2026-configured"
    # 显式原生 ID 仍原样透传
    assert api_index.normalize_ark_model("doubao-seedream-5-5-261028") == "doubao-seedream-5-5-261028"


def test_gateway_endpoints_report_native_ark_provider(monkeypatch):
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    monkeypatch.delenv("ARK_BASE_URL", raising=False)
    monkeypatch.delenv("ARK_MODEL", raising=False)
    monkeypatch.setenv("ARK_API_KEY", "test-ark-key")
    from fastapi.testclient import TestClient
    from api.index import app

    client = TestClient(app)
    native_endpoint = "https://ark.cn-beijing.volces.com/api/v3/images/generations"

    models = client.get("/api/gateway/models").json()
    assert models["status"] == "success"
    assert models["provider"] == "volcengine_ark"
    assert models["gateway_root"] == native_endpoint
    assert models["data"][0]["id"] == "doubao-seedream-5-5-261028"
    assert models["data"][0]["protocol"] == "volcengine_ark"

    balance = client.get("/api/gateway/balance").json()
    assert balance["success"] is True
    assert balance["provider"] == "volcengine_ark"
    assert balance["gateway_root"] == native_endpoint
    assert "未校验连通性" in balance["message"]

    overview = client.get("/api/gateway/overview").json()
    assert overview["ark"]["gateway_root"] == native_endpoint
    assert overview["ark"]["default_model"] == "doubao-seedream-5-5-261028"
    assert "火山方舟" in overview["ark"]["balance_note"]


def test_gateway_test_seedream_probe_unsupported_without_network(monkeypatch):
    async def boom(*args, **kwargs):
        raise AssertionError("seedream 不支持探针，不应发起任何外部请求")

    monkeypatch.setattr(api_index, "_http_get_timeout", boom)
    from fastapi.testclient import TestClient
    from api.index import app

    client = TestClient(app)
    r = client.post(
        "/api/gateway/test",
        json={"target": "image", "provider_id": "seedream_5_5"},
        headers={"X-Image-Api-Key": "ark-plan-key"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is False
    assert body["probe_supported"] is False
    assert "ark-plan-key" not in json.dumps(body)


def test_image_key_cleaning_and_empty_header_fallback(monkeypatch):
    monkeypatch.setenv("ARK_API_KEY", "env-ark")
    assert gateway_providers.clean_api_key('  "Bearer sk-abc"  ') == "sk-abc"
    assert gateway_providers.clean_api_key("'sk-quoted'") == "sk-quoted"
    assert gateway_providers.resolve_image_key("seedream_5_5", ' "Bearer sk-abc" ') == ("sk-abc", "header")
    # 空 / 纯空白 / 裸 Bearer Header 严格回退 .env
    for header in ("", "   ", "Bearer ", '""'):
        assert gateway_providers.resolve_image_key("seedream_5_5", header) == ("env-ark", "env"), header
    assert gateway_providers.resolve_image_key("seedream_5_5", None) == ("env-ark", "env")


def test_deepseek_key_cleaning_and_empty_fallback(monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "env-ds")
    assert security.resolve_deepseek_key({"X-Deepseek-Api-Key": ' "Bearer ds-xyz" '}) == "ds-xyz"
    assert security.deepseek_key_source({"X-Deepseek-Api-Key": "Bearer ds-xyz"}) == "header"
    # 空 / 纯空白 Header -> 回退 .env
    assert security.resolve_deepseek_key({"X-Deepseek-Api-Key": ""}) == "env-ds"
    assert security.resolve_deepseek_key({"X-Deepseek-Api-Key": "   "}) == "env-ds"
    assert security.deepseek_key_source({"X-Deepseek-Api-Key": "   "}) == "env"
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    assert security.resolve_deepseek_key({"X-Deepseek-Api-Key": '"  "'}) is None
    assert security.deepseek_key_source({"X-Deepseek-Api-Key": ""}) == "none"


def test_generate_gpt_env_fallback_and_header_override(tmp_env, monkeypatch):
    captured_keys = []

    async def fake_post(url, headers, payload, timeout=None):
        captured_keys.append(headers["Authorization"])
        return FakeResponse({"data": [{"b64_json": _raw_png_b64()}]})

    monkeypatch.setattr(api_index, "_http_post", fake_post)
    monkeypatch.setenv("OPENAI_API_KEY", "env-openai-key")
    client = tmp_env["client"]

    r = client.post("/api/generate", json={"prompt": "x"}, headers={"X-Image-Provider": "gpt_image"})
    assert r.json()["status"] == "success"
    r = client.post(
        "/api/generate",
        json={"prompt": "x"},
        headers={"X-Image-Provider": "gpt_image", "X-Image-Api-Key": "header-openai-key"},
    )
    assert r.json()["status"] == "success"
    assert captured_keys == ["Bearer env-openai-key", "Bearer header-openai-key"]


# ------------------------------------------------------------------ 能力差异中文提示


def test_capability_difference_returns_chinese_not_500(tmp_env):
    client = tmp_env["client"]
    r = client.post(
        "/api/generate",
        json={"prompt": "x", "layer_decomposition": True, "images": [_png_data_uri()]},
        headers={"X-Image-Provider": "gpt_image", "X-Image-Api-Key": "k"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "error"
    assert body["error_code"] == "INVALID_PARAM"
    assert "不支持图层拆分" in body["message"]

    r = client.post(
        "/api/generate",
        json={"prompt": "x", "images": [_png_data_uri() for _ in range(4)]},
        headers={"X-Image-Provider": "nanobanana_3", "X-Image-Api-Key": "k"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["error_code"] == "INVALID_PARAM"
    assert "最多支持 3 张参考图" in body["message"]


# ------------------------------------------------------------------ DeepSeek 无 Key


def test_prior_requires_deepseek_key(tmp_env, monkeypatch):
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    # 保留的 prior 路由：无 Key 时由网关前置守卫返回 400
    r = tmp_env["client"].post("/api/prior/deconstruct-item", json={})
    assert r.status_code == 400
    body = r.json()
    assert body["code"] == "DEEPSEEK_KEY_REQUIRED"
    assert "网关监控" in body["message"]
    # 已删的旧 /api/prior/xhs-copy：给一个 Key 越过前置守卫后落到路由层 → 404
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    r = tmp_env["client"].post("/api/prior/xhs-copy", json={"a_prompt": "x", "b_prompt": "y"})
    assert r.status_code == 404


# ------------------------------------------------------------------ 探针与限流


def test_gateway_test_probe_mocked(monkeypatch):
    async def fake_get(url, headers=None, timeout=None):
        assert timeout <= 8.0
        assert headers["Authorization"] == "Bearer probe-key"
        return FakeResponse({"data": []}, status_code=200)

    monkeypatch.setattr(api_index, "_http_get_timeout", fake_get)
    from fastapi.testclient import TestClient
    from api.index import app

    client = TestClient(app)
    r = client.post(
        "/api/gateway/test",
        json={"target": "image", "provider_id": "gpt_image"},
        headers={"X-Image-Api-Key": "probe-key"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    assert body["provider_id"] == "gpt_image"
    assert body["latency_ms"] >= 0
    assert "probe-key" not in json.dumps(body)


def test_gateway_test_rate_limit_returns_429(monkeypatch):
    async def fake_get(url, headers=None, timeout=None):
        return FakeResponse({}, status_code=200)

    monkeypatch.setattr(api_index, "_http_get_timeout", fake_get)
    from fastapi.testclient import TestClient
    from api.index import app

    client = TestClient(app)
    last = None
    for _ in range(10):
        last = client.post(
            "/api/gateway/test",
            json={"target": "image", "provider_id": "gpt_image"},
            headers={"X-Image-Api-Key": "k"},
        )
        assert last.status_code == 200
    blocked = client.post(
        "/api/gateway/test",
        json={"target": "image", "provider_id": "gpt_image"},
        headers={"X-Image-Api-Key": "k"},
    )
    assert blocked.status_code == 429
    assert blocked.json()["code"] == "RATE_LIMITED"
    assert "Retry-After" in blocked.headers


# ------------------------------------------------------------------ 管理员口令四态


def test_admin_token_four_states(tmp_env, monkeypatch):
    client = tmp_env["client"]
    patch_body = {"order": 21}

    # 1) 未配置口令 -> 放行
    monkeypatch.delenv(security.ADMIN_TOKEN_ENV, raising=False)
    assert client.patch("/api/packs/test_pack/manifest", json=patch_body).status_code == 200

    # 2) 配置后无口令 -> 403
    monkeypatch.setenv(security.ADMIN_TOKEN_ENV, "admin-secret")
    r = client.patch("/api/packs/test_pack/manifest", json={"order": 22})
    assert r.status_code == 403
    assert r.json()["code"] == "ADMIN_AUTH_REQUIRED"
    # 其余写盘前缀同样受口令锁保护（审计 P1-1）：packs / faces / contrast-b
    for guarded in (
        ("post", "/api/packs/test_pack/items/bulk"),
        ("put", "/api/packs/test_pack/categories"),
        ("post", "/api/faces"),
    ):
        resp = getattr(client, guarded[0])(guarded[1], json={})
        assert resp.status_code == 403, guarded
        assert resp.json()["code"] == "ADMIN_AUTH_REQUIRED"

    # 3) 正确口令 -> 放行；verify 接口可校验
    r = client.patch(
        "/api/packs/test_pack/manifest",
        json={"order": 23},
        headers={"X-Admin-Token": "admin-secret"},
    )
    assert r.status_code == 200
    assert client.post("/api/admin/verify", json={"token": "admin-secret"}).json()["ok"] is True
    assert client.post("/api/admin/verify", json={"token": "wrong"}).status_code == 403

    # 4) 访客浏览 / 自带 Key 生图免密（不应被 403 拦截）
    assert client.get("/api/packs").status_code == 200
    r = client.post(
        "/api/generate",
        json={"prompt": "x", "layer_decomposition": True},
        headers={"X-Image-Provider": "gpt_image", "X-Image-Api-Key": "visitor-key"},
    )
    assert r.status_code == 200
    assert r.json().get("error_code") == "INVALID_PARAM"


def test_overview_reports_new_gateway_fields(monkeypatch):
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    monkeypatch.delenv("AIGC_M_ADMIN_TOKEN", raising=False)
    from fastapi.testclient import TestClient
    from api.index import app

    data = TestClient(app).get("/api/gateway/overview").json()
    ids = [p["id"] for p in data["providers"]]
    assert ids == ["seedream_5_5", "minimax_h3", "nanobanana_3", "gpt_image"]
    for field in (
        "active_provider",
        "image_connected",
        "image_key_source",
        "deepseek_connected",
        "deepseek_key_source",
        "admin_lock_enabled",
    ):
        assert field in data
    assert data["deepseek_connected"] is False
    assert data["admin_lock_enabled"] is False


# ------------------------------------------------------------------ 归档滚动上限


def _seed_archive_output(output_dir, monkeypatch):
    day = output_dir / "2026-02-01"
    thumbs = output_dir / ".thumbs" / "2026-02-01"
    day.mkdir(parents=True)
    thumbs.mkdir(parents=True)
    rows = []
    base = time.time() - 600
    for idx, name in enumerate(("a1.png", "a2.png", "a3.png")):
        stem = name[:-4]
        (day / name).write_bytes(b"img")
        (day / f"{stem}.json").write_text(json.dumps({"filename": name}), encoding="utf-8")
        (thumbs / f"{stem}.webp").write_bytes(b"thumb")
        ts = base + idx * 100
        os.utime(day / name, (ts, ts))
        os.utime(day / f"{stem}.json", (ts, ts))
        rows.append(
            {
                "created_at": f"2026-02-01T00:0{idx}:00",
                "image": f"output/2026-02-01/{name}",
                "meta": f"output/2026-02-01/{stem}.json",
            }
        )
    (output_dir / "index.jsonl").write_text(
        "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n", encoding="utf-8"
    )


def test_max_output_files_zero_keeps_everything(tmp_env, monkeypatch):
    output_dir = tmp_env["output_dir"]
    _seed_archive_output(output_dir, monkeypatch)
    monkeypatch.setenv(security.MAX_OUTPUT_FILES_ENV, "0")
    api_index._enforce_archive_limit()
    assert len(list((output_dir / "2026-02-01").glob("*.png"))) == 3
    assert len((output_dir / "index.jsonl").read_text(encoding="utf-8").splitlines()) == 3


def test_max_output_files_positive_prunes_oldest_and_index(tmp_env, monkeypatch):
    output_dir = tmp_env["output_dir"]
    _seed_archive_output(output_dir, monkeypatch)
    # 归档根另有 tmp_env 预置的 sample.png，总 4 张；上限 3 只清理最旧的 a1
    monkeypatch.setenv(security.MAX_OUTPUT_FILES_ENV, "3")
    api_index._enforce_archive_limit()

    day = output_dir / "2026-02-01"
    assert not (day / "a1.png").exists()
    assert not (day / "a1.json").exists()
    assert not (output_dir / ".thumbs" / "2026-02-01" / "a1.webp").exists()
    assert (day / "a2.png").exists() and (day / "a3.png").exists()

    lines = (output_dir / "index.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 2
    images = [json.loads(line)["image"] for line in lines]
    assert images == ["output/2026-02-01/a2.png", "output/2026-02-01/a3.png"]


def test_archive_limit_rewrite_leaves_no_tmp_file(tmp_env, monkeypatch):
    output_dir = tmp_env["output_dir"]
    _seed_archive_output(output_dir, monkeypatch)
    monkeypatch.setenv(security.MAX_OUTPUT_FILES_ENV, "2")
    api_index._enforce_archive_limit()
    assert not list(output_dir.glob("*.tmp"))
    assert not list(output_dir.glob(".index-*"))


# ------------------------------------------------------------------ 选项 A：口令或自有 Key 二选一


def _story_body(**overrides):
    body = {
        "date_folder": "2026-01-02",
        "filename": "sample.png",
        "tone_preset": "xhs_lifestyle",
        "custom_instruction": "",
        "use_metadata_context": False,
    }
    body.update(overrides)
    return body


class FakeChatClient:
    def __init__(self, content):
        self.content = content
        self.calls = []

    async def post(self, url, json=None, headers=None, timeout=None):
        self.calls.append({"url": url, "json": json, "headers": headers, "timeout": timeout})
        return FakeResponse({"choices": [{"message": {"content": self.content}}]})


def test_option_a_lock_requires_admin_or_own_key(tmp_env, monkeypatch):
    client = tmp_env["client"]
    story = json.dumps(
        {"title": "风停之后", "content": "路灯亮了，我把外套领子往上拉了拉，慢慢走回地铁站，脚步比来时轻。"},
        ensure_ascii=False,
    )
    fake_chat = FakeChatClient(story)
    captured = []

    async def fake_post(url, headers, payload, timeout=None):
        captured.append({"url": url, "headers": headers, "payload": payload})
        return FakeResponse({"data": [{"b64_json": _raw_png_b64()}]})

    monkeypatch.setattr(api_index, "http_client", fake_chat)
    monkeypatch.setattr(api_index, "_http_post", fake_post)
    monkeypatch.delenv("ARK_API_KEY", raising=False)
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)

    # 1) 未设口令：无 Key 也不会被 403 拦截（落到业务层缺 Key 提示）
    monkeypatch.delenv(security.ADMIN_TOKEN_ENV, raising=False)
    r = client.post("/api/generate", json={"prompt": "x"}, headers={"X-Image-Provider": "seedream_5_5"})
    assert r.status_code != 403

    # 2) 设口令后无头无 Key：两条成本接口均 403，文案分别点名生图 Key / DeepSeek Key
    monkeypatch.setenv(security.ADMIN_TOKEN_ENV, "admin-secret")
    r = client.post("/api/generate", json={"prompt": "x"}, headers={"X-Image-Provider": "seedream_5_5"})
    assert r.status_code == 403
    body = r.json()
    assert body["code"] == "ADMIN_AUTH_REQUIRED"
    assert "生图 API Key" in body["message"]

    r = client.post("/api/prior/image-story", json=_story_body())
    assert r.status_code == 403
    body = r.json()
    assert body["code"] == "ADMIN_AUTH_REQUIRED"
    assert "DeepSeek Key" in body["message"]

    # 错误口令同样 403
    r = client.post(
        "/api/generate",
        json={"prompt": "x"},
        headers={"X-Admin-Token": "wrong"},
    )
    assert r.status_code == 403

    # 3) 正确口令放行：走回 .env 的 ARK Key
    monkeypatch.setenv("ARK_API_KEY", "env-ark")
    r = client.post(
        "/api/generate",
        json={"prompt": "x"},
        headers={"X-Admin-Token": "admin-secret", "X-Image-Provider": "seedream_5_5"},
    )
    assert r.status_code == 200 and r.json()["status"] == "success"
    assert captured[-1]["headers"]["Authorization"] == "Bearer env-ark"

    # 4) 仅自带生图 Key：免口令放行，且绝不回退 .env
    monkeypatch.delenv("ARK_API_KEY", raising=False)
    r = client.post(
        "/api/generate",
        json={"prompt": "x"},
        headers={"X-Image-Provider": "seedream_5_5", "X-Image-Api-Key": "visitor-ark"},
    )
    assert r.status_code == 200 and r.json()["status"] == "success"
    assert captured[-1]["headers"]["Authorization"] == "Bearer visitor-ark"

    # 仅自带 DeepSeek Key：免口令放行，且不回退 .env
    r = client.post("/api/prior/image-story", json=_story_body(), headers={"X-Deepseek-Api-Key": "visitor-ds"})
    assert r.status_code == 200 and r.json()["status"] == "success"
    assert fake_chat.calls[-1]["headers"]["Authorization"] == "Bearer visitor-ds"


def test_cors_headers_cover_security_shield_403(tmp_env, monkeypatch):
    client = tmp_env["client"]
    monkeypatch.setenv(security.ADMIN_TOKEN_ENV, "admin-secret")
    origin = "http://127.0.0.1:5173"
    r = client.post(
        "/api/generate",
        json={"prompt": "x"},
        headers={"Origin": origin, "X-Image-Provider": "seedream_5_5"},
    )
    assert r.status_code == 403
    assert r.headers.get("access-control-allow-origin") == origin


# ------------------------------------------------------------------ 看图说话：视觉模型 + 关闭思考链 + 拒答降级


def test_image_story_uses_deepseek_flash_with_thinking_disabled(tmp_env, monkeypatch):
    story = json.dumps(
        {"title": "下午的光", "content": "杯子放在窗台边，光沿着杯口慢慢挪，我坐着没动，等它挪到手背上。"},
        ensure_ascii=False,
    )
    fake = FakeChatClient(story)
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_VISION_MODEL", "deepseek-flash")
    monkeypatch.setenv("DEEPSEEK_API_KEY", "story-key")

    r = tmp_env["client"].post("/api/prior/image-story", json=_story_body())
    assert r.status_code == 200 and r.json()["status"] == "success"
    payload = fake.calls[-1]["json"]
    assert payload["model"] == "deepseek-flash"
    assert payload["thinking"] == {"type": "disabled"}


def test_image_story_refusal_returns_fallback(tmp_env, monkeypatch):
    fake = FakeChatClient("抱歉，我无法生成这张图片的配文。")
    monkeypatch.setattr(api_index, "http_client", fake)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "story-key")

    r = tmp_env["client"].post("/api/prior/image-story", json=_story_body())
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "fallback"
    assert "拒答" in body["reason"] and "安全策略" in body["reason"]


def test_third_party_error_copy_never_mentions_ark():
    for status_code, raw in (
        (401, '{"error":{"message":"invalid api key"}}'),
        (402, '{"error":{"message":"insufficient balance"}}'),
        (429, '{"error":{"message":"rate limit"}}'),
        (500, '{"error":{"message":"server busy"}}'),
    ):
        code, message = api_index._provider_friendly_error("OpenAI", status_code, raw)
        assert code
        assert "火山方舟" not in message and "ARK_API_KEY" not in message, (status_code, message)
        assert "OpenAI" in message


# ------------------------------------------------------------------ index.jsonl 并发热写


def test_index_jsonl_threaded_append_keeps_all_rows(tmp_env):
    from concurrent.futures import ThreadPoolExecutor

    output_dir = tmp_env["output_dir"]
    uri = _png_data_uri()

    def archive(i):
        api_index.archive_and_embed_metadata(
            uri, f"prompt-{i}", "mock-model", "3:4", "1024x1536", "1024x1536"
        )

    with ThreadPoolExecutor(max_workers=12) as pool:
        list(pool.map(archive, range(24)))

    lines = (output_dir / "index.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 24
    images = {json.loads(line)["image"] for line in lines}
    assert len(images) == 24
    for rel in images:
        assert (output_dir.parent / rel).is_file()


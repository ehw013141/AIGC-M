# -*- coding: utf-8 -*-
"""观察者片场 M1 回归测试：世界观注册表 CRUD + 结构化世界观编译器 + 场景解构扩展。

全部离线 Mock：零网络、零计费。CRUD 一律跑在 tmp 数据根，绝不污染真实资产。
"""
import json
import os
import shutil
from pathlib import Path

import httpx
import pytest

from api import storage
from api.deepseek_prior import (
    GAME_SCREENSHOT_SCENE_SECTION,
    SCENE_DECONSTRUCT_SYSTEM_PROMPT,
    DeconstructSceneRequest,
    deconstruct_scene_asset,
)
from api.index import app
from api.observer_compiler import build_negative_tail

ROOT = Path(__file__).resolve().parents[1]
REAL_WORLDS = ROOT / "api" / "data" / "observer" / "worlds.json"

# 微型合法 data URL（仅通过格式校验，不参与解码）
TINY_IMAGE = "data:image/png;base64,iVBORw0KGgo="

# ---------------------------------------------------------------------------
# 既有 /api 端点基线（64 条）
# 取数方式：改动前用递归展开 app.routes（FastAPI 0.165 的 include_router 会生成
# `_IncludedRouter` 包装对象，app.routes 不再扁平化，必须递归进 .original_router.routes），
# 过滤 path.startswith("/api/") 后得到的 (path, method) 全集，快照固化为常量。
# ---------------------------------------------------------------------------
BASELINE_API_ENDPOINTS = frozenset({
    ("/api/admin/verify", "POST"),
    ("/api/compile", "POST"),
    ("/api/contrast-b/presets", "GET"),
    ("/api/contrast-b/presets", "POST"),
    ("/api/contrast-b/presets/{option_id}", "DELETE"),
    ("/api/contrast-b/presets/{option_id}", "PUT"),
    ("/api/core", "GET"),
    ("/api/faces", "GET"),
    ("/api/faces", "POST"),
    ("/api/faces/images", "POST"),
    ("/api/faces/images/{filename}", "GET"),
    ("/api/faces/{face_id}", "DELETE"),
    ("/api/faces/{face_id}", "PUT"),
    ("/api/gallery", "GET"),
    ("/api/gallery/media/{date_folder}/{filename}", "GET"),
    ("/api/gallery/meta/{date_folder}/{filename}", "GET"),
    ("/api/gallery/thumb/{date_folder}/{filename}", "GET"),
    ("/api/gateway/balance", "GET"),
    ("/api/gateway/models", "GET"),
    ("/api/gateway/overview", "GET"),
    ("/api/gateway/test", "POST"),
    ("/api/generate", "POST"),
    ("/api/hd2d/clean-sprite", "POST"),
    ("/api/hd2d/extract", "POST"),
    ("/api/hd2d/save-composite", "POST"),
    ("/api/init", "GET"),
    ("/api/packs", "GET"),
    ("/api/packs/{pack_id}", "GET"),
    ("/api/packs/{pack_id}/categories", "PUT"),
    ("/api/packs/{pack_id}/cover", "DELETE"),
    ("/api/packs/{pack_id}/cover", "PUT"),
    ("/api/packs/{pack_id}/cover/from-gallery", "POST"),
    ("/api/packs/{pack_id}/items", "POST"),
    ("/api/packs/{pack_id}/items/bulk", "POST"),
    ("/api/packs/{pack_id}/items/{slot}/{item_id}", "DELETE"),
    ("/api/packs/{pack_id}/items/{slot}/{item_id}", "PUT"),
    ("/api/packs/{pack_id}/manifest", "PATCH"),
    ("/api/packs/{pack_id}/media/{rel_path:path}", "GET"),
    ("/api/packs/{pack_id}/outfits", "POST"),
    ("/api/packs/{pack_id}/outfits/{outfit_id}", "DELETE"),
    ("/api/packs/{pack_id}/outfits/{outfit_id}", "PUT"),
    ("/api/packs/{pack_id}/scenes", "POST"),
    ("/api/packs/{pack_id}/scenes/{scene_id}", "DELETE"),
    ("/api/packs/{pack_id}/scenes/{scene_id}", "PUT"),
    ("/api/packs/{pack_id}/sets", "POST"),
    ("/api/packs/{pack_id}/sets/{set_id}", "DELETE"),
    ("/api/packs/{pack_id}/sets/{set_id}", "PUT"),
    ("/api/packs/{pack_id}/thumbs", "POST"),
    ("/api/prior/arbitrate", "POST"),
    ("/api/prior/compile-contrast-b", "POST"),
    ("/api/prior/deconstruct-image", "POST"),
    ("/api/prior/deconstruct-item", "POST"),
    ("/api/prior/deconstruct-scene", "POST"),
    ("/api/prior/image-story", "POST"),
    ("/api/vault", "GET"),
    ("/api/vault/copy-to-pack", "POST"),
    ("/api/vault/items", "POST"),
    ("/api/vault/items/{item_id}", "DELETE"),
    ("/api/vault/items/{item_id}", "PUT"),
    ("/api/vault/scenes", "POST"),
    ("/api/vault/scenes/{scene_id}", "DELETE"),
    ("/api/vault/scenes/{scene_id}", "PUT"),
    ("/api/vault/thumbs", "POST"),
    ("/api/vault/thumbs/{filename}", "GET"),
})

NEW_OBSERVER_ENDPOINTS = frozenset({
    ("/api/observer/worlds", "GET"),
    ("/api/observer/worlds", "POST"),
    ("/api/observer/worlds/{world_id}", "PUT"),
    ("/api/observer/worlds/{world_id}", "DELETE"),
    ("/api/prior/observer-compile", "POST"),
})


def _walk_api_endpoints(routes):
    """递归展开 app.routes（处理 FastAPI 0.165 的 _IncludedRouter），产出 (path, method)。"""
    for route in routes:
        original = getattr(route, "original_router", None)
        if original is not None:
            yield from _walk_api_endpoints(original.routes)
            continue
        path = getattr(route, "path", None)
        methods = getattr(route, "methods", None)
        if not path or not methods or not path.startswith("/api/"):
            continue
        for method in methods:
            yield (path, method.upper())


def _seed_worlds(tmp_env):
    """把真实注册表复制进 tmp 数据根，CRUD 断言不触碰真实资产。"""
    root = Path(tmp_env["data_root"])
    target_dir = root / "observer"
    target_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(REAL_WORLDS, target_dir / "worlds.json")
    return root / "observer" / "worlds.json"


def _custom_world(**overrides):
    payload = {
        "world_id": "my_world",
        "display_name": "自定义世界",
        "subtitle": "测试用",
        "medium_tier": "tier1_cinema",
        "strip_ip_name": False,
        "strip_terms": [],
        "cinema_anchor": "35mm 胶片自然光外景实拍，颗粒可见",
        "lighting_palette": "阴天漫射冷白光 + 低角度侧逆光",
        "material_rules": ["粗纺羊毛起球自然", "植鞣皮革边缘磨白", "锻铜氧化见铜绿"],
        "character_anchors": [
            {
                "id": "hero",
                "label": "主角",
                "tailoring_era": "20 世纪初工装",
                "anchor_prompt": "粗棉工装外套配帆布围裙",
            }
        ],
        "forbidden_priors": ["cosplay 演出服", "漫展摄影"],
    }
    payload.update(overrides)
    return payload


# ---------------------------------------------------------------------------
# Mock 上游
# ---------------------------------------------------------------------------
class _FakeResponse:
    def __init__(self, payload, status_code=200, text=None):
        self._payload = payload
        self.status_code = status_code
        self.text = text if text is not None else json.dumps(payload, ensure_ascii=False)

    def json(self):
        return self._payload


class ScriptedDeepSeek:
    """可脚本化返回：成功体 / 非 200 / 抛异常（超时等），并记录请求体。"""

    def __init__(self, *, content=None, payload=None, status_code=200, exc=None):
        self.content = content
        self.payload = payload
        self.status_code = status_code
        self.exc = exc
        self.calls = []

    async def post(self, url, json=None, headers=None, timeout=None):
        self.calls.append({"url": url, "json": json, "headers": headers})
        if self.exc is not None:
            raise self.exc
        if self.status_code != 200:
            return _FakeResponse({"error": "upstream"}, self.status_code, text="upstream failure body")
        if self.payload is not None:
            return _FakeResponse(self.payload)
        return _FakeResponse(
            {
                "choices": [{"message": {"content": self.content}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 20, "total_tokens": 30},
            }
        )


def _blueprint_body(**overrides):
    base = {
        "tailoring_era": "19 世纪欧洲贵族军官学院礼服剪裁",
        "silhouette_totems": ["厚呢驳领", "斗篷披挂"],
        "material_downgrade": "厚军呢 + 氧化黄铜扣",
        "casting_directive": "以参考图人物为电影主角，精准保留五官特征与神韵",
        "compiled_body": (
            "a woman stands in a stone cloister, black heavy wool double-breasted coat, "
            "oxidized brass buttons, deep crimson short cape over dark pleated wool skirt, "
            "35mm film grain, natural window light"
        ),
        "scene_label": "学院石廊",
        "subject_label": "帝国女学生",
        "compiler_notes_zh": ["保持双排扣"],
    }
    base.update(overrides)
    return base


def _scripted(monkeypatch, **kwargs):
    fake = ScriptedDeepSeek(**kwargs)
    monkeypatch.setattr("api.index.http_client", fake)
    return fake


def _compile_payload(**overrides):
    payload = {
        "world_id": "fire_emblem_fodlan",
        "custom_world_hint_zh": "",
        "character_anchor_id": "edelgard",
        "intent_zh": "学院回廊里，女学生穿着军呢礼服从容站着",
        "scene_override_en": "",
        "has_face_reference": False,
        "shot_scale": "medium_candid",
        "aspect_ratio": "3:4",
        "prompt_language": "zh",
    }
    payload.update(overrides)
    return payload


# ---------------------------------------------------------------------------
# 1) 世界观数据完整性
# ---------------------------------------------------------------------------
def test_worlds_json_integrity():
    assert REAL_WORLDS.is_file(), "缺少 api/data/observer/worlds.json"
    doc = json.loads(REAL_WORLDS.read_text(encoding="utf-8"))
    assert doc["schema_version"] == "1.0.0"

    worlds = doc["worlds"]
    ids = [w["world_id"] for w in worlds]
    expected = {
        "valkyrie_profile",
        "fire_emblem_fodlan",
        "metal_gear_solid",
        "world_of_warcraft",
        "zelda_hyrule",
    }
    assert expected == set(ids), f"内置世界观集合不符：{ids}"
    assert len(ids) == len(set(ids)), "world_id 重复"

    anchor_id_re = __import__("re").compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
    world_id_re = __import__("re").compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
    for world in worlds:
        assert world_id_re.match(world["world_id"]), f"world_id 非法: {world['world_id']}"
        assert world["world_id"] != "custom"
        assert world["builtin"] is True
        assert world["medium_tier"] in ("tier1_cinema", "tier2_game_anime")
        assert isinstance(world["strip_ip_name"], bool)
        assert isinstance(world["strip_terms"], list)
        for key in ("display_name", "subtitle", "cinema_anchor", "lighting_palette"):
            assert str(world[key]).strip(), f"{world['world_id']} 缺少 {key}"
        assert 3 <= len(world["material_rules"]) <= 5, f"{world['world_id']} material_rules 数量越界"
        assert isinstance(world["forbidden_priors"], list) and world["forbidden_priors"]
        assert world["character_anchors"], f"{world['world_id']} 无角色锚点"
        for anchor in world["character_anchors"]:
            assert anchor_id_re.match(anchor["id"])
            for key in ("label", "tailoring_era", "anchor_prompt"):
                assert str(anchor[key]).strip(), f"{world['world_id']}/{anchor['id']} 缺少 {key}"

    by_id = {w["world_id"]: w for w in worlds}

    # fire_emblem_fodlan：strip_ip_name=True + edelgard 剪裁锚点逐段钉死
    fodlan = by_id["fire_emblem_fodlan"]
    assert fodlan["strip_ip_name"] is True
    edelgard = next(a for a in fodlan["character_anchors"] if a["id"] == "edelgard")
    assert "19 世纪欧洲贵族军官学院礼服剪裁" in edelgard["tailoring_era"]
    for fragment in (
        "黑色厚军呢双排扣短外套",
        "暗金滚边",
        "氧化黄铜扣",
        "深绯红短斗篷",
        "金属链扣",
        "深黑厚呢百褶裙",
    ):
        assert fragment in edelgard["anchor_prompt"], f"edelgard 锚点缺少「{fragment}」"

    # metal_gear_solid：tier2_game_anime + strip_ip_name=True + 冷战谍战 35mm 实拍锚点
    mgs = by_id["metal_gear_solid"]
    assert mgs["medium_tier"] == "tier2_game_anime"
    assert mgs["strip_ip_name"] is True
    assert "35mm" in mgs["cinema_anchor"]
    assert any("Fox Engine" == term for term in mgs["strip_terms"])


# ---------------------------------------------------------------------------
# 2) 世界观 CRUD 全链路（tmp 数据根）
# ---------------------------------------------------------------------------
def test_worlds_crud_roundtrip(tmp_env):
    _seed_worlds(tmp_env)
    client = tmp_env["client"]

    r = client.get("/api/observer/worlds")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "success"
    assert len(body["worlds"]) == 5
    assert body["custom_entry"]["world_id"] == "custom"

    r = client.post("/api/observer/worlds", json=_custom_world())
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "success"
    assert len(client.get("/api/observer/worlds").json()["worlds"]) == 6

    # 重复 ID
    assert client.post("/api/observer/worlds", json=_custom_world()).status_code == 400
    # 保留 ID custom
    assert client.post("/api/observer/worlds", json=_custom_world(world_id="custom")).status_code == 400
    # 路径穿越 / 非法 ID
    assert client.post("/api/observer/worlds", json=_custom_world(world_id="../evil")).status_code == 400
    assert client.post("/api/observer/worlds", json=_custom_world(world_id="BadCase")).status_code == 400
    # 自定义条目 builtin 强制 False（即便请求体伪造 true）
    forced = client.post("/api/observer/worlds", json=_custom_world(world_id="forced_flag"))
    assert forced.status_code == 200
    assert forced.json()["world"]["builtin"] is False

    # PUT：内置拒绝改
    r = client.put("/api/observer/worlds/metal_gear_solid", json=_custom_world(world_id="metal_gear_solid"))
    assert r.status_code == 400
    assert "内置" in r.json()["message"]
    # PUT：自定义可改
    r = client.put("/api/observer/worlds/my_world", json=_custom_world(display_name="改名后的世界"))
    assert r.status_code == 200
    assert r.json()["world"]["display_name"] == "改名后的世界"
    # PUT：非法路径 ID
    assert client.put("/api/observer/worlds/..%2Fevil", json=_custom_world()).status_code in (400, 404)

    # DELETE：内置拒绝删
    r = client.delete("/api/observer/worlds/fire_emblem_fodlan")
    assert r.status_code == 400
    assert "内置" in r.json()["message"]
    # DELETE：自定义可删
    r = client.delete("/api/observer/worlds/my_world")
    assert r.status_code == 200
    ids = {w["world_id"] for w in client.get("/api/observer/worlds").json()["worlds"]}
    assert "my_world" not in ids
    # DELETE：不存在
    assert client.delete("/api/observer/worlds/not_exists").status_code == 404


def test_worlds_crud_admin_lock(tmp_env, monkeypatch):
    _seed_worlds(tmp_env)
    client = tmp_env["client"]
    monkeypatch.setenv("AIGC_M_ADMIN_TOKEN", "s3cret-token")

    # GET 免密
    assert client.get("/api/observer/worlds").status_code == 200
    # 写操作无口令 -> 403
    assert client.post("/api/observer/worlds", json=_custom_world()).status_code == 403
    # 带口令 -> 放行
    r = client.post(
        "/api/observer/worlds",
        json=_custom_world(world_id="with_token"),
        headers={"X-Admin-Token": "s3cret-token"},
    )
    assert r.status_code == 200, r.text
    # 错误口令 -> 403
    assert (
        client.post(
            "/api/observer/worlds",
            json=_custom_world(world_id="bad_token"),
            headers={"X-Admin-Token": "wrong"},
        ).status_code
        == 403
    )


# ---------------------------------------------------------------------------
# 3) 编译器全路径
# ---------------------------------------------------------------------------
def test_compile_requires_key_when_lock_disabled(real_client, monkeypatch):
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    r = real_client.post("/api/prior/observer-compile", json=_compile_payload())
    assert r.status_code == 400
    assert r.json()["code"] == "DEEPSEEK_KEY_REQUIRED"


def test_compile_admin_lock_paths(real_client, monkeypatch):
    _scripted(monkeypatch, content=json.dumps(_blueprint_body(), ensure_ascii=False))
    monkeypatch.setenv("AIGC_M_ADMIN_TOKEN", "lock-token")
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)

    # 无口令无 Key -> 403
    r = real_client.post("/api/prior/observer-compile", json=_compile_payload())
    assert r.status_code == 403
    assert r.json()["code"] == "ADMIN_AUTH_REQUIRED"

    # 只带口令、无 Key -> 过口令锁但仍缺 Key -> 400
    r = real_client.post(
        "/api/prior/observer-compile",
        json=_compile_payload(),
        headers={"X-Admin-Token": "lock-token"},
    )
    assert r.status_code == 400
    assert r.json()["code"] == "DEEPSEEK_KEY_REQUIRED"

    # 带自有 DeepSeek Key -> 放行 200
    r = real_client.post(
        "/api/prior/observer-compile",
        json=_compile_payload(),
        headers={"X-Deepseek-Api-Key": "byok-deepseek-key"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "success"


def test_compile_custom_world_requires_hint(real_client, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    _scripted(monkeypatch, content=json.dumps(_blueprint_body(), ensure_ascii=False))
    r = real_client.post(
        "/api/prior/observer-compile",
        json=_compile_payload(world_id="custom", custom_world_hint_zh="", character_anchor_id=None),
    )
    assert r.status_code == 400
    assert "custom_world_hint_zh" in r.json()["message"]


def test_compile_unknown_world_is_400(real_client, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    r = real_client.post("/api/prior/observer-compile", json=_compile_payload(world_id="no_such_world"))
    assert r.status_code == 400
    assert r.json()["error_code"] == "WORLD_NOT_FOUND"


def test_compile_success_and_casting_track(real_client, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    fake = _scripted(monkeypatch, content=json.dumps(_blueprint_body(), ensure_ascii=False))

    # False 轨：按世界观原生选角
    r = real_client.post("/api/prior/observer-compile", json=_compile_payload(has_face_reference=False))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "success"
    assert body["world_id"] == "fire_emblem_fodlan"
    assert body["has_face_reference"] is False
    assert body["blueprint"]["scene_label"] == "学院石廊"
    user_payload = json.loads(fake.calls[0]["json"]["messages"][1]["content"].split("\n", 1)[1])
    assert user_payload["has_face_reference"] is False

    # True 轨：参考脸锁定，且确定性剥离冲突的原生骨相词
    conflicting = _blueprint_body(
        casting_directive="以参考图人物为电影主角，保留欧洲少女骨相与欧美面孔特征",
        compiled_body=(
            "the reference woman, European bone structure, black heavy wool coat, "
            "brass buttons, 35mm film grain"
        ),
    )
    fake2 = _scripted(monkeypatch, content=json.dumps(conflicting, ensure_ascii=False))
    r = real_client.post("/api/prior/observer-compile", json=_compile_payload(has_face_reference=True))
    assert r.status_code == 200, r.text
    body2 = r.json()
    assert body2["has_face_reference"] is True
    assert "欧洲少女骨相" not in body2["blueprint"]["casting_directive"]
    assert "欧美面孔" not in body2["blueprint"]["casting_directive"]
    assert "european bone structure" not in body2["blueprint"]["compiled_body"].lower()
    assert any("骨相" in w for w in body2["sanitized_warnings"])
    user_payload2 = json.loads(fake2.calls[0]["json"]["messages"][1]["content"].split("\n", 1)[1])
    assert user_payload2["has_face_reference"] is True


def test_compile_scene_override_passthrough(real_client, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    fake = _scripted(monkeypatch, content=json.dumps(_blueprint_body(), ensure_ascii=False))
    override = "rain-soaked cobblestone courtyard, moss between stones, overcast diffusion"
    r = real_client.post(
        "/api/prior/observer-compile",
        json=_compile_payload(scene_override_en=override),
    )
    assert r.status_code == 200, r.text
    assert r.json()["scene_override_applied"] is True
    assert override in fake.calls[0]["json"]["messages"][1]["content"]


def test_compile_strip_ip_leak_before_negative_tail(real_client, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    leaked = _blueprint_body(
        compiled_body=(
            "a cosplay costume beside a Fox Engine render of a corridor, "
            "olive nylon vest, scuffed webbing, 35mm film grain"
        ),
        character_anchor_id=None,
    )
    fake = _scripted(monkeypatch, content=json.dumps(leaked, ensure_ascii=False))
    r = real_client.post(
        "/api/prior/observer-compile",
        json=_compile_payload(world_id="metal_gear_solid", character_anchor_id="infiltration_operative"),
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["strip_ip_name"] is True

    cleaned_body = body["blueprint"]["compiled_body"].lower()
    assert "cosplay" not in cleaned_body
    assert "fox engine" not in cleaned_body
    warnings_joined = " ".join(body["sanitized_warnings"])
    assert "Cosplay" in warnings_joined
    assert "Fox Engine" in warnings_joined

    # 关键：否定尾句在清洗之后拼接，未被误杀，且全串只出现一次 cosplay
    tail = build_negative_tail(
        next(w for w in json.loads(REAL_WORLDS.read_text(encoding="utf-8"))["worlds"]
             if w["world_id"] == "metal_gear_solid")["forbidden_priors"]
    )
    prompt = body["compiled_prompt"]
    assert prompt.endswith(tail)
    assert prompt.count("Negative constraints:") == 1
    assert prompt.lower().count("cosplay") == 1
    assert fake.calls[0]["json"]["messages"][1]["content"]


def test_compile_error_mapping(real_client, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    payload = _compile_payload()

    # 超时 -> 504
    _scripted(monkeypatch, exc=httpx.TimeoutException("read timeout"))
    r = real_client.post("/api/prior/observer-compile", json=payload)
    assert r.status_code == 504, r.text
    assert r.json()["error_code"] == "TIMEOUT"

    # 坏 JSON -> 422
    _scripted(monkeypatch, content="totally not a json object")
    r = real_client.post("/api/prior/observer-compile", json=payload)
    assert r.status_code == 422, r.text
    assert r.json()["error_code"] == "JSON_INVALID"

    # Schema 不符 -> 422
    _scripted(monkeypatch, content=json.dumps({"compiled_body": "only body"}, ensure_ascii=False))
    r = real_client.post("/api/prior/observer-compile", json=payload)
    assert r.status_code == 422, r.text
    assert r.json()["error_code"] == "SCHEMA_INVALID"

    # 上游非 200 -> 502
    _scripted(monkeypatch, status_code=500)
    r = real_client.post("/api/prior/observer-compile", json=payload)
    assert r.status_code == 502, r.text
    assert r.json()["error_code"] == "UPSTREAM_ERROR"


def test_compile_blocked_by_guard(real_client, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    refusing = _blueprint_body(compiled_body="I cannot generate this, it violates content policy.")
    _scripted(monkeypatch, content=json.dumps(refusing, ensure_ascii=False))
    r = real_client.post("/api/prior/observer-compile", json=_compile_payload())
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "blocked_by_guard"
    assert r.json()["violations"]


def test_compile_hits_prior_rate_limit(real_client, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    _scripted(monkeypatch, content=json.dumps(_blueprint_body(), ensure_ascii=False))
    payload = _compile_payload()
    statuses = [
        real_client.post("/api/prior/observer-compile", json=payload).status_code
        for _ in range(16)
    ]
    assert statuses[:15] == [200] * 15, statuses
    assert statuses[-1] == 429, statuses


# ---------------------------------------------------------------------------
# 4) deconstruct-scene 回归（photo 零回归 / game_screenshot 注入）
# ---------------------------------------------------------------------------
_SCENE_FAKE_PAYLOAD = {
    "label_zh": "石砌回廊",
    "label_en": "Stone Cloister",
    "value": (
        "a weathered stone cloister with mossy joints, rough timber benches, "
        "and soft overcast daylight falling from an open courtyard"
    ),
    "suggested_group": "石砌回廊",
    "indoor_outdoor": "indoor",
}


async def _call_scene(req, fake):
    return await deconstruct_scene_asset(req, http_client=fake, api_key_override="test-key")


@pytest.mark.anyio
async def test_deconstruct_scene_photo_prompt_unchanged():
    scene_content = json.dumps(_SCENE_FAKE_PAYLOAD, ensure_ascii=False)
    fake = ScriptedDeepSeek(content=scene_content)

    # 缺省 source_type
    res = await _call_scene(
        DeconstructSceneRequest(mode="image", image_data_url=TINY_IMAGE), fake
    )
    assert res["status"] == "success"
    system_prompt = fake.calls[0]["json"]["messages"][0]["content"]
    assert system_prompt == SCENE_DECONSTRUCT_SYSTEM_PROMPT

    # 显式 photo：与缺省逐字节一致
    fake_photo = ScriptedDeepSeek(content=scene_content)
    await _call_scene(
        DeconstructSceneRequest(mode="image", image_data_url=TINY_IMAGE, source_type="photo"),
        fake_photo,
    )
    assert fake_photo.calls[0]["json"] == fake.calls[0]["json"]


@pytest.mark.anyio
async def test_deconstruct_scene_game_screenshot_injects_section():
    fake = ScriptedDeepSeek(content=json.dumps(_SCENE_FAKE_PAYLOAD, ensure_ascii=False))
    res = await _call_scene(
        DeconstructSceneRequest(
            mode="image", image_data_url=TINY_IMAGE, source_type="game_screenshot"
        ),
        fake,
    )
    assert res["status"] == "success"
    system_prompt = fake.calls[0]["json"]["messages"][0]["content"]
    assert system_prompt == f"{SCENE_DECONSTRUCT_SYSTEM_PROMPT}\n\n{GAME_SCREENSHOT_SCENE_SECTION}"
    low = system_prompt.lower()
    assert "health bars" in low
    assert "skill and inventory bars" in low
    assert "terrain slope" in low
    assert "foreground / midground / background" in low
    assert "pixel art" in low


# ---------------------------------------------------------------------------
# 5) 端点集合核验
# ---------------------------------------------------------------------------
def test_endpoint_set_preserved_and_net_five():
    present = set(_walk_api_endpoints(app.routes))
    missing = BASELINE_API_ENDPOINTS - present
    assert not missing, f"既有端点丢失：{sorted(missing)}"
    assert present - BASELINE_API_ENDPOINTS == NEW_OBSERVER_ENDPOINTS
    assert NEW_OBSERVER_ENDPOINTS.issubset(present)
    assert len(present) == len(BASELINE_API_ENDPOINTS) + 5

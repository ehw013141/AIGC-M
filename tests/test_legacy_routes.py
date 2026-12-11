# -*- coding: utf-8 -*-
"""旧路由兼容回归：Phase 1 接口在 Phase 2B 装配后仍保持原有行为。

全部离线：DeepSeek 由 fake_deepseek 夹具接管，不产生任何真实计费调用。
"""
import json


def test_init_returns_global_config(real_client):
    r = real_client.get("/api/init")
    assert r.status_code == 200
    data = r.json()
    assert isinstance(data, dict) and data
    assert "aspect_ratios" in data


def test_styles_list_and_detail(real_client):
    r = real_client.get("/api/styles")
    assert r.status_code == 200
    styles = r.json()
    assert any(s["id"] == "photography" for s in styles)

    r = real_client.get("/api/styles/photography")
    assert r.status_code == 200
    detail = r.json()
    assert detail["manifest"]["id"] == "photography"
    assert isinstance(detail["slots_data"], dict)

    assert real_client.get("/api/styles/not_exists").status_code == 404


def test_legacy_wardrobe_read(real_client):
    r = real_client.get("/api/wardrobe/photography")
    assert r.status_code == 200
    data = r.json()
    assert isinstance(data.get("slots"), dict)
    for slot in ("inner_top", "outerwear", "bottom", "hosiery", "footwear", "accessories"):
        assert isinstance(data["slots"].get(slot), list)


def test_legacy_xhs_copy_with_mocked_deepseek(real_client, fake_deepseek):
    fake_deepseek.content = fake_deepseek.xhs_payload_content
    r = real_client.post(
        "/api/prior/xhs-copy",
        json={
            "a_prompt": "a woman in a long skirt",
            "b_prompt": "a woman in tailored trousers",
            "preset_label": "都市通勤",
            "scene_label": "街角",
            "clothing_label": "长裙",
            "pose_label": "站立",
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "success"
    assert len(body["copy"]["titles"]) >= 3
    assert body["copy"]["body"]
    assert isinstance(body["copy"]["tags"], list)
    assert body["voice"]

    call = fake_deepseek.calls[-1]
    assert call["url"].endswith("/chat/completions")
    assert call["headers"]["Authorization"].startswith("Bearer ")
    assert call["json"]["response_format"] == {"type": "json_object"}


def test_legacy_xhs_copy_fallback_without_key(real_client, monkeypatch):
    class ExplodingClient:
        async def post(self, *args, **kwargs):
            raise AssertionError("无 Key 时不应发起任何网络调用")

    from api import index as api_index

    monkeypatch.setattr(api_index, "http_client", ExplodingClient())
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)

    r = real_client.post("/api/prior/xhs-copy", json={"a_prompt": "x", "b_prompt": "y"})
    assert r.status_code == 200
    assert r.json()["status"] == "fallback"
    assert "DEEPSEEK_API_KEY" in r.json()["reason"]

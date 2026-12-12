# -*- coding: utf-8 -*-
"""Batch 4 退役回归：旧路由已下线（404），core/packs/vault 数据完整无损。

全部只读：不写真实资产，不发起任何真实计费调用。
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "api", "data")


def test_init_returns_global_config(real_client):
    r = real_client.get("/api/init")
    assert r.status_code == 200
    data = r.json()
    assert isinstance(data, dict) and data
    assert "aspect_ratios" in data


def test_legacy_routes_removed(real_client, monkeypatch):
    # 旧 /api/styles 全家
    assert real_client.get("/api/styles").status_code == 404
    assert real_client.get("/api/styles/photography").status_code == 404
    # 旧 /api/wardrobe 读写
    assert real_client.get("/api/wardrobe/photography").status_code == 404
    # 旧 /api/assets 分组资产
    assert real_client.post("/api/assets/photography/clothing/items", json={}).status_code == 404
    # 旧 /api/prior/xhs-copy：先给一个 Key 让网关前置守卫放行，才能落到路由层拿到 404
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test-key")
    r = real_client.post("/api/prior/xhs-copy", json={"a_prompt": "x", "b_prompt": "y"})
    assert r.status_code == 404


def test_core_packs_vault_preserved(real_client):
    # core 词库 5 文件齐全且可解析
    core_dir = os.path.join(DATA, "core")
    for name in ("pose.json", "makeup.json", "lighting.json", "camera.json", "contrast_b.json"):
        path = os.path.join(core_dir, name)
        assert os.path.isfile(path), f"core 缺少 {name}"
        with open(path, "r", encoding="utf-8") as fh:
            assert json.load(fh) is not None

    # /api/core 保留可用
    assert real_client.get("/api/core").status_code == 200

    # packs 路由保留且 9 个包齐全、无非法包
    r = real_client.get("/api/packs", params={"include_disabled": "true"})
    assert r.status_code == 200
    body = r.json()
    assert body.get("invalid_packs") == []
    ids = {p["id"] for p in body.get("packs", [])}
    expected = {
        "anime_cosplay",
        "daily_casual",
        "ethnic_exotic",
        "haute_couture",
        "intimate_boudoir",
        "neo_chinese",
        "resort_swimwear",
        "sport_ballet",
        "urban_chic",
    }
    assert expected.issubset(ids), expected - ids

    # vault 空仓结构完好
    vault = os.path.join(DATA, "vault")
    with open(os.path.join(vault, "items.json"), "r", encoding="utf-8") as fh:
        assert json.load(fh).get("items") == []
    with open(os.path.join(vault, "scenes.json"), "r", encoding="utf-8") as fh:
        assert json.load(fh).get("scenes") == []
    assert os.path.isdir(os.path.join(vault, "thumbs"))

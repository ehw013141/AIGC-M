# -*- coding: utf-8 -*-
"""Phase 2B 插件化资产 API 全链路测试（全部落在 tmp_path，零网络、零真实资产写入）。"""
import io
import json
import os

from PIL import Image

from api import storage

TONES = ["xhs_lifestyle", "moments_casual", "sharp_contrarian", "cinematic_story", "outfit_notes"]


def _jpeg_bytes(size=(2000, 1200)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, (120, 90, 60)).save(buf, format="JPEG", quality=90)
    return buf.getvalue()


# ------------------------------------------------------------------ Core


def test_core_returns_wordbanks_faces_and_story_tones(real_client):
    r = real_client.get("/api/core")
    assert r.status_code == 200
    data = r.json()
    assert set(data.keys()) == {"global", "core", "faces", "story_tones"}
    assert set(data["core"].keys()) == {"pose", "makeup", "lighting", "camera", "contrast_b"}
    for name, entries in data["core"].items():
        assert isinstance(entries, list) and entries, name
    assert isinstance(data["faces"], list)
    assert [t["id"] for t in data["story_tones"]] == TONES
    assert all(t["label"] and t["description"] for t in data["story_tones"])


# ------------------------------------------------------------------ Packs 列表 / 详情 / manifest / media


def test_packs_list_tolerates_broken_pack_and_filters_disabled(tmp_env):
    client = tmp_env["client"]

    r = client.get("/api/packs", params={"include_disabled": "true"})
    assert r.status_code == 200
    assert r.headers["cache-control"] == "no-store"
    body = r.json()
    assert body["total"] == 1
    assert [p["id"] for p in body["packs"]] == ["test_pack"]
    assert body["packs"][0]["stats"] == {"sets": 1, "items": 1, "scenes": 1}
    assert [p["id"] for p in body["invalid_packs"]] == ["broken_pack"]

    assert client.get("/api/packs").json()["total"] == 1

    # 下架后默认列表消失、include_disabled 仍可见，且落盘持久化
    r = client.patch("/api/packs/test_pack/manifest", json={"enabled": False, "order": 33})
    assert r.status_code == 200
    manifest = json.loads((tmp_env["pack_dir"] / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["enabled"] is False and manifest["order"] == 33

    assert client.get("/api/packs").json()["total"] == 0
    body = client.get("/api/packs", params={"include_disabled": "true"}).json()
    assert body["total"] == 1 and body["packs"][0]["manifest"]["enabled"] is False


def test_pack_detail_and_404(tmp_env):
    client = tmp_env["client"]
    r = client.get("/api/packs/test_pack")
    assert r.status_code == 200
    body = r.json()
    assert set(body.keys()) == {"manifest", "sets", "wardrobe", "scenes", "stats", "cover_url"}
    assert body["cover_url"] is None

    r = client.get("/api/packs/not_exists")
    assert r.status_code == 404
    assert "包不存在" in r.json()["detail"]["message"]


def test_pack_media_serves_thumbs_and_rejects_other_files(tmp_env):
    client = tmp_env["client"]
    r = client.get("/api/packs/test_pack/media/thumbs/th_test_0001.jpg")
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/jpeg"
    assert len(r.content) > 0

    for bad in ("wardrobe.json", "thumbs/../wardrobe.json", "thumbs/nope.jpg"):
        r = client.get(f"/api/packs/test_pack/media/{bad}")
        assert r.status_code in (400, 404), bad


def test_manifest_patch_validates_default_set_and_order(tmp_env):
    client = tmp_env["client"]
    assert client.patch("/api/packs/test_pack/manifest", json={"order": -1}).status_code == 400
    assert (
        client.patch("/api/packs/test_pack/manifest", json={"default_set_id": "nope"}).status_code
        == 400
    )
    r = client.patch("/api/packs/test_pack/manifest", json={"default_set_id": "tp_set_0001"})
    assert r.status_code == 200 and r.json()["manifest"]["default_set_id"] == "tp_set_0001"


# ------------------------------------------------------------------ 单品 CRUD + 两阶段级联删除


def test_item_create_then_409_then_force_cascade(tmp_env):
    client = tmp_env["client"]
    pack_dir = tmp_env["pack_dir"]

    r = client.post(
        "/api/packs/test_pack/items",
        json={"slot": "bottom", "item": {"label": "测试短裙", "value": "a test mini skirt", "category": "短裙"}},
    )
    assert r.status_code == 200
    item = r.json()["item"]
    new_id = item["id"]
    assert new_id.startswith("tp_bo_")
    assert r.json()["stats"]["items"] == 2

    sets_doc = json.loads((pack_dir / "sets.json").read_text(encoding="utf-8"))
    r = client.post(
        "/api/packs/test_pack/sets",
        json={
            "label": "引用新单品的套装",
            "group_id": sets_doc["groups"][0]["id"],
            "recipe": {"bottom_id": new_id, "accessory_ids": []},
        },
    )
    assert r.status_code == 200
    new_set_id = r.json()["set"]["id"]

    r = client.delete(f"/api/packs/test_pack/items/bottom/{new_id}")
    assert r.status_code == 409
    detail = r.json()["detail"]
    assert detail["code"] == "ASSET_IN_USE"
    assert detail["referenced_by_sets"] == [new_set_id]
    assert detail["referenced_by_outfits"] == []

    r = client.delete(f"/api/packs/test_pack/items/bottom/{new_id}", params={"force": "true"})
    assert r.status_code == 200
    body = r.json()
    assert body["deleted_id"] == new_id
    assert body["cleaned_sets"] == 1 and body["cleaned_outfits"] == 0

    wardrobe = json.loads((pack_dir / "wardrobe.json").read_text(encoding="utf-8"))
    assert all(i["id"] != new_id for i in wardrobe["slots"]["bottom"])
    sets_doc = json.loads((pack_dir / "sets.json").read_text(encoding="utf-8"))
    entry = next(s for s in sets_doc["sets"] if s["id"] == new_set_id)
    assert entry["recipe"]["bottom_id"] is None


def test_item_update_merges_and_rejects_foreign_thumb(tmp_env):
    client = tmp_env["client"]
    item_id = tmp_env["item_id"]

    r = client.put(
        f"/api/packs/test_pack/items/bottom/{item_id}",
        json={"item": {"label": "改过的长裙", "value": "an updated long skirt"}},
    )
    assert r.status_code == 200
    item = r.json()["item"]
    assert item["label"] == "改过的长裙"
    assert item["category"] == "长裙"
    assert item["thumb"] == "th_test_0001.jpg"

    r = client.put(
        f"/api/packs/test_pack/items/bottom/{item_id}",
        json={"item": {"label": "x", "value": "y", "thumb": "missing.jpg"}},
    )
    assert r.status_code == 400
    assert "缩略图不存在" in r.json()["detail"]["message"]

    assert client.put("/api/packs/test_pack/items/bottom/not_exists", json={"item": {"label": "x", "value": "y"}}).status_code == 404


def test_item_delete_removes_exclusive_thumb_but_keeps_shared(tmp_env):
    client = tmp_env["client"]
    pack_dir = tmp_env["pack_dir"]
    thumbs_dir = pack_dir / "thumbs"
    shared_thumb = "th_test_0001.jpg"

    # 共享缩略图：新单品复用已有 thumb，删掉后文件必须保留
    r = client.post(
        "/api/packs/test_pack/items",
        json={"slot": "bottom", "item": {"label": "共享图", "value": "shares thumb", "thumb": shared_thumb}},
    )
    shared_id = r.json()["item"]["id"]
    r = client.delete(f"/api/packs/test_pack/items/bottom/{shared_id}", params={"force": "true"})
    assert r.status_code == 200 and r.json()["removed_thumb_file"] is None
    assert (thumbs_dir / shared_thumb).is_file()

    # 独占缩略图：应被物理删除
    unique = thumbs_dir / "th_unique_0001.jpg"
    unique.write_bytes((thumbs_dir / shared_thumb).read_bytes())
    r = client.post(
        "/api/packs/test_pack/items",
        json={"slot": "bottom", "item": {"label": "独占图", "value": "owns thumb", "thumb": "th_unique_0001.jpg"}},
    )
    unique_id = r.json()["item"]["id"]
    r = client.delete(f"/api/packs/test_pack/items/bottom/{unique_id}", params={"force": "true"})
    assert r.status_code == 200
    assert r.json()["removed_thumb_file"] == "th_unique_0001.jpg"
    assert not unique.exists()


# ------------------------------------------------------------------ 套装 / 套组 / 场景


def test_set_create_validation_and_partial_update(tmp_env):
    client = tmp_env["client"]
    item_id = tmp_env["item_id"]

    assert (
        client.post(
            "/api/packs/test_pack/sets",
            json={"label": "坏套组", "group_id": "missing_group", "recipe": {"bottom_id": item_id}},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/packs/test_pack/sets",
            json={"label": "坏引用", "group_id": "set_group_01", "recipe": {"bottom_id": "foreign_id"}},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/packs/test_pack/sets",
            json={"label": "坏槽位", "group_id": "set_group_01", "recipe": {"pants_id": item_id}},
        ).status_code
        == 400
    )

    r = client.post(
        "/api/packs/test_pack/sets",
        json={
            "label": "原子套装",
            "group_id": "set_group_01",
            "value": "atomic",
            "atomic_set": True,
            "replaces_slots": ["bottom"],
            "recipe": {"bottom_id": item_id, "accessory_ids": []},
        },
    )
    assert r.status_code == 200
    set_id = r.json()["set"]["id"]
    assert r.json()["set"]["atomic_set"] is True

    # PUT 只改 label：atomic_set / replaces_slots 不应被重置
    r = client.put(f"/api/packs/test_pack/sets/{set_id}", json={"label": "改名后"})
    assert r.status_code == 200
    updated = r.json()["set"]
    assert updated["label"] == "改名后"
    assert updated["atomic_set"] is True
    assert updated["replaces_slots"] == ["bottom"]
    assert updated["recipe"]["bottom_id"] == item_id

    assert client.delete(f"/api/packs/test_pack/sets/{set_id}").status_code == 200
    assert client.delete(f"/api/packs/test_pack/sets/{set_id}").status_code == 404


def test_outfit_crud(tmp_env):
    client = tmp_env["client"]
    item_id = tmp_env["item_id"]

    r = client.post(
        "/api/packs/test_pack/outfits",
        json={"label": "测试套组", "category": "日常", "bottom_id": item_id, "accessory_ids": []},
    )
    assert r.status_code == 200
    outfit = r.json()["outfit"]
    outfit_id = outfit["id"]
    assert outfit["bottom_id"] == item_id

    assert (
        client.post(
            "/api/packs/test_pack/outfits",
            json={"label": "坏套组", "bottom_id": "foreign_id"},
        ).status_code
        == 400
    )

    pack = client.get("/api/packs/test_pack").json()
    assert [o["id"] for o in pack["wardrobe"]["custom_outfits"]] == [outfit_id]

    r = client.put(f"/api/packs/test_pack/outfits/{outfit_id}", json={"label": "改名套组"})
    assert r.status_code == 200 and r.json()["outfit"]["label"] == "改名套组"
    assert r.json()["outfit"]["bottom_id"] == item_id

    assert client.delete(f"/api/packs/test_pack/outfits/{outfit_id}").status_code == 200
    assert client.get("/api/packs/test_pack").json()["wardrobe"]["custom_outfits"] == []


def test_scene_create_and_cascade_delete(tmp_env):
    client = tmp_env["client"]
    pack_dir = tmp_env["pack_dir"]

    assert (
        client.post(
            "/api/packs/test_pack/scenes",
            json={"label": "坏场景", "group_id": "missing", "value": "x"},
        ).status_code
        == 400
    )

    r = client.post(
        "/api/packs/test_pack/scenes",
        json={"label": "街角", "group_id": "scene_group_01", "value": "a street corner at dusk"},
    )
    assert r.status_code == 200
    scene_id = r.json()["scene"]["id"]
    assert scene_id.startswith("tp_scene_")

    r = client.post(
        "/api/packs/test_pack/sets",
        json={
            "label": "推荐新场景",
            "group_id": "set_group_01",
            "recommended_scene_id": scene_id,
            "recipe": {"bottom_id": tmp_env["item_id"], "accessory_ids": []},
        },
    )
    assert r.status_code == 200
    set_id = r.json()["set"]["id"]

    r = client.delete(f"/api/packs/test_pack/scenes/{scene_id}")
    assert r.status_code == 409
    assert r.json()["detail"]["referenced_by_sets"] == [set_id]

    r = client.delete(f"/api/packs/test_pack/scenes/{scene_id}", params={"force": "true"})
    assert r.status_code == 200 and r.json()["cleaned_sets"] == 1
    sets_doc = json.loads((pack_dir / "sets.json").read_text(encoding="utf-8"))
    entry = next(s for s in sets_doc["sets"] if s["id"] == set_id)
    assert entry["recommended_scene_id"] is None


# ------------------------------------------------------------------ 封面双通道


def test_cover_upload_converts_to_webp_and_delete(tmp_env):
    client = tmp_env["client"]
    pack_dir = tmp_env["pack_dir"]

    r = client.put(
        "/api/packs/test_pack/cover",
        files={"file": ("cover.jpg", _jpeg_bytes(), "image/jpeg")},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["cover"] == "cover.webp"
    assert "?v=" in body["cover_url"]

    cover_path = pack_dir / "cover.webp"
    assert cover_path.is_file()
    with Image.open(cover_path) as img:
        assert img.format == "WEBP"
        assert max(img.size) <= 1280

    manifest = json.loads((pack_dir / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["cover"] == "cover.webp"

    r = client.get("/api/packs/test_pack")
    assert r.json()["cover_url"].startswith("/api/packs/test_pack/media/cover.webp?v=")

    r = client.get("/api/packs/test_pack/media/cover.webp")
    assert r.status_code == 200 and r.headers["content-type"] == "image/webp"

    r = client.delete("/api/packs/test_pack/cover")
    assert r.status_code == 200
    assert r.json() == {"status": "success", "cover": None, "cover_url": None}
    assert not cover_path.exists()
    manifest = json.loads((pack_dir / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["cover"] is None


def test_cover_rejects_bad_format_garbage_and_oversize(tmp_env):
    client = tmp_env["client"]

    r = client.put(
        "/api/packs/test_pack/cover",
        files={"file": ("cover.gif", b"GIF89a", "image/gif")},
    )
    assert r.status_code == 400

    r = client.put(
        "/api/packs/test_pack/cover",
        files={"file": ("cover.jpg", b"not-an-image", "image/jpeg")},
    )
    assert r.status_code == 400

    r = client.put(
        "/api/packs/test_pack/cover",
        files={"file": ("cover.jpg", b"\x00" * (10 * 1024 * 1024 + 1), "image/jpeg")},
    )
    assert r.status_code == 413


def test_cover_from_gallery_and_path_guard(tmp_env):
    client = tmp_env["client"]
    pack_dir = tmp_env["pack_dir"]

    r = client.post(
        "/api/packs/test_pack/cover/from-gallery",
        json={"date_folder": "2026-01-02", "filename": "sample.png"},
    )
    assert r.status_code == 200 and (pack_dir / "cover.webp").is_file()

    r = client.post(
        "/api/packs/test_pack/cover/from-gallery",
        json={"date_folder": "../..", "filename": "sample.png"},
    )
    assert r.status_code == 400

    r = client.post(
        "/api/packs/test_pack/cover/from-gallery",
        json={"date_folder": "2026-01-02", "filename": "missing.png"},
    )
    assert r.status_code == 404


# ------------------------------------------------------------------ Vault


def test_vault_list_crud_and_thumbs(tmp_env):
    client = tmp_env["client"]

    r = client.get("/api/vault")
    assert r.status_code == 200
    body = r.json()
    assert [i["id"] for i in body["items"]] == ["vault_bo_0001"]
    assert [s["id"] for s in body["scenes"]] == ["vault_scene_0001"]
    assert body["thumbs"] == [tmp_env["vault_thumb"]]  # 不含 .gitkeep
    assert body["stats"] == {"items": 1, "scenes": 1}

    r = client.post(
        "/api/vault/items",
        json={"slot": "accessories", "label": "Vault 墨镜", "value": "gold rimmed glasses"},
    )
    assert r.status_code == 200
    new_id = r.json()["item"]["id"]
    assert new_id.startswith("vault_ac_")

    r = client.put(f"/api/vault/items/{new_id}", json={"label": "Vault 旧墨镜"})
    assert r.status_code == 200 and r.json()["item"]["label"] == "Vault 旧墨镜"

    assert client.put("/api/vault/items/not_exists", json={"label": "x"}).status_code == 404

    r = client.post(
        "/api/vault/scenes",
        json={"label": "Vault 街景", "group_id": "scene_group_01", "value": "a night street"},
    )
    assert r.status_code == 200 and r.json()["scene"]["id"].startswith("vault_scene_")

    # data URL 上传缩略图（PNG）
    buf = io.BytesIO()
    Image.new("RGB", (32, 32), (10, 20, 30)).save(buf, format="PNG")
    import base64

    data_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
    r = client.post("/api/vault/thumbs", json={"image_data_url": data_url})
    assert r.status_code == 200
    filename = r.json()["thumb"]
    assert client.get(f"/api/vault/thumbs/{filename}").status_code == 200

    assert client.post("/api/vault/thumbs", json={"image_data_url": "data:image/gif;base64,R0lGOD"}).status_code == 400
    assert client.get("/api/vault/thumbs/missing.jpg").status_code == 404


def test_vault_copy_to_pack_gives_independent_id_and_thumb_copy(tmp_env):
    client = tmp_env["client"]
    pack_dir = tmp_env["pack_dir"]
    vault_thumb = tmp_env["vault_thumb"]

    r = client.post(
        "/api/vault/copy-to-pack",
        json={
            "target_pack_id": "test_pack",
            "asset_type": "item",
            "asset_ids": ["vault_bo_0001"],
            "target_category": "半裙",
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["skipped"] == []
    copied = body["copied"][0]
    assert copied["source_id"] == "vault_bo_0001"
    assert copied["new_id"] != "vault_bo_0001"
    assert copied["new_id"].startswith("tp_bo_")

    wardrobe = json.loads((pack_dir / "wardrobe.json").read_text(encoding="utf-8"))
    entry = next(i for i in wardrobe["slots"]["bottom"] if i["id"] == copied["new_id"])
    assert entry["source_vault_id"] == "vault_bo_0001"
    assert entry["category"] == "半裙"
    assert entry["thumb"] != vault_thumb
    assert (pack_dir / "thumbs" / entry["thumb"]).is_file()
    assert (tmp_env["data_root"] / "vault" / "thumbs" / vault_thumb).is_file()

    # 删除包内副本（含独占缩略图），Vault 母本与母本缩略图不受影响
    r = client.delete(f"/api/packs/test_pack/items/bottom/{copied['new_id']}", params={"force": "true"})
    assert r.status_code == 200
    assert r.json()["removed_thumb_file"] == entry["thumb"]
    assert not (pack_dir / "thumbs" / entry["thumb"]).exists()
    assert (tmp_env["data_root"] / "vault" / "thumbs" / vault_thumb).is_file()


def test_vault_copy_scene_and_skip_missing(tmp_env):
    client = tmp_env["client"]
    pack_dir = tmp_env["pack_dir"]

    r = client.post(
        "/api/vault/copy-to-pack",
        json={
            "target_pack_id": "test_pack",
            "asset_type": "scene",
            "asset_ids": ["vault_scene_0001", "vault_scene_missing"],
            "target_group_id": "scene_group_01",
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert len(body["copied"]) == 1
    assert body["copied"][0]["new_id"].startswith("tp_scene_")
    assert [s["id"] for s in body["skipped"]] == ["vault_scene_missing"]

    scenes_doc = json.loads((pack_dir / "scenes.json").read_text(encoding="utf-8"))
    ids = [s["id"] for s in scenes_doc["scenes"]]
    assert body["copied"][0]["new_id"] in ids

    assert (
        client.post(
            "/api/vault/copy-to-pack",
            json={"target_pack_id": "test_pack", "asset_type": "item", "asset_ids": []},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/vault/copy-to-pack",
            json={"target_pack_id": "test_pack", "asset_type": "outfit", "asset_ids": ["x"]},
        ).status_code
        == 400
    )


# ------------------------------------------------------------------ 全局看图说话


def _story_request_body(**overrides):
    body = {
        "date_folder": "2026-01-02",
        "filename": "sample.png",
        "tone_preset": "xhs_lifestyle",
        "custom_instruction": "",
        "use_metadata_context": True,
    }
    body.update(overrides)
    return body


def test_image_story_five_tones_use_differentiated_prompts(tmp_env, fake_deepseek):
    client = tmp_env["client"]
    prompts = []

    for tone in TONES:
        r = client.post("/api/prior/image-story", json=_story_request_body(tone_preset=tone))
        assert r.status_code == 200, tone
        body = r.json()
        assert body["status"] == "success"
        assert body["tone_preset"] == tone
        assert body["title"] and body["content"] and body["tags"]
        assert body["source_image"] == {"date_folder": "2026-01-02", "filename": "sample.png"}
        prompts.append(fake_deepseek.system_prompt())

    assert len(set(prompts)) == len(TONES), "5 档系统提示词必须互相不同"
    from api.deepseek_prior import IMAGE_STORY_TONES

    for tone, prompt in zip(TONES, prompts):
        assert IMAGE_STORY_TONES[tone]["label"] in prompt

    # 请求体：内部图片以 data URL 传入，不出现本地绝对路径
    last_body = fake_deepseek.calls[-1]["json"]
    content = last_body["messages"][1]["content"]
    uri = content[1]["image_url"]["url"]
    assert uri.startswith("data:image/png;base64,")
    assert "a woman in a long skirt" in content[0]["text"]  # 侧车上下文
    assert "D:\\" not in json.dumps(last_body, ensure_ascii=False)


def test_image_story_instruction_and_context_toggle(tmp_env, fake_deepseek):
    client = tmp_env["client"]

    r = client.post(
        "/api/prior/image-story",
        json=_story_request_body(custom_instruction="提到傍晚的风", use_metadata_context=False),
    )
    assert r.status_code == 200
    text = fake_deepseek.calls[-1]["json"]["messages"][1]["content"][0]["text"]
    assert "提到傍晚的风" in text
    assert "a woman in a long skirt" not in text


def test_image_story_rejects_unsafe_paths_and_unknown_tone(tmp_env, fake_deepseek):
    client = tmp_env["client"]

    r = client.post("/api/prior/image-story", json=_story_request_body(date_folder="../.."))
    assert r.status_code == 400

    r = client.post("/api/prior/image-story", json=_story_request_body(filename="evil.json"))
    assert r.status_code == 400

    r = client.post("/api/prior/image-story", json=_story_request_body(filename="missing.png"))
    assert r.status_code == 404

    r = client.post("/api/prior/image-story", json=_story_request_body(tone_preset="unknown"))
    assert r.status_code == 400
    assert fake_deepseek.calls == []


def test_image_story_without_api_key_returns_400_without_network(tmp_env, monkeypatch):
    class ExplodingClient:
        async def post(self, *args, **kwargs):
            raise AssertionError("无 Key 时不应发起任何网络调用")

    from api import index as api_index

    monkeypatch.setattr(api_index, "http_client", ExplodingClient())
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)

    client = tmp_env["client"]
    r = client.post("/api/prior/image-story", json=_story_request_body())
    assert r.status_code == 400
    body = r.json()
    assert body["code"] == "DEEPSEEK_KEY_REQUIRED"
    assert "DeepSeek Key" in body["message"]


# ------------------------------------------------------------------ Phase 3B 白名单补齐


def test_vault_delete_unlinks_exclusive_thumb_and_keeps_shared(tmp_env):
    client = tmp_env["client"]
    vault_thumbs = tmp_env["data_root"] / "vault" / "thumbs"
    thumb = tmp_env["vault_thumb"]
    assert (vault_thumbs / thumb).is_file()

    # 再建一件引用同一缩略图 → 共享
    r = client.post(
        "/api/vault/items",
        json={"slot": "bottom", "label": "共享缩略图单品", "value": "a second pleated skirt", "thumb": thumb},
    )
    assert r.status_code == 200
    second_id = r.json()["item"]["id"]

    # 删第一件：缩略图仍被第二件引用 → 保留
    r = client.delete("/api/vault/items/vault_bo_0001")
    assert r.status_code == 200
    body = r.json()
    assert body["deleted_id"] == "vault_bo_0001"
    assert body["removed_thumb_file"] is None
    assert (vault_thumbs / thumb).is_file()

    # 删第二件：缩略图独占 → 物理 unlink
    r = client.delete(f"/api/vault/items/{second_id}")
    assert r.status_code == 200
    assert r.json()["removed_thumb_file"] == thumb
    assert not (vault_thumbs / thumb).exists()

    # 记录已不存在 → 404
    assert client.delete("/api/vault/items/vault_bo_0001").status_code == 404
    assert client.get("/api/vault").json()["stats"]["items"] == 0


def test_vault_scene_delete_returns_null_thumb_and_404(tmp_env):
    client = tmp_env["client"]

    r = client.delete("/api/vault/scenes/vault_scene_0001")
    assert r.status_code == 200
    assert r.json() == {
        "status": "success",
        "deleted_id": "vault_scene_0001",
        "removed_thumb_file": None,
    }
    assert client.get("/api/vault").json()["stats"]["scenes"] == 0
    assert client.delete("/api/vault/scenes/vault_scene_0001").status_code == 404


def test_vault_atomic_fields_survive_copy_to_pack(tmp_env):
    client = tmp_env["client"]
    pack_dir = tmp_env["pack_dir"]

    r = client.post(
        "/api/vault/items",
        json={
            "slot": "outerwear",
            "label": "一体风衣",
            "value": "a long belted trench coat",
            "meta": {"length": "long"},
            "atomic_set": True,
            "replaces_slots": ["outerwear", "bottom", "outerwear"],
        },
    )
    assert r.status_code == 200
    created = r.json()["item"]
    assert created["atomic_set"] is True
    assert created["replaces_slots"] == ["outerwear", "bottom"]
    vault_id = created["id"]

    # 局部 PUT（仅 label）不得清空一体件元数据
    r = client.put(f"/api/vault/items/{vault_id}", json={"label": "一体风衣（改）"})
    assert r.status_code == 200
    assert r.json()["item"]["atomic_set"] is True
    assert r.json()["item"]["replaces_slots"] == ["outerwear", "bottom"]

    # 非法槽位 → 400
    r = client.post(
        "/api/vault/items",
        json={"slot": "outerwear", "label": "x", "value": "a valid english value", "replaces_slots": ["hat"]},
    )
    assert r.status_code == 400

    # Vault → 包：atomic_set / replaces_slots / meta 全链保真
    r = client.post(
        "/api/vault/copy-to-pack",
        json={"target_pack_id": "test_pack", "asset_type": "item", "asset_ids": [vault_id]},
    )
    assert r.status_code == 200
    assert r.json()["skipped"] == []
    new_id = r.json()["copied"][0]["new_id"]

    wardrobe = json.loads((pack_dir / "wardrobe.json").read_text(encoding="utf-8"))
    entry = next(i for i in wardrobe["slots"]["outerwear"] if i["id"] == new_id)
    assert entry["atomic_set"] is True
    assert entry["replaces_slots"] == ["outerwear", "bottom"]
    assert entry["meta"] == {"length": "long"}
    assert entry["source_vault_id"] == vault_id


def test_delete_default_set_requires_force_and_switches_default(tmp_env):
    client = tmp_env["client"]
    pack_dir = tmp_env["pack_dir"]
    manifest_path = pack_dir / "manifest.json"
    prefix = storage.pack_prefix("test_pack")
    default_id = f"{prefix}_set_0001"

    r = client.patch("/api/packs/test_pack/manifest", json={"default_set_id": default_id})
    assert r.status_code == 200

    # 默认套组：无 force → 409 is_default_set
    r = client.delete(f"/api/packs/test_pack/sets/{default_id}")
    assert r.status_code == 409
    detail = r.json()["detail"]
    assert detail["code"] == "ASSET_IN_USE"
    assert detail["is_default_set"] is True
    assert "默认套组" in detail["message"]

    # 新增第二套组后 force 删除默认套组 → 默认切到剩余首套组
    r = client.post(
        "/api/packs/test_pack/sets",
        json={
            "label": "第二套组",
            "group_id": "set_group_01",
            "value": "second set value",
            "recipe": {"bottom_id": f"{prefix}_bo_0001"},
        },
    )
    assert r.status_code == 200
    second_id = r.json()["set"]["id"]

    r = client.delete(f"/api/packs/test_pack/sets/{default_id}", params={"force": "true"})
    assert r.status_code == 200
    body = r.json()
    assert body["deleted_id"] == default_id
    assert body["switched_default_set_id"] == second_id
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert manifest["default_set_id"] == second_id

    # 删到清空 → default_set_id 置 null
    r = client.delete(f"/api/packs/test_pack/sets/{second_id}")
    assert r.status_code == 409
    r = client.delete(f"/api/packs/test_pack/sets/{second_id}", params={"force": "true"})
    assert r.status_code == 200
    assert r.json()["switched_default_set_id"] is None
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert manifest["default_set_id"] is None
    assert json.loads((pack_dir / "sets.json").read_text(encoding="utf-8"))["sets"] == []


# ------------------------------------------------------------------ Phase 3D Batch 2：分类 / 批量 / 跨槽 / 染色校验


def _create_bottom(client, label, value):
    r = client.post(
        "/api/packs/test_pack/items",
        json={"slot": "bottom", "item": {"label": label, "value": value}},
    )
    assert r.status_code == 200, r.text
    return r.json()["item"]["id"]


def test_categories_add_rename_delete(tmp_env):
    client = tmp_env["client"]
    manifest_wardrobe = tmp_env["pack_dir"] / "wardrobe.json"
    item_id = tmp_env["item_id"]

    # add
    r = client.put(
        "/api/packs/test_pack/categories",
        json={"slot": "bottom", "action": "add", "name": "牛仔"},
    )
    assert r.status_code == 200, r.text
    assert "牛仔" in r.json()["categories"]

    # rename：同步迁移单品 category
    r = client.put(
        "/api/packs/test_pack/categories",
        json={"slot": "bottom", "action": "rename", "name": "长裙", "new_name": "半身长裙"},
    )
    assert r.status_code == 200, r.text
    assert "半身长裙" in r.json()["categories"]
    assert "长裙" not in r.json()["categories"]
    wardrobe = json.loads(manifest_wardrobe.read_text(encoding="utf-8"))
    bottom_item = next(x for x in wardrobe["slots"]["bottom"] if x["id"] == item_id)
    assert bottom_item["category"] == "半身长裙"

    # delete：清空分类并从单品移除该 category
    r = client.put(
        "/api/packs/test_pack/categories",
        json={"slot": "bottom", "action": "delete", "name": "半身长裙"},
    )
    assert r.status_code == 200, r.text
    assert "半身长裙" not in r.json()["categories"]
    wardrobe = json.loads(manifest_wardrobe.read_text(encoding="utf-8"))
    bottom_item = next(x for x in wardrobe["slots"]["bottom"] if x["id"] == item_id)
    assert "category" not in bottom_item

    # 空名 / 非法槽位 -> 400
    assert client.put(
        "/api/packs/test_pack/categories",
        json={"slot": "bottom", "action": "add", "name": "  "},
    ).status_code == 400
    assert client.put(
        "/api/packs/test_pack/categories",
        json={"slot": "nope", "action": "add", "name": "x"},
    ).status_code == 400


def test_bulk_set_category_and_favorite(tmp_env):
    client = tmp_env["client"]
    id_a = _create_bottom(client, "A 裙", "a skirt")
    id_b = _create_bottom(client, "B 裙", "b skirt")

    r = client.post(
        "/api/packs/test_pack/items/bulk",
        json={"slot": "bottom", "item_ids": [id_a, id_b], "action": "set_category", "category": "半裙"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["affected"] == 2
    assert "半裙" in json.loads(
        (tmp_env["pack_dir"] / "wardrobe.json").read_text(encoding="utf-8")
    )["categories"]["bottom"]

    r = client.post(
        "/api/packs/test_pack/items/bulk",
        json={"slot": "bottom", "item_ids": [id_a], "action": "set_favorite", "favorite": True},
    )
    assert r.status_code == 200, r.text
    wardrobe = json.loads((tmp_env["pack_dir"] / "wardrobe.json").read_text(encoding="utf-8"))
    item_a = next(x for x in wardrobe["slots"]["bottom"] if x["id"] == id_a)
    assert item_a.get("favorite") is True

    # 空 item_ids -> 400
    assert client.post(
        "/api/packs/test_pack/items/bulk",
        json={"slot": "bottom", "item_ids": [], "action": "delete"},
    ).status_code == 400


def test_bulk_delete_cleans_refs_and_thumb(tmp_env):
    client = tmp_env["client"]
    item_id = tmp_env["item_id"]
    thumb_path = tmp_env["pack_dir"] / "thumbs" / "th_test_0001.jpg"
    assert thumb_path.is_file()

    r = client.post(
        "/api/packs/test_pack/items/bulk",
        json={"slot": "bottom", "item_ids": [item_id], "action": "delete"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["affected"] == 1

    wardrobe = json.loads((tmp_env["pack_dir"] / "wardrobe.json").read_text(encoding="utf-8"))
    assert wardrobe["slots"]["bottom"] == []
    sets_doc = json.loads((tmp_env["pack_dir"] / "sets.json").read_text(encoding="utf-8"))
    assert sets_doc["sets"][0]["recipe"]["bottom_id"] is None
    assert not thumb_path.exists()


def test_bulk_move_slot_rewrites_id_and_cleans_old_refs(tmp_env):
    client = tmp_env["client"]
    item_id = tmp_env["item_id"]

    r = client.post(
        "/api/packs/test_pack/items/bulk",
        json={"slot": "bottom", "item_ids": [item_id], "action": "move_slot", "target_slot": "footwear"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["affected"] == 1

    wardrobe = json.loads((tmp_env["pack_dir"] / "wardrobe.json").read_text(encoding="utf-8"))
    assert wardrobe["slots"]["bottom"] == []
    moved = wardrobe["slots"]["footwear"]
    assert len(moved) == 1
    assert moved[0]["id"].startswith(storage.pack_prefix("test_pack") + "_fo_")
    assert moved[0]["id"] != item_id
    sets_doc = json.loads((tmp_env["pack_dir"] / "sets.json").read_text(encoding="utf-8"))
    assert sets_doc["sets"][0]["recipe"]["bottom_id"] is None

    # 相同目标槽 / 缺目标槽 -> 400
    assert client.post(
        "/api/packs/test_pack/items/bulk",
        json={"slot": "footwear", "item_ids": [moved[0]["id"]], "action": "move_slot", "target_slot": "footwear"},
    ).status_code == 400
    assert client.post(
        "/api/packs/test_pack/items/bulk",
        json={"slot": "footwear", "item_ids": [moved[0]["id"]], "action": "move_slot"},
    ).status_code == 400


def test_update_item_target_slot_moves_and_cleans_refs(tmp_env):
    client = tmp_env["client"]
    item_id = tmp_env["item_id"]

    r = client.put(
        f"/api/packs/test_pack/items/bottom/{item_id}",
        json={"item": {"label": "迁移长裙"}, "target_slot": "footwear"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["slot"] == "footwear"
    assert body["item"]["id"] != item_id

    wardrobe = json.loads((tmp_env["pack_dir"] / "wardrobe.json").read_text(encoding="utf-8"))
    assert wardrobe["slots"]["bottom"] == []
    assert wardrobe["slots"]["footwear"][0]["id"] == body["item"]["id"]
    sets_doc = json.loads((tmp_env["pack_dir"] / "sets.json").read_text(encoding="utf-8"))
    assert sets_doc["sets"][0]["recipe"]["bottom_id"] is None

    # 同槽 target_slot 等价普通更新，不移动
    r = client.put(
        f"/api/packs/test_pack/items/footwear/{body['item']['id']}",
        json={"item": {"label": "改个名"}, "target_slot": "footwear"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["item"]["id"] == body["item"]["id"]
    assert r.json()["item"]["label"] == "改个名"

    # 非法目标槽 -> 400
    assert client.put(
        f"/api/packs/test_pack/items/footwear/{body['item']['id']}",
        json={"item": {"label": "x"}, "target_slot": "nope"},
    ).status_code == 400


def test_outfit_color_overrides_strict_validation(tmp_env):
    client = tmp_env["client"]
    item_id = tmp_env["item_id"]
    base = {
        "label": "染色套装",
        "bottom_id": item_id,
        "color_overrides": {"bottom": {"hex": "#a1b2c3", "promptColor": "dusty teal"}},
    }
    r = client.post("/api/packs/test_pack/outfits", json=base)
    assert r.status_code == 200, r.text
    outfit = r.json()["outfit"]
    assert outfit["color_overrides"]["bottom"] == {
        "hex": "#A1B2C3",
        "promptColor": "dusty teal",
        "labelZh": "#A1B2C3",
    }

    # 非法 hex
    bad_hex = dict(base)
    bad_hex["color_overrides"] = {"bottom": {"hex": "red", "promptColor": "x"}}
    r = client.post("/api/packs/test_pack/outfits", json=bad_hex)
    assert r.status_code == 400
    assert "#RRGGBB" in r.json()["detail"]["message"]

    # 缺 promptColor
    bad_prompt = dict(base)
    bad_prompt["color_overrides"] = {"bottom": {"hex": "#112233"}}
    r = client.post("/api/packs/test_pack/outfits", json=bad_prompt)
    assert r.status_code == 400
    assert "promptColor" in r.json()["detail"]["message"]

    # 非法染色槽（accessories 不在 5 染色槽内）
    bad_slot = dict(base)
    bad_slot["color_overrides"] = {"accessories": {"hex": "#112233", "promptColor": "x"}}
    r = client.post("/api/packs/test_pack/outfits", json=bad_slot)
    assert r.status_code == 400
    assert "非法染色槽位" in r.json()["detail"]["message"]


# ------------------------------------------------------------------ HashSet 局部更新 / 原子套装 / 套组缩略图


def test_set_put_keeps_recommended_scene_and_null_clears(tmp_env):
    client = tmp_env["client"]
    set_id = tmp_env["set_id"]
    scene_id = tmp_env["scene_id"]

    r = client.put(f"/api/packs/test_pack/sets/{set_id}", json={"label": "只改标签"})
    assert r.status_code == 200
    updated = r.json()["set"]
    assert updated["label"] == "只改标签"
    assert updated["recommended_scene_id"] == scene_id

    # 显式 null 才清空；非法场景仍 400
    assert (
        client.put(f"/api/packs/test_pack/sets/{set_id}", json={"recommended_scene_id": "missing"}).status_code
        == 400
    )
    r = client.put(f"/api/packs/test_pack/sets/{set_id}", json={"recommended_scene_id": None})
    assert r.status_code == 200
    assert r.json()["set"]["recommended_scene_id"] is None


def test_atomic_set_rejects_multiple_refs(tmp_env):
    client = tmp_env["client"]
    r = client.post(
        "/api/packs/test_pack/items",
        json={"slot": "footwear", "item": {"label": "测试靴", "value": "a pair of boots"}},
    )
    assert r.status_code == 200
    footwear_id = r.json()["item"]["id"]

    r = client.post(
        "/api/packs/test_pack/sets",
        json={
            "label": "双件原子套装",
            "group_id": "set_group_01",
            "atomic_set": True,
            "recipe": {"bottom_id": tmp_env["item_id"], "footwear_id": footwear_id},
        },
    )
    assert r.status_code == 400
    assert "atomic_set 套装必须且只能引用 1 件原子单品" in r.json()["detail"]["message"]


def test_outfit_delete_thumb_exclusive_vs_shared(tmp_env):
    client = tmp_env["client"]
    thumbs_dir = tmp_env["pack_dir"] / "thumbs"
    shared_thumb = "th_test_0001.jpg"
    exclusive_thumb = "th_outfit_only.jpg"
    (thumbs_dir / exclusive_thumb).write_bytes((thumbs_dir / shared_thumb).read_bytes())

    r = client.post(
        "/api/packs/test_pack/outfits",
        json={"label": "独占图套组", "bottom_id": tmp_env["item_id"], "thumb": exclusive_thumb},
    )
    assert r.status_code == 200, r.text
    exclusive_id = r.json()["outfit"]["id"]

    r = client.delete(f"/api/packs/test_pack/outfits/{exclusive_id}")
    assert r.status_code == 200
    body = r.json()
    assert body["deleted_id"] == exclusive_id
    assert body["removed_thumb_file"] == exclusive_thumb
    assert not (thumbs_dir / exclusive_thumb).exists()

    # 共享缩略图：同包单品仍引用 → 保留文件，返回空串
    r = client.post(
        "/api/packs/test_pack/outfits",
        json={"label": "共享图套组", "bottom_id": tmp_env["item_id"], "thumb": shared_thumb},
    )
    assert r.status_code == 200, r.text
    shared_id = r.json()["outfit"]["id"]

    r = client.delete(f"/api/packs/test_pack/outfits/{shared_id}")
    assert r.status_code == 200
    body = r.json()
    assert body["removed_thumb_file"] == ""
    assert (thumbs_dir / shared_thumb).is_file()

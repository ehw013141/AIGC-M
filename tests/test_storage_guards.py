# -*- coding: utf-8 -*-
"""api/storage.py 守卫与原子写专项测试（零网络、零真实资产写入）。"""
import json
import os

import pytest

from api import storage


# ------------------------------------------------------------------ 守卫：pack_id / asset_id / slot


def test_guard_pack_id_accepts_slug_and_rejects_traversal():
    assert storage.guard_pack_id("urban_chic") == "urban_chic"
    assert storage.guard_pack_id("pack-01") == "pack-01"
    for bad in ("../evil", "a/b", "Urban", "", None, "a..b", "x" * 60):
        with pytest.raises(storage.PackDataError):
            storage.guard_pack_id(bad)


def test_guard_asset_id_rejects_separators_and_empty():
    assert storage.guard_asset_id("uc_bo_0001") == "uc_bo_0001"
    for bad in ("../x", "a/b", "", "-lead", "has space"):
        with pytest.raises(ValueError):
            storage.guard_asset_id(bad)


def test_guard_slot_rejects_unknown_slot():
    for slot in storage.SLOTS:
        assert storage.guard_slot(slot) == slot
    for bad in ("pants", "BOTTOM", "", None):
        with pytest.raises(ValueError):
            storage.guard_slot(bad)


def test_guard_thumb_filename_strips_directory_and_rejects_binary_ext():
    assert storage.guard_thumb_filename("../../evil.jpg") == "evil.jpg"
    assert storage.guard_thumb_filename("th_1.WEBP") == "th_1.WEBP"
    for bad in ("evil.exe", "", "noext", ".hidden.jpg"):
        with pytest.raises(ValueError):
            storage.guard_thumb_filename(bad)


# ------------------------------------------------------------------ 守卫：媒体路径


def test_guard_media_rel_path_only_allows_cover_and_thumbs():
    assert storage.guard_media_rel_path("cover.webp") == "cover.webp"
    assert storage.guard_media_rel_path("thumbs/th_1.jpg") == "thumbs/th_1.jpg"
    assert storage.guard_media_rel_path("thumbs\\th_1.jpg") == "thumbs/th_1.jpg"
    for bad in ("wardrobe.json", "thumbs/../x.jpg", "/etc/passwd", "..", "", "thumbs/"):
        with pytest.raises(storage.PackDataError):
            storage.guard_media_rel_path(bad)


def test_pack_json_path_whitelist(tmp_env):
    path = storage.pack_json_path("test_pack", "wardrobe.json")
    assert path.endswith(os.path.join("test_pack", "wardrobe.json"))
    with pytest.raises(storage.PackDataError):
        storage.pack_json_path("test_pack", "evil.json")
    with pytest.raises(storage.PackDataError):
        storage.pack_json_path("../evil", "wardrobe.json")


# ------------------------------------------------------------------ 守卫：作品库


def test_gallery_guard_blocks_traversal_and_non_image(tmp_env):
    for df, fn in (
        ("../..", "x.jpg"),
        ("2026-01-02", "../../x.jpg"),
        ("not-a-date", "x.jpg"),
        ("2026-01-02", "evil.json"),
        ("2026-01-02", "evil.php"),
        ("", "x.jpg"),
    ):
        with pytest.raises(ValueError):
            storage.gallery_guard(df, fn)


def test_gallery_image_path_returns_existing_file_or_raises(tmp_env):
    path = storage.gallery_image_path("2026-01-02", "sample.png")
    assert os.path.isfile(path)
    with pytest.raises(FileNotFoundError):
        storage.gallery_image_path("2026-01-02", "missing.png")


# ------------------------------------------------------------------ 原子写


def test_atomic_write_json_writes_and_leaves_no_temp(tmp_path):
    target = tmp_path / "nested" / "data.json"
    storage.atomic_write_json(str(target), {"a": 1, "中文": "值"})
    assert json.loads(target.read_text(encoding="utf-8")) == {"a": 1, "中文": "值"}
    leftovers = [p.name for p in target.parent.iterdir() if p.name.startswith(".aigc-m-")]
    assert leftovers == []

    storage.atomic_write_json(str(target), {"a": 2})
    assert json.loads(target.read_text(encoding="utf-8")) == {"a": 2}


def test_atomic_write_json_failure_preserves_original_and_cleans_temp(tmp_path):
    target = tmp_path / "data.json"
    storage.atomic_write_json(str(target), {"ok": True})
    original = target.read_bytes()

    with pytest.raises(TypeError):
        storage.atomic_write_json(str(target), {"bad": object()})

    assert target.read_bytes() == original
    leftovers = [p.name for p in tmp_path.iterdir() if p.name.startswith(".aigc-m-")]
    assert leftovers == []


def test_atomic_write_bytes_roundtrip_and_cleanup(tmp_path):
    target = tmp_path / "thumbs" / "th_1.jpg"
    storage.atomic_write_bytes(str(target), b"\x00\x01\x02")
    assert target.read_bytes() == b"\x00\x01\x02"
    leftovers = [p.name for p in target.parent.iterdir() if p.name.startswith(".aigc-m-")]
    assert leftovers == []


# ------------------------------------------------------------------ 数据读取与统计


def test_load_pack_and_stats(tmp_env):
    pack = storage.load_pack("test_pack")
    assert pack["id"] == "test_pack"
    assert pack["manifest"]["id"] == "test_pack"
    assert storage.pack_stats(pack) == {"sets": 1, "items": 1, "scenes": 1}


def test_load_pack_missing_files_raises_and_listing_survives(tmp_env):
    with pytest.raises(storage.PackDataError):
        storage.load_pack("broken_pack")
    with pytest.raises(storage.PackDataError):
        storage.load_pack("not_exists")
    assert storage.list_pack_ids() == ["broken_pack", "test_pack"]


# ------------------------------------------------------------------ 引用扫描与清理


def test_item_references_and_clean_cascade():
    sets_doc = {
        "sets": [
            {"id": "s1", "recipe": {"bottom_id": "x", "accessory_ids": []}},
            {"id": "s2", "recipe": {"accessory_ids": ["x", "y"]}},
            {"id": "s3", "recipe": {"bottom_id": "other", "accessory_ids": []}},
        ]
    }
    outfits = [
        {"id": "o1", "bottom_id": "x", "accessory_ids": []},
        {"id": "o2", "bottom_id": None, "accessory_ids": ["x"]},
    ]
    assert storage.item_references(sets_doc, outfits, "bottom", "x") == (["s1"], ["o1"])
    assert storage.item_references(sets_doc, outfits, "accessories", "x") == (["s2"], ["o2"])

    cleaned_sets, cleaned_outfits = storage.clean_item_references(sets_doc, outfits, "bottom", "x")
    assert (cleaned_sets, cleaned_outfits) == (1, 1)
    assert sets_doc["sets"][0]["recipe"]["bottom_id"] is None
    assert outfits[0]["bottom_id"] is None
    # 其他套装不受影响
    assert sets_doc["sets"][2]["recipe"]["bottom_id"] == "other"

    cleaned_sets, cleaned_outfits = storage.clean_item_references(sets_doc, outfits, "accessories", "x")
    assert (cleaned_sets, cleaned_outfits) == (1, 1)
    assert sets_doc["sets"][1]["recipe"]["accessory_ids"] == ["y"]
    assert outfits[1]["accessory_ids"] == []


def test_scene_references_and_clean():
    sets_doc = {"sets": [{"id": "s1", "recommended_scene_id": "sc1"}, {"id": "s2", "recommended_scene_id": None}]}
    assert storage.scene_references(sets_doc, "sc1") == ["s1"]
    assert storage.clean_scene_references(sets_doc, "sc1") == 1
    assert sets_doc["sets"][0]["recommended_scene_id"] is None


def test_thumb_in_use_checks_items_and_outfits():
    wardrobe = {
        "slots": {"bottom": [{"id": "b1", "thumb": "shared.jpg"}]},
        "custom_outfits": [{"id": "o1", "thumb": "shared.jpg"}],
    }
    assert storage.thumb_in_use(wardrobe, "shared.jpg") is True
    assert storage.thumb_in_use(wardrobe, "unique.jpg") is False
    assert storage.thumb_in_use(wardrobe, "") is False


# ------------------------------------------------------------------ ID 生成


def test_pack_prefix_and_generated_ids():
    assert storage.pack_prefix("urban_chic") == "uc"
    assert storage.pack_prefix("haute-couture") == "hc"
    assert storage.pack_prefix("x") == "x"
    item_id = storage.make_item_id("urban_chic", "bottom", ["uc_bo_0001"])
    assert item_id.startswith("uc_bo_") and len(item_id) == len("uc_bo_") + 6
    scene_id = storage.make_scene_id("urban_chic", [])
    assert scene_id.startswith("uc_scene_")


# ------------------------------------------------------------------ 归档元数据兼容


def test_archive_linkage_v1_v2_and_illegal_pack_id():
    assert storage.archive_linkage(None) == ("aigc-m.archive.v1", {})
    assert storage.archive_linkage({"clothing_label": "x"}) == ("aigc-m.archive.v1", {})
    assert storage.archive_linkage({"pack_id": "../evil"}) == ("aigc-m.archive.v1", {})
    assert storage.archive_linkage({"pack_id": "urban_chic"}) == (
        "aigc-m.archive.v2",
        {"pack_id": "urban_chic"},
    )
    assert storage.archive_linkage({"pack_id": "urban_chic", "set_id": "uc_set_a"}) == (
        "aigc-m.archive.v2",
        {"pack_id": "urban_chic", "set_id": "uc_set_a"},
    )
    # 非法 set_id 只丢 set_id，不降级 pack_id
    assert storage.archive_linkage({"pack_id": "urban_chic", "set_id": "../x"}) == (
        "aigc-m.archive.v2",
        {"pack_id": "urban_chic"},
    )

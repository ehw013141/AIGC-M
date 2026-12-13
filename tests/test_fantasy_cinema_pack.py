# -*- coding: utf-8 -*-
"""fantasy_cinema 风格包数据契约测试（Batch B）。

只读真实 api/data，不写盘、不发起任何外部调用：
- 包可被 /api/packs 列表正常加载（不进 invalid_packs）；
- sets / scenes / poses 数量与引用闭合；
- 资产 id 全部满足 storage.ASSET_ID_RE；
- 提示词词表与人种面孔措辞扫描；
- 旧包零 poses 键回归。
"""
import re

ASSET_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")

BANNED_WORDS = (
    "cinematic",
    "flawless",
    "masterpiece",
    "8k",
    "photorealistic",
    "cosplay",
    "sacred",
)
# 武器 / 暴力 / 幼态词：一律按词边界判定，避免误伤安全词
# （relaxed 含 axe、skill 含 kill、bloodelf 含 blood、crackling 含 crack 等）。
# 注意：id 字段天然含 bloodelf / charge / sword / blade / axe，因此不纳入扫描范围。
BANNED_WORD_TOKENS = (
    "weapon",
    "sword",
    "blade",
    "spear",
    "axe",
    "dagger",
    "kill",
    "killing",
    "murderous",
    "blood",
    "bloody",
    "carves",
    "rakes",
    "carving",
    "raking",
    "pierce",
    "impale",
    "charge",
    "crushed",
    "blazing",
    "young",
)
# crack 需覆盖变形（cracks / cracked / cracking），当前 JSON 已无 crackling 干扰。
BANNED_WORD_PATTERNS = tuple(
    re.compile(r"\b" + re.escape(word) + r"\b", re.I) for word in BANNED_WORD_TOKENS
) + (re.compile(r"\bcrack(?:s|ed|ing)?\b", re.I),)
# 短语类：自身唯一，子串判定足够，不会误伤。
BANNED_PHRASES = (
    "below the waistline",
    "no handheld weapon",
    "no extra sword",
    "not a physical sword",
    "holds no physical handheld weapon",
    "rises midair",
    "temple far below",
)
BANNED_FACE_PHRASES = (
    "caucasian",
    "european facial",
    "hollywood actress face",
)

# 姿态 cut_in 专属安全断言目标
NIBELUNG_ID = "fc_pose_vp_nibelung_valesti"
CUT_IN_FORBIDDEN_RE = re.compile(
    r"\b(?:midair|temple far below|low camera angle)\b", re.I
)

SLOT_KEYS = ("inner_top_id", "outerwear_id", "bottom_id", "hosiery_id", "footwear_id")


def _detail(client, pack_id="fantasy_cinema"):
    resp = client.get(f"/api/packs/{pack_id}")
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_pack_listed_as_enabled_cinema_set(real_client):
    resp = real_client.get("/api/packs", params={"include_disabled": "true"})
    assert resp.status_code == 200
    body = resp.json()
    assert "fantasy_cinema" not in {item["id"] for item in body.get("invalid_packs", [])}

    entry = next((p for p in body.get("packs", []) if p["id"] == "fantasy_cinema"), None)
    assert entry is not None, "fantasy_cinema 未出现在 /api/packs"
    assert entry["manifest"]["enabled"] is True
    assert entry["manifest"]["order"] == 5
    assert entry["manifest"]["render_profile"] == "cinema_set"


def test_pack_detail_shape_counts_and_poses(real_client):
    body = _detail(real_client)

    assert "poses" in body, "含 poses.json 的包详情应返回 poses 键"
    assert body["manifest"]["default_set_id"] == "fc_set_vp_lenneth"

    sets = body["sets"]["sets"]
    assert len(sets) == 10
    assert all(s.get("atomic_set") is True for s in sets)

    assert len(body["scenes"]["scenes"]) == 12

    poses = body["poses"]
    assert isinstance(poses.get("groups"), list) and poses["groups"]
    assert isinstance(poses.get("poses"), list) and poses["poses"]
    assert "fc_pose_vp_nibelung_valesti" in {p["id"] for p in poses["poses"]}


def test_no_dangling_references(real_client):
    body = _detail(real_client)
    wardrobe = body["wardrobe"]
    set_groups = {g["id"] for g in body["sets"]["groups"]}
    scene_groups = {g["id"] for g in body["scenes"]["groups"]}
    scene_ids = {s["id"] for s in body["scenes"]["scenes"]}
    item_ids = {
        item["id"]
        for entries in wardrobe["slots"].values()
        for item in entries
    }

    for entry in body["sets"]["sets"]:
        assert entry["group_id"] in set_groups, entry["id"]
        assert entry["recommended_scene_id"] in scene_ids, entry["id"]
        recipe = entry["recipe"]
        for key in SLOT_KEYS:
            ref = recipe.get(key)
            if ref is not None:
                assert ref in item_ids, f"{entry['id']} recipe.{key}={ref}"
        for acc in recipe.get("accessory_ids") or []:
            assert acc in item_ids, f"{entry['id']} accessory {acc}"

    for scene in body["scenes"]["scenes"]:
        assert scene["group_id"] in scene_groups, scene["id"]


def test_all_ids_match_asset_id_regex(real_client):
    body = _detail(real_client)

    ids = [item["id"] for entries in body["wardrobe"]["slots"].values() for item in entries]
    ids += [g["id"] for g in body["sets"]["groups"]]
    ids += [s["id"] for s in body["sets"]["sets"]]
    ids += [g["id"] for g in body["scenes"]["groups"]]
    ids += [s["id"] for s in body["scenes"]["scenes"]]
    ids += [g["id"] for g in body["poses"]["groups"]]
    ids += [p["id"] for p in body["poses"]["poses"]]

    bad = [x for x in ids if not ASSET_ID_RE.fullmatch(str(x))]
    assert bad == [], bad


def _prompt_chunks(body):
    """收集全部 label / value 文本；poses 额外收集 cut_in_value（若存在）。

    刻意不收集 id：id 天然含 bloodelf / charge / sword / blade / axe。
    """
    chunks = []
    for entries in body["wardrobe"]["slots"].values():
        for item in entries:
            chunks.extend([item.get("label", ""), item.get("value", "")])
    for section in ("sets", "scenes"):
        for entry in body[section]["sets" if section == "sets" else "scenes"]:
            chunks.extend([entry.get("label", ""), entry.get("value", "")])
    for pose in body["poses"]["poses"]:
        chunks.append(pose.get("label", ""))
        chunks.append(pose.get("value", ""))
        if pose.get("cut_in_value"):
            chunks.append(pose["cut_in_value"])
    return [chunk for chunk in chunks if isinstance(chunk, str)]


def test_prompt_word_scan(real_client):
    body = _detail(real_client)

    chunks = _prompt_chunks(body)
    corpus = "\n".join(chunks).lower()

    hits = [word for word in BANNED_WORDS if word in corpus]
    assert hits == [], hits

    regex_hits = []
    for pattern in BANNED_WORD_PATTERNS:
        for chunk in chunks:
            match = pattern.search(chunk)
            if match:
                regex_hits.append((pattern.pattern, chunk[:120]))
                break
    assert regex_hits == [], regex_hits

    phrase_hits = [phrase for phrase in BANNED_PHRASES if phrase in corpus]
    assert phrase_hits == [], phrase_hits

    face_hits = [phrase for phrase in BANNED_FACE_PHRASES if phrase in corpus]
    assert face_hits == [], face_hits


def test_nibelung_cut_in_value_is_shoulder_safe(real_client):
    poses = _detail(real_client)["poses"]["poses"]
    nibelung = next((p for p in poses if p["id"] == NIBELUNG_ID), None)
    assert nibelung is not None, f"{NIBELUNG_ID} 缺失"

    cut_in = nibelung.get("cut_in_value")
    assert isinstance(cut_in, str) and cut_in.strip(), "nibelung 缺少 cut_in_value"

    assert CUT_IN_FORBIDDEN_RE.search(cut_in) is None, cut_in


# P-FC2.2：北欧两剑姿改写字面「光之刃/光平面」，不得回退到 lance / shaft / ribbon 旧措辞
NORDIC_SWORD_POSE_IDS = ("fc_pose_vp_holy_blade_charge", "fc_pose_vp_drooping_sword")
LEGACY_LANCE_TOKEN_RE = re.compile(r"\b(?:lance|shaft|ribbon)\b", re.I)


def test_nordic_sword_poses_have_no_lance_shaft_ribbon(real_client):
    poses = _detail(real_client)["poses"]["poses"]
    for pose_id in NORDIC_SWORD_POSE_IDS:
        pose = next((p for p in poses if p["id"] == pose_id), None)
        assert pose is not None, f"{pose_id} 缺失"
        for field in ("value", "cut_in_value"):
            text = pose.get(field)
            assert isinstance(text, str) and text.strip(), f"{pose_id}.{field} 缺失"
            hit = LEGACY_LANCE_TOKEN_RE.search(text)
            assert hit is None, f"{pose_id}.{field} 命中旧措辞 {hit.group(0)}"


def test_legacy_pack_has_no_poses_key(real_client):
    resp = real_client.get("/api/packs/urban_chic")
    assert resp.status_code == 200
    assert set(resp.json().keys()) == {
        "manifest",
        "sets",
        "wardrobe",
        "scenes",
        "stats",
        "cover_url",
    }


def test_tmp_pack_detail_has_no_poses_key(tmp_env):
    detail = tmp_env["client"].get(f"/api/packs/{tmp_env['pack_id']}")
    assert detail.status_code == 200
    assert "poses" not in detail.json()


def test_poses_shape_and_franchise_ids(real_client):
    poses = _detail(real_client)["poses"]
    assert len(poses["poses"]) == 13
    assert len(poses["groups"]) == 4

    franchise = {g["id"]: g.get("franchise_id") for g in poses["groups"]}
    assert franchise == {
        "fc_pose_grp_common": None,
        "fc_pose_grp_wow": "wow_cinema",
        "fc_pose_grp_vp": "vp_cinema",
        "fc_pose_grp_fe": "fe_cinema",
    }

    group_ids = set(franchise)
    assert {p["group_id"] for p in poses["poses"]}.issubset(group_ids)


def test_wardrobe_slots_complete(real_client):
    slots = _detail(real_client)["wardrobe"]["slots"]
    assert set(slots) == {
        "inner_top",
        "outerwear",
        "bottom",
        "hosiery",
        "footwear",
        "accessories",
    }


def test_each_recipe_has_single_slot_ref(real_client):
    for entry in _detail(real_client)["sets"]["sets"]:
        recipe = entry["recipe"]
        refs = [k for k in SLOT_KEYS if recipe.get(k)]
        assert len(refs) == 1, f"{entry['id']} 非空 slot 引用 {refs}"
        assert recipe.get("accessory_ids") == [], entry["id"]


def test_manifest_has_no_hardcoded_count_keys(real_client):
    manifest = _detail(real_client)["manifest"]
    banned = [
        key
        for key in manifest
        if re.search(r"(count|total|items|sets|scenes)_?\d*$", key, re.I)
    ]
    assert banned == [], banned


def test_default_scene_matches_default_set(real_client):
    body = _detail(real_client)
    scenes = body["scenes"]["scenes"]
    default_set_id = body["manifest"]["default_set_id"]

    first_main = next(s["id"] for s in scenes if s.get("main") is True)
    default_set = next(s for s in body["sets"]["sets"] if s["id"] == default_set_id)
    # 前端 usePackSession 只按 main 取首屏场景，默认套装则来自 manifest：
    # 两者必须同属北欧片场，否则首屏串场。
    assert first_main == "fc_scene_vp_valhalla_cliff"
    assert default_set["recommended_scene_id"] == first_main

# -*- coding: utf-8 -*-
"""Phase 2B 数据落盘一致性校验（只读）。

    python -X utf8 scripts/verify_phase2b.py

断言对象：`api/data/core/`、`api/data/packs/`、`api/data/vault/` 三层产物。
旧 `api/data/assets/photography/`、`api/data/faces/` 必须保持 Git 干净（零改动）。
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CORE = os.path.join(ROOT, "api", "data", "core")
PACKS = os.path.join(ROOT, "api", "data", "packs")
VAULT = os.path.join(ROOT, "api", "data", "vault")
OLD_ASSETS = os.path.join(ROOT, "api", "data", "assets", "photography")

SLOTS = ["inner_top", "outerwear", "bottom", "hosiery", "footwear", "accessories"]
CORE_FILES = ["pose.json", "makeup.json", "lighting.json", "camera.json", "contrast_b.json"]
ENABLED = {"urban_chic", "intimate_boudoir", "ethnic_exotic"}
NO_BOTTOM_SETS = {
    "rs_set_wet_silk_shirt_over_black_bikini",
    "hc_set_feather_angel_wing_corset",
    "hc_set_black_gold_crystal_mesh_bustier",
}

# plan 摘要表 + 54 格矩阵
EXPECT = {
    "urban_chic": (5, 7, 97, [10, 19, 20, 13, 16, 19]),
    "intimate_boudoir": (14, 6, 72, [34, 4, 13, 17, 2, 2]),
    "ethnic_exotic": (7, 6, 16, [7, 0, 3, 1, 2, 3]),
    "neo_chinese": (19, 5, 29, [18, 2, 5, 1, 0, 3]),
    "anime_cosplay": (12, 4, 60, [16, 3, 6, 18, 3, 14]),
    "haute_couture": (21, 11, 56, [22, 5, 3, 4, 7, 15]),
    "daily_casual": (0, 21, 217, [31, 50, 40, 21, 30, 45]),
    "resort_swimwear": (15, 5, 51, [20, 3, 16, 3, 8, 1]),
    "sport_ballet": (4, 4, 45, [18, 1, 9, 7, 6, 4]),
}

failures: list = []
checks = 0


def check(condition, message):
    global checks
    checks += 1
    if not condition:
        failures.append(message)
        print(f"FAIL  {message}")


def ok(message):
    print(f"PASS  {message}")


def read_json(path):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    # ---------------- core ----------------
    for name in CORE_FILES:
        path = os.path.join(CORE, name)
        check(os.path.isfile(path), f"core 缺少 {name}")
        src = os.path.join(OLD_ASSETS, name)
        if os.path.isfile(path) and os.path.isfile(src):
            check(sha256(path) == sha256(src), f"core/{name} 与旧资产字节不一致")
    if all(os.path.isfile(os.path.join(CORE, n)) for n in CORE_FILES):
        ok(f"core 5 文件齐全且与旧资产字节一致（{', '.join(CORE_FILES)}）")

    # ---------------- packs ----------------
    total_items = total_sets = total_scene_copies = 0
    all_scene_labels = set()
    enabled_true = []
    orders = []
    set_ids_seen = []

    for pack_id, (exp_sets, exp_scenes, exp_items, exp_slots) in EXPECT.items():
        pack_dir = os.path.join(PACKS, pack_id)
        check(os.path.isdir(pack_dir), f"{pack_id}: 包目录缺失")
        for name in ("manifest.json", "wardrobe.json", "sets.json", "scenes.json"):
            check(os.path.isfile(os.path.join(pack_dir, name)), f"{pack_id}: 缺少 {name}")
        check(os.path.isdir(os.path.join(pack_dir, "thumbs")), f"{pack_id}: 缺少 thumbs/")
        if failures:
            # 缺失文件时后续解析会炸，直接提前退出
            for f in failures:
                print(f"FAIL  {f}")
            print(f"\n{len(failures)} 项失败 / {checks} 项检查")
            return 1

        manifest = read_json(os.path.join(pack_dir, "manifest.json"))
        wardrobe = read_json(os.path.join(pack_dir, "wardrobe.json"))
        sets_payload = read_json(os.path.join(pack_dir, "sets.json"))
        scenes_payload = read_json(os.path.join(pack_dir, "scenes.json"))

        # manifest
        check(manifest.get("id") == pack_id, f"{pack_id}: manifest.id 不符")
        check(manifest.get("schema_version") == "2.0.0", f"{pack_id}: manifest.schema_version 非 2.0.0")
        check(manifest.get("cover") is None, f"{pack_id}: manifest.cover 非 null")
        check(
            isinstance(manifest.get("enabled"), bool),
            f"{pack_id}: manifest.enabled 非布尔",
        )
        if manifest.get("enabled"):
            enabled_true.append(pack_id)
        orders.append(manifest.get("order"))
        check(manifest.get("order") in range(10, 100, 10), f"{pack_id}: manifest.order 非 10 的整数倍")
        banned = [k for k in manifest if re.search(r"(count|total|items|sets|scenes)_?\d*$", k, re.I)]
        # 只禁止「写死资产计数」的键，schema_version/order/default_set_id 等不算
        hardcoded = [k for k in banned if k not in ("default_set_id",)]
        check(not hardcoded, f"{pack_id}: manifest 含疑似写死计数键 {hardcoded}")

        # wardrobe
        slots = wardrobe.get("slots", {})
        check(sorted(slots) == sorted(SLOTS), f"{pack_id}: slots 六槽不齐")
        counts = [len(slots.get(s, [])) for s in SLOTS]
        check(counts == exp_slots, f"{pack_id}: 54 格不符 {dict(zip(SLOTS, counts))} != {dict(zip(SLOTS, exp_slots))}")
        items = [item for s in SLOTS for item in slots.get(s, [])]
        check(len(items) == exp_items, f"{pack_id}: 单品数 {len(items)} != {exp_items}")
        total_items += len(items)
        ids = [i["id"] for i in items]
        check(len(ids) == len(set(ids)), f"{pack_id}: 包内 id 重复")
        for slot in SLOTS:
            for item in slots.get(slot, []):
                prefix = {"inner_top": "in", "outerwear": "ou", "bottom": "bo",
                          "hosiery": "ho", "footwear": "fo", "accessories": "ac"}[slot]
                new_style = re.match(r"^[a-z]{2}_(?:in|ou|bo|ho|fo|ac)_", item["id"])
                if new_style:
                    check(
                        re.match(rf"^[a-z]{{2}}_{prefix}_", item["id"]) is not None,
                        f"{pack_id}: {item['id']} 落在 {slot} 但前缀不符",
                    )
                for key in ("id", "label", "category", "value", "meta"):
                    check(key in item, f"{pack_id}: {item['id']} 缺字段 {key}")
                if item.get("thumb"):
                    check(
                        os.path.isfile(os.path.join(pack_dir, "thumbs", item["thumb"])),
                        f"{pack_id}: {item['id']} 缩略图 {item['thumb']} 悬空",
                    )
        check(
            "foot_black_loafers_2" not in ids,
            f"{pack_id}: 已合并件 foot_black_loafers_2 仍存在",
        )
        for item in items:
            if item["id"] == "foot_black_loafers":
                check(
                    item.get("thumb") == "th_261127_143133_d58d9b.jpg",
                    f"{pack_id}: foot_black_loafers 缩略图未重指 d58d9b",
                )

        # sets
        pack_sets = sets_payload.get("sets", [])
        check(len(pack_sets) == exp_sets, f"{pack_id}: 套装数 {len(pack_sets)} != {exp_sets}")
        total_sets += len(pack_sets)
        item_ids = set(ids)
        group_ids = {g["id"] for g in sets_payload.get("groups", [])}
        for s in pack_sets:
            set_ids_seen.append(s["id"])
            check(s.get("group_id") in group_ids, f"{pack_id}: {s['id']} group_id 悬空")
            check(
                s.get("recommended_scene_id") is None
                or s["recommended_scene_id"] in {sc["id"] for sc in scenes_payload["scenes"]},
                f"{pack_id}: {s['id']} recommended_scene_id 悬空",
            )
            check(isinstance(s.get("atomic_set"), bool), f"{pack_id}: {s['id']} atomic_set 非布尔")
            recipe = s["recipe"]
            for slot in SLOTS:
                key = f"{slot}_id"
                if key in recipe and recipe[key]:
                    check(
                        recipe[key] in item_ids,
                        f"{pack_id}: {s['id']} recipe.{key}={recipe[key]} 跨包/悬空",
                    )
            for acc in recipe.get("accessory_ids", []):
                check(acc in item_ids, f"{pack_id}: {s['id']} 配饰 {acc} 跨包/悬空")
            if s["id"] in NO_BOTTOM_SETS:
                check(recipe.get("bottom_id") is None, f"{pack_id}: {s['id']} bottom_id 未置空")
            if s.get("atomic_set"):
                refs = [v for k, v in recipe.items() if k.endswith("_id") and v]
                check(len(refs) == 1, f"{pack_id}: {s['id']} atomic_set 引用了多件")
        pack_atomic_items = {
            i["id"] for i in items
            if i.get("atomic_set") is True and i.get("replaces_slots")
        }
        for s in pack_sets:
            if s.get("atomic_set"):
                refs = [v for k, v in s["recipe"].items() if k.endswith("_id") and v]
                check(refs and refs[0] in pack_atomic_items,
                      f"{pack_id}: {s['id']} 原子件缺 atomic_set/replaces_slots")
        check("hos_15d_black_sheer" in item_ids, f"{pack_id}: 15D 丝袜缺失（若应存在）") if pack_id == "urban_chic" else None
        if pack_id == "urban_chic":
            s52 = [s for s in pack_sets if s["id"] == "uc_set_vacuum_double_breasted_blazer_dress"]
            check(len(s52) == 1, "urban_chic: S52 套装缺失")
            if s52:
                check(s52[0]["recipe"].get("hosiery_id") == "hos_15d_black_sheer",
                      "S52: hosiery_id 未挂 hos_15d_black_sheer")
                check(s52[0]["recipe"].get("accessory_ids") == ["acc_gold_glasses"],
                      "S52: accessory_ids 未收敛为 acc_gold_glasses")
            s53 = [s for s in pack_sets if s["id"] == "uc_set_satin_slit_blouse_leather_pencil"]
            check(len(s53) == 1, "urban_chic: S53 套装缺失")
            if s53:
                check(s53[0]["recipe"].get("bottom_id") == "uc_bo_high_waist_leather_pencil",
                      "S53: bottom_id 双留指向错误")
            leather = [i for i in items if i["id"] == "uc_bo_high_waist_leather_pencil"]
            check(leather and leather[0]["meta"].get("hasSlit") is False,
                  "S53: uc_bo_high_waist_leather_pencil hasSlit 应为 false")
            older = [i for i in items if i["id"] == "bot_black_leather_pencil"]
            check(older and older[0]["meta"].get("hasSlit") is True,
                  "S53: bot_black_leather_pencil hasSlit 应为 true（双留）")

        if pack_id == "resort_swimwear":
            s41 = [s for s in pack_sets if s["id"] == "rs_set_wet_silk_shirt_over_black_bikini"]
            check(s41 and s41[0]["recipe"].get("bottom_id") is None, "S41: bottom_id 未置空")
            s42 = [s for s in pack_sets if s["id"] == "rs_set_soaked_organza_sarong_white_bikini"]
            check(s42 and s42[0]["recipe"].get("bottom_id") == "rs_bo_soaked_organza_sarong",
                  "S42: 纱丽底装被置空")

        if pack_id == "haute_couture":
            for set_id, piece_id in (
                ("hc_set_feather_angel_wing_corset", "hc_ac_feather_angel_wings"),
                ("hc_set_black_gold_crystal_mesh_bustier", None),
            ):
                found = [s for s in pack_sets if s["id"] == set_id]
                check(bool(found), f"haute_couture: {set_id} 缺失")
                if found:
                    check(found[0]["recipe"].get("bottom_id") is None,
                          f"{set_id}: bottom_id 未置空且未捏造底装")
                    if piece_id:
                        check(piece_id in found[0]["recipe"].get("accessory_ids", []),
                              f"{set_id}: 天使翼未挂配饰槽")

        # scenes
        pack_scenes = scenes_payload.get("scenes", [])
        check(len(pack_scenes) == exp_scenes, f"{pack_id}: 场景副本 {len(pack_scenes)} != {exp_scenes}")
        total_scene_copies += len(pack_scenes)
        scene_group_ids = {g["id"] for g in scenes_payload.get("groups", [])}
        for sc in pack_scenes:
            check(sc.get("group_id") in scene_group_ids, f"{pack_id}: 场景 {sc['id']} group_id 悬空")
            check(bool(sc.get("value")), f"{pack_id}: 场景 {sc['id']} value 为空")
            all_scene_labels.add(sc["label"])
        check(len({sc["id"] for sc in pack_scenes}) == len(pack_scenes),
              f"{pack_id}: 包内场景 id 重复")
        ok(
            f"{pack_id}: sets={len(pack_sets)} scenes={len(pack_scenes)} items={len(items)} "
            f"enabled={manifest.get('enabled')} order={manifest.get('order')}"
        )

    # ---------------- 全局汇总 ----------------
    check(total_items == 643, f"全库单品总数 {total_items} != 643")
    check(total_sets == 97, f"全库套装总数 {total_sets} != 97")
    check(len(set(set_ids_seen)) == 97, "套装 id 存在跨包重复")
    check(total_scene_copies == 69, f"场景副本总数 {total_scene_copies} != 69")
    check(len(all_scene_labels) == 65, f"唯一场景数 {len(all_scene_labels)} != 65")
    check(enabled_true == ["urban_chic", "intimate_boudoir", "ethnic_exotic"],
          f"enabled 包集合不符: {enabled_true}")
    check(sorted(orders) == list(range(10, 100, 10)), f"pack order 序列不符: {orders}")
    ok(f"全库对账：643 items / 97 sets / 69 场景副本（65 唯一）/ enabled 3 包")

    # atomic_set 总数 54
    atomic_total = 0
    for pack_id in EXPECT:
        for s in read_json(os.path.join(PACKS, pack_id, "sets.json"))["sets"]:
            atomic_total += 1 if s.get("atomic_set") else 0
    check(atomic_total == 54, f"atomic_set 总数 {atomic_total} != 54")
    ok(f"atomic_set 54 套")

    # ---------------- vault ----------------
    vault_items = read_json(os.path.join(VAULT, "items.json"))
    vault_scenes = read_json(os.path.join(VAULT, "scenes.json"))
    check(vault_items.get("items") == [], "vault/items.json 非空结构")
    check(vault_scenes.get("scenes") == [], "vault/scenes.json 非空结构")
    check(os.path.isdir(os.path.join(VAULT, "thumbs")), "vault/thumbs 缺失")
    check(os.path.isfile(os.path.join(VAULT, "thumbs", ".gitkeep")), "vault/thumbs/.gitkeep 缺失")
    ok("vault 空结构 + thumbs/.gitkeep 就位")

    # ---------------- 旧资产零改动 ----------------
    for path in ("api/data/assets", "api/data/faces"):
        result = subprocess.run(
            ["git", "status", "--porcelain", "--", path],
            cwd=ROOT, capture_output=True, text=True, encoding="utf-8",
        )
        check(result.returncode == 0, f"git status 对 {path} 失败")
        check(result.stdout.strip() == "", f"{path} 存在未提交改动: {result.stdout.strip()[:200]}")
    ok("旧 assets/photography 与 faces 保持 Git 干净（零改动）")

    print("-" * 72)
    if failures:
        print(f"{len(failures)} 项失败 / {checks} 项检查")
        for f in failures:
            print(f"  - {f}")
        return 1
    print(f"ALL PASS  ({checks} 项检查)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

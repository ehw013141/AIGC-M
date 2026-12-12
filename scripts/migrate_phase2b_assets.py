# -*- coding: utf-8 -*-
"""Phase 2B 资产迁移：把 `api/data/assets/photography/` 旧资产按冻结计划
`docs/phase2a_asset_migration_plan.md` 拆成 Core / Packs / Vault 三层结构。

一次性历史迁移脚本（旧源目录已于 Batch 4 退役，仅留档备查），正常开发无需再跑。
当前默认启用 4 包：urban_chic / intimate_boudoir / ethnic_exotic / neo_chinese。

可复跑（仅迁移期使用）：
    python scripts/migrate_phase2b_assets.py

只写 `api/data/core/`、`api/data/packs/`、`api/data/vault/` 三个新目录，
不修改任何旧资产、前端文件、`.env` 或 faces 库。
"""
from __future__ import annotations

import collections
import copy
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "api", "data", "assets", "photography")
CORE = os.path.join(ROOT, "api", "data", "core")
PACKS = os.path.join(ROOT, "api", "data", "packs")
VAULT = os.path.join(ROOT, "api", "data", "vault")
PLAN = os.path.join(ROOT, "docs", "phase2a_asset_migration_plan.md")
SCHEMA_VERSION = "2.0.0"
UPDATED_AT = "2026-12-11T00:00:00"

SLOTS = ["inner_top", "outerwear", "bottom", "hosiery", "footwear", "accessories"]
SLOT_ZH = {
    "inner_top": "上衣",
    "outerwear": "外套",
    "bottom": "下装",
    "hosiery": "袜品",
    "footwear": "鞋履",
    "accessories": "配饰",
}
SLOT_ABBR = {
    "inner_top": "in",
    "outerwear": "ou",
    "bottom": "bo",
    "hosiery": "ho",
    "footwear": "fo",
    "accessories": "ac",
}
ID_PREFIX_SLOT = {
    "in": "inner_top",
    "ou": "outerwear",
    "bo": "bottom",
    "ho": "hosiery",
    "fo": "footwear",
    "ac": "accessories",
}
OLD_ID_SLOT = {
    "top": "inner_top",
    "out": "outerwear",
    "bot": "bottom",
    "hos": "hosiery",
    "foot": "footwear",
    "acc": "accessories",
}
PACK_PREFIX = {
    "urban_chic": "uc",
    "intimate_boudoir": "ib",
    "ethnic_exotic": "ee",
    "neo_chinese": "nc",
    "anime_cosplay": "ac",
    "haute_couture": "hc",
    "daily_casual": "dc",
    "resort_swimwear": "rs",
    "sport_ballet": "sb",
}
PACK_META = {
    "urban_chic": dict(
        name="都市御姐与制服诱惑",
        subtitle="Urban Chic · Tailored Allure",
        description="都市御姐、通勤制服与西装裙的锋利剪裁，强调贴身廓形与高跟气场。",
        enabled=True,
        order=10,
        tags=["都市", "御姐", "制服", "西装", "街拍"],
    ),
    "intimate_boudoir": dict(
        name="纯欲私享 / 极致曲线",
        subtitle="Intimate Boudoir · Sculpted Curves",
        description="私房氛围的针织、蕾丝与鱼骨束腰，聚焦曲线张力与柔软居家光。",
        enabled=True,
        order=20,
        tags=["私房", "纯欲", "针织", "蕾丝", "曲线"],
    ),
    "ethnic_exotic": dict(
        name="全球民族 + 东方异域",
        subtitle="Ethnic Exotic · World Heritage",
        description="和服、纱丽、弗拉明戈等民族服饰与异域古建实景的组合。",
        enabled=True,
        order=30,
        tags=["民族", "异域", "和服", "纱丽", "古建"],
    ),
    "neo_chinese": dict(
        name="旗袍与新中式高定",
        subtitle="Neo-Chinese · Qipao Couture",
        description="旗袍、新中式礼裙与传统东方场景，覆盖老上海到江南茶室。",
        enabled=False,
        order=40,
        tags=["新中式", "旗袍", "东方", "高定", "江南"],
    ),
    "anime_cosplay": dict(
        name="Cosplay 角色高定",
        subtitle="Anime Cosplay · Character Couture",
        description="哥特洛丽塔、女仆、赛博战术与漫展影棚角色造型。",
        enabled=False,
        order=50,
        tags=["Cosplay", "哥特", "女仆", "赛博", "二次元"],
    ),
    "haute_couture": dict(
        name="高定晚宴 / 维密 / 红毯",
        subtitle="Haute Couture · Red Carpet",
        description="礼服、秀场与红毯高定，覆盖晚宴、颁奖礼与时装周 T 台。",
        enabled=False,
        order=60,
        tags=["高定", "礼服", "红毯", "秀场", "晚宴"],
    ),
    "daily_casual": dict(
        name="真实日常与市井生活",
        subtitle="Daily Casual · Lived-In Reality",
        description="市井日常的衬衫、牛仔与运动鞋，强调真实生活场景与随手抓拍。",
        enabled=False,
        order=70,
        tags=["日常", "市井", "基础款", "通勤", "生活"],
    ),
    "resort_swimwear": dict(
        name="泳装与海滩度假",
        subtitle="Resort Swimwear · Coastal Escape",
        description="连体泳衣、比基尼与度假长裙，搭配海岛、泳池与沙滩场景。",
        enabled=False,
        order=80,
        tags=["泳装", "度假", "海岛", "沙滩", "泳池"],
    ),
    "sport_ballet": dict(
        name="蜜桃运动与芭蕾形体",
        subtitle="Sport Ballet · Sculpt & Tone",
        description="运动内衣、瑜伽裤与芭蕾形体连体衣，覆盖形体房与网球场。",
        enabled=False,
        order=90,
        tags=["运动", "芭蕾", "瑜伽", "形体", "蜜桃"],
    ),
}

# 用户 2026-12-11 领域裁决：S52 两件套的逐件 value 与 meta（禁跨槽串词）。
PIECE_OVERRIDES = {
    "uc_ou_vacuum_double_breasted_blazer": {
        "label": "法式双排扣真空西装外套",
        "category": "西装外套",
        "value": (
            "bespoke ivory heavyweight crepe double-breasted blazer worn "
            "bare-skin underneath, sharp peaked lapels plunging to the sternum, waist "
            "darted tightly with gold lion-head buttons pulling with subtle horizontal "
            "tension creases across the full chest"
        ),
        "meta": {
            "thickness": "medium",
            "length": "hip",
            "closedNeckline": "v_lapel",
            "material": "crepe",
        },
    },
    "uc_bo_blazer_dress_skirt": {
        "label": "象牙白西装裙配套半身包臀裙",
        "category": "包臀裙",
        "value": (
            "matching ivory heavyweight crepe high-waisted fitted mini skirt, clean "
            "waistband sculpting the waist and hips, worn bare-skin underneath"
        ),
        "meta": {
            "kind": "mini_skirt",
            "waistRise": "high",
            "hasSlit": False,
            "material": "crepe",
        },
    },
    "uc_in_satin_slit_blouse": {
        "label": "香槟丝缎修身开叉衬衫",
        "category": "衬衫",
        "value": (
            "glossy pearl-champagne stretch-silk fitted button-down blouse, distinct "
            "horizontal tension pull lines between the bust buttons due to full chest volume"
        ),
        "meta": {
            "fit": "fitted",
            "thickness": "thin",
            "opacity": "opaque",
            "neckline": "open",
            "length": "regular",
            "material": "silk",
            "hasStrap": False,
        },
    },
    "uc_bo_high_waist_leather_pencil": {
        "label": "哑光黑高腰包臀皮裙（开叉版）",
        "category": "包臀裙",
        "value": (
            "high-waisted matte-black lambskin leather pencil skirt, supple leather "
            "sculpting the waist and hips"
        ),
        "meta": {
            "kind": "mini_skirt",
            "waistRise": "high",
            "hasSlit": False,
            "material": "leather",
        },
    },
    # 拆件中的配饰件：整段丢弃 `accessorized with` 会把它们一起丢掉，必须逐件给原句。
    "hc_ac_feather_angel_wings": {
        "label": "纯白真羽天使巨翼",
        "category": "颈饰",
        "value": (
            "white real-feather angel wings with layered goose feathers and individually "
            "shaped barb texture, feather edges catching cool runway light"
        ),
        "meta": {"zone": "neck"},
    },
    "hc_in_white_feather_lace_corset": {
        "label": "纯白蕾丝鱼骨胸衣",
        "category": "束腰短衫",
        "value": (
            "a fitted lace corset and high-cut silk brief, fine boned structure and soft "
            "ivory ribbon ties"
        ),
        "meta": {
            "fit": "fitted",
            "thickness": "thin",
            "opacity": "semi_sheer",
            "neckline": "strapless",
            "length": "cropped",
            "material": "silk_lace",
            "hasStrap": False,
        },
    },
    "uc_ac_metal_choker_necklace": {
        "label": "银链条颈圈",
        "category": "颈饰",
        "value": "layered silver chain choker",
        "meta": {"zone": "neck"},
    },
    "ee_ac_miao_silver_headdress": {
        "label": "苗银锤纹头冠",
        "category": "头饰",
        "value": (
            "a hammered silver headdress with dangling ornaments, layered silver neck "
            "rings, heavy silver bracelets and a woven sash at the waist"
        ),
        "meta": {"zone": "headwear"},
    },
    "ac_ac_guipure_lace_headpiece": {
        "label": "古比蕾丝女仆头饰",
        "category": "头饰",
        "value": "lace cuffs and a ribbon choker",
        "meta": {"zone": "headwear"},
    },
    "ac_ac_brass_goggles": {
        "label": "黄铜蒸汽朋克护目镜",
        "category": "头饰",
        "value": "brass goggles with smoked lenses",
        "meta": {"zone": "headwear"},
    },
    "ac_ac_lace_maid_headpiece": {
        "label": "白色蕾丝女仆发带",
        "category": "头饰",
        "value": "a white lace headband",
        "meta": {"zone": "headwear"},
    },
}

# 用户裁决：S41 / S84 / S85 不设底装；S42 保留欧根纱纱丽为底装。
NO_BOTTOM_SETS = {
    "rs_set_wet_silk_shirt_over_black_bikini",
    "hc_set_feather_angel_wing_corset",
    "hc_set_black_gold_crystal_mesh_bustier",
}

# 用户裁决：S52 的 15D 丝袜外挂既有人台单品、金丝眼镜留配饰槽（urban_chic 无同款金链项链，
# 不新造单品、不跨包引用，原句保留在 set.value 内）。
SET_RECIPE_OVERRIDES = {
    "uc_set_vacuum_double_breasted_blazer_dress": {
        "hosiery_id": "hos_15d_black_sheer",
        "accessory_ids": ["acc_gold_glasses"],
    },
}

# 多件套逐件 value：逐套人工拆分，能逐字取自原句的全部逐字保留；
# 原句自身不含该件（如 S52 西装裙、旗袍改短裙）时，只用原句词根补最小结构词，不软化不跨槽。
SPLIT_VALUE_OVERRIDES = {
    # --- urban_chic ---
    "uc_ou_cropped_biker_leather": {
        "value": (
            "cropped distressed black calfskin biker jacket worn open, heavy silver "
            "asymmetrical zippers and lapels framing the pronounced bust projection and "
            "toned bare waist"
        ),
    },
    "uc_in_black_lace_bustier_cami": {
        "value": "a sheer black French lace underwire bralette bustier",
    },
    "uc_in_sheer_lace_corset_belt": {
        "value": (
            "fitted black semi-sheer mesh-paneled long-sleeve top, cinched by a black sheer "
            "Chantilly-lace lace-up shaping corset-belt half-skirt worn as an apron overlay, "
            "connected to black garter-belt-clipped vintage Chantilly lace thigh-high stockings"
        ),
    },
    # --- intimate_boudoir ---
    "ib_ou_butter_openwork_crochet_knit": {
        "value": (
            "butter-yellow hand-crocheted openwork knit cover-up with relaxed dropped "
            "shoulders and geometric openwork stitches, warm morning light filtering "
            "through the crochet gaps and translucent silk layers"
        ),
    },
    "ib_in_ivory_bias_silk_slip": {
        "value": (
            "an ivory slim bias-cut 19-momme mulberry silk thin-strap slip top and matching "
            "high-waisted silk shorts"
        ),
    },
    # --- ethnic_exotic ---
    "ee_in_miao_embroidered_top": {
        "value": "fitted dark jacket with wax-resist patterns",
    },
    "ee_bo_miao_pleated_skirt": {
        "category": "百褶裙",
        "value": (
            "hand-embroidered Miao pleated skirt in indigo and black cotton with dense "
            "geometric embroidery, a woven sash at the waist"
        ),
    },
    "ee_ac_miao_silver_headdress": {
        "label": "苗银锤纹头冠",
        "category": "头饰",
        "value": "a hammered silver headdress with dangling ornaments",
        "meta": {"zone": "headwear"},
    },
    # --- neo_chinese ---
    "nc_bo_rouge_georgette_slit_skirt": {
        "value": (
            "a whisper-thin translucent rouge silk-georgette qipao skirt with a high thigh "
            "slit"
        ),
    },
    "nc_ou_tang_gold_brocade_wide_sleeve": {
        "value": "a sheer ivory silk-gauze wide-sleeved outer robe",
    },
    "nc_in_tang_gold_brocade_bustier": {
        "value": (
            "structured embroidered silk moxiong bustier supporting and lifting the full "
            "bust hemispheres"
        ),
    },
    "nc_bo_chest_high_pleated_skirt": {
        "category": "百褶裙",
        "value": (
            "opulent Tang-dynasty inspired crimson-and-gold silk brocade high-waisted ruqun "
            "skirt, silk ribbon tied tightly directly beneath the underbust crease to "
            "accentuate chest projection"
        ),
    },
    "nc_in_dunhuang_sheer_wrap_top": {
        "value": (
            "ethereal vermilion, teal, and gold-leaf printed silk-chiffon Dunhuang celestial "
            "dancer ensemble, intricately embroidered silk brocade sweetheart bandeau bodice "
            "supporting the bust with dangling golden bead tassels beneath the underbust, "
            "sheer flowing silk scarves"
        ),
    },
    "nc_bo_dunhuang_flowing_skirt": {
        "value": "a low-rise draped skirt revealing a slender waist",
    },
    # --- anime_cosplay ---
    "ac_in_velvet_lace_maid_bodice": {
        "value": (
            "fitted black velvet bodice with heavy corded guipure lace trim, puffed sleeves"
        ),
    },
    "ac_bo_layered_lace_maid_skirt": {
        "value": "a layered white apron, a wide skirt with reinforced pleats",
    },
    "ac_ou_navy_cloak": {
        "label": "拉丝银甲与藏青披风女骑士战袍 · 大衣",
        "category": "大衣",
        "value": "navy wool cloak, vegetable-tanned leather straps and antique brass buckles",
        "meta": {
            "thickness": "heavy",
            "length": "hip",
            "closedNeckline": "collar",
            "material": "wool",
        },
    },
    "ac_in_brushed_steel_armor_cuirass": {
        "value": (
            "brushed steel cuirass and pauldrons, chainmail sleeves and a fitted quilted "
            "gambeson, worn greaves and leather gloves, metal surfaces carrying fine hammer "
            "marks and practical wear"
        ),
    },
    "ac_in_shrine_maiden_kosode": {
        "value": (
            "crimson-and-white silk shrine maiden outfit with a fitted white kosode, small "
            "gold cord accents and a traditional paper charm"
        ),
    },
    "ac_bo_crimson_hakama_skirt": {
        "category": "百褶裙",
        "value": "wide red hakama, crisp pleats and a structured waistband",
    },
    "ac_ou_wool_gold_trim_cloak": {
        "value": (
            "charcoal wool cloak with gold embroidered trim and a deep hood, brass buttons, "
            "heavy wool with visible weave and natural folds"
        ),
    },
    "ac_bo_academy_pleated_skirt": {
        "category": "百褶裙",
        "value": "a pleated plaid skirt, ribbed socks",
    },
    "ac_in_black_white_lace_maid_bodice": {
        "value": (
            "black-and-white color-blocked cotton-sateen tea dress with a rounded Peter Pan "
            "collar, gently puffed short sleeves and a darted fitted bodice, trimmed with "
            "layered white scalloped lace along the collar"
        ),
    },
    "ac_bo_maid_apron_skirt": {
        "value": (
            "layered white scalloped lace along the hem, cinched at the waist by a "
            "double-layer white ruffled lace half-apron tied into a crisp satin bow"
        ),
    },
    "ac_in_mandarin_collar_maid_top": {
        "value": (
            "a cropped jacquard satin short top with an altered mandarin collar, a diagonal "
            "front closure fastened by hand-knotted silk pankou frog buttons and lightly "
            "structured shoulders"
        ),
    },
    "ac_bo_maid_skirt": {
        "value": (
            "a flared ruffled micro short skirt and a white scalloped lace half-apron tied "
            "at the waist"
        ),
    },
    # --- haute_couture ---
    "hc_in_burgundy_draped_velvet_bodice": {
        "value": (
            "burgundy stretch-velvet draped cocktail bodice with diagonal ruched folds "
            "wrapping the fitted bodycon silhouette, a dipped cowl neckline, soft "
            "light-absorbing velvet sheen along the bust"
        ),
    },
    "hc_bo_burgundy_velvet_slit_midi": {
        "category": "长裙",
        "value": (
            "burgundy stretch-velvet draped cocktail midi skirt with a high front slit, "
            "diagonal ruched folds"
        ),
    },
    "hc_fo_platform_t_strap_heel": {
        "value": "black platform stiletto T-strap evening sandals",
    },
    "hc_ou_crimson_ostrich_feather_cape": {
        "value": (
            "crimson ostrich-feather cape with dense layered plumes and soft barb texture, "
            "feather volume framing the shoulders and falling in a soft arc"
        ),
    },
    "hc_in_crimson_velvet_high_cut_bodysuit": {
        "value": "a black velvet high-cut bodysuit with fine boning, thin straps and a low back",
    },
    # --- resort_swimwear ---
    "rs_in_emerald_underwire_gold_chain_top": {
        "value": (
            "opulent emerald-green Italian shimmer-velvet and spandex underwire demi-cup "
            "bikini, anatomical structured half-cups lifting the heavy bust volume upward "
            "with gleaming 18k gold link chains replacing the shoulder and hip straps, "
            "subtle skin indentation where the gold chains bear the downward bust load"
        ),
    },
    "rs_bo_emerald_gold_chain_bottom": {
        "value": "high-leg Brazilian cut bottoms with gleaming 18k gold link chains replacing the hip straps",
    },
    "rs_ou_wet_sheer_silk_shirt": {
        "value": (
            "water-soaked semi-translucent ivory mulberry silk boyfriend shirt worn "
            "unbuttoned and clinging wetly to the shoulders and ribcage, wet silk adhering "
            "second-skin tight to the curves with warm skin tone and crisp black bikini "
            "strap contours showing through, glistening water droplets beading across the "
            "collarbone and upper chest swell"
        ),
    },
    "rs_in_black_string_bikini_top": {
        "value": "a jet-black micro-triangle string bikini",
    },
    "rs_bo_soaked_organza_sarong": {
        "value": (
            "a whisper-thin translucent champagne silk-organza pareo sarong wrapped loosely "
            "around the hips and trailing in the water, wet translucent organza clings to "
            "the waist and thighs"
        ),
        "meta": {
            "kind": "long_skirt",
            "waistRise": "mid",
            "hasSlit": False,
            "material": "silk",
        },
    },
    "rs_in_white_string_bikini_top": {
        "value": "ultra-minimalist sunlit-white micro string bikini",
    },
    "rs_in_midnight_latex_sling_top": {
        "value": (
            "provocative high-fashion midnight-black molded liquid-latex micro bikini with "
            "high-tension elastic sling straps and a central chrome ring connector, "
            "mirror-like specular highlights mapping the exact 3D hemisphere of the bust "
            "apex and sharp underbust shadow fold, visible strap indentation along the soft "
            "curves"
        ),
    },
    "rs_bo_midnight_latex_bikini_bottom": {
        "value": "midnight-black molded liquid-latex micro bikini bottoms",
    },
    # --- sport_ballet ---
    "sb_bo_peach_compression_leggings": {
        "value": (
            "high-waisted scrunch-bum yoga leggings, moisture-wicking matte-sheen fabric "
            "sculpting the waist-to-hip ratio"
        ),
    },
    "sb_in_pilates_wrap_crop_top": {
        "value": (
            "a deep V-neck long-sleeve wrap crop top that cinches tightly beneath the "
            "underbust crease, ultra-soft matte fabric stretching tautly across the bust "
            "hemispheres"
        ),
    },
    "sb_bo_booty_shorts": {
        "value": (
            "high-waisted compression biker shorts, ultra-soft matte fabric framing a toned "
            "midriff"
        ),
    },
}
PIECE_OVERRIDES.update(SPLIT_VALUE_OVERRIDES)


def read_json(path, default=None):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")


def slot_of_item_id(item_id: str):
    match = re.match(r"^[a-z]{2}_(in|ou|bo|ho|fo|ac)_", item_id)
    if match:
        return ID_PREFIX_SLOT[match.group(1)]
    return OLD_ID_SLOT.get(item_id.split("_")[0])


# ---------------------------------------------------------------- plan parsing


def parse_plan():
    with open(PLAN, "r", encoding="utf-8") as fh:
        lines = fh.read().split("\n")

    item_rows = []
    cur_slot = None
    for line in lines:
        match = re.match(r"^### 5\.\d+ (inner_top|outerwear|bottom|hosiery|footwear|accessories)", line)
        if match:
            cur_slot = match.group(1)
            continue
        if line.startswith("## ") and not line.startswith("### 5."):
            cur_slot = None
        if cur_slot and line.startswith("|"):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) < 5 or not re.match(r"^\d+$", cells[0]):
                continue
            item_id = re.search(r"`([^`]+)`", cells[1]).group(1)
            packs = re.findall(r"`([a-z_]+)`", cells[3])
            item_rows.append(
                dict(slot=cur_slot, id=item_id, label=cells[2], packs=packs, status=cells[4])
            )

    sets = []
    cur_pack = None
    for line in lines:
        match = re.match(r"^### 4\.\d+ `([a-z_]+)`", line)
        if match:
            cur_pack = match.group(1)
            continue
        if line.startswith("## ") and not line.startswith("### 4."):
            cur_pack = None
        if cur_pack and line.startswith("|"):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) < 6 or not re.match(r"^\d+$", cells[0]):
                continue
            set_id = re.search(r"`([^`]+)`", cells[2]).group(1)
            spec = cells[4]
            scene = re.search(r"`([^`]+)`", cells[5])
            pieces = []
            for part in spec.split("<br>"):
                part = re.sub(r"replaces:.*", "", part)
                found = re.search(r"`([^`]+)`", part)
                if not found:
                    continue
                piece_id = found.group(1)
                explicit = re.match(r"^(in|ou|bo|ho|fo|ac):(.+)$", piece_id)
                slot = None
                if explicit:
                    slot = ID_PREFIX_SLOT[explicit.group(1)]
                    piece_id = explicit.group(2)
                pieces.append(
                    dict(
                        id=piece_id,
                        slot=slot or slot_of_item_id(piece_id),
                        reused="复用" in part,
                    )
                )
            replaces = []
            found = re.search(r"replaces:\s*`\[([^\]]*)\]`", spec)
            if found:
                replaces = [
                    ID_PREFIX_SLOT[x.strip()] for x in found.group(1).split(",") if x.strip()
                ]
            sets.append(
                dict(
                    num=int(cells[0]),
                    pack=cur_pack,
                    name=cells[1],
                    id=set_id,
                    type=cells[3],
                    pieces=pieces,
                    replaces=replaces,
                    scene=scene.group(1) if scene else None,
                )
            )

    scene_rows = []
    cur_group = None
    for line in lines:
        match = re.match(r"^### 6\.(\d+) ", line)
        if match:
            cur_group = int(match.group(1))
            continue
        if line.startswith("## ") and not line.startswith("### 6."):
            cur_group = None
        if cur_group and line.startswith("|"):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) < 4 or not re.match(r"^\d+$", cells[0]):
                continue
            scene_id = re.search(r"`([^`]+)`", cells[2]).group(1)
            packs = re.findall(r"`([a-z_]+)`", cells[3].split("（")[0])
            scene_rows.append(dict(group_no=cur_group, label=cells[1], id=scene_id, packs=packs))

    # 详情块：每组 / 每套的原 value 与 set 名称
    detail_values = {}
    detail_groups = {}
    cur_group_label = None
    cur_num = None
    collecting = False
    buffer = []
    for line in lines:
        group_match = re.match(r"^##### 原组：(.*)$", line)
        if group_match:
            cur_group_label = group_match.group(1).strip()
            continue
        set_match = re.match(r"^\*\*S(\d+) · (.*)\*\*$", line)
        if set_match:
            if cur_num is not None and buffer:
                detail_values[cur_num] = " ".join(buffer).strip()
            cur_num = int(set_match.group(1))
            detail_groups[cur_num] = cur_group_label
            buffer = []
            collecting = False
            continue
        if cur_num is not None and line.startswith("- **原 value"):
            collecting = True
            continue
        if collecting:
            if line.startswith(">"):
                buffer.append(line.lstrip("> ").rstrip())
            elif line.strip() == "" and buffer:
                collecting = False
            elif line.startswith("#") or line.startswith("**S"):
                collecting = False
    if cur_num is not None and buffer:
        detail_values[cur_num] = " ".join(buffer).strip()

    presets = []
    for line in lines:
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) >= 5 and re.match(r"^\d+$", cells[0]):
            outfit = re.search(r"`(outfit_preset_[^`]+)`", cells[1])
            pack = re.search(r"`([a-z_]+)`", cells[3])
            if outfit and pack:
                presets.append(dict(id=outfit.group(1), label=cells[2], pack=pack.group(1)))
    return item_rows, sets, scene_rows, detail_values, detail_groups, presets


# ------------------------------------------------------- value/meta inference

ACCESSORY_WORDS = {
    "accessorized",
    "necklace",
    "earrings",
    "earring",
    "choker",
    "watch",
    "bracelet",
    "ring",
    "rings",
    "glasses",
    "sunglasses",
    "headband",
    "clip",
    "scarf",
    "beret",
    "cap",
    "hat",
    "anklet",
    "pendant",
    "cuff",
    "stud",
    "hoop",
    "ear",
}
SLOT_WORDS = {
    "outerwear": {
        "jacket",
        "blazer",
        "coat",
        "cardigan",
        "trench",
        "cape",
        "parka",
        "overcoat",
        "kimono",
    },
    "bottom": {
        "skirt",
        "trousers",
        "pants",
        "jeans",
        "shorts",
        "leggings",
        "sarong",
        "pencil",
        "culottes",
    },
    "hosiery": {
        "stocking",
        "stockings",
        "tights",
        "pantyhose",
        "socks",
        "thigh-high",
        "thigh-highs",
        "garter",
    },
    "footwear": {
        "boots",
        "boot",
        "heels",
        "pumps",
        "sneakers",
        "trainers",
        "loafers",
        "sandals",
        "mules",
        "flats",
        "stilettos",
    },
    "inner_top": {
        "dress",
        "gown",
        "shirt",
        "blouse",
        "top",
        "camisole",
        "bodysuit",
        "corset",
        "bustier",
        "bra",
        "slip",
        "sweater",
        "knit",
        "turtleneck",
        "qipao",
        "cheongsam",
        "sari",
        "yukata",
        "robe",
        "tank",
        "tee",
        "vest",
        "swimsuit",
        "monokini",
        "onepiece",
        "rashguard",
    },
}


def _word_hits(text, words):
    lowered = " " + re.sub(r"[^a-z0-9-]+", " ", (text or "").lower()) + " "
    return sum(1 for w in words if f" {w} " in lowered or f" {w}s " in lowered)


LEAD_RE = re.compile(
    r"^(?:paired with|worn (?:open )?over|tucked into|layered over|under|over)\s+", re.IGNORECASE
)
SPLIT_WARNINGS: list = []


def _garment_clauses(value):
    """按分句切分原 value，整段丢弃 `accessorized with ...` 配饰从句（不串进服装描述）。"""
    clauses = []
    for seg in re.split(r";\s*", value or ""):
        seg = seg.strip()
        if not seg:
            continue
        if seg.lower().startswith("accessorized"):
            continue
        for part in re.split(r",\s+", seg):
            part = part.strip().rstrip(".")
            if part:
                clauses.append(part)
    return clauses


def split_set_value(value, slots_needed, set_id=""):
    """把原套装的英文 value 按槽位拆成逐件描述。

    规则：原句按 `paired with` 分组 → 每组按关键词归属槽位 → 每个分句只归一件，
    不复制、不软化、不写入配饰从句；无法归属的分句流入 SPLIT_WARNINGS 供人工复核。
    """
    value = (value or "").strip()
    if not value:
        return {slot: "" for slot in slots_needed}
    if len(slots_needed) == 1:
        return {slots_needed[0]: value}

    groups = []
    current = []
    for clause in _garment_clauses(value):
        if re.match(r"^(?:and\s+)?paired with\b", clause, re.IGNORECASE):
            if current:
                groups.append(current)
            current = [re.sub(r"^(?:and\s+)?paired with\s+", "", clause, flags=re.IGNORECASE)]
        else:
            current.append(clause)
    if current:
        groups.append(current)

    assignment = {}
    pending = list(slots_needed)
    for index, group in enumerate(groups):
        text = ", ".join(group)
        scores = {slot: _word_hits(text, SLOT_WORDS[slot]) for slot in pending}
        if not scores:
            break
        best = max(scores, key=lambda slot: (scores[slot], -pending.index(slot)))
        if scores[best] == 0:
            continue
        assignment[index] = best
        pending.remove(best)
    for index in range(len(groups)):
        if index in assignment or not pending:
            continue
        assignment[index] = pending.pop(0)

    result = {slot: "" for slot in slots_needed}
    for index, group in enumerate(groups):
        slot = assignment.get(index)
        if not slot:
            continue
        text = ", ".join(
            LEAD_RE.sub("", clause).strip() for clause in group if clause.strip()
        ).strip(", ")
        result[slot] = f"{result[slot]}, {text}".strip(", ") if result[slot] else text
    for slot in slots_needed:
        if not result[slot]:
            SPLIT_WARNINGS.append((set_id, slot, value[:70]))
    for slot in slots_needed:
        if not result[slot]:
            SPLIT_WARNINGS.append((set_id, slot, value[:70]))
    return result

MATERIAL_MAP = [
    (("lace",), "silk_lace"),
    (("crepe",), "crepe"),
    (("silk", "satin", "charmeuse", "taffeta", "organza"), "silk"),
    (("leather", "lambskin", "patent"), "leather"),
    (("denim",), "denim"),
    (("knit", "ribbed", "cashmere", "wool", "mohair", "angora", "tweed"), "knit"),
    (("linen",), "linen"),
    (("velvet",), "velvet"),
    (("mesh", "net", "fishnet"), "stretch"),
    (("cotton", "poplin", "jersey", "flannel", "twill"), "cotton"),
    (("latex", "spandex", "stretch", "elastane"), "stretch"),
]


def infer_material(text):
    lowered = (text or "").lower()
    for keys, material in MATERIAL_MAP:
        if any(k in lowered for k in keys):
            return material
    return "stretch"


def infer_meta(slot, category, value):
    lowered = (value or "").lower()
    if slot == "inner_top":
        fit = "tight" if any(k in lowered for k in ("bodycon", "fitted", "second-skin", "slim")) else (
            "loose" if any(k in lowered for k in ("oversized", "relaxed", "loose")) else "fitted"
        )
        thickness = "thin" if any(k in lowered for k in ("sheer", "silk", "mesh", "lace", "chiffon")) else (
            "heavy" if any(k in lowered for k in ("velvet", "wool", "chunky")) else "medium"
        )
        opacity = "sheer" if any(k in lowered for k in ("transparent", "see-through")) else (
            "semi_sheer" if any(k in lowered for k in ("semi-sheer", "sheer", "lace", "organza", "mesh")) else "opaque"
        )
        if "strapless" in lowered or "tube top" in lowered:
            neckline = "strapless"
        elif any(k in lowered for k in ("plunging", "deep v", "deep-v", "halter", "v-neck")):
            neckline = "deep"
        elif any(k in lowered for k in ("turtleneck", "high neck", "mock neck")):
            neckline = "closed"
        else:
            neckline = "open"
        length = "cropped" if "cropped" in lowered else (
            "long" if any(k in lowered for k in ("long gown", "maxi", "floor-length")) else "regular"
        )
        return {
            "fit": fit,
            "thickness": thickness,
            "opacity": opacity,
            "neckline": neckline,
            "length": length,
            "material": infer_material(value),
            "hasStrap": any(k in lowered for k in ("strap", "spaghetti", "halter")),
        }
    if slot == "outerwear":
        thickness = "thin" if any(k in lowered for k in ("silk", "sheer", "organza")) else (
            "heavy" if any(k in lowered for k in ("wool", "down", "padded", "fur")) else "medium"
        )
        length = "cropped" if "cropped" in lowered else ("long" if any(k in lowered for k in ("long coat", "maxi", "floor")) else "hip")
        closed = "v_lapel" if any(k in lowered for k in ("lapel", "double-breasted", "blazer")) else (
            "high_closed" if any(k in lowered for k in ("high collar", "turtleneck")) else "collar"
        )
        return {
            "thickness": thickness,
            "length": length,
            "closedNeckline": closed,
            "material": infer_material(value),
        }
    if slot == "bottom":
        if any(k in lowered for k in ("trousers", "pants", "jeans")):
            kind = "pants"
        elif "shorts" in lowered or "culottes" in lowered:
            kind = "shorts"
        elif "leggings" in lowered:
            kind = "leggings"
        elif any(k in lowered for k in ("maxi", "floor-length", "long skirt")):
            kind = "long_skirt"
        elif any(k in lowered for k in ("midi", "knee-length")):
            kind = "midi_skirt"
        else:
            kind = "mini_skirt"
        if "high-waisted" in lowered or "high waist" in lowered:
            waist = "high"
        elif "low-rise" in lowered or "low waisted" in lowered:
            waist = "low"
        else:
            waist = "mid"
        return {
            "kind": kind,
            "waistRise": waist,
            "hasSlit": "slit" in lowered,
            "material": infer_material(value),
        }
    if slot == "hosiery":
        if any(k in lowered for k in ("pantyhose", "tights")):
            coverage = "full"
        elif "thigh-high" in lowered or "thigh high" in lowered:
            coverage = "thigh_high"
        elif "knee" in lowered:
            coverage = "knee_high"
        else:
            coverage = "ankle"
        return {"coverage": coverage, "denier": "sheer" if any(k in lowered for k in ("sheer", "denier")) else "opaque"}
    if slot == "footwear":
        if any(k in lowered for k in ("heel", "pump", "stiletto")):
            style = "formal"
        elif any(k in lowered for k in ("sneaker", "trainer", "running")):
            style = "sport"
        elif any(k in lowered for k in ("loafer", "mary jane", "oxford")):
            style = "preppy"
        elif any(k in lowered for k in ("boot", "biker", "combat")):
            style = "edgy"
        else:
            style = "casual_chic"
        return {"style": style}
    zone = "neck"
    if category == "耳饰":
        zone = "ear"
    elif category == "头饰":
        zone = "headwear"
    elif category == "眼镜":
        zone = "eyewear"
    elif category in ("腕表", "手饰"):
        zone = "hand"
    return {"zone": zone}


def infer_category(slot, value):
    lowered = (value or "").lower()
    if slot == "inner_top":
        if any(k in lowered for k in ("corset", "bustier", "boned")):
            return "束腰短衫"
        if any(k in lowered for k in ("camisole", "slip", "tank")):
            return "吊带背心"
        if any(k in lowered for k in ("blouse", "button-down", "shirt")):
            return "衬衫"
        if any(k in lowered for k in ("knit", "sweater", "turtleneck")):
            return "针织衫"
        if "sports bra" in lowered:
            return "运动内衣"
        if any(k in lowered for k in ("tee", "t-shirt", "hoodie")):
            return "卫衣T恤"
        return "连体衣"
    if slot == "outerwear":
        if any(k in lowered for k in ("blazer", "tailored")):
            return "西装外套"
        if any(k in lowered for k in ("cardigan", "knit")):
            return "针织开衫"
        if "leather" in lowered:
            return "皮夹克"
        if "denim" in lowered:
            return "牛仔外套"
        if any(k in lowered for k in ("trench", "coat")):
            return "风衣"
        if "apron" in lowered:
            return "围裙"
        return "大衣"
    if slot == "bottom":
        if any(k in lowered for k in ("trousers", "pants", "jeans")):
            return "长裤"
        if "shorts" in lowered:
            return "短裤"
        if "leggings" in lowered:
            return "瑜伽裤"
        if any(k in lowered for k in ("maxi", "floor-length", "long skirt", "sarong")):
            return "长裙"
        if any(k in lowered for k in ("pencil", "bodycon")):
            return "包臀裙"
        if "pleated" in lowered:
            return "百褶裙"
        return "短裙"
    if slot == "hosiery":
        if any(k in lowered for k in ("pantyhose", "tights")):
            return "丝袜"
        if "fishnet" in lowered or "mesh" in lowered:
            return "渔网袜"
        if "thigh-high" in lowered or "thigh high" in lowered:
            return "大腿袜"
        if "knee" in lowered:
            return "及膝袜"
        if "over-the-knee" in lowered or "otk" in lowered:
            return "过膝袜"
        return "短袜"
    if slot == "footwear":
        if any(k in lowered for k in ("boot", "biker")):
            return "靴履"
        if any(k in lowered for k in ("heel", "pump", "stiletto")):
            return "高跟鞋"
        if any(k in lowered for k in ("sneaker", "trainer", "running")):
            return "运动鞋"
        if any(k in lowered for k in ("loafer", "mary jane", "oxford")):
            return "乐福单鞋"
        return "凉拖鞋"
    if any(k in lowered for k in ("earring", "stud", "hoop")):
        return "耳饰"
    if "watch" in lowered:
        return "腕表"
    if any(k in lowered for k in ("glasses", "sunglasses")):
        return "眼镜"
    if any(k in lowered for k in ("headband", "hair clip", "beret", "hat", "cap")):
        return "头饰"
    if any(k in lowered for k in ("bracelet", "ring", "cuff", "bangle")):
        return "手饰"
    return "颈饰"


def build_new_piece(set_row, piece, value_map):
    slot = piece["slot"]
    override = PIECE_OVERRIDES.get(piece["id"]) or {}
    set_values = value_map.setdefault(set_row["id"], {})
    if not set_values:
        covered = {
            p["slot"]
            for p in set_row["pieces"]
            if p["reused"] or p["id"] in PIECE_OVERRIDES
        }
        split = split_set_value(
            set_row["value"],
            sorted({p["slot"] for p in set_row["pieces"] if p["slot"] != "accessories"}),
            set_row["id"],
        )
        SPLIT_WARNINGS[:] = [w for w in SPLIT_WARNINGS if w[0] != set_row["id"]]
        for missing_slot, text in split.items():
            if not text and missing_slot not in covered:
                SPLIT_WARNINGS.append((set_row["id"], missing_slot, set_row["value"][:70]))
        set_values.update(split)
        set_values["accessories"] = ""
    value = override.get("value") or set_values.get(slot) or set_row["value"]
    category = (override or {}).get("category") or infer_category(slot, value)
    if set_row["type"] == "atomic_set":
        label = (override or {}).get("label") or set_row["zh"]
    else:
        label = (override or {}).get("label") or f"{set_row['zh']} · {category}"
    item = {
        "id": piece["id"],
        "label": label,
        "category": category,
        "value": (override or {}).get("value") or value,
        "meta": (override or {}).get("meta") or infer_meta(slot, category, value),
    }
    if set_row["type"] == "atomic_set":
        item["atomic_set"] = True
        item["replaces_slots"] = list(set_row["replaces"])
    return item


# --------------------------------------------------------------- build packs


def build():
    item_rows, sets, scene_rows, detail_values, detail_groups, presets = parse_plan()

    source_wardrobe = read_json(os.path.join(SRC, "wardrobe.json"))
    source_scenes = read_json(os.path.join(SRC, "scenes.json"))
    source_outfits = {o["id"]: o for o in source_wardrobe.get("outfits", [])}

    # 校验解析完整性
    missing_values = [s["num"] for s in sets if not detail_values.get(s["num"])]
    if missing_values:
        raise SystemExit(f"计划解析失败：{len(missing_values)} 套缺少原 value: {missing_values}")
    for s in sets:
        s["value"] = detail_values[s["num"]]
        s["group"] = detail_groups.get(s["num"]) or ""
        s["zh"] = s["name"].split(" (")[0].strip()

    # 源单品索引
    source_items = {}
    for slot, items in source_wardrobe["slots"].items():
        for item in items:
            source_items[item["id"]] = (slot, item)

    merged = {r["id"] for r in item_rows if not r["status"].startswith("retained")}
    item_packs = {
        r["id"]: list(r["packs"]) for r in item_rows if r["status"].startswith("retained")
    }
    missing_source = [i for i in item_packs if i not in source_items and i not in merged]
    if missing_source:
        raise SystemExit(f"计划引用了源 wardrobe 中不存在的单品: {missing_source}")

    # 预置封面信息、清空新 packs 目录
    if os.path.isdir(PACKS):
        shutil.rmtree(PACKS)
    os.makedirs(PACKS)
    if not os.path.isdir(CORE):
        os.makedirs(CORE)
    for core_name in ("pose", "makeup", "lighting", "camera", "contrast_b"):
        shutil.copy2(os.path.join(SRC, f"{core_name}.json"), os.path.join(CORE, f"{core_name}.json"))

    # 源场景按 label 建索引
    scene_by_label = {}
    scene_group_by_label = {}
    for group in source_scenes:
        for option in group.get("options", []):
            scene_by_label[option.get("label")] = option
            scene_group_by_label[option.get("label")] = group
    missing_scenes = [r["label"] for r in scene_rows if r["label"] not in scene_by_label]
    if missing_scenes:
        raise SystemExit(f"场景 label 未在源 scenes.json 中找到: {missing_scenes}")

    # 场景分组（沿用源 scenes.json 的 11 组顺序）
    scene_groups = []
    scene_group_ids = {}
    for idx, group in enumerate(source_scenes, start=1):
        gid = f"scene_group_{idx:02d}"
        scene_group_ids[group["label"]] = gid
        scene_groups.append(
            {
                "id": gid,
                "label": group.get("label", ""),
                "category": group.get("category", ""),
            }
        )

    # 套装分组（沿用源 clothing.json 组顺序）
    source_clothing = read_json(os.path.join(SRC, "clothing.json"))
    set_group_ids = {}
    set_groups = []
    for idx, group in enumerate(source_clothing, start=1):
        gid = f"set_group_{idx:02d}"
        set_group_ids[group["label"]] = gid
        set_groups.append(
            {
                "id": gid,
                "label": group.get("label", ""),
                "category": group.get("category", ""),
            }
        )

    thumb_dir = os.path.join(SRC, "thumbs")
    available_thumbs = set(os.listdir(thumb_dir)) if os.path.isdir(thumb_dir) else set()

    totals = collections.Counter()
    summary = {}
    for pack_id, meta in PACK_META.items():
        pack_dir = os.path.join(PACKS, pack_id)
        thumbs_dir = os.path.join(pack_dir, "thumbs")
        os.makedirs(thumbs_dir, exist_ok=True)

        slots = {slot: [] for slot in SLOTS}
        # 1) 既有单品副本（表 5 的「目标 pack」列）
        for slot in SLOTS:
            for item in source_wardrobe["slots"].get(slot, []):
                if item["id"] in merged:
                    continue
                if pack_id not in item_packs.get(item["id"], []):
                    continue
                cloned = copy.deepcopy(item)
                if item["id"] == "foot_black_loafers" and "thumb" not in cloned:
                    # 合并件 foot_black_loafers_2 的缩略图由保留件继承
                    cloned["thumb"] = "th_261127_143133_d58d9b.jpg"
                slots[slot].append(cloned)
                if cloned.get("thumb") in available_thumbs:
                    src_thumb = os.path.join(thumb_dir, cloned["thumb"])
                    dst_thumb = os.path.join(thumbs_dir, cloned["thumb"])
                    if not os.path.isfile(dst_thumb):
                        shutil.copy2(src_thumb, dst_thumb)

        # 2) 拆件新增原子单品
        pack_sets = [s for s in sets if s["pack"] == pack_id]
        value_map = {}
        for set_row in pack_sets:
            for piece in set_row["pieces"]:
                if piece["reused"]:
                    continue
                item = build_new_piece(set_row, piece, value_map)
                slots[piece["slot"]].append(item)

        # 3) sets.json（含完整 recipe）
        pack_sets_payload = []
        for set_row in pack_sets:
            recipe = {
                "inner_top_id": None,
                "outerwear_id": None,
                "bottom_id": None,
                "hosiery_id": None,
                "footwear_id": None,
                "accessory_ids": [],
            }
            for piece in set_row["pieces"]:
                if piece["slot"] == "accessories":
                    recipe["accessory_ids"].append(piece["id"])
                else:
                    recipe[f"{piece['slot']}_id"] = piece["id"]
            if set_row["id"] in NO_BOTTOM_SETS:
                recipe["bottom_id"] = None
            recipe.update(SET_RECIPE_OVERRIDES.get(set_row["id"], {}))
            pack_sets_payload.append(
                {
                    "id": set_row["id"],
                    "label": set_row["zh"],
                    "group_id": set_group_ids.get(set_row["group"], ""),
                    "value": set_row["value"],
                    "atomic_set": set_row["type"] == "atomic_set",
                    "replaces_slots": list(set_row["replaces"]),
                    "recommended_scene_id": set_row["scene"],
                    "recipe": recipe,
                }
            )

        # 4) scenes.json：主归属 + 跨包副本
        pack_scene_rows = [r for r in scene_rows if pack_id in r["packs"]]
        main_scene_labels = {
            r["label"] for r in scene_rows if r["packs"] and r["packs"][0] == pack_id
        }
        used_groups = set()
        scenes_payload = []
        for row in pack_scene_rows:
            source = scene_by_label[row["label"]]
            group = scene_group_by_label[row["label"]]
            gid = scene_group_ids.get(group["label"], "")
            used_groups.add(gid)
            scenes_payload.append(
                {
                    "id": row["id"],
                    "label": source.get("label", row["label"]),
                    "value": source.get("value", ""),
                    "group_id": gid,
                    "main": row["label"] in main_scene_labels,
                }
            )

        # 5) custom_outfits（9 套预设按目标包平迁）
        pack_outfits = []
        for preset in presets:
            if preset["pack"] != pack_id:
                continue
            source = source_outfits.get(preset["id"])
            if source:
                pack_outfits.append(copy.deepcopy(source))

        wardrobe_payload = {
            "schema_version": SCHEMA_VERSION,
            "categories": copy.deepcopy(source_wardrobe.get("categories", {})),
            "slots": slots,
            "custom_outfits": pack_outfits,
        }
        write_json(os.path.join(pack_dir, "wardrobe.json"), wardrobe_payload)
        write_json(
            os.path.join(pack_dir, "sets.json"),
            {
                "schema_version": SCHEMA_VERSION,
                "groups": [g for g in set_groups if any(s["group_id"] == g["id"] for s in pack_sets_payload)],
                "sets": pack_sets_payload,
            },
        )
        write_json(
            os.path.join(pack_dir, "scenes.json"),
            {
                "schema_version": SCHEMA_VERSION,
                "groups": [g for g in scene_groups if g["id"] in used_groups],
                "scenes": scenes_payload,
            },
        )
        manifest = {
            "schema_version": SCHEMA_VERSION,
            "id": pack_id,
            "name": meta["name"],
            "subtitle": meta["subtitle"],
            "description": meta["description"],
            "enabled": meta["enabled"],
            "order": meta["order"],
            "cover": None,
            "default_set_id": pack_sets_payload[0]["id"] if pack_sets_payload else None,
            "tags": list(meta["tags"]),
            "updated_at": UPDATED_AT,
        }
        write_json(os.path.join(pack_dir, "manifest.json"), manifest)

        counts = {slot: len(items) for slot, items in slots.items()}
        summary[pack_id] = dict(
            sets=len(pack_sets_payload),
            scenes=len(scenes_payload),
            items=sum(counts.values()),
            slots=counts,
        )
        totals.update(counts)
        print(
            f"{pack_id:18s} sets={len(pack_sets_payload):2d} scenes={len(scenes_payload):2d} "
            f"items={sum(counts.values()):3d} {counts}"
        )

    # Vault：空结构（若已存在则保留用户数据）
    os.makedirs(os.path.join(VAULT, "thumbs"), exist_ok=True)
    items_path = os.path.join(VAULT, "items.json")
    scenes_path = os.path.join(VAULT, "scenes.json")
    if not os.path.exists(items_path):
        write_json(items_path, {"schema_version": SCHEMA_VERSION, "items": []})
    if not os.path.exists(scenes_path):
        write_json(scenes_path, {"schema_version": SCHEMA_VERSION, "scenes": []})
    gitkeep = os.path.join(VAULT, "thumbs", ".gitkeep")
    if not os.path.exists(gitkeep):
        with open(gitkeep, "w", encoding="utf-8") as fh:
            fh.write("")

    print("-" * 72)
    print(f"TOTAL items={sum(totals.values())} slots={dict(totals)}")
    print(f"TOTAL sets={sum(s['sets'] for s in summary.values())} scenes={sum(s['scenes'] for s in summary.values())}")
    if SPLIT_WARNINGS:
        print(f"SPLIT_WARNINGS ({len(SPLIT_WARNINGS)}):")
        for sid, slot, snippet in SPLIT_WARNINGS:
            print(f"  {sid} [{slot}] {snippet}")
    else:
        print("SPLIT_WARNINGS: none")
    # 同套内不得出现两件完全相同的 value（旧版整段复制缺陷的回归探针）
    dup = []
    for pack_id in PACK_META:
        payload = read_json(os.path.join(PACKS, pack_id, "wardrobe.json"))
        for set_payload in read_json(os.path.join(PACKS, pack_id, "sets.json"))["sets"]:
            ids = [value for value in set_payload["recipe"].values() if isinstance(value, str)]
            ids += list(set_payload["recipe"].get("accessory_ids") or [])
            seen = {}
            for item_id in ids:
                for slot_items in payload["slots"].values():
                    for item in slot_items:
                        if item["id"] == item_id:
                            seen.setdefault(item["value"], []).append(item_id)
            for value, item_ids in seen.items():
                if len(item_ids) > 1:
                    dup.append((pack_id, set_payload["id"], item_ids))
    print(f"DUPLICATE_VALUES: {dup if dup else 'none'}")
    return summary


if __name__ == "__main__":
    try:
        build()
    except Exception as exc:  # noqa: BLE001 - CLI 入口需要清晰失败信息
        print(f"迁移失败: {exc}", file=sys.stderr)
        raise

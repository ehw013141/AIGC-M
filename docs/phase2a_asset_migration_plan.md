# AIGC-M Phase 2A 资产迁移核对表

> **文档性质**：Phase 2A（摄影资产按 9 包分组 + 纸娃娃原子化）的**唯一核对基准**。本文档只做「决策转写 + 真实数据核验」，不含实现代码。
> **决策来源**：`wardrobe-director` MODE=DESIGN 定稿（9 包定义 + A/B/C/D/E/F 全部决策），本文逐条转写，未擅自改动归属 / 拆件 / 去重 / 场景绑定。
> **数据来源（真源，只读）**：`api/data/assets/photography/{clothing,wardrobe,scenes,pose,makeup,lighting,camera,contrast_b}.json` + `thumbs/`。
> **生成日期**：2026-12-11　|　**核验方式**：Node 直接 `JSON.parse` 真实文件（PowerShell 5.1 `ConvertFrom-Json` 会崩，禁用）。
> **写入边界**：本次仅新增本文档一个文件，未改动任何资产 JSON / 前端 / 后端 / 配置。

**目录**

1. 总览统计表（enabled / 精确六槽计数 / set·scene 数 / 643 构成 / 合并去重）
2. Core 平迁与缩略图审计摘要
3. 重点审核区（C1 争议归属 / C2 合并去重 / C3 atomic_set / C4 多包复用副本）
4. 97 套常规套装 + 9 预设完整映射表
5. 291 件原有纸娃娃单品完整归属表
6. 65 个场景完整归属表（含一致性核验记录）

## 1. 总览统计表

### 1.1 九包定义、前缀与 `enabled` 初值

| pack_id | 中文名 | 原子 id 前缀 | `enabled` 初值 | set 数 | scene 数 | 六槽合计 |
|---|---|---|---|---|---|---|
| `urban_chic` | 都市御姐与制服诱惑 | `uc_` | **true** | 5 | 6 | 97 |
| `intimate_boudoir` | 纯欲私享 / 极致曲线 | `ib_` | **true** | 14 | 6 | 72 |
| `ethnic_exotic` | 全球民族 + 东方异域 | `ee_` | **true** | 7 | 6 | 16 |
| `neo_chinese` | 旗袍与新中式高定 | `nc_` | false | 19 | 5 | 29 |
| `anime_cosplay` | Cosplay 角色高定 | `ac_` | false | 12 | 4 | 60 |
| `haute_couture` | 高定晚宴 / 维密 / 红毯 | `hc_` | false | 21 | 11 | 56 |
| `daily_casual` | 真实日常与市井生活 | `dc_` | false | 0 | 18 | 217 |
| `resort_swimwear` | 泳装与海滩度假 | `rs_` | false | 15 | 5 | 51 |
| `sport_ballet` | 蜜桃运动与芭蕾形体 | `sb_` | false | 4 | 4 | 45 |
| **合计** | — | — | **3 true / 6 false** | **97** | **65** | **643** |

`enabled` 初值口径：**`urban_chic` / `intimate_boudoir` / `ethnic_exotic` = `true`（3 包首发）**，其余 6 包 `false`（灰显但数据完整），由用户在 Phase 2A 上线后按需开启。

计数口径：`六槽合计` = 该包原子单品总条数（含多包副本），九包累加 **643**；`set 数` 按套装唯一归属计，九包累加 **97**（C1-66 改判后 `neo_chinese` 19 / `ethnic_exotic` 7，合计不变）；`scene 数` = 该包**主归属**的 unique 场景数，九包累加 **65**（跨包副本场景见 3.4，不重复计入；`oriental_imperial_corridor` 主归属 `neo_chinese`，原 `ethnic_exotic` 副本已随 C1-66 改判取消，故 ee 仍计 6——其 6 个场景即 6.9 #51–56 本土场景，与 S66 无关，nc 仍计 5）。

### 1.2 精确六槽计数表（A 区，替换原区间预估）

| pack_id | inner_top | outerwear | bottom | hosiery | footwear | accessories | 合计 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `urban_chic` | 10 | 19 | 20 | 13 | 16 | 19 | 97 |
| `intimate_boudoir` | 34 | 4 | 13 | 17 | 2 | 2 | 72 |
| `ethnic_exotic` | 7 | 0 | 3 | 1 | 2 | 3 | 16 |
| `neo_chinese` | 18 | 2 | 5 | 1 | 0 | 3 | 29 |
| `anime_cosplay` | 16 | 3 | 6 | 18 | 3 | 14 | 60 |
| `haute_couture` | 22 | 5 | 3 | 4 | 7 | 15 | 56 |
| `daily_casual` | 31 | 50 | 40 | 21 | 30 | 45 | 217 |
| `resort_swimwear` | 20 | 3 | 16 | 3 | 8 | 1 | 51 |
| `sport_ballet` | 18 | 1 | 9 | 7 | 6 | 4 | 45 |
| **全库合计** | **176** | **87** | **115** | **85** | **74** | **106** | **643** |

校验：行和 9 行累加 = **643**；列和 = 176 / 87 / 115 / 85 / 74 / 106，列和累加 = **643**。行和 = 列和 = 643，与 1.3 的推导一致。

### 1.3 643 的构成（净增来源）

| 步骤 | 数量 | 说明 |
|---|---:|---|
| 原有纸娃娃单品（`wardrobe.json` 六槽） | 291 | inner_top 59 / outerwear 54 / bottom 53 / hosiery 35 / footwear 40 / accessories 50 |
| 减去真合并 | −2 | 见 1.4（`top_lace_camisole`、`foot_black_loafers_2`） |
| 语义单品基数 | 289 | 每条语义单品至少归属 1 包 |
| 表 5「目标 pack」列逐包展开的副本份数 | **506** | 289 retained 行按 pack 列展开，**已含 4 条预设自足性补副本**（`hos_no_show_liner_socks` 计 9 份、192 条为 ≥2 包归属、merged 2 条计 0），详见 3.4「实测口径」 |
| 97 套装拆件新增原子单品 | **+137** | ib15 / nc25 / rs26 / hc25 / uc9 / sb5 / ee11 / ac21（C1-66 改判后 nc +2、ee −2，合计不变），daily_casual 无拆件 |
| **Phase 2A 全库原子单品总量** | **643** | 506 + 137 = 643。旧值 639 系漏计预设自足性补副本 4 份（uc-bottom 误计 21 已由 D-1 收敛回 20，不构成净增），现按 Node 复算钉死，见 3.4 |

> 备注：上述 **506** 已包含 4 份预设自足性副本——`hos_opaque_black_tights`→`urban_chic`、`acc_silver_chunky_hoop`→`urban_chic`（korean_street）、`acc_pearl_necklace`→`daily_casual`（french_date）、`acc_metal_claw_clip`→`sport_ballet`（pilates_layered），均已回填表 5「目标 pack」列，**不是** 506 之外的额外加法步骤；不补即为跨包裸引用。

套装数与场景数按包：

| pack_id | set 数 | scene 数 |
|---|---:|---:|
| `urban_chic` | 5 | 6 |
| `intimate_boudoir` | 14 | 6 |
| `ethnic_exotic` | 7 | 6 |
| `neo_chinese` | 19 | 5 |
| `anime_cosplay` | 12 | 4 |
| `haute_couture` | 21 | 11 |
| `daily_casual` | 0 | 18 |
| `resort_swimwear` | 15 | 5 |
| `sport_ballet` | 4 | 4 |
| **合计** | **97** | **65** |

### 1.4 合并去重的 2 条

| 被合并 id | 保留 id | 保留理由（DESIGN 定稿） |
|---|---|---|
| `top_lace_camisole` | `top_black_lace_cami` | 保留黑蕾丝 + 真丝内衬双细节、细吊带、微透层次 |
| `foot_black_loafers_2` | `foot_black_loafers` | 保留漆皮质感 + 厚底 + 圆头 + lug 大底 |

两条合并均发生在 `inner_top` / `footwear` 槽内，不跨槽位；被合并项在表 5 中标注 `merged→保留 id`，目标包记为 `—`。

## 2. Core 平迁与缩略图审计摘要

### 2.1 五个内核文件：整文件平迁 `api/data/core/`

| 文件 | 当前大小 | 结构 | 迁移方式 |
|---|---:|---|---|
| `pose.json` | 14244 B | label + category + options[] 扁平数组 | **整文件平迁，不切片** |
| `makeup.json` | 4035 B | label + category + options[] 扁平数组 | **整文件平迁，不切片** |
| `lighting.json` | 2598 B | label + category + options[] 扁平数组 | **整文件平迁，不切片** |
| `camera.json` | 1457 B | label + category + options[] 扁平数组 | **整文件平迁，不切片** |
| `contrast_b.json` | 5038 B | label + category + options[] 扁平数组 | **整文件平迁，不切片** |

审计结论：5 个内核文件均为 `label + category + options[]` 扁平数组，**文件内无跨文件 id 引用**，因此按 DESIGN 整文件平迁 `api/data/core/`，不做按包切片、不改内容、不改 id。

### 2.2 三张缩略图：归属去向（无孤儿）

| 缩略图 | 大小 | 实际引用单品（真实 JSON 扫描） | 随包复制去向 |
|---|---:|---|---|
| `th_261127_143133_d58d9b.jpg` | 16145 B | `inner_top/top_white_short_sleeve_blouse`<br>`bottom/bot_navy_plaid_pleated_skirt`<br>`hosiery/hos_black_knee_high_socks`<br>`footwear/foot_black_loafers_2`<br>`accessories/acc_plaid_bow_tie` | daily_casual（随 top_white_short_sleeve_blouse / bot_navy_plaid_pleated_skirt 所在包复制） |
| `th_261127_142110_3e0d19.jpg` | 16291 B | `inner_top/top_cream_knit_turtleneck`<br>`outerwear/out_cream_cape_knit`<br>`bottom/bot_cream_knit_mini_skirt`<br>`footwear/foot_tan_suede_knee_boots` | daily_casual（top_cream_knit_turtleneck + out_cream_cape_knit 主包） |
| `th_261127_141500_b51f08.jpg` | 17651 B | `inner_top/top_white_button_shirt`<br>`outerwear/out_black_tailored_blazer`<br>`bottom/bot_black_wide_leg_trousers` | daily_casual + urban_chic（top_white_button_shirt / out_black_tailored_blazer 双包） |

审计结论：3 张 jpg 全部被 `wardrobe.json` 真实引用，**无孤儿**；按「引随包复制」处理——引用方在哪个包，就在该包 asset 目录放一份副本，**不删源文件**。
注意点：`th_261127_143133_d58d9b.jpg` 的引用方之一 `foot_black_loafers_2` 在本次被合并进 `foot_black_loafers`，该引用需随合并指向保留 id 的副本，不能丢图。

## 3. 重点审核区（需用户拍板）

### 3.1 C1 争议归属（7 条 + 1 观察件）

| 套号 | 原名称 | 首选归属 | 备选归属 | 理由（DESIGN 原文） |
|---|---|---|---|---|
| 66 | 明制织金立领琵琶袖配马面裙 | `neo_chinese`（**已拍板：改判**） | ~~`ethnic_exotic`~~（原首选，已撤销） | 用户 2026-12-11 裁决：明制汉服属中国传统服饰本体，归新中式；改判后场景 `oriental_imperial_corridor` 即本包主归属场景，跨包副本随之取消 |
| 64 | 哥特洛丽塔蕾丝鱼骨蓬蓬裙 | `anime_cosplay` | `intimate_boudoir` | 洛丽塔=角色扮演；紧身鱼骨贴私房 |
| 9 | 哥特蕾丝鱼骨束腰胸衣裙 | `intimate_boudoir` | `anime_cosplay` | 原属紧身张力组；哥特可切 Cos |
| 65 | 极简纯白微透亚麻深V度假长裙 | `resort_swimwear` | `daily_casual` | D 区按度假长裙归 resort；日常可切 daily |
| 81 | 黑白立领盘扣中华风改良女仆装 | `anime_cosplay` | `neo_chinese` | 女仆装内核属 Cos；盘扣外壳可切新中式 |
| 95 | 新中式青墨渲染真丝欧根纱红毯大摆裙 | `haute_couture` | `neo_chinese` | 红毯强绑定归高定；水墨可切新中式 |
| 52 | 真空穿法式双排扣修身西装裙 | `urban_chic` | `haute_couture` | 都市御姐组主力；西装裙可升高定 |
| 观察 | top_black_square_neck_modal_bodysuit（纯黑方领长袖紧身莫代尔连体衣） | `intimate_boudoir + urban_chic` | — | 双挂观察件，等用户拍板是否单归属 |

观察件 `top_black_square_neck_modal_bodysuit`（纯黑方领长袖紧身莫代尔连体衣）在 E 区同时挂在 `intimate_boudoir` 与 `urban_chic` 双包，按「多包复用副本」处理；DESIGN 标注**待用户拍板**是否收敛为单归属。表 5 已按双包如实登记。

> **C1-66 已拍板（2026-12-11，用户裁决）**：#66 明制织金立领琵琶袖配马面裙由 `ethnic_exotic` 改判 `neo_chinese`。连锁变动已全文对齐：`neo_chinese` set 18→19、`ethnic_exotic` 8→7（合计 97 不变）；1.2 六槽 ee 18→16、nc 27→29（ou/bo 各 ±1，全库 643 不变）；S66 拆件 id 前缀 `ee_*` → `nc_*`（见 4.3）；场景 `oriental_imperial_corridor` 改判后同包直用，原 `ethnic_exotic` 副本取消（见 3.4 #18、表 6 #44）。

### 3.2 C2 合并去重对照

**（1）真合并 2 条**

| # | 合并前 | 合并后（保留） | 保留要点 |
|---|---|---|---|
| 1 | `top_lace_camisole` | `top_black_lace_cami` | 保留黑蕾丝 + 真丝内衬双细节、细吊带、微透层次 |
| 2 | `foot_black_loafers_2` | `foot_black_loafers` | 保留漆皮质感 + 厚底 + 圆头 + lug 大底 |

**（2）拆件复用既有原子（不新增、不删除；#1 / #3 为设计来源标注，实为新增原子）**

| # | 套装 | 复用既有 id | 计数影响 | 备注 |
|---|---|---|---|---|
| 1 | 组1 套1 低桃心领细吊带罗纹针织裙 | `top_taupe_sweetheart_knit`（**设计来源**） | **设计来源标注（非 id 级复用，实为新增原子）** | 实为新增 `ib_in_sweetheart_rib_knit_dress`：连体针织长裙一体成型（细吊带 + 收腰 + 短裙摆），与仅作上衣的 `top_taupe_sweetheart_knit` 在版型 / 衣长 / 面料克重上不同，不能 id 级复用；见备注① |
| 2 | 组1 套3 男友风微透真丝白衬衫 | `top_ivory_silk_shirt` | 不新增不删除 | 与 D 区一致 |
| 3 | 组2 束胸衣 欧根纱透视泡泡袖鱼骨束胸衣 | `top_matte_black_boned_bustier`（**设计来源**） | **设计来源标注（非 id 级复用，实为新增原子）** | 实为新增 `ib_in_organza_puff_sleeve_bustier`：欧根纱透视泡泡袖 + 前钩扣鱼骨束胸结构，与哑光黑无肩带抹胸上衣的版型 / 面料（无袖无肩带）不同；见备注① |
| 4 | 组6 套3 复古学院风修身针织马甲百褶裙 | `top_sleeveless_knit_vest` | 不新增不删除 | 与 D 区一致（仅裙装新增） |
| 5 | 组6 套5 暗夜透视蕾丝腰封配吊袜带与漆皮过膝长靴 | `foot_leather_boots / hos_black_thigh_highs` | 不新增不删除 | DESIGN 原文「组11套5」，按套号应为组6套5，见备注② |
| 6 | 组7 套2 交叉美背高支撑运动Bra与蜜桃瑜伽裤 | `top_sage_sports_bra` | 不新增不删除 | 与 D 区一致（仅裤装新增） |

> **备注①（已按 `wardrobe-director` MODE=REVIEW 建议改标，计数不变）**：C2 原把「组1 套1 低桃心领裙」与「组2 束胸衣」列为复用既有原子；但 D 区把这两套标为 `atomic_set`（各新增 1 件），且 A 表 `intimate_boudoir` 拆件增量锁死为 **15**，若按 id 级复用扣减，IB 会变成 13、全库总量塌陷为 641，与重算的 643 冲突。终审判定：这两条统一改标为**「设计来源标注（非 id 级复用，实为新增原子）」**——新增原子件由对应既有单品演化而来，但版型 / 面料 / 结构不同，不构成 id 级复用。计数口径不做任何改动：IB 仍 **15**、全库仍 **643**、表 5 归属与 4.x 拆件 id 均不变。
>
> **备注②（套号笔误）**：C2 原文「组11套5(过膝靴/大腿袜)」，按服装组序（组11 = 维密秀场）套5 为「绯红鸵鸟羽披肩与丝绒高叉秀场战袍」，无过膝靴/大腿袜；真正对应的是**组6（都市御姐）套5 暗夜透视蕾丝腰封配吊袜带与漆皮过膝长靴**。本文按后者落盘，`urban_chic` 拆件增量才能对上 A 表的 9。

**（3）`urban_chic` 拆件计数展开（A 表 9 的来源）**

| 套号 | 套装 | 槽位 | 新增 | 复用 |
|---|---|---|---:|---|
| 52 | 真空双排扣修身西装裙 | `ou + bo` | 2 | — |
| 53 | 丝缎修身开叉衬衫配高腰包臀皮裙 | `in + bo` | 2 | — |
| 54 | 复古学院风修身针织马甲百褶裙 | `in + bo` | 1 | `top_sleeveless_knit_vest` |
| 55 | 机车短皮衣配蕾丝胸衣与金属颈链 | `ou + in + ac` | 3 | — |
| 56 | 暗夜透视蕾丝腰封配吊袜带与漆皮过膝长靴 | `in + ho + fo` | 1 | `hos_black_thigh_highs` / `foot_leather_boots` |
| **合计** | — | — | **9** | 2 件 |

### 3.3 C3 `atomic_set` 一体件清单（由 D 区套装骨架自动汇总）

一体件 = 单条原子单品同时承担 `inner_top` 角色，并通过 `replaces_slots` 覆盖指定槽位，避免「连衣裙被拆成上衣+裙子」的穿帮。

| # | 套号 | 原名称 | 原子件 id | replaces_slots | pack |
|---|---|---|---|---|---|
| 1 | 1 | 低桃心领细吊带罗纹针织裙 (Sweetheart Ribbed Knit · 丰满标杆) | `ib_in_sweetheart_rib_knit_dress` | `[bo]` | `intimate_boudoir` |
| 2 | 2 | 法式方领修身羊绒短袖裙 (Square-Neck Cashmere · 苗条标杆) | `ib_in_square_neck_cashmere_dress` | `[bo]` | `intimate_boudoir` |
| 3 | 4 | 法式蕾丝拼接真丝吊带睡裙 (Chantilly Lace Silk Slip) | `ib_in_chantilly_lace_silk_slip_dress` | `[bo]` | `intimate_boudoir` |
| 4 | 8 | 深V挂脖金属环扣针织包臀裙 (Halter O-Ring Sculpted Knit) | `ib_in_halter_oring_knit_bodycon` | `[bo]` | `intimate_boudoir` |
| 5 | 9 | 哥特蕾丝鱼骨束腰胸衣裙 (Boned Corset Bustier Mini) | `ib_in_gothic_lace_boned_bustier_dress` | `[bo]` | `intimate_boudoir` |
| 6 | 11 | 流光重磅真丝斜裁露背吊带裙 (Liquid Silk Bias-Cut Slip) | `ib_in_liquid_silk_bias_backless_slip` | `[bo]` | `intimate_boudoir` |
| 7 | 12 | 极简抹胸褶皱微短包臀裙 (Ruched Strapless Micro Bodycon) | `ib_in_ruched_strapless_micro_bodycon` | `[bo]` | `intimate_boudoir` |
| 8 | 14 | 镜面液态乳胶高叉连体衣 (High-Gloss Liquid Latex Bodysuit) | `ib_in_liquid_latex_high_cut_bodysuit` | `[bo, ou]` | `intimate_boudoir` |
| 9 | 15 | 老上海绯红金丝重磅织锦缎旗袍 (1930s Crimson Gold Brocade Qipao · 经典标杆) | `nc_in_crimson_gold_brocade_qipao` | `[bo]` | `neo_chinese` |
| 10 | 16 | 花样年华墨绿丝绒水滴领长旗袍 (Emerald Silk-Velvet Teardrop Qipao) | `nc_in_emerald_velvet_teardrop_qipao` | `[bo]` | `neo_chinese` |
| 11 | 17 | 香槟白25姆米流光真丝无袖旗袍 (Champagne 25-Momme Liquid Silk Qipao) | `nc_in_champagne_silk_sleeveless_qipao` | `[bo]` | `neo_chinese` |
| 12 | 18 | 暗夜黑蕾丝半透鱼骨束腰改良旗袍 (Black Chantilly Lace Corset Qipao) | `nc_in_black_lace_corset_qipao` | `[bo]` | `neo_chinese` |
| 13 | 19 | 青花瓷蓝白宋锦刺绣修身短旗袍 (Blue-and-White Porcelain Brocade Mini Qipao) | `nc_in_porcelain_song_brocade_mini_qipao` | `[bo]` | `neo_chinese` |
| 14 | 20 | 烟粉非遗香云纱斜襟微透茶歇旗袍 (Dusty-Rose Gambiered Silk Gauze Qipao) | `nc_in_dusty_rose_gambiered_qipao` | `[bo]` | `neo_chinese` |
| 15 | 21 | 黑金龙凤暗纹高领露背晚宴旗袍 (Black-and-Gold Jacquard Open-Back Qipao) | `nc_in_black_gold_jacquard_backless_qipao` | `[bo]` | `neo_chinese` |
| 16 | 22 | 江南青玉色重磅真丝双绉琵琶扣旗袍 (Celadon Silk Crepe Pipa-Button Qipao) | `nc_in_celadon_crepe_pipa_qipao` | `[bo]` | `neo_chinese` |
| 17 | 25 | 紫罗兰幻彩真丝塔夫绸蝴蝶扣旗袍 (Iridescent Violet Silk Taffeta Qipao) | `nc_in_iridescent_violet_taffeta_qipao` | `[bo]` | `neo_chinese` |
| 18 | 26 | 民国名媛纯白蕾丝羽毛袖高定旗袍 (Republican-Era Ivory Lace & Feather Qipao) | `nc_in_ivory_lace_feather_qipao` | `[bo]` | `neo_chinese` |
| 19 | 27 | 暗黑御姐哑光小羊皮拉链机能旗袍 (Matte Lambskin Leather Front-Zip Qipao) | `nc_in_matte_lambskin_zip_qipao` | `[bo]` | `neo_chinese` |
| 20 | 28 | 流光银灰重磅醋酸缎斜开叉名媛旗袍 (Liquid Silver Heavy Acetate Satin Qipao) | `nc_in_silver_acetate_satin_qipao` | `[bo]` | `neo_chinese` |
| 21 | 29 | 绯樱粉欧根纱泡袖桃心领纯欲旗袍 (Sakura-Pink Organza Puff-Sleeve Qipao) | `nc_in_sakura_organza_puff_qipao` | `[bo]` | `neo_chinese` |
| 22 | 30 | 帝王紫金丝天鹅绒宝石盘扣宮廷旗袍 (Imperial Purple Velvet Gemstone-Clasp Qipao) | `nc_in_imperial_purple_velvet_qipao` | `[bo]` | `neo_chinese` |
| 23 | 31 | 黑金O型环腰部镂空高定连体泳衣 (Black-Gold O-Ring Cutout Monokini · Level 1 度假标杆) | `rs_in_black_gold_oring_monokini` | `[bo, ou]` | `resort_swimwear` |
| 24 | 32 | 极简纯白微罗纹方领高叉连体泳衣 (Ivory Micro-Ribbed Square-Neck One-Piece · Level 1 纯欲标杆) | `rs_in_ivory_square_neck_onepiece` | `[bo, ou]` | `resort_swimwear` |
| 25 | 35 | 蜜桃粉前拉链修身长袖冲浪连体泳衣 (Peach-Pink Half-Zipper Surf Rashguard Swimsuit · Level 1.5) | `rs_in_peach_zip_surf_rashguard` | `[bo, ou]` | `resort_swimwear` |
| 26 | 45 | 勃艮第酒红丝绒抹胸鱼尾礼服 (Burgundy Velvet Mermaid Gown) | `hc_in_burgundy_velvet_mermaid_gown` | `[bo]` | `haute_couture` |
| 27 | 46 | 香槟金深V水钻流苏高定礼服 (Champagne Crystal Fringe Gown) | `hc_in_champagne_crystal_fringe_gown` | `[bo]` | `haute_couture` |
| 28 | 47 | 挂脖露背垂坠感液态金属晚礼服 (Liquid Metallic Halter Gown) | `hc_in_liquid_metallic_halter_gown` | `[bo]` | `haute_couture` |
| 29 | 48 | 赫本风鱼骨抹胸黑丝绒礼服 (Classic Black Velvet Couture Gown) | `hc_in_black_velvet_boned_gown` | `[bo]` | `haute_couture` |
| 30 | 49 | 璀璨星河亮片抹胸开叉礼服 (Sequined Bustier High-Slit Gown) | `hc_in_sequined_bustier_slit_gown` | `[bo]` | `haute_couture` |
| 31 | 51 | 黑色暗纹提花赫本大摆茶歇礼服裙 (1950s Black Jacquard Full-Skirt Hepburn Gown) | `hc_in_black_jacquard_full_skirt_gown` | `[bo]` | `haute_couture` |
| 32 | 57 | 芭蕾风交叉绑带露背形体连体衣 (Ballet Core Wrap Bodysuit) | `sb_in_ballet_wrap_backless_bodysuit` | `[bo]` | `sport_ballet` |
| 33 | 59 | 拉链半开修身网球连衣裙 (Half-Zipper Fitted Tennis Dress) | `sb_in_half_zip_tennis_dress` | `[bo]` | `sport_ballet` |
| 34 | 63 | 京都风半解丝绸和服浴衣 (Half-Draped Silk Kimono Yukata) | `ee_in_kyoto_half_draped_yukata` | `[bo]` | `ethnic_exotic` |
| 35 | 64 | 哥特洛丽塔蕾丝鱼骨蓬蓬裙 (Gothic Lolita Boned Corset Dress) | `ac_in_gothic_lolita_boned_dress` | `[bo]` | `anime_cosplay` |
| 36 | 65 | 极简纯白微透亚麻深V度假长裙 (Sheer Linen Deep-V Resort Maxi) | `rs_in_sheer_linen_deep_v_maxi` | `[bo]` | `resort_swimwear` |
| 37 | 68 | 京都正装绯红金箔振袖和服 (Kyoto Formal Crimson Gold-Foil Furisode Kimono) | `ee_in_crimson_gold_foil_furisode` | `[bo]` | `ethnic_exotic` |
| 38 | 70 | 印度孔雀蓝金线刺绣真丝纱丽 (Indian Peacock-Blue Gold-Zari Silk Sari) | `ee_in_peacock_gold_zari_sari` | `[bo]` | `ethnic_exotic` |
| 39 | 72 | 西班牙塞维利亚红黑多层荷叶弗拉明戈舞裙 (Spanish Crimson Tiered-Ruffle Flamenco Dress) | `ee_in_seville_flamenco_ruffle_dress` | `[bo]` | `ethnic_exotic` |
| 40 | 75 | 哑光机能皮革赛博战术连体战衣 (Matte Leather & Ripstop Cyber Tactical Suit) | `ac_in_matte_leather_cyber_tactical` | `[bo, ou]` | `anime_cosplay` |
| 41 | 78 | 暗夜红黑丝绒吸血鬼贵族礼服 (Crimson-Black Velvet Gothic Vampire Countess) | `ac_in_crimson_black_vampire_gown` | `[bo]` | `anime_cosplay` |
| 42 | 82 | 暗黑哥特黑蕾丝绑带女仆裙装 (Dark Gothic Black-Lace Corset Maid) | `ac_in_black_lace_bondage_maid_dress` | `[bo]` | `anime_cosplay` |
| 43 | 83 | 雾蓝维多利亚木耳边高领复古洋装 (Misty-Blue Victorian Ruffled Lace Gown) | `ac_in_misty_blue_victorian_ruffle_gown` | `[bo]` | `anime_cosplay` |
| 44 | 86 | 玫瑰金重磅丝缎链条拖尾天使装 (Rose-Gold Satin Chain-Strap Runway Ensemble) | `hc_in_rose_gold_satin_chain_train` | `[bo]` | `haute_couture` |
| 45 | 87 | 冰川蓝水晶流苏透视鱼骨高定秀服 (Glacier-Blue Crystal Fringe Couture Corset) | `hc_in_glacier_crystal_fringe_corset` | `[bo]` | `haute_couture` |
| 46 | 89 | 香槟珠片透视刺绣花神维密秀服 (Champagne Beaded Floral Embroidery Runway Set) | `hc_in_champagne_beaded_floral_runway` | `[bo]` | `haute_couture` |
| 47 | 90 | 暗夜银翼金属链甲镂空高定秀场装 (Silver-Winged Chainmail Cutout Runway Look) | `hc_in_silver_wing_chainmail_cutout` | `[bo]` | `haute_couture` |
| 48 | 91 | 戛纳深V重磅黑丝绒拖尾红毯礼服 (Cannes Plunging Black Velvet Red-Carpet Gown) | `hc_in_cannes_black_velvet_train` | `[bo]` | `haute_couture` |
| 49 | 92 | 奥斯卡香槟金全手工钉珠鱼尾长裙 (Oscars Champagne Hand-Beaded Mermaid Gown) | `hc_in_oscars_champagne_beaded_mermaid` | `[bo]` | `haute_couture` |
| 50 | 93 | 威尼斯翡翠绿斜裁重磅真丝露背礼服 (Venice Emerald Bias-Cut Open-Back Silk Gown) | `hc_in_venice_emerald_bias_backless` | `[bo]` | `haute_couture` |
| 51 | 94 | Met Gala 雕塑感液态金褶皱高定礼服 (Met Gala Sculptural Liquid-Gold Pleated Gown) | `hc_in_met_gala_liquid_gold_pleats` | `[bo]` | `haute_couture` |
| 52 | 95 | 新中式青墨渲染真丝欧根纱红毯大摆裙 (Neo-Chinese Ink-Wash Silk Organza Gala Gown) | `hc_in_inkwash_organza_gala_gown` | `[bo]` | `haute_couture` |
| 53 | 96 | 绯红缎面建筑感蝴蝶结抹胸红毯长裙 (Scarlet Duchesse Satin Architectural Bow Gown) | `hc_in_scarlet_satin_bow_gown` | `[bo]` | `haute_couture` |
| 54 | 97 | 暗夜星钻透视鱼骨高开叉颁奖礼服 (Midnight Starlight Sheer-Boned High-Slit Gown) | `hc_in_midnight_starlight_high_slit` | `[bo]` | `haute_couture` |
| **合计** | **54 件** | — | — | — | — |

按包分布：`intimate_boudoir` 8 / `neo_chinese` 14 / `resort_swimwear` 4 / `haute_couture` 17 / `sport_ballet` 2 / `ethnic_exotic` 4 / `anime_cosplay` 5。

**C3 散文清单与 D 区套号的偏差核对**（DESIGN 自带口径冲突，本文以 D 区为准，逐条披露，未静默修改）：

| C3 原文表述 | D 区实际情况 | 处理 |
|---|---|---|
| 私房一体件含「开胸水滴镂空紧身衣」 | 套13 在 D 区为**可拆（仅 in 单槽）** | 两端新增件数均为 1，无计数影响；表 4 按 D 区写「可拆」，C3 表按 D 区未计入 |
| 私房清单未列「哥特蕾丝鱼骨束腰胸衣裙」 | 套9 在 D 区为 `atomic_set` | C3 表按 D 区计入 |
| 「连体泳衣 4 件」但只点名 3 件（黑金 O 环 / 纯白方领 / 蜜桃粉冲浪） | D 区 resort 一体件 4 件 = 上述 3 件 + 套65 度假长裙 | 表 4 按 D 区落，套65 另列于「度假长裙」 |
| 「维密 7 套一体礼服」 | D 区维密仅 4 套 `atomic_set`（86/87/89/90），84/85/88 为可拆 | 按 D 区落盘，不影响 hc 增量 25 |
| Cos 一体件含「蕾丝战斗女仆」 | 套73 在 D 区为**可拆 in+bo+ac** | 按 D 区落盘，ac 增量仍为 21 |
| 「雾蓝维多利亚洋装(bo,ou)」 | D 区套83 为 `in(bo)`，仅覆盖 bottom | 按 D 区 `replaces_slots=[bottom]` |

### 3.4 C4 多包副本：完整规则 + highlight 子集

复制规则：**不做数据共享引用**，每包各存一份独立 JSON 条目，`id` 沿用源 id，并加标注 `copy_of`/`multi_pack_copy`（源 id 保留在主包，其余包为副本）。

**完整副本的权威来源是表 5 每条「目标 pack」列**：凡表 5 列 ≥2 个 pack 的条目，均需在各对应包各存一份独立副本（id 沿用源 id，标注 `copy_of` / `multi_pack_copy`，副本不作跨包共享引用）；表 5 目标 pack 记为 `—` 的 merged 行不产生副本。

**实测口径（Node 复算，防口径漂移；D-1 已定案 + 本轮预设自足性补副本）**：表 5 有效 retained 行 **289** 条（291 − 2 merged），「目标 pack」列逐包展开的副本份数 = **506**（`hos_no_show_liner_socks` 计 9 份；192 条为 ≥2 包归属；已含 4 条预设驱动副本；merged 2 条计 0）。

D-1 定案依据：`bot_parachute_cargo_pants` 属街头 / Athleisure 廓形，与 uc 都市御姐语境不咬合，且不被任何 uc 套装引用，故仅归 `daily_casual`（表 5 已按此收敛）；据此 `urban_chic` bottom 槽 = 表 5 retained 17 条 + 4.6 新增 **3** 件 = **20**。

其中 4 份为预设自足性副本：`hos_opaque_black_tights`→`urban_chic`、`acc_silver_chunky_hoop`→`urban_chic`（korean_street，目标包 urban_chic）；`acc_pearl_necklace`→`daily_casual`（french_date）；`acc_metal_claw_clip`→`sport_ballet`（pilates_layered）——已回填表 5「目标 pack」列；这 4 件在目标包内原本不存在，不补即为跨包裸引用。

整链可复算：**291 − 2 = 289 语义 → 表 5 展开副本 506（已含预设补副本 4）→ + 137 件拆件新增 = 643**，与 1.1 / 1.2 逐格一致。备注：若只补 `hos_opaque_black_tights` 一份（即 641 口径），则 `pilates_layered` / `korean_street` / `french_date` 会各留 1 条跨包裸引用，与「0 跨包裸引用」硬要求冲突，故取 **643**。

下表是**高频万能单品 / 场景的副本 highlight 子集**（13 单品 + 4 场景 + 4 条预设驱动副本 = 21 条有效，便于人工抽查举例），**不是**完整副本清单——完整副本一律以表 5 的「目标 pack」列为准。第 18 行保留为已取消记录（C1-66 改判后不再需要跨包副本），避免条目跳号。

| # | 单品 / 场景 | 目标包（副本） | 说明 |
|---|---|---|---|
| 1 | `foot_black_loafers` | daily_casual + urban_chic | 源 id 保留主包，daily/urban 为副本 |
| 2 | `foot_white_sneakers` | daily_casual + sport_ballet | 同上 |
| 3 | `foot_black_chelsea_boots` | daily_casual + urban_chic | 同上 |
| 4 | `bot_black_wide_leg_trousers` | daily_casual + urban_chic | 同上 |
| 5 | `bot_raw_denim_straight_jeans` | daily_casual + urban_chic | 同上 |
| 6 | `acc_gold_hoop_earrings` | daily_casual + urban_chic + haute_couture | 同上 |
| 7 | `acc_pearl_round_stud` | daily_casual + urban_chic + haute_couture | 同上 |
| 8 | `hos_no_show_liner_socks` | 全 9 包 | 万能打底，9 包各一份副本 |
| 9 | `top_plain_crew_cotton_tee` | daily_casual + sport_ballet | 同上 |
| 10 | `top_white_fit_tee` | daily_casual + sport_ballet | 同上 |
| 11 | `acc_white_jade_bangle` | neo_chinese + ethnic_exotic | 同上 |
| 12 | `acc_gold_wristwatch` | daily_casual + urban_chic | 同上（与表 5 #243 一致，原 `haute_couture` 系误记，已删） |
| 13 | `hos_nude_sheer_pantyhose` | daily_casual + intimate_boudoir + urban_chic + haute_couture | 同上 |
| 14 | `boudoir_sheer_bedroom（场景）` | intimate_boudoir + daily_casual | 通用场景副本 |
| 15 | `boudoir_velvet_chaise（场景）` | intimate_boudoir + daily_casual | 通用场景副本 |
| 16 | `daily_floor_mirror（场景）` | daily_casual + urban_chic | 通用场景副本 |
| 17 | `urban_rainy_cafe（场景）` | urban_chic + daily_casual | 通用场景副本 |
| 18 | ~~`oriental_imperial_corridor（场景）`~~ **（已取消）** | —（不再分发副本） | **原为 S66「明制织金立领琵琶袖配马面裙」原 `recommended_scene`（红墙宫灯瑞雪古典游廊）的跨包副本；C1-66 已于 2026-12-11 由用户改判 `neo_chinese`，该场景即本包主归属场景，无需副本。行位保留以防条目跳号。** |
| 19 | `hos_opaque_black_tights` | daily_casual + intimate_boudoir + urban_chic | 预设 `korean_street`（目标包 urban_chic）引用，补 urban 副本；来源件 @ 表 5 #176 |
| 20 | `acc_silver_chunky_hoop` | daily_casual + anime_cosplay + urban_chic | 预设 `korean_street`（目标包 urban_chic）引用，补 urban 副本；来源件 @ 表 5 #266 |
| 21 | `acc_pearl_necklace` | haute_couture + neo_chinese + daily_casual | 预设 `french_date`（目标包 daily_casual）引用，补 daily 副本；来源件 @ 表 5 #255 |
| 22 | `acc_metal_claw_clip` | daily_casual + sport_ballet | 预设 `pilates_layered`（目标包 sport_ballet）引用，补 sport 副本；来源件 @ 表 5 #277 |

## 4. 97 套常规套装 + 9 预设完整映射表

### 4.1 命名与阅读约定

- **原子单品 id**：`{pack前缀}_{槽位}_{语义}`，pack 前缀 = `uc`(urban_chic) / `ib`(intimate_boudoir) / `nc`(neo_chinese) / `rs`(resort_swimwear) / `hc`(haute_couture) / `sb`(sport_ballet) / `ee`(ethnic_exotic) / `ac`(anime_cosplay) / `dc`(daily_casual)；槽位缩写 `in/ou/bo/ho/fo/ac`。
- **set_id**：`{pack前缀}_set_{语义}`，每套一个，全库唯一。
- **类型**：`atomic_set` = 一体件（单原子件 + `replaces_slots` 覆盖下装/外层，避免二次拆分）；`可拆` = 按槽位拆成多件独立原子单品。
- **复用**：写作 `=既有id`，表示该槽位直接挂既有原子单品，**不新增、不删除**。
- **描述保真（反保守化红线）**：拆件行只给 `原子 id + 槽位` 定位，**材质 / 色号 / 克重 / 透视 / 露肤 / 丝袜 / 内衣支撑 / 剪裁 / 体态张力等全部原词，一律落在同块「原 value」原文里，逐字未改**。不另做中文摘抄，是为了避免二次转写造成柔化或删减——原 value 才是判定依据。
- **场景绑定（DESIGN 重绑）**：`scene_id` 采用 DESIGN 重绑结果，**允许偏离 `clothing.json` 的 `recommended_scene`**（共 16 条偏离，逐套见各明细行的 `scene` 字段）；这是合法设计选择，不视为场景悬空。源推荐场景为空者（如 S52）记「无」，不写字符串 `"null"`。
- **套装归属与拍板**：#66 明制织金立领琵琶袖配马面裙已于 2026-12-11 由用户拍板改判 `neo_chinese`（原 `ethnic_exotic`），本章 S66 条目已按新归属落盘。

> `daily_casual` 无专属套装（**0 套**）：其内容全部由第 5 章的 291 件原有单品与 4.10 的 5 套预设承载，故本章不单列 daily 小节（按包合计 97 套 + 0 套 = 97）。

### 4.2 `intimate_boudoir`（14 套｜拆件新增 15 件）

| # | 原名称（clothing.json 逐字） | set_id | 类型 | 拆件 / replaces | scene_id |
|---|---|---|---|---|---|
| 1 | 低桃心领细吊带罗纹针织裙 (Sweetheart Ribbed Knit · 丰满标杆) | `ib_set_sweetheart_rib_knit_dress` | atomic_set | `ib_in_sweetheart_rib_knit_dress`<br>replaces: `[bo]` | `boudoir_sheer_bedroom` |
| 2 | 法式方领修身羊绒短袖裙 (Square-Neck Cashmere · 苗条标杆) | `ib_set_square_neck_cashmere_dress` | atomic_set | `ib_in_square_neck_cashmere_dress`<br>replaces: `[bo]` | `boudoir_velvet_chaise` |
| 3 | 男友风微透真丝白衬衫 (Sheer Boyfriend Silk Shirt) | `ib_set_sheer_boyfriend_silk_shirt` | 可拆 | `in:top_ivory_silk_shirt`（复用） | `boudoir_sheer_bedroom` |
| 4 | 法式蕾丝拼接真丝吊带睡裙 (Chantilly Lace Silk Slip) | `ib_set_chantilly_lace_silk_slip` | atomic_set | `ib_in_chantilly_lace_silk_slip_dress`<br>replaces: `[bo]` | `boudoir_sheer_bedroom` |
| 5 | 安哥拉兔毛斜肩绑带毛衣 (Angora Asymmetric Wrap Knit) | `ib_set_angora_asym_wrap_knit` | 可拆 | `ib_in_angora_asym_wrap_knit` | `boudoir_fireside_rug` |
| 6 | 淡粉挂脖荷叶边与多层蕾丝蛋糕裙 (Blush Halter Ruffle Top & Tiered Lace Mini) | `ib_set_blush_halter_ruffle_tiered_mini` | 可拆 | `ib_in_blush_halter_ruffle_top`<br>`ib_bo_tiered_lace_cake_mini` | `boudoir_venetian_kitchen` |
| 7 | 奶黄镂空钩花薄针织罩衫配真丝吊带 (Butter-Yellow Openwork Crochet Knit & Silk Slip) | `ib_set_butter_crochet_overlay_silk_slip` | 可拆 | `ib_ou_butter_openwork_crochet_knit`<br>`ib_in_ivory_bias_silk_slip` | `boudoir_kyoto_tatami` |
| 8 | 深V挂脖金属环扣针织包臀裙 (Halter O-Ring Sculpted Knit) | `ib_set_halter_oring_knit_bodycon` | atomic_set | `ib_in_halter_oring_knit_bodycon`<br>replaces: `[bo]` | `boudoir_velvet_chaise` |
| 9 | 哥特蕾丝鱼骨束腰胸衣裙 (Boned Corset Bustier Mini) | `ib_set_gothic_lace_boned_bustier_dress` | atomic_set | `ib_in_gothic_lace_boned_bustier_dress`<br>replaces: `[bo]` | `boudoir_fireside_rug` |
| 10 | 欧根纱透视泡泡袖鱼骨束胸衣 (Organza Puff-Sleeve Bustier) | `ib_set_organza_puff_sleeve_bustier` | 可拆 | `ib_in_organza_puff_sleeve_bustier` | `boudoir_sheer_bedroom` |
| 11 | 流光重磅真丝斜裁露背吊带裙 (Liquid Silk Bias-Cut Slip) | `ib_set_liquid_silk_bias_backless_slip` | atomic_set | `ib_in_liquid_silk_bias_backless_slip`<br>replaces: `[bo]` | `boudoir_velvet_chaise` |
| 12 | 极简抹胸褶皱微短包臀裙 (Ruched Strapless Micro Bodycon) | `ib_set_ruched_strapless_micro_bodycon` | atomic_set | `ib_in_ruched_strapless_micro_bodycon`<br>replaces: `[bo]` | `boudoir_venetian_kitchen` |
| 13 | 开胸水滴镂空高领长袖紧身衣 (Keyhole Turtleneck Ribbed Top) | `ib_set_keyhole_turtleneck_ribbed_top` | 可拆 | `ib_in_keyhole_turtleneck_ribbed_top` | `boudoir_fireside_rug` |
| 14 | 镜面液态乳胶高叉连体衣 (High-Gloss Liquid Latex Bodysuit) | `ib_set_liquid_latex_high_cut_bodysuit` | atomic_set | `ib_in_liquid_latex_high_cut_bodysuit`<br>replaces: `[bo, ou]` | `boudoir_marble_bathtub` |

#### 明细（含原始 `value` 全文）

##### 原组：✨ 纯欲私享与轻奢针织 (Pure Desire & Luxe Knit)

**S01 · 低桃心领细吊带罗纹针织裙 (Sweetheart Ribbed Knit · 丰满标杆)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_sweetheart_rib_knit_dress`｜**scene**：`boudoir_sheer_bedroom`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ib_in_sweetheart_rib_knit_dress`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> form-fitting charcoal-taupe fine-ribbed cashmere-blend knit midi dress with a deep sweetheart neckline and delicate thin spaghetti straps, high-elasticity vertical rib knit fabric stretching tautly across the bust hemispheres and tapering sharply into a cinched waist, pronounced vertical knit tension lines and deep underbust shadow fold; accessorized with a dainty 18k rose-gold collarbone chain featuring a tiny teardrop diamond pendant resting at the upper cleavage shadow, and minimalist pearl stud earrings

**S02 · 法式方领修身羊绒短袖裙 (Square-Neck Cashmere · 苗条标杆)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_square_neck_cashmere_dress`｜**scene**：`boudoir_velvet_chaise`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ib_in_square_neck_cashmere_dress`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> tailored heather-grey ultra-fine merino wool and cashmere short-sleeve knit dress with a wide architectural French square neckline framing the collarbones and upper bust fullness, 2x2 micro-ribbed weave hugging the ribcage and waist with crisp horizontal stretch gradients across the chest; accessorized with a layered gold choker necklace, a small solitaire diamond drop resting on the sternum, and a vintage gold dress watch with a slim brown leather strap

**S03 · 男友风微透真丝白衬衫 (Sheer Boyfriend Silk Shirt)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_sheer_boyfriend_silk_shirt`｜**scene**：`boudoir_sheer_bedroom`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`top_ivory_silk_shirt`（in · **复用既有原子，不新增**）
- **备注**：C2 复用既有原子 top_ivory_silk_shirt，不新增
- **原 value（clothing.json 逐字，未删减）**：

> oversized yet waist-draped 16-momme semi-sheer ivory mulberry silk button-down shirt, top three mother-of-pearl buttons left undone to form a deep V-neck revealing the collarbone and inner bust contour, subtle fabric tension pulling across the chest buttons with soft backlit translucency outlining the silhouette; accessorized with a slender platinum lariat necklace dipping into the neckline and delicate silver hoop earrings

**S04 · 法式蕾丝拼接真丝吊带睡裙 (Chantilly Lace Silk Slip)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_chantilly_lace_silk_slip`｜**scene**：`boudoir_sheer_bedroom`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ib_in_chantilly_lace_silk_slip_dress`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> champagne-blush 22-momme liquid mulberry silk bias-cut camisole slip dress, plunging V-neckline bordered with intricate sheer black French Chantilly floral eyelash lace, liquid satin fabric clinging closely to the bust curvature and waist indentation with specular highlights along the apex; accessorized with a thin gold chain anklet, a delicate ruby collarbone pendant, and a silk hair ribbon

**S05 · 安哥拉兔毛斜肩绑带毛衣 (Angora Asymmetric Wrap Knit)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_angora_asym_wrap_knit`｜**scene**：`boudoir_fireside_rug`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ib_in_angora_asym_wrap_knit`（in）
- **备注**：原 value 另含同色高腰罗纹迷你裙；D 区仅指定 in 槽位，裙装不新增原子（可复用 bot_cream_knit_mini_skirt）
- **原 value（clothing.json 逐字，未删减）**：

> cloud-soft ivory angora and mohair blend asymmetric off-one-shoulder knit sweater top with a wrap-around waist ribbon that cinches tightly below the ribcage, paired with a matching high-waisted soft ivory rib-knit mini skirt, fluffy halo fibers catching soft rim light while the wrap panels drape naturally across the bust volume; accessorized with long baroque pearl drop earrings grazing the exposed shoulder and a stack of thin gold rings

**S06 · 淡粉挂脖荷叶边与多层蕾丝蛋糕裙 (Blush Halter Ruffle Top & Tiered Lace Mini)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_blush_halter_ruffle_tiered_mini`｜**scene**：`boudoir_venetian_kitchen`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ib_in_blush_halter_ruffle_top`（in）
- **拆件**：`ib_bo_tiered_lace_cake_mini`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> blush-pink ruffled halter-neck cropped top with thin neck ties and a low open back framed by soft gathering, paired with a cream-white tiered lace cake mini skirt in layered gauzy tulle; accessorized with semi-sheer white lace-edged thigh-high stockings and a glossy silk bow hair clip

**S07 · 奶黄镂空钩花薄针织罩衫配真丝吊带 (Butter-Yellow Openwork Crochet Knit & Silk Slip)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_butter_crochet_overlay_silk_slip`｜**scene**：`boudoir_kyoto_tatami`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ib_ou_butter_openwork_crochet_knit`（ou）
- **拆件**：`ib_in_ivory_bias_silk_slip`（in）
- **原 value（clothing.json 逐字，未删减）**：

> butter-yellow hand-crocheted openwork knit cover-up with relaxed dropped shoulders and geometric openwork stitches, worn open over an ivory slim bias-cut 19-momme mulberry silk thin-strap slip top and matching high-waisted silk shorts, warm morning light filtering through the crochet gaps and translucent silk layers

##### 原组：🔥 极致曲线与紧身张力 (Sculpted Bodycon & High-Tension)

**S08 · 深V挂脖金属环扣针织包臀裙 (Halter O-Ring Sculpted Knit)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_halter_oring_knit_bodycon`｜**scene**：`boudoir_velvet_chaise`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ib_in_halter_oring_knit_bodycon`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> sculpted espresso-brown high-density stretch-knit bodycon dress featuring a plunging halter neckline connected at the center bust by a brushed-brass O-ring clasp, radial tension pleats fanning outward from the central metal ring across the full bust hemispheres, open back and contoured waist seam; accessorized with hammered gold statement cuff bracelets and geometric gold ear cuffs

**S09 · 哥特蕾丝鱼骨束腰胸衣裙 (Boned Corset Bustier Mini)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_gothic_lace_boned_bustier_dress`｜**scene**：`boudoir_fireside_rug`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ib_in_gothic_lace_boned_bustier_dress`（in · 一体件，覆盖 bo）
- **备注**：C1 备选：anime_cosplay
- **原 value（clothing.json 逐字，未删减）**：

> structured midnight-black satin and sheer floral-mesh corset bustier mini dress, anatomical underwire demi-cups lifting and supporting the bust with visible vertical whalebone corset channels cinching the waist into an extreme hourglass ratio, ruched stretch-satin skirt hugging the hips; accessorized with a black velvet cameo choker necklace and antique silver filigree drop earrings

**S10 · 欧根纱透视泡泡袖鱼骨束胸衣 (Organza Puff-Sleeve Bustier)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_organza_puff_sleeve_bustier`｜**scene**：`boudoir_sheer_bedroom`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ib_in_organza_puff_sleeve_bustier`（in）
- **备注**：C2 记「组2束胸衣←top_matte_black_boned_bustier」为设计来源标注，非 id 级复用（见 C2 备注）
- **原 value（clothing.json 逐字，未删减）**：

> romantic ivory silk-organza corset top with sheer voluminous puff sleeves and a structured sweetheart bustier bodice, visible satin boning channels and delicate hook-and-eye front closures straining subtly against the chest curve, paired with a high-waisted fitted satin pencil skirt; accessorized with a vintage freshwater pearl choker and teardrop pearl earrings

**S11 · 流光重磅真丝斜裁露背吊带裙 (Liquid Silk Bias-Cut Slip)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_liquid_silk_bias_backless_slip`｜**scene**：`boudoir_velvet_chaise`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ib_in_liquid_silk_bias_backless_slip`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> emerald-green 25-momme heavy silk charmeuse bias-cut evening slip dress with ultra-thin crossed spaghetti straps and a cowl neckline that drapes fluidly over the bust hemispheres, liquid-like specular sheen and sharp underbust shadow transition; accessorized with a serpentine gold upper-arm cuff and long emerald-cut crystal ear drops

**S12 · 极简抹胸褶皱微短包臀裙 (Ruched Strapless Micro Bodycon)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_ruched_strapless_micro_bodycon`｜**scene**：`boudoir_venetian_kitchen`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ib_in_ruched_strapless_micro_bodycon`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> second-skin wine-red micro-modal stretch jersey strapless bodycon mini dress, non-slip contoured bust band gripping the upper chest curve while dense side-seam ruching creates crisp horizontal tension folds across the bust, waist, and hips; accessorized with a sparkling tennis necklace and stiletto heel straps

**S13 · 开胸水滴镂空高领长袖紧身衣 (Keyhole Turtleneck Ribbed Top)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_keyhole_turtleneck_ribbed_top`｜**scene**：`boudoir_fireside_rug`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ib_in_keyhole_turtleneck_ribbed_top`（in）
- **备注**：C3 标为一体件；D 区标可拆（仅 in 单槽），新增件数等价，落盘以 D 区为准
- **原 value（clothing.json 逐字，未删减）**：

> jet-black fine-gauge ribbed knit long-sleeve bodysuit with a high mock-turtleneck collar and a wide teardrop keyhole cutout centered over the upper chest, taut knit ribs expanding visibly over the bust apex before narrowing sharply at the waist; accessorized with minimal platinum geometric studs and a sleek metallic waist chain

**S14 · 镜面液态乳胶高叉连体衣 (High-Gloss Liquid Latex Bodysuit)**

- **目标包**：`intimate_boudoir`｜**set_id**：`ib_set_liquid_latex_high_cut_bodysuit`｜**scene**：`boudoir_marble_bathtub`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo, ou]`
- **原子件**：`ib_in_liquid_latex_high_cut_bodysuit`（in · 一体件，覆盖 bo + ou）
- **原 value（clothing.json 逐字，未删减）**：

> vacuum-fitted crimson-black high-gloss molded latex bodysuit with a deep sweetheart neckline and high-cut French leg line, mirror-like specular highlights tracing the exact 3D hemisphere of the bust and narrow waist indentation; accessorized with a polished chrome collar choker and matching metallic wrist cuffs

### 4.3 `neo_chinese`（19 套｜拆件新增 25 件）

| # | 原名称（clothing.json 逐字） | set_id | 类型 | 拆件 / replaces | scene_id |
|---|---|---|---|---|---|
| 15 | 老上海绯红金丝重磅织锦缎旗袍 (1930s Crimson Gold Brocade Qipao · 经典标杆) | `nc_set_crimson_gold_brocade_qipao` | atomic_set | `nc_in_crimson_gold_brocade_qipao`<br>replaces: `[bo]` | `oriental_1930s_ballroom` |
| 16 | 花样年华墨绿丝绒水滴领长旗袍 (Emerald Silk-Velvet Teardrop Qipao) | `nc_set_emerald_velvet_teardrop_qipao` | atomic_set | `nc_in_emerald_velvet_teardrop_qipao`<br>replaces: `[bo]` | `oriental_jiangnan_teahouse` |
| 17 | 香槟白25姆米流光真丝无袖旗袍 (Champagne 25-Momme Liquid Silk Qipao) | `nc_set_champagne_silk_sleeveless_qipao` | atomic_set | `nc_in_champagne_silk_sleeveless_qipao`<br>replaces: `[bo]` | `oriental_jiangnan_teahouse` |
| 18 | 暗夜黑蕾丝半透鱼骨束腰改良旗袍 (Black Chantilly Lace Corset Qipao) | `nc_set_black_lace_corset_qipao` | atomic_set | `nc_in_black_lace_corset_qipao`<br>replaces: `[bo]` | `oriental_1930s_ballroom` |
| 19 | 青花瓷蓝白宋锦刺绣修身短旗袍 (Blue-and-White Porcelain Brocade Mini Qipao) | `nc_set_porcelain_song_brocade_mini_qipao` | atomic_set | `nc_in_porcelain_song_brocade_mini_qipao`<br>replaces: `[bo]` | `oriental_jiangnan_teahouse` |
| 20 | 烟粉非遗香云纱斜襟微透茶歇旗袍 (Dusty-Rose Gambiered Silk Gauze Qipao) | `nc_set_dusty_rose_gambiered_qipao` | atomic_set | `nc_in_dusty_rose_gambiered_qipao`<br>replaces: `[bo]` | `oriental_jiangnan_teahouse` |
| 21 | 黑金龙凤暗纹高领露背晚宴旗袍 (Black-and-Gold Jacquard Open-Back Qipao) | `nc_set_black_gold_jacquard_backless_qipao` | atomic_set | `nc_in_black_gold_jacquard_backless_qipao`<br>replaces: `[bo]` | `oriental_imperial_corridor` |
| 22 | 江南青玉色重磅真丝双绉琵琶扣旗袍 (Celadon Silk Crepe Pipa-Button Qipao) | `nc_set_celadon_crepe_pipa_qipao` | atomic_set | `nc_in_celadon_crepe_pipa_qipao`<br>replaces: `[bo]` | `oriental_jiangnan_teahouse` |
| 23 | 胭脂红半透乔其纱叠穿抹胸旗袍 (Rouge Sheer Georgette Over Bustier Qipao) | `nc_set_rouge_georgette_bustier_qipao` | 可拆 | `nc_in_rouge_georgette_bustier_qipao`<br>`nc_bo_rouge_georgette_slit_skirt` | `oriental_1930s_ballroom` |
| 24 | 新中式挂脖削肩露腰分体改良旗袍 (Neo-Chinese Halter Cutout Two-Piece Qipao) | `nc_set_halter_cutout_two_piece_qipao` | 可拆 | `nc_in_halter_cutout_qipao_top`<br>`nc_bo_high_waist_qipao_skirt` | `oriental_jiangnan_teahouse` |
| 25 | 紫罗兰幻彩真丝塔夫绸蝴蝶扣旗袍 (Iridescent Violet Silk Taffeta Qipao) | `nc_set_iridescent_violet_taffeta_qipao` | atomic_set | `nc_in_iridescent_violet_taffeta_qipao`<br>replaces: `[bo]` | `oriental_jiangnan_teahouse` |
| 26 | 民国名媛纯白蕾丝羽毛袖高定旗袍 (Republican-Era Ivory Lace & Feather Qipao) | `nc_set_ivory_lace_feather_qipao` | atomic_set | `nc_in_ivory_lace_feather_qipao`<br>replaces: `[bo]` | `oriental_1930s_ballroom` |
| 27 | 暗黑御姐哑光小羊皮拉链机能旗袍 (Matte Lambskin Leather Front-Zip Qipao) | `nc_set_matte_lambskin_zip_qipao` | atomic_set | `nc_in_matte_lambskin_zip_qipao`<br>replaces: `[bo]` | `oriental_imperial_corridor` |
| 28 | 流光银灰重磅醋酸缎斜开叉名媛旗袍 (Liquid Silver Heavy Acetate Satin Qipao) | `nc_set_silver_acetate_satin_qipao` | atomic_set | `nc_in_silver_acetate_satin_qipao`<br>replaces: `[bo]` | `oriental_jiangnan_teahouse` |
| 29 | 绯樱粉欧根纱泡袖桃心领纯欲旗袍 (Sakura-Pink Organza Puff-Sleeve Qipao) | `nc_set_sakura_organza_puff_qipao` | atomic_set | `nc_in_sakura_organza_puff_qipao`<br>replaces: `[bo]` | `oriental_jiangnan_teahouse` |
| 30 | 帝王紫金丝天鹅绒宝石盘扣宮廷旗袍 (Imperial Purple Velvet Gemstone-Clasp Qipao) | `nc_set_imperial_purple_velvet_qipao` | atomic_set | `nc_in_imperial_purple_velvet_qipao`<br>replaces: `[bo]` | `oriental_imperial_corridor` |
| 61 | 盛唐织金抹胸大袖衫配齐胸襦裙 (Tang Dynasty Gold-Brocade Bustier Hanfu) | `nc_set_tang_gold_brocade_hanfu` | 可拆 | `nc_ou_tang_gold_brocade_wide_sleeve`<br>`nc_in_tang_gold_brocade_bustier`<br>`nc_bo_chest_high_pleated_skirt` | `oriental_imperial_corridor` |
| 62 | 敦煌飞天流光轻纱露腰舞姬服 (Dunhuang Celestial Silk Dancer Attire) | `nc_set_dunhuang_celestial_dancer` | 可拆 | `nc_in_dunhuang_sheer_wrap_top`<br>`nc_bo_dunhuang_flowing_skirt` | `oriental_dunhuang_dunes` |
| 66 | 明制织金立领琵琶袖配马面裙 (Ming Dynasty Gold-Woven Jacket & Mamianqun) | `nc_set_ming_gold_jacket_mamianqun` | 可拆 | `nc_ou_ming_gold_woven_jacket`<br>`nc_bo_mamianqun_pleated_skirt` | `oriental_imperial_corridor` |

#### 明细（含原始 `value` 全文）

##### 原组：🪭 华美旗袍与新中式高定 (Cheongsam & Qipao Couture)

**S15 · 老上海绯红金丝重磅织锦缎旗袍 (1930s Crimson Gold Brocade Qipao · 经典标杆)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_crimson_gold_brocade_qipao`｜**scene**：`oriental_1930s_ballroom`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_crimson_gold_brocade_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> bespoke 1930s Shanghai-style crimson-and-gold heavy silk brocade cheongsam (qipao) with a stiff high mandarin collar, diagonal handmade gold silk pankou knot buttons across the upper chest framing a subtle teardrop keyhole cutout, custom-darted bodice pulling taut over the full 3D bust hemispheres and tapering sharply into a cinched waist before opening into a thigh-high side slit; accessorized with imperial green jadeite drop earrings, a carved white jade hairpin, and a gold bangle

**S16 · 花样年华墨绿丝绒水滴领长旗袍 (Emerald Silk-Velvet Teardrop Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_emerald_velvet_teardrop_qipao`｜**scene**：`oriental_jiangnan_teahouse`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_emerald_velvet_teardrop_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> Wong Kar-wai inspired deep emerald-green heavy French silk-velvet floor-length qipao, plush light-absorbing velvet creating deep midnight shadows in the underbust crease and a luminous emerald sheen along the bust apex, mandarin collar fastened with a pearl pankou clasp above a wide waterdrop chest cutout, high side slit; accessorized with vintage gold filigree chandelier earrings and a translucent green jadeite bangle

**S17 · 香槟白25姆米流光真丝无袖旗袍 (Champagne 25-Momme Liquid Silk Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_champagne_silk_sleeveless_qipao`｜**scene**：`oriental_jiangnan_teahouse`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_champagne_silk_sleeveless_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> ultra-fluid pearl-champagne 25-momme mulberry silk charmeuse sleeveless qipao with a clean closed high mandarin collar and crisp stitched silk trim along the collar and armholes, bias-cut opaque liquid satin draping smoothly over the rounded 3D bust curvature and indented waist with luminous pearl-white silk sheen distinct from skin tone, deep underbust shadow transitions, and a high hip-bone side slit; accessorized with a multi-strand Akoya pearl choker resting neatly around the collar, teardrop pearl earrings, and a delicate gold bracelet

**S18 · 暗夜黑蕾丝半透鱼骨束腰改良旗袍 (Black Chantilly Lace Corset Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_black_lace_corset_qipao`｜**scene**：`oriental_1930s_ballroom`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_black_lace_corset_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> provocative neo-oriental midnight-black qipao combining a satin mandarin collar with a sheer black French Chantilly floral lace upper-chest and open-back yoke, structured internal whalebone corset bodice lifting the bust hemispheres and cinching the waist into an extreme hourglass ratio, dual thigh-high slits; accessorized with black diamond drop earrings and a jet-black velvet ribbon hair ornament

**S19 · 青花瓷蓝白宋锦刺绣修身短旗袍 (Blue-and-White Porcelain Brocade Mini Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_porcelain_song_brocade_mini_qipao`｜**scene**：`oriental_jiangnan_teahouse`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_porcelain_song_brocade_mini_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> crisp ivory-and-cobalt-blue Song brocade micro-mini qipao featuring raised silver-thread peony embroidery, royal-blue satin piping tracing the slanted lapel across the full chest swell, tailored waist darts and V-notched high hip slits elongating the thighs; accessorized with blue sapphire stud earrings, a silver butterfly hairpin, and a thin silver bangle

**S20 · 烟粉非遗香云纱斜襟微透茶歇旗袍 (Dusty-Rose Gambiered Silk Gauze Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_dusty_rose_gambiered_qipao`｜**scene**：`oriental_jiangnan_teahouse`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_dusty_rose_gambiered_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> authentic heritage Xiangyunsha (gambiered Canton silk gauze) qipao in warm dusty-rose with a subtle antique-bronze metallic sheen, lightweight semi-translucent silk gauze molding softly over the bust and ribcage with natural tension folds radiating from pink jadeite bead buttons; accessorized with rose-quartz tassel earrings and a braided silk cord bracelet

**S21 · 黑金龙凤暗纹高领露背晚宴旗袍 (Black-and-Gold Jacquard Open-Back Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_black_gold_jacquard_backless_qipao`｜**scene**：`oriental_imperial_corridor`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_black_gold_jacquard_backless_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> regal jet-black silk jacquard evening qipao woven with gleaming 24k gold thread phoenix motifs, high structured mandarin collar with a vertical front slit window framing the central cleavage shadow, dramatic open-back cut descending to the lower waist indentation, floor-length mermaid hem with a high slit; accessorized with hammered gold statement earrings and a golden phoenix hairpin

**S22 · 江南青玉色重磅真丝双绉琵琶扣旗袍 (Celadon Silk Crepe Pipa-Button Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_celadon_crepe_pipa_qipao`｜**scene**：`oriental_jiangnan_teahouse`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_celadon_crepe_pipa_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> serene celadon-jade 30-momme heavyweight silk crepe de chine (shuangzhou) tailored qipao, matte-luminous drape that hugs the bust-to-waist S-curve with organic gravity-driven tension folds, intricate hand-knotted silk pipa frog buttons arranged diagonally across the upper chest; accessorized with a mutton-fat white jade pendant, celadon ear drops, and a carved jade ring

**S23 · 胭脂红半透乔其纱叠穿抹胸旗袍 (Rouge Sheer Georgette Over Bustier Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_rouge_georgette_bustier_qipao`｜**scene**：`oriental_1930s_ballroom`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`nc_in_rouge_georgette_bustier_qipao`（in）
- **拆件**：`nc_bo_rouge_georgette_slit_skirt`（bo）
- **备注**：C3 例外：分体改良旗袍，可拆
- **原 value（clothing.json 逐字，未删减）**：

> dual-layer couture qipao featuring a sculpted crimson satin sweetheart bustier bodysuit worn beneath a whisper-thin translucent rouge silk-georgette outer qipao, creating a seductive skin-and-silhouette translucency across the collarbones, upper bust swell, and waist while maintaining crisp mandarin-collar tailoring; accessorized with pigeon-blood ruby drop earrings

**S24 · 新中式挂脖削肩露腰分体改良旗袍 (Neo-Chinese Halter Cutout Two-Piece Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_halter_cutout_two_piece_qipao`｜**scene**：`oriental_jiangnan_teahouse`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`nc_in_halter_cutout_qipao_top`（in）
- **拆件**：`nc_bo_high_waist_qipao_skirt`（bo）
- **备注**：C3 例外：分体改良旗袍，可拆
- **原 value（clothing.json 逐字，未删减）**：

> high-tension modern two-piece qipao ensemble consisting of a mandarin-collar silk halter crop top that exposes the shoulders and wraps tautly beneath the underbust with a crossed silk tie, paired with a high-waisted contoured satin pencil maxi skirt with a thigh-high slit and a dainty 18k gold waist chain resting across the bare midriff

**S25 · 紫罗兰幻彩真丝塔夫绸蝴蝶扣旗袍 (Iridescent Violet Silk Taffeta Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_iridescent_violet_taffeta_qipao`｜**scene**：`oriental_jiangnan_teahouse`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_iridescent_violet_taffeta_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> glamorous shot-silk taffeta qipao shifting iridescently between deep royal violet and rose-magenta along the highest curvature of the bust and hips, crisp architectural bust darts creating radial stretch creases toward amethyst-inlaid silver butterfly frog clasps at the chest; accessorized with amethyst crystal ear cuffs and a silver filigree bracelet

**S26 · 民国名媛纯白蕾丝羽毛袖高定旗袍 (Republican-Era Ivory Lace & Feather Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_ivory_lace_feather_qipao`｜**scene**：`oriental_1930s_ballroom`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_ivory_lace_feather_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> 1920s Shanghai socialite couture qipao crafted from intricate ivory corded guipure lace over a warm champagne-nude silk charmeuse lining, pearl-beaded mandarin collar and cap sleeves trimmed with airy white ostrich feathers, tightly darted waist accentuating the full bust projection; accessorized with a vintage diamond-and-pearl drop necklace

**S27 · 暗黑御姐哑光小羊皮拉链机能旗袍 (Matte Lambskin Leather Front-Zip Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_matte_lambskin_zip_qipao`｜**scene**：`oriental_imperial_corridor`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_matte_lambskin_zip_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> edgy urban-oriental mini qipao tailored from supple second-skin matte-black lambskin leather, structured mandarin collar with a polished silver ring-zipper pulled halfway down the sternum to frame the deep cleavage shadow, contoured princess seams sculpting an extreme waist-to-hip curve; accessorized with silver hoop earrings and a leather choker

**S28 · 流光银灰重磅醋酸缎斜开叉名媛旗袍 (Liquid Silver Heavy Acetate Satin Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_silver_acetate_satin_qipao`｜**scene**：`oriental_jiangnan_teahouse`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_silver_acetate_satin_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> molten silver-grey heavyweight acetate satin evening qipao, minimal stand collar with a draped asymmetric keyhole neckline that follows the 3D upper-chest swell, mirror-like metallic satin sheen highlighting the bust apex and narrow ribcage, high diagonal front-side slit; accessorized with platinum diamond tassel earrings

**S29 · 绯樱粉欧根纱泡袖桃心领纯欲旗袍 (Sakura-Pink Organza Puff-Sleeve Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_sakura_organza_puff_qipao`｜**scene**：`oriental_jiangnan_teahouse`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_sakura_organza_puff_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> pure-desire pastel sakura-pink silk satin and sheer organza mini qipao, translucent puff sleeves and a sweetheart cutout window framing the upper bust fullness beneath a delicate pearl-buttoned mandarin collar, figure-hugging ruched bodice and high side slits with silver-thread cherry blossom embroidery; accessorized with pink tourmaline ear studs

**S30 · 帝王紫金丝天鹅绒宝石盘扣宮廷旗袍 (Imperial Purple Velvet Gemstone-Clasp Qipao)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_imperial_purple_velvet_qipao`｜**scene**：`oriental_imperial_corridor`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`nc_in_imperial_purple_velvet_qipao`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> opulent imperial deep-purple silk velvet qipao bordered with antique gold brocade piping, cabochon ruby and seed-pearl frog clasps straining subtly across the full chest contour, plush velvet sculpting a dramatic contrast between the illuminated bust curve and shadowed waist indentation; accessorized with gold hairpin tassels and ruby ear drops

##### 原组：🏮 东方国风与异域雅韵 (Oriental & Exotic Elegance)

**S61 · 盛唐织金抹胸大袖衫配齐胸襦裙 (Tang Dynasty Gold-Brocade Bustier Hanfu)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_tang_gold_brocade_hanfu`｜**scene**：`oriental_imperial_corridor`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`nc_ou_tang_gold_brocade_wide_sleeve`（ou）
- **拆件**：`nc_in_tang_gold_brocade_bustier`（in）
- **拆件**：`nc_bo_chest_high_pleated_skirt`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> opulent Tang-dynasty inspired crimson-and-gold silk brocade high-waisted ruqun ensemble, structured embroidered silk moxiong bustier supporting and lifting the full bust hemispheres under a sheer ivory silk-gauze wide-sleeved outer robe, silk ribbon tied tightly directly beneath the underbust crease to accentuate chest projection; accessorized with a golden peony hair crown (buyao) and jadeite drop earrings

**S62 · 敦煌飞天流光轻纱露腰舞姬服 (Dunhuang Celestial Silk Dancer Attire)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_dunhuang_celestial_dancer`｜**scene**：`oriental_dunhuang_dunes`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`nc_in_dunhuang_sheer_wrap_top`（in）
- **拆件**：`nc_bo_dunhuang_flowing_skirt`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> ethereal vermilion, teal, and gold-leaf printed silk-chiffon Dunhuang celestial dancer ensemble, intricately embroidered silk brocade sweetheart bandeau bodice supporting the bust with dangling golden bead tassels beneath the underbust, sheer flowing silk scarves and a low-rise draped skirt revealing a slender waist; accessorized with an ornate filigree gold tiara, jade waist pendants, and golden upper-arm cuffs

**S66 · 明制织金立领琵琶袖配马面裙 (Ming Dynasty Gold-Woven Jacket & Mamianqun)**

- **目标包**：`neo_chinese`｜**set_id**：`nc_set_ming_gold_jacket_mamianqun`｜**scene**：`oriental_imperial_corridor`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`nc_ou_ming_gold_woven_jacket`（ou）
- **拆件**：`nc_bo_mamianqun_pleated_skirt`（bo）
- **备注**：C1-66 已于 2026-12-11 由用户拍板改判 `neo_chinese`（原 `ethnic_exotic`）；绑定场景 `oriental_imperial_corridor` 即本包主归属场景，同包直用，无需跨包副本
- **原 value（clothing.json 逐字，未删减）**：

> structured Ming-style standing-collar jacket in deep crimson silk with gold-woven cloud motifs, wide pipa sleeves and a fitted waist, paired with a pleated mamianqun skirt in layered dark red brocade, jade pendant and thin gold hairpin, heavy silk falling in crisp vertical folds

### 4.4 `resort_swimwear`（15 套｜拆件新增 26 件）

| # | 原名称（clothing.json 逐字） | set_id | 类型 | 拆件 / replaces | scene_id |
|---|---|---|---|---|---|
| 31 | 黑金O型环腰部镂空高定连体泳衣 (Black-Gold O-Ring Cutout Monokini · Level 1 度假标杆) | `rs_set_black_gold_oring_monokini` | atomic_set | `rs_in_black_gold_oring_monokini`<br>replaces: `[bo, ou]` | `resort_cliff_infinity_pool` |
| 32 | 极简纯白微罗纹方领高叉连体泳衣 (Ivory Micro-Ribbed Square-Neck One-Piece · Level 1 纯欲标杆) | `rs_set_ivory_square_neck_onepiece` | atomic_set | `rs_in_ivory_square_neck_onepiece`<br>replaces: `[bo, ou]` | `resort_mirror_beach` |
| 33 | 赫本风复古黑白撞色抹胸高腰比基尼 (Retro Hepburn Black-and-White Bandeau Bikini · Level 1) | `rs_set_hepburn_bandeau_highwaist_bikini` | 可拆 | `rs_in_hepburn_bandeau_top`<br>`rs_bo_high_waist_bikini_bottom` | `resort_mirror_beach` |
| 34 | 波西米亚手工钩针镂空针织比基尼 (Bohemian Hand-Crocheted Open-Knit Bikini · Level 1.5) | `rs_set_bohemian_crochet_bikini` | 可拆 | `rs_in_crochet_openknit_top`<br>`rs_bo_crochet_openknit_bottom` | `resort_maldives_deck` |
| 35 | 蜜桃粉前拉链修身长袖冲浪连体泳衣 (Peach-Pink Half-Zipper Surf Rashguard Swimsuit · Level 1.5) | `rs_set_peach_zip_surf_rashguard` | atomic_set | `rs_in_peach_zip_surf_rashguard`<br>replaces: `[bo, ou]` | `resort_santorini_terrace` |
| 36 | 香槟金液态缎面极细绳三角比基尼 (Champagne Liquid-Satin Micro-Triangle Bikini · Level 2 丰满标杆) | `rs_set_champagne_satin_micro_triangle_bikini` | 可拆 | `rs_in_champagne_satin_micro_triangle_top`<br>`rs_bo_champagne_satin_micro_triangle_bottom` | `resort_maldives_deck` |
| 37 | 祖母绿钢圈托胸18K金链条比基尼 (Emerald Underwire Gold-Chain Couture Bikini · Level 2 极致曲线) | `rs_set_emerald_underwire_gold_chain_bikini` | 可拆 | `rs_in_emerald_underwire_gold_chain_top`<br>`rs_bo_emerald_gold_chain_bottom` | `resort_cliff_infinity_pool` |
| 38 | 珊瑚红巴西高开叉褶皱抽绳比基尼 (Coral-Red Ruched Brazilian High-Cut Bikini · Level 2) | `rs_set_coral_ruched_brazilian_bikini` | 可拆 | `rs_in_coral_ruched_brazilian_top`<br>`rs_bo_coral_ruched_high_cut_bottom` | `resort_mirror_beach` |
| 39 | 冰川蓝交叉挂脖微露下胸弧线比基尼 (Glacier-Blue Cross-Halter Underbust-Cutout Bikini · Level 2.5) | `rs_set_glacier_cross_halter_underbust_bikini` | 可拆 | `rs_in_glacier_cross_halter_underbust_top`<br>`rs_bo_glacier_bikini_bottom` | `resort_cliff_infinity_pool` |
| 40 | 珍珠串饰白金美人鱼贝壳胸衣比基尼 (Akoya Pearl-Strung Scallop Bustier Bikini · Level 2.5) | `rs_set_pearl_scallop_bustier_bikini` | 可拆 | `rs_in_pearl_scallop_bustier_top`<br>`rs_bo_white_shell_bikini_bottom` | `resort_santorini_terrace` |
| 41 | 湿身微透真丝白衬衫叠穿纯黑细绳比基尼 (Wet Semi-Sheer Silk Shirt Over Micro Black Bikini · Level 3 湿身写真) | `rs_set_wet_silk_shirt_over_black_bikini` | 可拆 | `rs_ou_wet_sheer_silk_shirt`<br>`rs_in_black_string_bikini_top` | `resort_mirror_beach` |
| 42 | 海浪浸湿半透欧根纱纱丽配纯白细绳比基尼 (Water-Soaked Translucent Organza Sarong & White Bikini · Level 3) | `rs_set_soaked_organza_sarong_white_bikini` | 可拆 | `rs_bo_soaked_organza_sarong`<br>`rs_in_white_string_bikini_top` | `resort_maldives_deck` |
| 43 | 暗夜黑镜面液态乳胶高张力吊带比基尼 (Midnight-Black High-Gloss Liquid Latex Sling Bikini · Level 3 极限张力) | `rs_set_midnight_latex_sling_bikini` | 可拆 | `rs_in_midnight_latex_sling_top`<br>`rs_bo_midnight_latex_bikini_bottom` | `resort_onsen_pool` |
| 44 | 流光金属银极简微三角写真比基尼 (Molten-Silver Metallic Micro-Kini Gravure Set · Level 3) | `rs_set_molten_silver_microkini` | 可拆 | `rs_in_molten_silver_microkini_top`<br>`rs_bo_molten_silver_microkini_bottom` | `resort_onsen_pool` |
| 65 | 极简纯白微透亚麻深V度假长裙 (Sheer Linen Deep-V Resort Maxi) | `rs_set_sheer_linen_deep_v_maxi` | atomic_set | `rs_in_sheer_linen_deep_v_maxi`<br>replaces: `[bo]` | `resort_santorini_terrace` |

#### 明细（含原始 `value` 全文）

##### 原组：👙 泳装与海滩度假 (Swimwear & Resort Couture)

**S31 · 黑金O型环腰部镂空高定连体泳衣 (Black-Gold O-Ring Cutout Monokini · Level 1 度假标杆)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_black_gold_oring_monokini`｜**scene**：`resort_cliff_infinity_pool`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo, ou]`
- **原子件**：`rs_in_black_gold_oring_monokini`（in · 一体件，覆盖 bo + ou）
- **原 value（clothing.json 逐字，未删减）**：

> sculpted matte-black high-recovery Italian Lycra couture one-piece monokini featuring a deep plunging V-neckline connected at the center sternum by a brushed 18k-gold O-ring clasp, symmetrical crescent waist cutouts that carve an extreme hourglass waist-to-hip ratio while providing structured wrap-around support across the full 3D bust hemispheres, high-cut French leg line; accessorized with oversized tortoise-shell sunglasses resting on the head, a dainty gold body chain, and geometric gold hoop earrings

**S32 · 极简纯白微罗纹方领高叉连体泳衣 (Ivory Micro-Ribbed Square-Neck One-Piece · Level 1 纯欲标杆)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_ivory_square_neck_onepiece`｜**scene**：`resort_mirror_beach`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo, ou]`
- **原子件**：`rs_in_ivory_square_neck_onepiece`（in · 一体件，覆盖 bo + ou）
- **原 value（clothing.json 逐字，未删减）**：

> minimalist cream-ivory 2x2 micro-ribbed stretch-swimwear one-piece with an architectural wide square neckline and supportive wide shoulder straps that frame the collarbones and upper bust swell, high-density ribbed swim fabric stretching tautly across the chest apex with crisp vertical rib expansion and deep underbust shadow relief, high-cut hip silhouette; accessorized with a natural woven straw sun hat, freshwater pearl ear studs, and a thin gold collarbone chain

**S33 · 赫本风复古黑白撞色抹胸高腰比基尼 (Retro Hepburn Black-and-White Bandeau Bikini · Level 1)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_hepburn_bandeau_highwaist_bikini`｜**scene**：`resort_mirror_beach`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_in_hepburn_bandeau_top`（in）
- **拆件**：`rs_bo_high_waist_bikini_bottom`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> classic 1950s French Riviera black-and-ivory contrast two-piece bikini featuring a structured sweetheart underwire bandeau top with crisp white contrast piping that lifts and rounds the bust hemispheres, paired with high-waisted retro brief bottoms accented by gold decorative buttons that cinch the narrowest part of the waist; accessorized with cat-eye sunglasses, pearl drop earrings, and a silk head scarf

**S34 · 波西米亚手工钩针镂空针织比基尼 (Bohemian Hand-Crocheted Open-Knit Bikini · Level 1.5)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_bohemian_crochet_bikini`｜**scene**：`resort_maldives_deck`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_in_crochet_openknit_top`（in）
- **拆件**：`rs_bo_crochet_openknit_bottom`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> artisanal warm-sand cotton-silk hand-crocheted halter bikini set, intricate geometric openwork crochet stitches across the contoured triangle cups allowing subtle sun-kissed skin tone warmth to peek through while braided halter straps pull tautly from the full bust weight, paired with side-tie crochet bottoms with delicate shell tassels; accessorized with layered turquoise and hammered-gold necklaces and cowrie-shell anklets

**S35 · 蜜桃粉前拉链修身长袖冲浪连体泳衣 (Peach-Pink Half-Zipper Surf Rashguard Swimsuit · Level 1.5)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_peach_zip_surf_rashguard`｜**scene**：`resort_santorini_terrace`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo, ou]`
- **原子件**：`rs_in_peach_zip_surf_rashguard`（in · 一体件，覆盖 bo + ou）
- **原 value（clothing.json 逐字，未删减）**：

> sleek coral-peach and ivory color-blocked neoprene-spandex long-sleeve surf swimsuit, front heavy-duty silver zipper pulled halfway down the sternum to reveal the upper chest contour and deep central cleavage shadow, high-compression athletic seams sculpting the bust-to-waist S-curve with wet specular water sheen; accessorized with small waterproof gold hoop earrings and a sport dive watch

**S36 · 香槟金液态缎面极细绳三角比基尼 (Champagne Liquid-Satin Micro-Triangle Bikini · Level 2 丰满标杆)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_champagne_satin_micro_triangle_bikini`｜**scene**：`resort_maldives_deck`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_in_champagne_satin_micro_triangle_top`（in）
- **拆件**：`rs_bo_champagne_satin_micro_triangle_bottom`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> high-tension champagne-gold liquid-sheen Lycra triangle string bikini with ultra-thin spaghetti halter ties and a sliding underbust string band, tautly stretched triangle cups barely containing the prominent 3D bust hemispheres with visible elastic edge indentation, pronounced lateral side-bust curvature, and deep central and underbust occlusion shadows, paired with high-hip tie-side bikini bottoms; accessorized with a delicate 18k gold belly chain and a teardrop diamond collarbone pendant

**S37 · 祖母绿钢圈托胸18K金链条比基尼 (Emerald Underwire Gold-Chain Couture Bikini · Level 2 极致曲线)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_emerald_underwire_gold_chain_bikini`｜**scene**：`resort_cliff_infinity_pool`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_in_emerald_underwire_gold_chain_top`（in）
- **拆件**：`rs_bo_emerald_gold_chain_bottom`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> opulent emerald-green Italian shimmer-velvet and spandex underwire demi-cup bikini, anatomical structured half-cups lifting the heavy bust volume upward with gleaming 18k gold link chains replacing the shoulder and hip straps, subtle skin indentation where the gold chains bear the downward bust load, high-leg Brazilian cut bottoms; accessorized with emerald-cut crystal drop earrings and a matching gold arm cuff

**S38 · 珊瑚红巴西高开叉褶皱抽绳比基尼 (Coral-Red Ruched Brazilian High-Cut Bikini · Level 2)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_coral_ruched_brazilian_bikini`｜**scene**：`resort_mirror_beach`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_in_coral_ruched_brazilian_top`（in）
- **拆件**：`rs_bo_coral_ruched_high_cut_bottom`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> vibrant sunset-coral micro-ruched stretch-nylon bikini featuring a scooped halter bralette top with a keyhole center twist that gathers radial tension folds across the bust apex, paired with V-front high-leg Brazilian cut bottoms that elongate the hip and thigh line; accessorized with layered gold coin necklaces resting on the sun-kissed sternum and oversized gold hoops

**S39 · 冰川蓝交叉挂脖微露下胸弧线比基尼 (Glacier-Blue Cross-Halter Underbust-Cutout Bikini · Level 2.5)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_glacier_cross_halter_underbust_bikini`｜**scene**：`resort_cliff_infinity_pool`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_in_glacier_cross_halter_underbust_top`（in）
- **拆件**：`rs_bo_glacier_bikini_bottom`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> sculptural glacier-blue matte-Lycra wrap halter bikini top with wide crossed straps that loop around the neck and cinch tightly above a crescent underbust cutout window, framing the rounded lower bust hemisphere crease and deep contact shadow, paired with minimal high-rise string bottoms; accessorized with a silver lariat necklace dipping into the cleavage shadow and silver ear cuffs

**S40 · 珍珠串饰白金美人鱼贝壳胸衣比基尼 (Akoya Pearl-Strung Scallop Bustier Bikini · Level 2.5)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_pearl_scallop_bustier_bikini`｜**scene**：`resort_santorini_terrace`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_in_pearl_scallop_bustier_top`（in）
- **拆件**：`rs_bo_white_shell_bikini_bottom`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> bridal-resort iridescent pearl-white satin-spandex bikini featuring pleated scallop-shell underwire cups that lift and project the full bust silhouette, held by dual strands of luminous Akoya pearls across the shoulders and ribcage, paired with pearl-side-strapped bikini briefs; accessorized with baroque pearl chandelier earrings and a shimmering mother-of-pearl body glow

**S41 · 湿身微透真丝白衬衫叠穿纯黑细绳比基尼 (Wet Semi-Sheer Silk Shirt Over Micro Black Bikini · Level 3 湿身写真)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_wet_silk_shirt_over_black_bikini`｜**scene**：`resort_mirror_beach`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_ou_wet_sheer_silk_shirt`（ou）
- **拆件**：`rs_in_black_string_bikini_top`（in）
- **原 value（clothing.json 逐字，未删减）**：

> water-soaked semi-translucent ivory mulberry silk boyfriend shirt worn unbuttoned and clinging wetly to the shoulders and ribcage over a jet-black micro-triangle string bikini, wet silk adhering second-skin tight to the curves with warm skin tone and crisp black bikini strap contours showing through, glistening water droplets beading across the collarbone and upper chest swell; accessorized with a platinum collarbone chain and wet-look tousled hair

**S42 · 海浪浸湿半透欧根纱纱丽配纯白细绳比基尼 (Water-Soaked Translucent Organza Sarong & White Bikini · Level 3)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_soaked_organza_sarong_white_bikini`｜**scene**：`resort_maldives_deck`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_bo_soaked_organza_sarong`（bo）
- **拆件**：`rs_in_white_string_bikini_top`（in）
- **原 value（clothing.json 逐字，未删减）**：

> ultra-minimalist sunlit-white micro string bikini paired with a whisper-thin translucent champagne silk-organza pareo sarong wrapped loosely around the hips and trailing in the water, damp swimwear fabric stretching with high radial tension across the full 3D bust hemispheres while wet translucent organza clings to the waist and thighs; accessorized with a delicate gold waist chain, ruby navel pendant, and gold hoop earrings

**S43 · 暗夜黑镜面液态乳胶高张力吊带比基尼 (Midnight-Black High-Gloss Liquid Latex Sling Bikini · Level 3 极限张力)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_midnight_latex_sling_bikini`｜**scene**：`resort_onsen_pool`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_in_midnight_latex_sling_top`（in）
- **拆件**：`rs_bo_midnight_latex_bikini_bottom`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> provocative high-fashion midnight-black molded liquid-latex micro bikini with high-tension elastic sling straps and a central chrome ring connector, mirror-like specular highlights mapping the exact 3D hemisphere of the bust apex and sharp underbust shadow fold, visible strap indentation along the soft curves; accessorized with a polished chrome choker and sleek metallic wrist cuffs

**S44 · 流光金属银极简微三角写真比基尼 (Molten-Silver Metallic Micro-Kini Gravure Set · Level 3)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_molten_silver_microkini`｜**scene**：`resort_onsen_pool`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`rs_in_molten_silver_microkini_top`（in）
- **拆件**：`rs_bo_molten_silver_microkini_bottom`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> gravure-editorial molten-silver metallic-foil spandex micro-triangle bikini with ultra-slender cord ties pulled taut across a commanding hourglass bust-to-waist silhouette, liquid-mercury specular reflections highlighting the upper chest swell and lateral bust curvature, paired with low-rise metallic string briefs and a double-strand platinum waist chain

##### 原组：🏮 东方国风与异域雅韵 (Oriental & Exotic Elegance)

**S65 · 极简纯白微透亚麻深V度假长裙 (Sheer Linen Deep-V Resort Maxi)**

- **目标包**：`resort_swimwear`｜**set_id**：`rs_set_sheer_linen_deep_v_maxi`｜**scene**：`resort_santorini_terrace`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`rs_in_sheer_linen_deep_v_maxi`（in · 一体件，覆盖 bo）
- **备注**：C1 备选：daily_casual
- **原 value（clothing.json 逐字，未删减）**：

> sunlit-white organic fine-woven semi-sheer linen resort maxi dress with a plunging V-neckline, knotted twisted front detail directly beneath the bust crease creating radial tension folds across the chest, and high dual side slits; accessorized with layered natural cowrie-shell and hammered-gold necklaces, woven straw sun hat, and gold anklets

### 4.5 `haute_couture`（21 套｜拆件新增 25 件）

| # | 原名称（clothing.json 逐字） | set_id | 类型 | 拆件 / replaces | scene_id |
|---|---|---|---|---|---|
| 45 | 勃艮第酒红丝绒抹胸鱼尾礼服 (Burgundy Velvet Mermaid Gown) | `hc_set_burgundy_velvet_mermaid_gown` | atomic_set | `hc_in_burgundy_velvet_mermaid_gown`<br>replaces: `[bo]` | `couture_opera_staircase` |
| 46 | 香槟金深V水钻流苏高定礼服 (Champagne Crystal Fringe Gown) | `hc_set_champagne_crystal_fringe_gown` | atomic_set | `hc_in_champagne_crystal_fringe_gown`<br>replaces: `[bo]` | `couture_penthouse` |
| 47 | 挂脖露背垂坠感液态金属晚礼服 (Liquid Metallic Halter Gown) | `hc_set_liquid_metallic_halter_gown` | atomic_set | `hc_in_liquid_metallic_halter_gown`<br>replaces: `[bo]` | `couture_yacht_deck` |
| 48 | 赫本风鱼骨抹胸黑丝绒礼服 (Classic Black Velvet Couture Gown) | `hc_set_black_velvet_boned_gown` | atomic_set | `hc_in_black_velvet_boned_gown`<br>replaces: `[bo]` | `couture_opera_staircase` |
| 49 | 璀璨星河亮片抹胸开叉礼服 (Sequined Bustier High-Slit Gown) | `hc_set_sequined_bustier_slit_gown` | atomic_set | `hc_in_sequined_bustier_slit_gown`<br>replaces: `[bo]` | `couture_gala_terrace` |
| 50 | 酒红丝绒斜褶高开叉鸡尾酒裙配防水台T带高跟 (Burgundy Draped Velvet Cocktail Midi & Platform T-Strap) | `hc_set_burgundy_velvet_cocktail_platform` | 可拆 | `hc_in_burgundy_draped_velvet_bodice`<br>`hc_bo_burgundy_velvet_slit_midi`<br>`hc_fo_platform_t_strap_heel` | `couture_speakeasy` |
| 51 | 黑色暗纹提花赫本大摆茶歇礼服裙 (1950s Black Jacquard Full-Skirt Hepburn Gown) | `hc_set_black_jacquard_full_skirt_gown` | atomic_set | `hc_in_black_jacquard_full_skirt_gown`<br>replaces: `[bo]` | `couture_library` |
| 84 | 纯白真羽天使巨翼蕾丝鱼骨秀场装 (White Real-Feather Angel Wings & Lace Corset) | `hc_set_feather_angel_wing_corset` | 可拆 | `hc_in_white_feather_lace_corset`<br>`hc_ac_feather_angel_wings` | `couture_runway_dark` |
| 85 | 黑金水钻网纱绑带高定秀场束胸 (Black-and-Gold Crystal Mesh Runway Bustier) | `hc_set_black_gold_crystal_mesh_bustier` | 可拆 | `hc_in_black_gold_crystal_mesh_bustier` | `couture_runway_dark` |
| 86 | 玫瑰金重磅丝缎链条拖尾天使装 (Rose-Gold Satin Chain-Strap Runway Ensemble) | `hc_set_rose_gold_satin_chain_train` | atomic_set | `hc_in_rose_gold_satin_chain_train`<br>replaces: `[bo]` | `couture_runway_dark` |
| 87 | 冰川蓝水晶流苏透视鱼骨高定秀服 (Glacier-Blue Crystal Fringe Couture Corset) | `hc_set_glacier_crystal_fringe_corset` | atomic_set | `hc_in_glacier_crystal_fringe_corset`<br>replaces: `[bo]` | `couture_runway_dark` |
| 88 | 绯红鸵鸟羽披肩与丝绒高叉秀场战袍 (Crimson Ostrich-Feather Cape & Velvet Bodysuit) | `hc_set_crimson_ostrich_cape_velvet_bodysuit` | 可拆 | `hc_ou_crimson_ostrich_feather_cape`<br>`hc_in_crimson_velvet_high_cut_bodysuit` | `couture_backstage_vanity` |
| 89 | 香槟珠片透视刺绣花神维密秀服 (Champagne Beaded Floral Embroidery Runway Set) | `hc_set_champagne_beaded_floral_runway` | atomic_set | `hc_in_champagne_beaded_floral_runway`<br>replaces: `[bo]` | `couture_runway_dark` |
| 90 | 暗夜银翼金属链甲镂空高定秀场装 (Silver-Winged Chainmail Cutout Runway Look) | `hc_set_silver_wing_chainmail_cutout` | atomic_set | `hc_in_silver_wing_chainmail_cutout`<br>replaces: `[bo]` | `couture_runway_dark` |
| 91 | 戛纳深V重磅黑丝绒拖尾红毯礼服 (Cannes Plunging Black Velvet Red-Carpet Gown) | `hc_set_cannes_black_velvet_train` | atomic_set | `hc_in_cannes_black_velvet_train`<br>replaces: `[bo]` | `couture_red_carpet_presswall` |
| 92 | 奥斯卡香槟金全手工钉珠鱼尾长裙 (Oscars Champagne Hand-Beaded Mermaid Gown) | `hc_set_oscars_champagne_beaded_mermaid` | atomic_set | `hc_in_oscars_champagne_beaded_mermaid`<br>replaces: `[bo]` | `couture_red_carpet_presswall` |
| 93 | 威尼斯翡翠绿斜裁重磅真丝露背礼服 (Venice Emerald Bias-Cut Open-Back Silk Gown) | `hc_set_venice_emerald_bias_backless` | atomic_set | `hc_in_venice_emerald_bias_backless`<br>replaces: `[bo]` | `couture_red_carpet_presswall` |
| 94 | Met Gala 雕塑感液态金褶皱高定礼服 (Met Gala Sculptural Liquid-Gold Pleated Gown) | `hc_set_met_gala_liquid_gold_pleats` | atomic_set | `hc_in_met_gala_liquid_gold_pleats`<br>replaces: `[bo]` | `couture_exhibition_hall` |
| 95 | 新中式青墨渲染真丝欧根纱红毯大摆裙 (Neo-Chinese Ink-Wash Silk Organza Gala Gown) | `hc_set_inkwash_organza_gala_gown` | atomic_set | `hc_in_inkwash_organza_gala_gown`<br>replaces: `[bo]` | `couture_red_carpet_presswall` |
| 96 | 绯红缎面建筑感蝴蝶结抹胸红毯长裙 (Scarlet Duchesse Satin Architectural Bow Gown) | `hc_set_scarlet_satin_bow_gown` | atomic_set | `hc_in_scarlet_satin_bow_gown`<br>replaces: `[bo]` | `couture_red_carpet_presswall` |
| 97 | 暗夜星钻透视鱼骨高开叉颁奖礼服 (Midnight Starlight Sheer-Boned High-Slit Gown) | `hc_set_midnight_starlight_high_slit` | atomic_set | `hc_in_midnight_starlight_high_slit`<br>replaces: `[bo]` | `couture_gala_terrace` |

#### 明细（含原始 `value` 全文）

##### 原组：🍸 高定晚宴与名媛礼服 (Haute Couture & Evening Glamour)

**S45 · 勃艮第酒红丝绒抹胸鱼尾礼服 (Burgundy Velvet Mermaid Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_burgundy_velvet_mermaid_gown`｜**scene**：`couture_opera_staircase`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_burgundy_velvet_mermaid_gown`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> haute couture deep burgundy silk-velvet strapless mermaid evening gown with an architectural folded sweetheart bustier and internal corsetry, light-absorbing plush velvet creating deep midnight shadows in the underbust crease and soft rosy sheen along the bust curve, high thigh slit; accessorized with a cascading diamond rivière necklace, matching chandelier earrings, and sheer black opera-length mesh gloves

**S46 · 香槟金深V水钻流苏高定礼服 (Champagne Crystal Fringe Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_champagne_crystal_fringe_gown`｜**scene**：`couture_penthouse`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_champagne_crystal_fringe_gown`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> glamorous champagne-gold silk-tulle evening gown encrusted with hand-sewn Swarovski crystal beads and delicate rhinestone fringe along a plunging V-neckline, structured illusion-mesh bodice supporting the bust while crystal strands catch warm specular highlights across the curves; accessorized with champagne diamond drop earrings and a delicate crystal bracelet

**S47 · 挂脖露背垂坠感液态金属晚礼服 (Liquid Metallic Halter Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_liquid_metallic_halter_gown`｜**scene**：`couture_yacht_deck`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_liquid_metallic_halter_gown`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> molten silver-gold lamé silk halter-neck floor-length evening gown, deep draped neckline held by a braided metallic neck chain, ultra-fluid metallic fabric clinging to every contour of the bust and waist like liquid mercury; accessorized with sculptural gold statement earrings and a diamond cocktail ring

**S48 · 赫本风鱼骨抹胸黑丝绒礼服 (Classic Black Velvet Couture Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_black_velvet_boned_gown`｜**scene**：`couture_opera_staircase`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_black_velvet_boned_gown`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> timeless jet-black heavy French velvet floor-length evening gown with a sculpted sweetheart corset bodice and a high side slit, stark visual contrast between the matte black velvet and luminous porcelain skin at the collarbone and upper chest; accessorized with a multi-strand Akoya pearl necklace with a diamond clasp and Sling Back Strass & Grosgrain heels

**S49 · 璀璨星河亮片抹胸开叉礼服 (Sequined Bustier High-Slit Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_sequined_bustier_slit_gown`｜**scene**：`couture_gala_terrace`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_sequined_bustier_slit_gown`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> midnight-navy micro-sequin fitted evening gown with a structured Bustier neckline and thigh-high side slit, thousands of tiny overlapping sequins reflecting ambient light to map the 3D curvature of the bust and hourglass waist; accessorized with sapphire-and-diamond drop earrings and a thin platinum bangle

**S50 · 酒红丝绒斜褶高开叉鸡尾酒裙配防水台T带高跟 (Burgundy Draped Velvet Cocktail Midi & Platform T-Strap)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_burgundy_velvet_cocktail_platform`｜**scene**：`couture_speakeasy`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`hc_in_burgundy_draped_velvet_bodice`（in）
- **拆件**：`hc_bo_burgundy_velvet_slit_midi`（bo）
- **拆件**：`hc_fo_platform_t_strap_heel`（fo）
- **原 value（clothing.json 逐字，未删减）**：

> burgundy stretch-velvet draped cocktail midi dress with diagonal ruched folds wrapping the fitted bodycon silhouette, a dipped cowl neckline and a high front slit, soft light-absorbing velvet sheen along the bust; accessorized with black crystal-dotted fine fishnet tights, black platform stiletto T-strap evening sandals, and slim long crystal-fringe drop ear threads

**S51 · 黑色暗纹提花赫本大摆茶歇礼服裙 (1950s Black Jacquard Full-Skirt Hepburn Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_black_jacquard_full_skirt_gown`｜**scene**：`couture_library`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_black_jacquard_full_skirt_gown`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> 1950s couture black tonal-jacquard damask woven gown with a fitted off-shoulder internal-boned corset bodice cinched at the waist and flaring into an architectural full-circle umbrella skirt with deep pressed pleats, subtle tone-on-tone damask sheen shifting under light; accessorized with a single-strand freshwater pearl necklace and black patent French slingback stiletto heels

##### 原组：🪽 维密与秀场高定 (Runway & Angel Wings Couture)

**S84 · 纯白真羽天使巨翼蕾丝鱼骨秀场装 (White Real-Feather Angel Wings & Lace Corset)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_feather_angel_wing_corset`｜**scene**：`couture_runway_dark`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`hc_in_white_feather_lace_corset`（in）
- **拆件**：`hc_ac_feather_angel_wings`（ac）
- **原 value（clothing.json 逐字，未删减）**：

> white real-feather angel wings with layered goose feathers and individually shaped barb texture, paired with a fitted lace corset and high-cut silk brief, fine boned structure and soft ivory ribbon ties, feather edges catching cool runway light

**S85 · 黑金水钻网纱绑带高定秀场束胸 (Black-and-Gold Crystal Mesh Runway Bustier)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_black_gold_crystal_mesh_bustier`｜**scene**：`couture_runway_dark`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`hc_in_black_gold_crystal_mesh_bustier`（in）
- **原 value（clothing.json 逐字，未删减）**：

> black sheer mesh bustier densely embroidered with gold crystals and fine beadwork, structured boning and thin satin straps, paired with matching high-waisted briefs, metallic gold trim and a small chain harness, dark mesh layering over warm skin tones

**S86 · 玫瑰金重磅丝缎链条拖尾天使装 (Rose-Gold Satin Chain-Strap Runway Ensemble)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_rose_gold_satin_chain_train`｜**scene**：`couture_runway_dark`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_rose_gold_satin_chain_train`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> rose-gold heavy satin runway ensemble with a fitted corset bodice and long chain straps, draped cowl neckline and a sweeping train, fine crystal edging and metallic chain details, fabric falling in liquid folds with soft reflective highlights

**S87 · 冰川蓝水晶流苏透视鱼骨高定秀服 (Glacier-Blue Crystal Fringe Couture Corset)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_glacier_crystal_fringe_corset`｜**scene**：`couture_runway_dark`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_glacier_crystal_fringe_corset`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> glacier-blue corset with sheer mesh panels and cascading crystal fringe, fine boning and thin silver chains, high-cut brief and long trailing strands, cool blue beads catching light at every movement, layered translucent fabric creating depth

**S88 · 绯红鸵鸟羽披肩与丝绒高叉秀场战袍 (Crimson Ostrich-Feather Cape & Velvet Bodysuit)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_crimson_ostrich_cape_velvet_bodysuit`｜**scene**：`couture_backstage_vanity`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`hc_ou_crimson_ostrich_feather_cape`（ou）
- **拆件**：`hc_in_crimson_velvet_high_cut_bodysuit`（in）
- **原 value（clothing.json 逐字，未删减）**：

> crimson ostrich-feather cape with dense layered plumes and soft barb texture, worn over a black velvet high-cut bodysuit with fine boning, thin straps and a low back, feather volume framing the shoulders and falling in a soft arc

**S89 · 香槟珠片透视刺绣花神维密秀服 (Champagne Beaded Floral Embroidery Runway Set)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_champagne_beaded_floral_runway`｜**scene**：`couture_runway_dark`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_champagne_beaded_floral_runway`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> champagne sheer bodysuit with dense floral beadwork and sequin embroidery, fine boning and a high neckline, layered tulle and a small feathered headpiece, warm metallic beads catching soft backstage light, delicate fabric with visible stitch density

**S90 · 暗夜银翼金属链甲镂空高定秀场装 (Silver-Winged Chainmail Cutout Runway Look)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_silver_wing_chainmail_cutout`｜**scene**：`couture_runway_dark`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_silver_wing_chainmail_cutout`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> silver chainmail cutout runway look with fine metal links and structured wire framing, layered over a matte black bodysuit, winged shoulder pieces and a narrow chain belt, cool metal surface with small hand-set crystals and articulated drape

##### 原组：✨ 明星红毯与颁奖礼服 (Celebrity Red Carpet & Gala Gowns)

**S91 · 戛纳深V重磅黑丝绒拖尾红毯礼服 (Cannes Plunging Black Velvet Red-Carpet Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_cannes_black_velvet_train`｜**scene**：`couture_red_carpet_presswall`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_cannes_black_velvet_train`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> deep plunging black velvet gown with a fitted boned bodice and a long trailing skirt, soft silk lining and a low open back, thin crystal straps and a small diamond drop, heavy velvet folds absorbing warm event light

**S92 · 奥斯卡香槟金全手工钉珠鱼尾长裙 (Oscars Champagne Hand-Beaded Mermaid Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_oscars_champagne_beaded_mermaid`｜**scene**：`couture_red_carpet_presswall`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_oscars_champagne_beaded_mermaid`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> champagne hand-beaded mermaid gown with dense crystal and pearl embroidery, fitted through the waist and hips before a flared hem, thin shoulder straps and a small satin clutch, warm metallic beadwork catching soft chandelier light

**S93 · 威尼斯翡翠绿斜裁重磅真丝露背礼服 (Venice Emerald Bias-Cut Open-Back Silk Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_venice_emerald_bias_backless`｜**scene**：`couture_red_carpet_presswall`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_venice_emerald_bias_backless`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> emerald-green bias-cut silk gown with a plunging open back and a long fluid train, fine rolled edges and thin crossing straps, heavy silk falling in a narrow column, small emerald drop earrings, fabric moving with a soft liquid weight

**S94 · Met Gala 雕塑感液态金褶皱高定礼服 (Met Gala Sculptural Liquid-Gold Pleated Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_met_gala_liquid_gold_pleats`｜**scene**：`couture_exhibition_hall`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_met_gala_liquid_gold_pleats`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> sculptural liquid-gold pleated gown with sharp architectural folds and a fitted internal corset, high metallic collar and a sweeping structured train, gold lamé with fine horizontal pleats, small sculpted ear cuffs, rigid fabric holding bold volume

**S95 · 新中式青墨渲染真丝欧根纱红毯大摆裙 (Neo-Chinese Ink-Wash Silk Organza Gala Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_inkwash_organza_gala_gown`｜**scene**：`couture_red_carpet_presswall`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_inkwash_organza_gala_gown`（in · 一体件，覆盖 bo）
- **备注**：C1 备选：neo_chinese
- **原 value（clothing.json 逐字，未删减）**：

> ink-wash silk organza gala gown in layered blue-black gradients, fitted inner bodice and a wide floating skirt, fine hand-painted brush texture and a narrow stand collar, small jade earrings, sheer organza moving in soft layered transparency

**S96 · 绯红缎面建筑感蝴蝶结抹胸红毯长裙 (Scarlet Duchesse Satin Architectural Bow Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_scarlet_satin_bow_gown`｜**scene**：`couture_red_carpet_presswall`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_scarlet_satin_bow_gown`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> scarlet duchesse satin gown with a fitted strapless bodice and a large architectural bow at the waist, full floor-length skirt with deep folds, hidden boning and a small train, satin surface holding crisp shape and soft sheen

**S97 · 暗夜星钻透视鱼骨高开叉颁奖礼服 (Midnight Starlight Sheer-Boned High-Slit Gown)**

- **目标包**：`haute_couture`｜**set_id**：`hc_set_midnight_starlight_high_slit`｜**scene**：`couture_gala_terrace`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`hc_in_midnight_starlight_high_slit`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> midnight sheer-boned gown with dense starlight crystals across the bodice and a high thigh slit, fine internal boning and thin straps, layered tulle and a small trailing hem, dark beadwork catching cool flash light

### 4.6 `urban_chic`（5 套｜拆件新增 9 件）

| # | 原名称（clothing.json 逐字） | set_id | 类型 | 拆件 / replaces | scene_id |
|---|---|---|---|---|---|
| 52 | 真空穿法式双排扣修身西装裙 (Tailored Double-Breasted Blazer Dress) | `uc_set_vacuum_double_breasted_blazer_dress` | 可拆 | `uc_ou_vacuum_double_breasted_blazer`<br>`uc_bo_blazer_dress_skirt` | 无（源推荐场景为空） |
| 53 | 丝缎修身开叉衬衫配高腰包臀皮裙 (Satin Blouse & Leather Pencil Skirt) | `uc_set_satin_slit_blouse_leather_pencil` | 可拆 | `uc_in_satin_slit_blouse`<br>`uc_bo_high_waist_leather_pencil` | `urban_rainy_cafe` |
| 54 | 复古学院风修身针织马甲百褶裙 (Preppy Fitted Knit Vest & Micro Pleats) | `uc_set_preppy_knit_vest_micro_pleats` | 可拆 | `in:top_sleeveless_knit_vest`（复用）<br>`uc_bo_micro_pleat_mini_skirt` | `urban_sidewalk_bistro` |
| 55 | 机车短皮衣配蕾丝胸衣与金属颈链 (Cropped Biker Leather & Lace Bustier) | `uc_set_cropped_biker_lace_bustier_choker` | 可拆 | `uc_ou_cropped_biker_leather`<br>`uc_in_black_lace_bustier_cami`<br>`uc_ac_metal_choker_necklace` | `urban_cyber_neon` |
| 56 | 暗夜透视蕾丝腰封配吊袜带与漆皮过膝长靴 (Sheer Lace Corset Belt, Garter Stockings & Patent OTK Boots) | `uc_set_sheer_lace_corset_garter_patent_otk` | 可拆 | `uc_in_sheer_lace_corset_belt`<br>`ho:hos_black_thigh_highs`（复用）<br>`fo:foot_leather_boots`（复用） | `urban_jazz_bar` |

#### 明细（含原始 `value` 全文）

##### 原组：🖤 都市御姐与制服诱惑 (Urban Chic & Tailored Allure)

**S52 · 真空穿法式双排扣修身西装裙 (Tailored Double-Breasted Blazer Dress)**

- **目标包**：`urban_chic`｜**set_id**：`uc_set_vacuum_double_breasted_blazer_dress`｜**scene**：无（源推荐场景为空）
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`uc_ou_vacuum_double_breasted_blazer`（ou）
- **拆件**：`uc_bo_blazer_dress_skirt`（bo）
- **备注**：C1 备选：haute_couture；同包无「写字楼西装裙」场景，scene 记为「无」（源 `recommended_scene` 为空），实现层**勿**写入字符串 `"null"`
- **原 value（clothing.json 逐字，未删减）**：

> bespoke ivory heavyweight crepe double-breasted blazer mini dress worn bare-skin underneath, sharp peaked lapels plunging to the sternum, waist darted tightly with gold lion-head buttons pulling with subtle horizontal tension creases across the full chest; accessorized with a layered gold coin pendant necklace resting in the V-neckline, gold rimless glasses, and sheer 15-denier black stockings

**S53 · 丝缎修身开叉衬衫配高腰包臀皮裙 (Satin Blouse & Leather Pencil Skirt)**

- **目标包**：`urban_chic`｜**set_id**：`uc_set_satin_slit_blouse_leather_pencil`｜**scene**：`urban_rainy_cafe`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`uc_in_satin_slit_blouse`（in）
- **拆件**：`uc_bo_high_waist_leather_pencil`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> glossy pearl-champagne stretch-silk fitted button-down blouse tucked into a high-waisted matte-black lambskin leather pencil skirt, distinct horizontal tension pull lines between the bust buttons due to full chest volume, supple leather sculpting the waist and hips; accessorized with gold wire-rim glasses, a slim black leather choker with a silver charm, and a luxury steel wristwatch

**S54 · 复古学院风修身针织马甲百褶裙 (Preppy Fitted Knit Vest & Micro Pleats)**

- **目标包**：`urban_chic`｜**set_id**：`uc_set_preppy_knit_vest_micro_pleats`｜**scene**：`urban_sidewalk_bistro`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`top_sleeveless_knit_vest`（in · **复用既有原子，不新增**）
- **拆件**：`uc_bo_micro_pleat_mini_skirt`（bo）
- **备注**：C2 复用既有原子 top_sleeveless_knit_vest，不新增
- **原 value（clothing.json 逐字，未删减）**：

> fitted navy-blue cable-knit V-neck cropped sweater vest layered over a crisp white Stretch-poplin fitted shirt with a slim burgundy silk tie resting between the bust curves, paired with a high-waisted knife-pleated charcoal micro-skirt that exposes a narrow midriff; accessorized with silver hoop earrings and sheer knee-high stockings

**S55 · 机车短皮衣配蕾丝胸衣与金属颈链 (Cropped Biker Leather & Lace Bustier)**

- **目标包**：`urban_chic`｜**set_id**：`uc_set_cropped_biker_lace_bustier_choker`｜**scene**：`urban_cyber_neon`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`uc_ou_cropped_biker_leather`（ou）
- **拆件**：`uc_in_black_lace_bustier_cami`（in）
- **拆件**：`uc_ac_metal_choker_necklace`（ac）
- **原 value（clothing.json 逐字，未删减）**：

> cropped distressed black calfskin biker jacket worn open over a sheer black French lace underwire bralette bustier and paired with high-waisted slim-fit charcoal denim jeans, heavy silver asymmetrical zippers and lapels framing the pronounced bust projection and toned bare waist; accessorized with a layered silver chain choker, stud earrings, and fingerless leather gloves

**S56 · 暗夜透视蕾丝腰封配吊袜带与漆皮过膝长靴 (Sheer Lace Corset Belt, Garter Stockings & Patent OTK Boots)**

- **目标包**：`urban_chic`｜**set_id**：`uc_set_sheer_lace_corset_garter_patent_otk`｜**scene**：`urban_jazz_bar`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`uc_in_sheer_lace_corset_belt`（in）
- **拆件**：`hos_black_thigh_highs`（ho · **复用既有原子，不新增**）
- **拆件**：`foot_leather_boots`（fo · **复用既有原子，不新增**）
- **备注**：C2 复用既有原子 hos_black_thigh_highs / foot_leather_boots，不新增
- **原 value（clothing.json 逐字，未删减）**：

> fitted black semi-sheer mesh-paneled long-sleeve top, cinched by a black sheer Chantilly-lace lace-up shaping corset-belt half-skirt worn as an apron overlay, connected to black garter-belt-clipped vintage Chantilly lace thigh-high stockings; finished with black high-gloss patent-leather pointed-toe stiletto over-the-knee boots with a slim stiletto heel

### 4.7 `sport_ballet`（4 套｜拆件新增 5 件）

| # | 原名称（clothing.json 逐字） | set_id | 类型 | 拆件 / replaces | scene_id |
|---|---|---|---|---|---|
| 57 | 芭蕾风交叉绑带露背形体连体衣 (Ballet Core Wrap Bodysuit) | `sb_set_ballet_wrap_backless_bodysuit` | atomic_set | `sb_in_ballet_wrap_backless_bodysuit`<br>replaces: `[bo]` | `sport_ballet_studio` |
| 58 | 交叉美背高支撑运动Bra与蜜桃瑜伽裤 (Sculpting Sports Bra & Compression Leggings) | `sb_set_sports_bra_compression_leggings` | 可拆 | `in:top_sage_sports_bra`（复用）<br>`sb_bo_peach_compression_leggings` | `sport_ballet_studio` |
| 59 | 拉链半开修身网球连衣裙 (Half-Zipper Fitted Tennis Dress) | `sb_set_half_zip_tennis_dress` | atomic_set | `sb_in_half_zip_tennis_dress`<br>replaces: `[bo]` | `sport_tennis_court` |
| 60 | 普拉提露腰交叉绑带长袖紧身衣配瑜伽短裤 (Pilates Wrap Crop Top & Booty Shorts) | `sb_set_pilates_wrap_crop_booty_shorts` | 可拆 | `sb_in_pilates_wrap_crop_top`<br>`sb_bo_booty_shorts` | `sport_ballet_studio` |

#### 明细（含原始 `value` 全文）

##### 原组：🏃‍♀️ 蜜桃运动与芭蕾形体 (Sculpted Athleisure & Ballet Core)

**S57 · 芭蕾风交叉绑带露背形体连体衣 (Ballet Core Wrap Bodysuit)**

- **目标包**：`sport_ballet`｜**set_id**：`sb_set_ballet_wrap_backless_bodysuit`｜**scene**：`sport_ballet_studio`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`sb_in_ballet_wrap_backless_bodysuit`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> dusty-rose brushed nylon-spandex ballet wrap leotard with a deep scooped neckline and thin satin ribbon ties that crisscross snugly under the bust to cinch the ribcage, paired with a sheer chiffon wrap mini-skirt; accessorized with dainty pearl ear studs, a satin hair bow, and a delicate rose-gold collarbone chain

**S58 · 交叉美背高支撑运动Bra与蜜桃瑜伽裤 (Sculpting Sports Bra & Compression Leggings)**

- **目标包**：`sport_ballet`｜**set_id**：`sb_set_sports_bra_compression_leggings`｜**scene**：`sport_ballet_studio`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`top_sage_sports_bra`（in · **复用既有原子，不新增**）
- **拆件**：`sb_bo_peach_compression_leggings`（bo）
- **备注**：C2 复用既有原子 top_sage_sports_bra，不新增
- **原 value（clothing.json 逐字，未删减）**：

> sage-green high-compression seamless athletic set consisting of a scoop-neck contour sports bra with a wide underbust support band and high-waisted scrunch-bum yoga leggings, moisture-wicking matte-sheen fabric stretching tautly over the bust and sculpting the waist-to-hip ratio; accessorized with sleek wireless over-ear headphones around the neck and a minimalist sport watch

**S59 · 拉链半开修身网球连衣裙 (Half-Zipper Fitted Tennis Dress)**

- **目标包**：`sport_ballet`｜**set_id**：`sb_set_half_zip_tennis_dress`｜**scene**：`sport_tennis_court`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`sb_in_half_zip_tennis_dress`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> crisp ivory piqué-knit fitted athletic tennis mini dress with a front metal ring-zipper pulled halfway down to frame the upper chest contour, contoured princess seams hugging the bust and waist before flaring into a pleated micro-skirt; accessorized with a white visor cap, small gold hoop earrings, and a thin tennis bracelet

**S60 · 普拉提露腰交叉绑带长袖紧身衣配瑜伽短裤 (Pilates Wrap Crop Top & Booty Shorts)**

- **目标包**：`sport_ballet`｜**set_id**：`sb_set_pilates_wrap_crop_booty_shorts`｜**scene**：`sport_ballet_studio`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`sb_in_pilates_wrap_crop_top`（in）
- **拆件**：`sb_bo_booty_shorts`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> sculpting espresso-taupe modal-spandex reformer pilates set featuring a deep V-neck long-sleeve wrap crop top that cinches tightly beneath the underbust crease and high-waisted compression biker shorts, ultra-soft matte fabric stretching tautly across the bust hemispheres and framing a toned midriff; accessorized with dainty gold hoop earrings and white Pilates grip socks

### 4.8 `ethnic_exotic`（7 套｜拆件新增 11 件）

| # | 原名称（clothing.json 逐字） | set_id | 类型 | 拆件 / replaces | scene_id |
|---|---|---|---|---|---|
| 63 | 京都风半解丝绸和服浴衣 (Half-Draped Silk Kimono Yukata) | `ee_set_kyoto_half_draped_yukata` | atomic_set | `ee_in_kyoto_half_draped_yukata`<br>replaces: `[bo]` | `ethnic_gion_street` |
| 67 | 黔东南苗族百褶绣裙与手工银冠 (Miao Embroidered Pleated Skirt & Silver Headdress) | `ee_set_miao_embroidered_silver_crown` | 可拆 | `ee_in_miao_embroidered_top`<br>`ee_bo_miao_pleated_skirt`<br>`ee_ac_miao_silver_headdress` | `ethnic_miao_bridge` |
| 68 | 京都正装绯红金箔振袖和服 (Kyoto Formal Crimson Gold-Foil Furisode Kimono) | `ee_set_crimson_gold_foil_furisode` | atomic_set | `ee_in_crimson_gold_foil_furisode`<br>replaces: `[bo]` | `ethnic_gion_street` |
| 69 | 韩服素雅刺绣短袄与真丝蓬裙 (Korean Embroidered Silk Hanbok Ensemble) | `ee_set_korean_embroidered_hanbok` | 可拆 | `ee_in_hanbok_embroidered_jeogori`<br>`ee_bo_hanbok_silk_skirt` | `ethnic_bukchon_alley` |
| 70 | 印度孔雀蓝金线刺绣真丝纱丽 (Indian Peacock-Blue Gold-Zari Silk Sari) | `ee_set_peacock_gold_zari_sari` | atomic_set | `ee_in_peacock_gold_zari_sari`<br>replaces: `[bo]` | `ethnic_jaipur_palace` |
| 71 | 苏格兰复古红黑格纹羊毛披肩裙 (Scottish Tartan Wool Corset & Pleated Kilt) | `ee_set_scottish_tartan_corset_kilt` | 可拆 | `ee_in_tartan_boned_corset`<br>`ee_bo_tartan_pleated_kilt` | `ethnic_edinburgh_steps` |
| 72 | 西班牙塞维利亚红黑多层荷叶弗拉明戈舞裙 (Spanish Crimson Tiered-Ruffle Flamenco Dress) | `ee_set_seville_flamenco_ruffle_dress` | atomic_set | `ee_in_seville_flamenco_ruffle_dress`<br>replaces: `[bo]` | `ethnic_seville_courtyard` |

#### 明细（含原始 `value` 全文）

##### 原组：🏮 东方国风与异域雅韵 (Oriental & Exotic Elegance)

**S63 · 京都风半解丝绸和服浴衣 (Half-Draped Silk Kimono Yukata)**

- **目标包**：`ethnic_exotic`｜**set_id**：`ee_set_kyoto_half_draped_yukata`｜**scene**：`ethnic_gion_street`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ee_in_kyoto_half_draped_yukata`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> indigo-and-sakura hand-dyed silk crepe kimono robe worn loosely draped off one shoulder to reveal the collarbone and upper chest contour, bound tightly below the bust with a brocade obi sash and silk obijime cord that accentuates the chest volume above the waist wrap; accessorized with a kanzashi floral tassel hairpin and delicate mother-of-pearl ear drops

##### 原组：🌍 全球民族特色 (Global Ethnic & Heritage Attire)

**S67 · 黔东南苗族百褶绣裙与手工银冠 (Miao Embroidered Pleated Skirt & Silver Headdress)**

- **目标包**：`ethnic_exotic`｜**set_id**：`ee_set_miao_embroidered_silver_crown`｜**scene**：`ethnic_miao_bridge`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ee_in_miao_embroidered_top`（in）
- **拆件**：`ee_bo_miao_pleated_skirt`（bo）
- **拆件**：`ee_ac_miao_silver_headdress`（ac）
- **原 value（clothing.json 逐字，未删减）**：

> hand-embroidered Miao pleated skirt in indigo and black cotton with dense geometric embroidery, layered silver neck rings and a hammered silver headdress with dangling ornaments, fitted dark jacket with wax-resist patterns, heavy silver bracelets and a woven sash at the waist

**S68 · 京都正装绯红金箔振袖和服 (Kyoto Formal Crimson Gold-Foil Furisode Kimono)**

- **目标包**：`ethnic_exotic`｜**set_id**：`ee_set_crimson_gold_foil_furisode`｜**scene**：`ethnic_gion_street`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ee_in_crimson_gold_foil_furisode`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> formal crimson furisode kimono in fine silk with gold foil accents and scattered seasonal motifs, deep hanging sleeves and a tightly wrapped obi in ivory brocade, layered collar lines, silk tabi socks and a small lacquered hair ornament, fabric falling in long controlled folds

**S69 · 韩服素雅刺绣短袄与真丝蓬裙 (Korean Embroidered Silk Hanbok Ensemble)**

- **目标包**：`ethnic_exotic`｜**set_id**：`ee_set_korean_embroidered_hanbok`｜**scene**：`ethnic_bukchon_alley`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ee_in_hanbok_embroidered_jeogori`（in）
- **拆件**：`ee_bo_hanbok_silk_skirt`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> soft ivory silk jeogori with delicate floral embroidery and a narrow tie ribbon, paired with a full peony-pink silk chima skirt gathered at the high waist, subtle woven texture and gentle volume, small jade norigae pendant and traditional braided hair ribbon

**S70 · 印度孔雀蓝金线刺绣真丝纱丽 (Indian Peacock-Blue Gold-Zari Silk Sari)**

- **目标包**：`ethnic_exotic`｜**set_id**：`ee_set_peacock_gold_zari_sari`｜**scene**：`ethnic_jaipur_palace`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ee_in_peacock_gold_zari_sari`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> peacock-blue silk sari with fine gold zari borders and scattered woven motifs, draped over one shoulder with crisp pleats at the waist, paired with a fitted short blouse in matching silk, gold temple jewelry and a small bindi, fluid fabric catching warm light

**S71 · 苏格兰复古红黑格纹羊毛披肩裙 (Scottish Tartan Wool Corset & Pleated Kilt)**

- **目标包**：`ethnic_exotic`｜**set_id**：`ee_set_scottish_tartan_corset_kilt`｜**scene**：`ethnic_edinburgh_steps`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ee_in_tartan_boned_corset`（in）
- **拆件**：`ee_bo_tartan_pleated_kilt`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> red-and-black tartan wool corset with boned panels and aged brass buckles, paired with a pleated wool kilt in matching sett, a soft tartan shawl over one shoulder, leather sporran and thick knit socks, heavy wool with visible twill texture and natural creases

**S72 · 西班牙塞维利亚红黑多层荷叶弗拉明戈舞裙 (Spanish Crimson Tiered-Ruffle Flamenco Dress)**

- **目标包**：`ethnic_exotic`｜**set_id**：`ee_set_seville_flamenco_ruffle_dress`｜**scene**：`ethnic_seville_courtyard`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ee_in_seville_flamenco_ruffle_dress`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> crimson and black tiered flamenco dress with multiple ruffled layers, fitted bodice and long trailing sleeves, dense ruffles at the hem and cuffs, wide fabric belt, large hoop earrings and a flower in the hair, heavy cotton-blend fabric with crisp folded volume

### 4.9 `anime_cosplay`（12 套｜拆件新增 21 件）

| # | 原名称（clothing.json 逐字） | set_id | 类型 | 拆件 / replaces | scene_id |
|---|---|---|---|---|---|
| 64 | 哥特洛丽塔蕾丝鱼骨蓬蓬裙 (Gothic Lolita Boned Corset Dress) | `ac_set_gothic_lolita_boned_dress` | atomic_set | `ac_in_gothic_lolita_boned_dress`<br>replaces: `[bo]` | `cosplay_gothic_castle` |
| 73 | 复古丝绒重工蕾丝战斗女仆装 (Velvet & Guipure Lace Battle Maid Cosplay) | `ac_set_velvet_guipure_battle_maid` | 可拆 | `ac_in_velvet_lace_maid_bodice`<br>`ac_bo_layered_lace_maid_skirt`<br>`ac_ac_guipure_lace_headpiece` | `cosplay_convention_concourse` |
| 74 | 拉丝银甲与藏青披风女骑士战袍 (Brushed Steel Armor & Navy Cloak Female Knight) | `ac_set_steel_armor_navy_cloak_knight` | 可拆 | `ac_ou_navy_cloak`<br>`ac_in_brushed_steel_armor_cuirass` | `cosplay_gothic_castle` |
| 75 | 哑光机能皮革赛博战术连体战衣 (Matte Leather & Ripstop Cyber Tactical Suit) | `ac_set_matte_leather_cyber_tactical_suit` | atomic_set | `ac_in_matte_leather_cyber_tactical`<br>replaces: `[bo, ou]` | `cosplay_steampunk_boiler` |
| 76 | 绯白正绢和风战斗巫女服 (Crimson-and-White Silk Battle Shrine Maiden) | `ac_set_crimson_white_battle_shrine_maiden` | 可拆 | `ac_in_shrine_maiden_kosode`<br>`ac_bo_crimson_hakama_skirt` | `cosplay_convention_concourse` |
| 77 | 蒸汽朋克植鞣皮鱼骨束腰与黄铜护目镜 (Steampunk Leather Corset & Brass Goggles) | `ac_set_steampunk_leather_corset_goggles` | 可拆 | `ac_in_steampunk_leather_boned_corset`<br>`ac_ac_brass_goggles` | `cosplay_steampunk_boiler` |
| 78 | 暗夜红黑丝绒吸血鬼贵族礼服 (Crimson-Black Velvet Gothic Vampire Countess) | `ac_set_crimson_black_vampire_gown` | atomic_set | `ac_in_crimson_black_vampire_gown`<br>replaces: `[bo]` | `cosplay_gothic_castle` |
| 79 | 毛呢金绣学院风女巫斗篷与百褶裙 (Wool Gold-Trimmed Academy Witch Cloak & Skirt) | `ac_set_wool_gold_academy_witch` | 可拆 | `ac_ou_wool_gold_trim_cloak`<br>`ac_bo_academy_pleated_skirt` | `cosplay_gothic_castle` |
| 80 | 经典法式咖啡厅黑白蕾丝女仆装 (Classic Parisian Cafe Black-and-White Lace Maid) | `ac_set_parisian_lace_maid` | 可拆 | `ac_in_black_white_lace_maid_bodice`<br>`ac_bo_maid_apron_skirt`<br>`ac_ac_lace_maid_headpiece` | `cosplay_convention_concourse` |
| 81 | 黑白立领盘扣中华风改良女仆装 (Neo-Chinese Mandarin-Collar Maid Ensemble) | `ac_set_mandarin_collar_maid` | 可拆 | `ac_in_mandarin_collar_maid_top`<br>`ac_bo_maid_skirt` | `cosplay_convention_concourse` |
| 82 | 暗黑哥特黑蕾丝绑带女仆裙装 (Dark Gothic Black-Lace Corset Maid) | `ac_set_black_lace_bondage_maid` | atomic_set | `ac_in_black_lace_bondage_maid_dress`<br>replaces: `[bo]` | `cosplay_gothic_castle` |
| 83 | 雾蓝维多利亚木耳边高领复古洋装 (Misty-Blue Victorian Ruffled Lace Gown) | `ac_set_misty_blue_victorian_ruffle_gown` | atomic_set | `ac_in_misty_blue_victorian_ruffle_gown`<br>replaces: `[bo]` | `cosplay_cyclorama_studio` |

#### 明细（含原始 `value` 全文）

##### 原组：🏮 东方国风与异域雅韵 (Oriental & Exotic Elegance)

**S64 · 哥特洛丽塔蕾丝鱼骨蓬蓬裙 (Gothic Lolita Boned Corset Dress)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_gothic_lolita_boned_dress`｜**scene**：`cosplay_gothic_castle`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ac_in_gothic_lolita_boned_dress`（in · 一体件，覆盖 bo）
- **备注**：C1 备选：intimate_boudoir
- **原 value（clothing.json 逐字，未删减）**：

> opulent black-and-antique-ivory Gothic Lolita dress featuring a fitted velveteen lace-up corset bodice over a sheer ruffled chiffon blouse, satin ribbon lacing cinching the waist tightly below a lifted bust silhouette, layered lace-trimmed bell skirt; accessorized with a black lace choker with a silver cross pendant and a miniature velvet ribbon headdress

##### 原组：🎭 Cosplay 角色高定 (Realistic High-Craft Cosplay)

**S73 · 复古丝绒重工蕾丝战斗女仆装 (Velvet & Guipure Lace Battle Maid Cosplay)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_velvet_guipure_battle_maid`｜**scene**：`cosplay_convention_concourse`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ac_in_velvet_lace_maid_bodice`（in）
- **拆件**：`ac_bo_layered_lace_maid_skirt`（bo）
- **拆件**：`ac_ac_guipure_lace_headpiece`（ac）
- **原 value（clothing.json 逐字，未删减）**：

> fitted black velvet bodice with heavy corded guipure lace trim and a layered white apron, puffed sleeves and a wide skirt with reinforced pleats, antique brass buckles and a small waist pouch, lace cuffs and a ribbon choker, structured fabric holding crisp shape

**S74 · 拉丝银甲与藏青披风女骑士战袍 (Brushed Steel Armor & Navy Cloak Female Knight)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_steel_armor_navy_cloak_knight`｜**scene**：`cosplay_gothic_castle`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ac_ou_navy_cloak`（ou）
- **拆件**：`ac_in_brushed_steel_armor_cuirass`（in）
- **原 value（clothing.json 逐字，未删减）**：

> brushed steel cuirass and pauldrons over a navy wool cloak, vegetable-tanned leather straps and antique brass buckles, chainmail sleeves and a fitted quilted gambeson, worn greaves and leather gloves, metal surfaces carrying fine hammer marks and practical wear

**S75 · 哑光机能皮革赛博战术连体战衣 (Matte Leather & Ripstop Cyber Tactical Suit)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_matte_leather_cyber_tactical_suit`｜**scene**：`cosplay_steampunk_boiler`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo, ou]`
- **原子件**：`ac_in_matte_leather_cyber_tactical`（in · 一体件，覆盖 bo + ou）
- **原 value（clothing.json 逐字，未删减）**：

> matte black technical leather bodysuit with ripstop fabric panels and reinforced seams, molded shoulder guards and utility straps, antique brass zippers and small steel buckles, fitted waist and articulated knees, subtle scuffing and dust along the edges

**S76 · 绯白正绢和风战斗巫女服 (Crimson-and-White Silk Battle Shrine Maiden)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_crimson_white_battle_shrine_maiden`｜**scene**：`cosplay_convention_concourse`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ac_in_shrine_maiden_kosode`（in）
- **拆件**：`ac_bo_crimson_hakama_skirt`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> crimson-and-white silk shrine maiden outfit with a fitted white kosode and wide red hakama, crisp pleats and a structured waistband, small gold cord accents and a traditional paper charm, wooden sandals and a red ribbon tying back the hair

**S77 · 蒸汽朋克植鞣皮鱼骨束腰与黄铜护目镜 (Steampunk Leather Corset & Brass Goggles)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_steampunk_leather_corset_goggles`｜**scene**：`cosplay_steampunk_boiler`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ac_in_steampunk_leather_boned_corset`（in）
- **拆件**：`ac_ac_brass_goggles`（ac）
- **原 value（clothing.json 逐字，未删减）**：

> vegetable-tanned leather underbust corset with visible boning and brass rivets, paired with a cream ruffled blouse and dark wool trousers, brass goggles with smoked lenses, small gears and copper tubing at the hip, worn leather carrying a soft patina

**S78 · 暗夜红黑丝绒吸血鬼贵族礼服 (Crimson-Black Velvet Gothic Vampire Countess)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_crimson_black_vampire_gown`｜**scene**：`cosplay_gothic_castle`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ac_in_crimson_black_vampire_gown`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> crimson-black velvet gown with a high standing collar and fitted boned bodice, long flowing sleeves and a layered train, corded lace at the cuffs, antique silver brooch and a thin chain necklace, deep fabric folds absorbing warm candlelight

**S79 · 毛呢金绣学院风女巫斗篷与百褶裙 (Wool Gold-Trimmed Academy Witch Cloak & Skirt)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_wool_gold_academy_witch`｜**scene**：`cosplay_gothic_castle`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ac_ou_wool_gold_trim_cloak`（ou）
- **拆件**：`ac_bo_academy_pleated_skirt`（bo）
- **原 value（clothing.json 逐字，未删减）**：

> charcoal wool cloak with gold embroidered trim and a deep hood, worn over a pleated plaid skirt and fitted knit vest, leather satchel and a thin wooden wand at the belt, brass buttons and ribbed socks, heavy wool with visible weave and natural folds

**S80 · 经典法式咖啡厅黑白蕾丝女仆装 (Classic Parisian Cafe Black-and-White Lace Maid)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_parisian_lace_maid`｜**scene**：`cosplay_convention_concourse`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ac_in_black_white_lace_maid_bodice`（in）
- **拆件**：`ac_bo_maid_apron_skirt`（bo）
- **拆件**：`ac_ac_lace_maid_headpiece`（ac）
- **原 value（clothing.json 逐字，未删减）**：

> black-and-white color-blocked cotton-sateen tea dress with a rounded Peter Pan collar, gently puffed short sleeves and a darted fitted bodice, trimmed with layered white scalloped lace along the collar and hem; cinched at the waist by a double-layer white ruffled lace half-apron tied into a crisp satin bow; accessorized with a white lace headband, opaque white over-the-knee stockings, and black patent-accented Mary Jane shoes with a single ankle strap

**S81 · 黑白立领盘扣中华风改良女仆装 (Neo-Chinese Mandarin-Collar Maid Ensemble)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_mandarin_collar_maid`｜**scene**：`cosplay_convention_concourse`
- **类型**：可拆（按槽位拆独立原子单品）
- **拆件**：`ac_in_mandarin_collar_maid_top`（in）
- **拆件**：`ac_bo_maid_skirt`（bo）
- **备注**：C1 备选：neo_chinese
- **原 value（clothing.json 逐字，未删减）**：

> black-and-white neo-Chinese maid ensemble: a cropped jacquard satin short top with an altered mandarin collar, a diagonal front closure fastened by hand-knotted silk pankou frog buttons and lightly structured shoulders, a flared ruffled micro short skirt and a white scalloped lace half-apron tied at the waist; accessorized with a silk ribbon hair bow and white cotton over-the-knee socks

**S82 · 暗黑哥特黑蕾丝绑带女仆裙装 (Dark Gothic Black-Lace Corset Maid)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_black_lace_bondage_maid`｜**scene**：`cosplay_gothic_castle`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ac_in_black_lace_bondage_maid_dress`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> dark gothic maid dress in oxblood-and-ink-black silk velvet with a square neckline and an internal boned corset bodice, layered with a black Chantilly lace strappy ruffled gothic apron and ribbon lacing down the back; accessorized with a silver cross choker necklace and vintage rose-jacquard openwork black fishnet stockings with a subtle sheen

**S83 · 雾蓝维多利亚木耳边高领复古洋装 (Misty-Blue Victorian Ruffled Lace Gown)**

- **目标包**：`anime_cosplay`｜**set_id**：`ac_set_misty_blue_victorian_ruffle_gown`｜**scene**：`cosplay_cyclorama_studio`
- **类型**：atomic_set（一体件）｜**replaces_slots**：`[bo]`
- **原子件**：`ac_in_misty_blue_victorian_ruffle_gown`（in · 一体件，覆盖 bo）
- **原 value（clothing.json 逐字，未删减）**：

> misty-blue Victorian revival ensemble: a high-neck cotton batiste blouse with a ruffled stand collar, pintuck pleating and long ruffled cuffs, worn under a fitted boned embroidered waistcoat; paired with a multi-tier pleated vintage maxi skirt in soft dusty-blue; accessorized with a carved pearl brooch pinned at the throat and small pearl stud earrings

### 4.10 9 套预设（custom_outfits）

预设不拆件，整条平迁为目标包的 `custom_outfits`；引用到的单品 id 在目标包内必须存在（含多包复用副本）。

| # | outfit_id | 原 label | 目标包 | 落地形态 |
|---|---|---|---|---|
| 1 | `outfit_preset_cleanfit_coffee` | Clean Fit 周末咖啡 | `daily_casual` | `custom_outfits` |
| 2 | `outfit_preset_commuter_subway` | 智性通勤地铁 | `daily_casual` | `custom_outfits` |
| 3 | `outfit_preset_pilates_layered` | 普拉提下课外穿 | `sport_ballet` | `custom_outfits` |
| 4 | `outfit_preset_korean_street` | 韩系清冷街拍 | `urban_chic` | `custom_outfits` |
| 5 | `outfit_preset_french_date` | 法式轻复古约会 | `daily_casual` | `custom_outfits` |
| 6 | `outfit_preset_barn_workwear` | 巴恩工装出街 | `daily_casual` | `custom_outfits` |
| 7 | `outfit_preset_sweet_academy` | 甜酷学院日常 | `daily_casual` | `custom_outfits` |
| 8 | `outfit_preset_autumn_coat_layers` | 微凉秋日大衣层叠 | `daily_casual` | `custom_outfits` |
| 9 | `outfit_preset_daily_store_craft` | 烟火日常探店手作 | `daily_casual` | `custom_outfits` |

预设清单按包：`daily_casual` = cleanfit_coffee / commuter_subway / french_date / barn_workwear / sweet_academy / autumn_coat_layers / daily_store_craft（7 套）；`urban_chic` = korean_street（1 套）；`sport_ballet` = pilates_layered（1 套）。合计 9 套，与 `wardrobe.json` 的 `outfits` 数量一致。

**自足性复核（Node 实测）**：9 套预设引用的每个单品 id 均在其目标包内存在（原生或本包副本），**0 跨包裸引用**。为此需 4 份预设驱动副本（见 3.4 #19–#22）：`hos_opaque_black_tights` / `acc_silver_chunky_hoop` → `urban_chic`；`acc_pearl_necklace` → `daily_casual`；`acc_metal_claw_clip` → `sport_ballet`。

## 5. 291 件原有纸娃娃单品完整归属表

口径：`label` 取自 `wardrobe.json` 真实字段；`目标 pack` 为该单品迁移后的归属（多包即多份副本）；状态 `retained` = 保留，`merged→X` = 已合并进 X（无独立归属）。

### 5.1 inner_top（59）

| # | 原 id | label | 目标 pack | 状态 |
|---|---|---|---|---|
| 1 | `top_white_short_sleeve_blouse` | 白色短袖衬衫 | `daily_casual` | retained |
| 2 | `top_cream_knit_turtleneck` | 米白高领针织衫 | `daily_casual` + `intimate_boudoir` | retained |
| 3 | `top_white_button_shirt` | 白色衬衫 | `daily_casual` | retained |
| 4 | `top_pink_mock_neck_sweater` | 粉色半高领毛衣 | `daily_casual` + `intimate_boudoir` | retained |
| 5 | `top_leopard_print_bodysuit` | 豹纹连体衣 | `intimate_boudoir` + `anime_cosplay` | retained |
| 6 | `top_black_maid_bodice` | 黑色蕾丝方领束腰短衫 | `anime_cosplay` | retained |
| 7 | `top_grey_zip_knit_top` | 灰色拉链针织衫 | `daily_casual` | retained |
| 8 | `top_lace_camisole` | 蕾丝吊带内搭 | — | merged→`top_black_lace_cami` |
| 9 | `top_ivory_rib_crop` | 象牙白薄罗纹露腰背心 | `daily_casual` + `intimate_boudoir` | retained |
| 10 | `top_white_fit_tee` | 纯白修身薄棉短袖T恤 | `daily_casual` + `sport_ballet` | retained |
| 11 | `top_grey_heavy_hoodie` | 重磅宽松炭灰连帽卫衣 | `daily_casual` | retained |
| 12 | `top_black_lace_cami` | 黑蕾丝细吊带真丝内衬 | `intimate_boudoir` | retained |
| 13 | `top_ivory_silk_shirt` | 微透白真丝解扣衬衫 | `intimate_boudoir` | retained |
| 14 | `top_taupe_sweetheart_knit` | 浅咖低桃心领修身针织 | `intimate_boudoir` | retained |
| 15 | `top_sage_sports_bra` | 鼠尾草绿高支撑运动Bra | `sport_ballet` | retained |
| 16 | `top_black_turtleneck` | 极简纯黑高领薄打底衫 | `daily_casual` + `urban_chic` | retained |
| 17 | `top_blue_white_stripe_poplin_shirt` | 蓝白细条纹宽松男友风棉府绸衬衫 | `daily_casual` | retained |
| 18 | `top_retro_plaid_flannel_shirt` | 复古咖绿格纹法兰绒衬衫 | `daily_casual` | retained |
| 19 | `top_washed_denim_metal_button_shirt` | 浅蓝水洗做旧金属扣牛仔衬衫 | `daily_casual` | retained |
| 20 | `top_cuban_collar_short_sleeve_shirt` | 古巴翻领松弛短袖衬衫 | `daily_casual` | retained |
| 21 | `top_oatmeal_washed_linen_shirt` | 燕麦色天然亚麻微透松弛感长袖衬衫 | `daily_casual` + `resort_swimwear` | retained |
| 22 | `top_black_acetate_satin_cowl_shirt` | 黑色垂坠感醋酸缎面荡领衬衫 | `urban_chic` | retained |
| 23 | `top_oatmeal_off_shoulder_cable_knit` | 燕麦色一字露肩粗棒针麻花毛衣 | `daily_casual` + `intimate_boudoir` | retained |
| 24 | `top_oatmeal_polo_half_button_knit` | 燕麦色 Polo 半开襟薄针织衫 | `daily_casual` | retained |
| 25 | `top_navy_stripe_bateau_knit` | 海军风藏青白条纹法式船领薄针织衫 | `daily_casual` | retained |
| 26 | `top_charcoal_one_shoulder_rib_knit` | 炭灰色斜肩不对称露肩修身坑条针织 | `intimate_boudoir` + `urban_chic` | retained |
| 27 | `top_sleeveless_knit_vest` | 无袖针织马甲 | `urban_chic` + `daily_casual` | retained |
| 28 | `top_black_square_neck_modal_bodysuit` | 纯黑极简方领长袖紧身莫代尔连体衣 | `intimate_boudoir` + `urban_chic` | retained |
| 29 | `top_cream_halter_rib_bodysuit` | 奶白色细吊带削肩挂脖露背罗纹连体衣 | `resort_swimwear` + `intimate_boudoir` | retained |
| 30 | `top_dusty_blue_cotton_crew_bodysuit` | 雾霾蓝棉质圆领短袖连体衣 | `daily_casual` + `sport_ballet` | retained |
| 31 | `top_burgundy_velvet_u_neck_bodysuit` | 酒红色天鹅绒深U领芭蕾风连体衣 | `sport_ballet` | retained |
| 32 | `top_black_turtleneck_sleeveless_bodysuit` | 黑色高领无袖削肩修身针织连体衣 | `urban_chic` + `intimate_boudoir` | retained |
| 33 | `top_caramel_one_shoulder_ruched_bodysuit` | 焦糖色单肩斜领褶皱弹力连体衣 | `intimate_boudoir` | retained |
| 34 | `top_cream_lace_up_corset_top` | 奶白色法式蕾丝系带鱼骨束腰短上衣 | `intimate_boudoir` + `anime_cosplay` | retained |
| 35 | `top_burgundy_velvet_gothic_corset_top` | 暗黑酒红丝绒哥特方领蕾丝短上衣 | `anime_cosplay` | retained |
| 36 | `top_black_crisscross_off_shoulder_top` | 黑色交叉绑带露肩荷叶袖甜酷短上衣 | `daily_casual` + `urban_chic` | retained |
| 37 | `top_black_racerback_modal_tank` | 纯黑工字挖肩美背修身莫代尔背心 | `sport_ballet` + `daily_casual` | retained |
| 38 | `top_caramel_halter_tie_backless_tank` | 焦糖色系带挂脖露背细针织肚兜吊带 | `resort_swimwear` + `intimate_boudoir` | retained |
| 39 | `top_champagne_bias_cut_silk_cami` | 香槟金斜裁荡领醋酸真丝吊带 | `haute_couture` + `intimate_boudoir` | retained |
| 40 | `top_washed_denim_bandeau_tank` | 浅蓝水洗复古金属扣牛仔抹胸背心 | `daily_casual` + `resort_swimwear` | retained |
| 41 | `top_cream_drawstring_square_crop_tank` | 奶白色胸前抽绳褶皱方领短款背心 | `daily_casual` + `intimate_boudoir` | retained |
| 42 | `top_matte_black_boned_bustier` | 哑光黑复古鱼骨收腰无肩带抹胸上衣 | `intimate_boudoir` | retained |
| 43 | `top_washed_charcoal_oversized_tee` | 复古水洗炭黑 Oversize 落肩印花短袖T恤 | `daily_casual` | retained |
| 44 | `top_cream_baby_tee` | 奶油白正肩短款露脐 Baby Tee | `daily_casual` + `sport_ballet` | retained |
| 45 | `top_red_white_raglan_sleeve_tee` | 美式复古红白撞色插肩七分袖棒球T恤 | `daily_casual` | retained |
| 46 | `top_oatmeal_half_zip_funnel_hoodie` | 燕麦灰复古半拉链立领宽松卫衣 | `daily_casual` | retained |
| 47 | `top_cream_off_shoulder_cowl_hoodie` | 奶白色露肩大斜领慵懒薄款套头卫衣 | `daily_casual` + `intimate_boudoir` | retained |
| 48 | `top_navy_heavyweight_crew_sweatshirt` | 藏青色美式复古刺绣圆领重磅卫衣 | `daily_casual` | retained |
| 49 | `top_light_grey_double_zip_crop_hoodie` | 浅灰色修身双头拉链短款连帽卫衣 | `daily_casual` + `sport_ballet` | retained |
| 50 | `top_plain_crew_cotton_tee` | 素色圆领纯棉打底T | `daily_casual` + `sport_ballet` | retained |
| 51 | `top_obsidian_u_neck_strappy_sports_bra` | 曜石黑极简U领细肩带美背瑜伽Bra | `sport_ballet` | retained |
| 52 | `top_cream_front_zip_high_support_bra` | 奶白色前拉链高强度防震运动内衣 | `sport_ballet` | retained |
| 53 | `top_oatmeal_cross_strap_ballet_bra` | 燕麦灰胸前交叉绑带芭蕾风运动裹胸 | `sport_ballet` | retained |
| 54 | `top_charcoal_racerback_longline_bra` | 炭灰色工字背加长包裹运动背心Bra | `sport_ballet` | retained |
| 55 | `top_dusty_blue_halter_sports_vest` | 雾霾蓝挂脖露肩一体式运动背心 | `sport_ballet` + `resort_swimwear` | retained |
| 56 | `top_black_white_trim_tennis_bra` | 经典黑底白边撞色复古网球运动Bra | `sport_ballet` | retained |
| 57 | `top_nude_pink_asymmetric_one_shoulder_bra` | 裸粉色单肩斜领不对称剪裁瑜伽Bra | `sport_ballet` | retained |
| 58 | `top_sheer_mesh_panel_long_sleeve_bodysuit` | 黑色半透网纱拼接长袖紧身连体衣 | `intimate_boudoir` + `anime_cosplay` | retained |
| 59 | `top_nude_chantilly_lace_shaping_bodysuit` | 裸杏色法式蕾丝拼接无袖塑身连体衣 | `intimate_boudoir` | retained |

### 5.2 outerwear（54）

| # | 原 id | label | 目标 pack | 状态 |
|---|---|---|---|---|
| 60 | `out_cream_cape_knit` | 米白披肩针织外搭 | `daily_casual` + `intimate_boudoir` | retained |
| 61 | `out_black_tailored_blazer` | 黑色西装外套 | `daily_casual` + `urban_chic` | retained |
| 62 | `out_white_ruffle_apron` | 白色荷叶边围裙 | `daily_casual` + `anime_cosplay` | retained |
| 63 | `out_wrap_cardigan` | 米色交叉开衫 | `daily_casual` + `intimate_boudoir` | retained |
| 64 | `out_black_biker` | 短款哑光黑小羊皮机车夹克 | `urban_chic` | retained |
| 65 | `out_charcoal_blazer` | 炭灰廓形双排扣西装外套 | `urban_chic` + `daily_casual` | retained |
| 66 | `out_khaki_trench` | 卡其双排扣中长风衣 | `daily_casual` | retained |
| 67 | `out_cream_cardigan` | 奶白软糯羊绒针织开衫 | `daily_casual` + `intimate_boudoir` | retained |
| 68 | `out_vintage_denim` | 复古水洗短款牛仔外套 | `daily_casual` | retained |
| 69 | `out_camel_coat` | 驼色重磅双面呢长款大衣 | `daily_casual` + `urban_chic` | retained |
| 70 | `out_charcoal_chunky_cable_cardigan` | 炭灰色宽松男友风粗棒针麻花开衫 | `daily_casual` | retained |
| 71 | `out_black_white_boucle_gold_button_cardigan` | 黑白小香风金扣短款粗花呢针织开衫 | `daily_casual` + `haute_couture` | retained |
| 72 | `out_blush_sheer_sun_protection_cardigan` | 淡粉色微透薄纱防晒冰丝长袖开衫 | `daily_casual` + `resort_swimwear` | retained |
| 73 | `out_caramel_double_zip_rib_cardigan` | 焦糖色短款双头拉链修身罗纹开衫 | `daily_casual` | retained |
| 74 | `out_oatmeal_floor_length_drape_cardigan` | 燕麦色及踝落地慵懒垂坠长款针织开衫 | `daily_casual` | retained |
| 75 | `out_brown_argyle_v_neck_cardigan` | 复古棕菱格纹学院风V领针织开衫 | `daily_casual` | retained |
| 76 | `out_oatmeal_linen_single_button_blazer` | 燕麦色天然亚麻休闲单扣薄西装 | `daily_casual` | retained |
| 77 | `out_brown_houndstooth_padded_blazer` | 复古咖色千鸟格垫肩廓形羊毛西装 | `daily_casual` + `urban_chic` | retained |
| 78 | `out_cream_collarless_cinched_crop_blazer` | 奶白色收腰短款无领小香风西装 | `daily_casual` + `haute_couture` | retained |
| 79 | `out_navy_pinstripe_gold_button_blazer` | 深藏青细条纹金扣美式学院风西装 | `daily_casual` + `urban_chic` | retained |
| 80 | `out_cream_acetate_collarless_straight_blazer` | 奶油杏垂坠醋酸无扣直筒休闲西装 | `daily_casual` + `urban_chic` | retained |
| 81 | `out_army_green_oversized_blazer` | 军绿色宽松 Oversize 男装廓形西装 | `daily_casual` + `urban_chic` | retained |
| 82 | `out_canvas_chore_barn_jacket` | 工装巴恩夹克 | `daily_casual` | retained |
| 83 | `out_navy_denim_barista_apron` | 深蓝重磅水洗丹宁咖啡师挂脖围裙 | `daily_casual` | retained |
| 84 | `out_oatmeal_linen_florist_apron` | 燕麦色水洗亚麻日式交叉背带花艺围裙 | `daily_casual` | retained |
| 85 | `out_red_white_gingham_half_apron` | 红白细格纹美式复古餐厅半身围裙 | `daily_casual` | retained |
| 86 | `out_brown_canvas_leather_artisan_apron` | 咖啡色复古厚帆布皮革拼接手作围裙 | `daily_casual` | retained |
| 87 | `out_brown_distressed_bomber` | 复古做旧深棕 Oversize 飞行员皮夹克 | `daily_casual` + `urban_chic` | retained |
| 88 | `out_matte_black_baseball_jacket` | 哑光黑棒球领皮衣 | `urban_chic` | retained |
| 89 | `out_burgundy_grained_racer_jacket` | 酒红色摔纹牛皮修身立领赛车皮夹克 | `urban_chic` | retained |
| 90 | `out_caramel_suede_short_jacket` | 焦糖色复古翻毛麂皮短夹克 | `daily_casual` + `urban_chic` | retained |
| 91 | `out_matte_black_leather_trench` | 哑光黑长款系带西装领柔软皮风衣 | `urban_chic` | retained |
| 92 | `out_black_shearling_collar_crop_jacket` | 黑色皮毛一体翻领羊羔毛短夹克 | `daily_casual` + `urban_chic` | retained |
| 93 | `out_cream_collarless_zip_lambskin_jacket` | 奶白色极简无领拉链柔软小羊皮外套 | `daily_casual` + `urban_chic` | retained |
| 94 | `out_army_green_hooded_short_utility_trench` | 军绿色宽松连帽抽绳短款工装风衣 | `daily_casual` | retained |
| 95 | `out_charcoal_oversized_collarless_long_coat` | 炭黑色极简大廓形无扣垂坠长风衣 | `daily_casual` + `urban_chic` | retained |
| 96 | `out_dusty_blue_cape_waterproof_short_trench` | 雾霾蓝轻盈短款斗篷式防水风衣 | `daily_casual` + `resort_swimwear` | retained |
| 97 | `out_ivory_belted_flare_trench` | 象牙白单排扣系带裙摆式修身风衣 | `daily_casual` + `haute_couture` | retained |
| 98 | `out_sage_gorpcore_shell` | 浅灰绿都市山系防水冲锋衣外套 | `daily_casual` + `sport_ballet` | retained |
| 99 | `out_brown_suede_tie_mid_trench` | 复古咖色薄麂皮绒系带中长风衣 | `daily_casual` | retained |
| 100 | `out_lightwash_distressed_oversized_trucker` | 浅蓝做旧磨破 Oversize BF 牛仔外套 | `daily_casual` | retained |
| 101 | `out_dark_indigo_raw_selvedge_jacket` | 复古深靛蓝赤耳原牛挺括工装夹克 | `daily_casual` | retained |
| 102 | `out_cream_contrast_stitch_collarless_denim` | 奶白色明线车缝无领小香风短牛仔外套 | `daily_casual` | retained |
| 103 | `out_lightwash_shearling_collar_denim` | 复古浅蓝羊羔毛翻领加绒保暖牛仔夹克 | `daily_casual` | retained |
| 104 | `out_two_tone_panel_crop_denim` | 撞色拼接极短露腰牛仔外套 | `daily_casual` | retained |
| 105 | `out_soft_wash_long_belted_denim_coat` | 浅灰蓝软质水洗长款系带牛仔风衣 | `daily_casual` | retained |
| 106 | `out_black_robe_cashmere_long_coat` | 极简纯黑高领可立领系带浴袍式羊绒长大衣 | `daily_casual` + `haute_couture` | retained |
| 107 | `out_grey_herringbone_tweed_mid_coat` | 灰白人字纹复古翻领中长款粗纺毛呢大衣 | `daily_casual` | retained |
| 108 | `out_oatmeal_duffle_hooded_coat` | 燕麦白宽松牛角扣连帽学院风毛呢大衣 | `daily_casual` | retained |
| 109 | `out_camel_a_line_cape_short_coat` | 焦糖色短款A字斗篷式双排扣毛呢外套 | `daily_casual` | retained |
| 110 | `out_dark_grey_h_line_wool_coat` | 深灰色廓形垫肩H型极简过膝羊毛大衣 | `daily_casual` + `urban_chic` | retained |
| 111 | `out_cream_short_pile_teddy_coat` | 奶油白短款环保皮草短绒外套 | `daily_casual` | retained |
| 112 | `out_burgundy_straight_tie_long_wool_coat` | 酒红色直筒系带长款毛呢大衣 | `daily_casual` | retained |
| 113 | `out_quilted_channel_down_puffer` | 排骨轻薄羽绒外套 | `daily_casual` | retained |

### 5.3 bottom（53）

| # | 原 id | label | 目标 pack | 状态 |
|---|---|---|---|---|
| 114 | `bot_navy_plaid_pleated_skirt` | 藏青格纹百褶裙 | `daily_casual` + `urban_chic` | retained |
| 115 | `bot_cream_knit_mini_skirt` | 米白针织短裙 | `daily_casual` + `intimate_boudoir` | retained |
| 116 | `bot_black_wide_leg_trousers` | 黑色阔腿西裤 | `daily_casual` + `urban_chic` | retained |
| 117 | `bot_grey_pleated_midi_skirt` | 灰色百褶中长裙 | `daily_casual` | retained |
| 118 | `bot_black_lace_shorts` | 黑色蕾丝短裤 | `intimate_boudoir` + `anime_cosplay` | retained |
| 119 | `bot_black_flared_pants` | 黑色微喇长裤 | `daily_casual` + `urban_chic` | retained |
| 120 | `bot_lace_pencil_skirt` | 蕾丝铅笔裙 | `intimate_boudoir` + `urban_chic` | retained |
| 121 | `bot_charcoal_pleated_mini` | 炭灰高腰百褶迷你短裙 | `daily_casual` + `urban_chic` | retained |
| 122 | `bot_black_leather_pencil` | 哑光黑高腰包臀皮裙 | `urban_chic` + `intimate_boudoir` | retained |
| 123 | `bot_blue_denim_shorts` | 复古浅蓝磨边低腰牛仔短裤 | `daily_casual` | retained |
| 124 | `bot_vintage_wide_jeans` | 高腰阔腿复古蓝牛仔长裤 | `daily_casual` | retained |
| 125 | `bot_sage_yoga_leggings` | 鼠尾草绿高腰提臀瑜伽裤 | `sport_ballet` | retained |
| 126 | `bot_champagne_silk_midi` | 香槟白高开叉斜裁真丝中长裙 | `haute_couture` + `intimate_boudoir` | retained |
| 127 | `bot_black_slit_long` | 纯黑高腰侧开叉垂感长裙 | `urban_chic` + `haute_couture` | retained |
| 128 | `bot_charcoal_ribbed_flare_leggings` | 坑条微喇瑜伽裤 | `sport_ballet` | retained |
| 129 | `bot_black_seamless_cropped_leggings` | 九分无缝无前缝瑜伽裤 | `sport_ballet` | retained |
| 130 | `bot_black_straight_yoga_leggings` | 高腰直筒瑜伽裤 | `sport_ballet` | retained |
| 131 | `bot_cocoa_contour_lift_leggings` | 包裹提臀高腰瑜伽裤 | `sport_ballet` | retained |
| 132 | `bot_olive_cargo_trousers` | 工装直筒长裤 | `daily_casual` | retained |
| 133 | `bot_raw_denim_straight_jeans` | 原色直筒牛仔长裤 | `daily_casual` + `urban_chic` | retained |
| 134 | `bot_black_asymmetric_pleated_midi` | 不对称下摆百褶中长裙 | `daily_casual` + `urban_chic` | retained |
| 135 | `bot_raw_denim_midi_skirt` | 原色牛仔直筒中长裙 | `daily_casual` | retained |
| 136 | `bot_charcoal_tailored_shorts` | 西装直筒高腰短裤 | `daily_casual` + `urban_chic` | retained |
| 137 | `bot_sunray_satin_midi_skirt` | 太阳褶缎面中长裙 | `daily_casual` + `intimate_boudoir` | retained |
| 138 | `bot_box_pleat_wool_midi` | 宽箱褶羊毛中长裙 | `daily_casual` + `urban_chic` | retained |
| 139 | `bot_inverted_pleat_cotton_skirt` | 前中单褶A字棉裙 | `daily_casual` | retained |
| 140 | `bot_denim_a_line_mini` | A字牛仔短裙 | `daily_casual` | retained |
| 141 | `bot_cargo_mini_skirt` | 卡其工装短裙 | `daily_casual` | retained |
| 142 | `bot_satin_slip_mini` | 缎面斜裁短裙 | `intimate_boudoir` + `resort_swimwear` | retained |
| 143 | `bot_corduroy_a_line_mini` | 灯芯绒A字短裙 | `daily_casual` | retained |
| 144 | `bot_wrap_front_cotton_mini` | 裹身棉短裙 | `daily_casual` + `resort_swimwear` | retained |
| 145 | `bot_tailored_wool_a_line_mini` | 精纺羊毛A字短裙 | `daily_casual` + `urban_chic` | retained |
| 146 | `bot_cropped_straight_jeans` | 直筒九分牛仔裤 | `daily_casual` | retained |
| 147 | `bot_parachute_cargo_pants` | 伞兵工装裤 | `daily_casual` | retained |
| 148 | `bot_drapey_wide_leg_sweatpants` | 垂感针织阔腿卫裤 | `daily_casual` | retained |
| 149 | `bot_linen_wide_leg_pants` | 亚麻阔腿裤 | `daily_casual` + `resort_swimwear` | retained |
| 150 | `bot_bermuda_shorts` | 百慕大短裤 | `daily_casual` | retained |
| 151 | `bot_wide_leg_tailored_shorts` | 阔腿西装短裤 | `daily_casual` + `urban_chic` | retained |
| 152 | `bot_cargo_shorts` | 卡其工装短裤 | `daily_casual` | retained |
| 153 | `bot_linen_drawstring_shorts` | 亚麻抽绳短裤 | `daily_casual` + `resort_swimwear` | retained |
| 154 | `bot_biker_shorts` | 骑行短裤 | `sport_ballet` + `daily_casual` | retained |
| 155 | `bot_wool_pencil_skirt` | 通勤羊毛铅笔裙 | `daily_casual` + `urban_chic` | retained |
| 156 | `bot_knit_tube_midi_skirt` | 针织一步裙 | `daily_casual` + `intimate_boudoir` | retained |
| 157 | `bot_denim_pencil_skirt` | 牛仔铅笔裙 | `daily_casual` | retained |
| 158 | `bot_satin_bias_pencil_skirt` | 缎面斜裁铅笔裙 | `urban_chic` + `intimate_boudoir` | retained |
| 159 | `bot_twill_utility_pencil_skirt` | 工装铅笔裙 | `daily_casual` + `urban_chic` | retained |
| 160 | `bot_chiffon_maxi_skirt` | 雪纺碎花长裙 | `daily_casual` + `resort_swimwear` | retained |
| 161 | `bot_cotton_poplin_maxi_skirt` | 棉布A字长裙 | `daily_casual` | retained |
| 162 | `bot_ribbed_knit_maxi_skirt` | 罗纹针织长裙 | `daily_casual` + `intimate_boudoir` | retained |
| 163 | `bot_linen_wrap_maxi_skirt` | 亚麻裹身长裙 | `daily_casual` + `resort_swimwear` | retained |
| 164 | `bot_white_tennis_pleated_mini_skirt` | 纯白网球风高腰迷你百褶短裙 | `sport_ballet` + `daily_casual` | retained |
| 165 | `bot_cream_side_drawstring_ruched_mini_skirt` | 奶白色侧抽绳褶皱包臀迷你短裙 | `intimate_boudoir` + `daily_casual` | retained |
| 166 | `bot_matte_black_leather_shorts` | 哑光黑高腰柔软小羊皮短裤 | `urban_chic` + `intimate_boudoir` | retained |

### 5.4 hosiery（35）

| # | 原 id | label | 目标 pack | 状态 |
|---|---|---|---|---|
| 167 | `hos_black_knee_high_socks` | 黑色及膝袜 | `daily_casual` + `anime_cosplay` + `urban_chic` | retained |
| 168 | `hos_navy_crew_socks` | 藏青色踝袜 | `daily_casual` + `sport_ballet` | retained |
| 169 | `hos_black_fishnet_tights` | 黑色渔网袜 | `intimate_boudoir` + `urban_chic` + `anime_cosplay` | retained |
| 170 | `hos_black_thigh_highs` | 黑色大腿袜 | `intimate_boudoir` + `anime_cosplay` + `urban_chic` | retained |
| 171 | `hos_15d_black_sheer` | 15D 半透纯黑丝袜 | `daily_casual` + `intimate_boudoir` + `urban_chic` | retained |
| 172 | `hos_glossy_oil_black` | 微油光感超薄黑丝 | `intimate_boudoir` + `urban_chic` | retained |
| 173 | `hos_black_lace_thigh` | 黑蕾丝边大腿袜（微勒肉感） | `intimate_boudoir` + `anime_cosplay` | retained |
| 174 | `hos_white_thigh_socks` | 纯白细罗纹棉质过膝袜 | `anime_cosplay` + `daily_casual` | retained |
| 175 | `hos_fine_fishnet` | 极细小网眼黑色渔网袜 | `intimate_boudoir` + `anime_cosplay` + `urban_chic` | retained |
| 176 | `hos_opaque_black_tights` | 不透肉黑色针织打底裤袜 | `daily_casual` + `intimate_boudoir` + `urban_chic` | retained |
| 177 | `hos_oatmeal_cable_thigh_socks` | 燕麦麻花针织堆堆过膝袜 | `daily_casual` + `anime_cosplay` | retained |
| 178 | `hos_charcoal_ribbed_knee_socks` | 炭灰罗纹翻口及膝袜 | `daily_casual` | retained |
| 179 | `hos_no_show_liner_socks` | 隐形船袜 | `daily_casual` + `intimate_boudoir` + `ethnic_exotic` + `neo_chinese` + `anime_cosplay` + `haute_couture` + `resort_swimwear` + `sport_ballet` + `urban_chic` | retained |
| 180 | `hos_ruffle_cuff_short_socks` | 木耳边棉短袜 | `anime_cosplay` + `daily_casual` | retained |
| 181 | `hos_mini_cable_short_socks` | 麻花针织短袜 | `daily_casual` + `anime_cosplay` | retained |
| 182 | `hos_lace_trim_short_socks` | 蕾丝花边短袜 | `anime_cosplay` + `daily_casual` | retained |
| 183 | `hos_terry_sport_short_socks` | 毛巾底运动短袜 | `sport_ballet` | retained |
| 184 | `hos_striped_short_socks` | 彩色横条纹短袜 | `daily_casual` + `sport_ballet` | retained |
| 185 | `hos_cotton_slouch_mid_calf` | 棉质堆堆中筒袜 | `daily_casual` + `sport_ballet` | retained |
| 186 | `hos_striped_sport_crew` | 条纹运动中筒袜 | `sport_ballet` | retained |
| 187 | `hos_wool_chunky_knee_high` | 羊毛混纺粗针及膝袜 | `daily_casual` | retained |
| 188 | `hos_black_chunky_rib_otk` | 黑色粗坑条过膝袜 | `intimate_boudoir` + `anime_cosplay` + `urban_chic` | retained |
| 189 | `hos_terry_sport_otk` | 毛圈运动过膝袜 | `sport_ballet` | retained |
| 190 | `hos_argyle_otk` | 菱格菱纹过膝袜 | `daily_casual` + `anime_cosplay` | retained |
| 191 | `hos_white_fishnet` | 白色渔网袜 | `resort_swimwear` + `anime_cosplay` | retained |
| 192 | `hos_white_ruffle_thigh` | 白色蕾丝花边大腿袜 | `anime_cosplay` + `intimate_boudoir` | retained |
| 193 | `hos_grey_ribbed_band_thigh` | 灰色宽罗纹口大腿袜 | `daily_casual` + `anime_cosplay` | retained |
| 194 | `hos_nude_sheer_pantyhose` | 自然肤色肉丝 | `daily_casual` + `intimate_boudoir` + `urban_chic` + `haute_couture` | retained |
| 195 | `hos_30d_white_sheer` | 30D柔雾白丝 | `resort_swimwear` + `daily_casual` + `anime_cosplay` | retained |
| 196 | `hos_80d_matte_black` | 80D秋冬哑光黑丝 | `daily_casual` + `urban_chic` + `intimate_boudoir` | retained |
| 197 | `hos_polka_dot_sheer` | 法式波点丝袜 | `intimate_boudoir` + `haute_couture` + `anime_cosplay` | retained |
| 198 | `hos_back_seam_sheer` | 背线竖缝丝袜 | `intimate_boudoir` + `haute_couture` + `urban_chic` | retained |
| 199 | `hos_caramel_20d_sheer_thigh` | 焦糖咖啡 20D 微透光感大腿袜 | `daily_casual` + `intimate_boudoir` | retained |
| 200 | `hos_black_15d_plain_silicone_thigh` | 黑色 15D 极简双硅胶无蕾丝微光泽大腿袜 | `intimate_boudoir` + `urban_chic` | retained |
| 201 | `hos_caramel_20d_sheer_tights` | 焦糖美拉德 20D 微透光泽连裤袜 | `daily_casual` + `intimate_boudoir` | retained |

### 5.5 footwear（40）

| # | 原 id | label | 目标 pack | 状态 |
|---|---|---|---|---|
| 202 | `foot_black_loafers_2` | 黑色乐福鞋 | — | merged→`foot_black_loafers` |
| 203 | `foot_tan_suede_knee_boots` | 驼色麂皮长靴 | `daily_casual` + `urban_chic` | retained |
| 204 | `foot_aj1_low_bred_toe` | AJ1 Low 经典黑红脚趾 | `daily_casual` + `sport_ballet` | retained |
| 205 | `foot_aj1_low_unc` | AJ1 Low 北卡蓝 | `daily_casual` + `sport_ballet` | retained |
| 206 | `foot_af1_brown` | AF1 复古棕色板鞋 | `daily_casual` | retained |
| 207 | `foot_af1_black_white` | AF1 经典黑白熊猫 | `daily_casual` | retained |
| 208 | `foot_white_chunky_sneakers` | 白色厚底运动鞋 | `daily_casual` + `sport_ballet` | retained |
| 209 | `foot_pointed_pumps` | 裸色尖头高跟鞋 | `haute_couture` + `urban_chic` | retained |
| 210 | `foot_black_stiletto` | 黑色漆皮尖头细高跟 | `haute_couture` + `urban_chic` | retained |
| 211 | `foot_strappy_sandals` | 极简细带高跟凉鞋 | `haute_couture` + `resort_swimwear` | retained |
| 212 | `foot_white_sneakers` | 极简小白皮质板鞋 | `daily_casual` + `sport_ballet` | retained |
| 213 | `foot_black_loafers` | 复古黑漆皮厚底乐福鞋 | `daily_casual` + `urban_chic` | retained |
| 214 | `foot_leather_boots` | 黑色修身小牛皮及膝长靴 | `urban_chic` + `intimate_boudoir` | retained |
| 215 | `foot_retro_runner_sneakers` | 多色复古跑鞋 | `daily_casual` + `sport_ballet` | retained |
| 216 | `foot_black_high_top_canvas` | 黑色高帮硫化帆布鞋 | `daily_casual` + `anime_cosplay` | retained |
| 217 | `foot_taupe_gat_sneakers` | 灰褐麂皮德训鞋 | `daily_casual` | retained |
| 218 | `foot_salomon_xt6_trail` | 户外越野跑鞋 | `daily_casual` + `sport_ballet` | retained |
| 219 | `foot_mocha_cork_slide` | 驼色麂皮双带软木拖鞋 | `daily_casual` + `resort_swimwear` | retained |
| 220 | `foot_black_wide_band_slide` | 黑色宽带一字拖 | `daily_casual` + `resort_swimwear` | retained |
| 221 | `foot_black_mary_jane_flats` | 黑色平滑皮玛丽珍平底鞋 | `daily_casual` + `anime_cosplay` | retained |
| 222 | `foot_black_chelsea_boots` | 黑色切尔西短靴 | `daily_casual` + `urban_chic` | retained |
| 223 | `foot_horsebit_loafers` | 马衔扣乐福鞋 | `daily_casual` + `urban_chic` | retained |
| 224 | `foot_suede_backless_loafer_mule` | 麂皮后空乐福穆勒 | `daily_casual` | retained |
| 225 | `foot_tassel_loafer` | 流苏乐福鞋 | `daily_casual` | retained |
| 226 | `foot_woven_leather_loafer` | 编织皮革乐福鞋 | `daily_casual` + `resort_swimwear` | retained |
| 227 | `foot_martin_8eye_boots` | 八孔马丁靴 | `daily_casual` + `anime_cosplay` | retained |
| 228 | `foot_riding_boots` | 骑士长靴 | `urban_chic` + `ethnic_exotic` | retained |
| 229 | `foot_square_toe_knee_boots` | 方头及膝靴 | `urban_chic` + `daily_casual` | retained |
| 230 | `foot_mid_calf_block_boots` | 方跟中筒靴 | `daily_casual` + `urban_chic` | retained |
| 231 | `foot_kitten_heel_pumps` | 猫跟单鞋 | `daily_casual` + `urban_chic` | retained |
| 232 | `foot_slingback_pumps` | 后空细跟单鞋 | `haute_couture` + `urban_chic` | retained |
| 233 | `foot_block_mary_jane_heels` | 粗跟玛丽珍高跟 | `daily_casual` + `haute_couture` | retained |
| 234 | `foot_square_toe_pumps` | 方头粗跟单鞋 | `daily_casual` + `urban_chic` | retained |
| 235 | `foot_wedge_pumps` | 坡跟单鞋 | `daily_casual` + `resort_swimwear` | retained |
| 236 | `foot_gladiator_sandals` | 罗马凉鞋 | `resort_swimwear` + `ethnic_exotic` | retained |
| 237 | `foot_pointed_mules` | 尖头穆勒拖 | `daily_casual` + `urban_chic` | retained |
| 238 | `foot_espadrille_flats` | 草编渔夫鞋 | `daily_casual` + `resort_swimwear` | retained |
| 239 | `foot_leather_thong_sandals` | 夹趾皮革凉鞋 | `resort_swimwear` + `daily_casual` | retained |
| 240 | `foot_black_stretch_suede_otk_boots` | 黑色弹力绒面过膝高筒长靴 | `urban_chic` + `intimate_boudoir` | retained |
| 241 | `foot_silver_strappy_stiletto_pumps` | 银色极简细带尖头细高跟 | `haute_couture` + `urban_chic` | retained |

### 5.6 accessories（50）

| # | 原 id | label | 目标 pack | 状态 |
|---|---|---|---|---|
| 242 | `acc_plaid_bow_tie` | 格纹领结 | `daily_casual` + `anime_cosplay` | retained |
| 243 | `acc_gold_wristwatch` | 金色腕表 | `daily_casual` + `urban_chic` | retained |
| 244 | `acc_gold_hoop_earrings` | 金色耳环 | `daily_casual` + `urban_chic` + `haute_couture` | retained |
| 245 | `acc_black_stud_choker` | 黑色铆钉项圈 | `anime_cosplay` + `urban_chic` | retained |
| 246 | `acc_leopard_cat_ears` | 豹纹猫耳发箍 | `anime_cosplay` | retained |
| 247 | `acc_black_ribbon_choker` | 黑色蝴蝶结颈链 | `anime_cosplay` + `intimate_boudoir` | retained |
| 248 | `acc_lace_headpiece` | 蕾丝女仆头饰 | `anime_cosplay` | retained |
| 249 | `acc_pendant_necklace` | 细链吊坠项链 | `daily_casual` + `intimate_boudoir` | retained |
| 250 | `acc_gold_glasses` | 细金丝复古眼镜 | `daily_casual` + `urban_chic` | retained |
| 251 | `acc_pearl_drops` | 水滴珍珠耳坠 | `haute_couture` + `daily_casual` | retained |
| 252 | `acc_gold_collarbone_chain` | 18K金微钻锁骨链 | `daily_casual` + `haute_couture` | retained |
| 253 | `acc_black_beret` | 黑色羊毛法式贝雷帽 | `daily_casual` + `anime_cosplay` | retained |
| 254 | `acc_gold_bracelet_rings` | 纤细金手链与叠戴细戒 | `daily_casual` + `haute_couture` | retained |
| 255 | `acc_pearl_necklace` | 珍珠颈链 | `haute_couture` + `neo_chinese` + `daily_casual` | retained |
| 256 | `acc_silver_snake_chain_stack` | 925银蛇骨叠戴链 | `daily_casual` + `urban_chic` | retained |
| 257 | `acc_silk_neck_scarf` | 复古真丝系脖小方巾 | `daily_casual` + `haute_couture` | retained |
| 258 | `acc_cashmere_fringe_scarf` | 羊绒流苏围巾 | `daily_casual` | retained |
| 259 | `acc_square_croc_strap_watch` | 小方盘鳄鱼纹皮带表 | `daily_casual` + `urban_chic` | retained |
| 260 | `acc_silver_round_steel_watch` | 银色极简圆盘钢带表 | `daily_casual` + `urban_chic` | retained |
| 261 | `acc_rosegold_milanese_watch` | 玫瑰金米兰尼斯表 | `daily_casual` + `haute_couture` | retained |
| 262 | `acc_tonneau_brown_strap_watch` | 酒桶形棕皮带表 | `daily_casual` + `urban_chic` | retained |
| 263 | `acc_black_smart_sport_watch` | 哑光黑智能运动表 | `sport_ballet` + `daily_casual` | retained |
| 264 | `acc_twotone_datejust_watch` | 间金大表盘日志风表 | `daily_casual` + `haute_couture` | retained |
| 265 | `acc_mop_chain_watch` | 珍珠母贝细链腕表 | `haute_couture` + `daily_casual` | retained |
| 266 | `acc_silver_chunky_hoop` | 925银粗圈耳扣 | `daily_casual` + `anime_cosplay` + `urban_chic` | retained |
| 267 | `acc_gold_twist_knot_stud` | 复古金扭结耳钉 | `daily_casual` + `haute_couture` | retained |
| 268 | `acc_pearl_round_stud` | 单颗正圆珍珠耳钉 | `daily_casual` + `haute_couture` + `urban_chic` | retained |
| 269 | `acc_tortoise_geo_hoop` | 玳瑁几何耳环 | `daily_casual` + `urban_chic` | retained |
| 270 | `acc_silver_chain_threader` | 极简细长金属链条耳线 | `daily_casual` + `urban_chic` | retained |
| 271 | `acc_matte_silver_geo_drop` | 哑光银小巧几何坠耳环 | `daily_casual` + `urban_chic` | retained |
| 272 | `acc_washed_baseball_cap` | 水洗软顶棒球帽 | `daily_casual` + `sport_ballet` | retained |
| 273 | `acc_wide_velvet_headband` | 宽边丝绒发箍 | `daily_casual` + `anime_cosplay` | retained |
| 274 | `acc_silk_bow_clip` | 法式丝绸蝴蝶结发夹 | `daily_casual` + `anime_cosplay` | retained |
| 275 | `acc_chunky_knit_beanie` | 粗针织冷帽 | `daily_casual` | retained |
| 276 | `acc_woven_straw_hat` | 编织草帽 | `resort_swimwear` + `daily_casual` | retained |
| 277 | `acc_metal_claw_clip` | 极简金属鲨鱼夹 | `daily_casual` + `sport_ballet` | retained |
| 278 | `acc_black_square_optical` | 黑框方形板材平光镜 | `daily_casual` + `urban_chic` | retained |
| 279 | `acc_rimless_silver_optical` | 无框银丝平光镜 | `daily_casual` + `urban_chic` | retained |
| 280 | `acc_black_cateye_sunglasses` | 黑框窄猫眼墨镜 | `daily_casual` + `urban_chic` | retained |
| 281 | `acc_amber_round_optical` | 琥珀玳瑁圆框平光镜 | `daily_casual` | retained |
| 282 | `acc_brown_aviator_sunglasses` | 茶色渐变飞行员墨镜 | `daily_casual` + `haute_couture` | retained |
| 283 | `acc_clear_jelly_optical` | 透明果冻框平光镜 | `daily_casual` + `anime_cosplay` | retained |
| 284 | `acc_silver_y2k_oval` | 银色扁椭圆千禧窄框镜 | `daily_casual` + `anime_cosplay` | retained |
| 285 | `acc_silver_open_cuff` | 925银光面开口镯 | `daily_casual` + `urban_chic` | retained |
| 286 | `acc_seed_pearl_bracelet` | 小米珠珍珠细手链 | `daily_casual` + `haute_couture` | retained |
| 287 | `acc_silver_plain_ring_stack` | 极简银色素圈叠戴戒 | `daily_casual` + `urban_chic` | retained |
| 288 | `acc_black_silk_scrunchie_wrist` | 手腕随手戴黑色真丝发圈 | `daily_casual` + `sport_ballet` | retained |
| 289 | `acc_white_jade_bangle` | 和田白玉细圆镯 | `neo_chinese` + `ethnic_exotic` | retained |
| 290 | `acc_gold_hammered_cuff` | 复古金肌理宽手镯 | `daily_casual` + `ethnic_exotic` + `haute_couture` | retained |
| 291 | `acc_red_cord_bead_bracelet` | 极简红绳转运珠手链 | `daily_casual` + `neo_chinese` | retained |

**合计：291 件**（retained 289 件 + merged 2 件），与 `wardrobe.json` 六槽合计 291 一致。

## 6. 65 个场景完整归属表

口径：`scenes.json` 无 id 字段，`scene_id` 按本设计命名（snake_case）；`原 label` 逐字取自 `scenes.json`（含英文括注），可直接搜索比对。

### 6.1 🏠 真实日常与市井生活 (Everyday Grounded & Lived-In)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 1 | 老小区单元楼下梧桐树影步道 (Quiet Old Residential Walkway) | `daily_residential_walkway` | `daily_casual` |
| 2 | 居民区菜场外的清晨街角 (Morning Neighborhood Market Corner) | `daily_market_corner` | `daily_casual` |
| 3 | 城郊江堤防洪道与芦苇斜坡 (Suburban Riverside Embankment) | `daily_riverside_embankment` | `daily_casual` |
| 4 | 商超露天顶层停车场黄昏空位 (Mall Rooftop Parking Deck at Dusk) | `daily_rooftop_parking` | `daily_casual` |
| 5 | 老街公交站台与树荫人行天桥 (Everyday Bus Stop & Shaded Overpass) | `daily_bus_stop_overpass` | `daily_casual` |
| 6 | 烟火气居家小客厅与布艺沙发 (Lived-In Apartment Living Room) | `daily_living_room` | `daily_casual` |
| 7 | 普通住宅封闭阳台与绿植窗台 (Everyday Residential Balcony) | `daily_balcony` | `daily_casual` |
| 8 | 社区老字号面馆靠窗卡座 (Local Neighborhood Noodle Shop) | `daily_noodle_shop` | `daily_casual` |
| 9 | 深夜24小时便利店玻璃窗吧台 (24-Hour Convenience Store Counter) | `daily_convenience_counter` | `daily_casual` |
| 10 | 老式居民楼带绿植的楼梯间转角 (Old Apartment Stairwell Landing) | `daily_stairwell` | `daily_casual` |

### 6.2 🍍日常镜面与玻璃反射空间 (Everyday Mirrors & Glass)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 11 | 普通写字楼/住宅拉丝不锈钢电梯间 (Everyday Stainless Elevator) | `daily_stainless_elevator` | `daily_casual` |
| 12 | 社区商业健身房哑铃区大镜墙 (Everyday Neighborhood Gym Mirror Wall) | `daily_gym_mirror` | `daily_casual` |
| 13 | 成人舞蹈/瑜伽小教室木地板镜墙 (Everyday Yoga & Dance Practice Studio) | `daily_yoga_studio` | `daily_casual` |
| 14 | 居家卧室/玄关落地穿衣镜角落 (Lived-In Apartment Floor Mirror Corner) | `daily_floor_mirror` | `daily_casual` + `urban_chic`（含多包副本） |
| 15 | 现代公寓洗手台镜柜干区 (Everyday Apartment Bathroom Vanity) | `daily_bathroom_vanity` | `daily_casual` |
| 16 | 平价快时尚商场试衣间 (Everyday Mall Fitting Room) | `daily_fitting_room` | `daily_casual` |
| 17 | 工作日写字楼镀膜玻璃外立面 (Everyday Office Glass Curtain Wall Exterior) | `daily_office_facade` | `daily_casual` |
| 18 | 写字楼一楼大堂落地玻璃窗侧 (Everyday Office Lobby Window Interior) | `daily_office_lobby` | `daily_casual` |

### 6.3 🛏️ 纯欲私房与静谧居家 (Intimate Boudoir & Cozy Domestic)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 19 | 晨光薄纱阳光卧室 (Sun-Drenched Sheer Curtain Bedroom) | `boudoir_sheer_bedroom` | `intimate_boudoir` + `daily_casual`（含多包副本） |
| 20 | 雾气氤氲大理石浴缸 (Steamy Calacatta Marble Bathroom) | `boudoir_marble_bathtub` | `intimate_boudoir` |
| 21 | 法式丝绒贵妃榻复古画室 (Parisian Velvet Chaise Atelier) | `boudoir_velvet_chaise` | `intimate_boudoir` + `daily_casual`（含多包副本） |
| 22 | 壁炉微光慵懒羊绒地毯 (Fireside Cashmere Rug Lounge) | `boudoir_fireside_rug` | `intimate_boudoir` |
| 23 | 百叶窗光影午后大理石岛台 (Venetian Blind Sunlit Kitchen Island) | `boudoir_venetian_kitchen` | `intimate_boudoir` |
| 24 | 京都障子纸光影榻榻米和室 (Kyoto Shoji Screen Tatami Ryokan) | `boudoir_kyoto_tatami` | `intimate_boudoir` |

### 6.4 🥂 奢华酒店与名媛夜宴 (Luxury Suite & High-Society Night)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 25 | 云端夜景落地窗行政套房 (Skyline Floor-to-Ceiling Penthouse) | `couture_penthouse` | `haute_couture` |
| 26 | 黑金奢华威士忌隐秘清吧 (Black-and-Gold Speakeasy Lounge) | `couture_speakeasy` | `haute_couture` |
| 27 | 水晶吊灯歌剧院旋转石阶 (Grand Opera House Marble Staircase) | `couture_opera_staircase` | `haute_couture` |
| 28 | 私人游艇柚木甲板香槟日落 (Superyacht Teak Sundeck at Sunset) | `couture_yacht_deck` | `haute_couture` |
| 29 | 高定试衣间三面环绕镜廊 (Haute Couture Mirrored Dressing Salon) | `couture_mirrored_salon` | `haute_couture` |
| 30 | 胡桃木复古藏书阁真皮扶手椅 (Vintage Walnut Library & Chesterfield) | `couture_library` | `haute_couture` |

### 6.5 ☕ 都市街拍与电影感霓虹 (Cinematic Urban & Cafe Vibes)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 31 | 雨天玻璃窗畔复古咖啡馆 (Rainy Day Cozy Window Cafe · 标杆) | `urban_rainy_cafe` | `urban_chic` + `daily_casual`（含多包副本） |
| 32 | 赛博雨夜霓虹潮湿街角 (Cyber-Noir Wet Neon Alleyway) | `urban_cyber_neon` | `urban_chic` |
| 33 | 微醺蓝调复古黑胶爵士吧 (Moody Blue-Hour Vinyl Jazz Bar) | `urban_jazz_bar` | `urban_chic` |
| 34 | 法式梧桐树影露天咖啡座 (Parisian Sidewalk Bistro Terrace) | `urban_sidewalk_bistro` | `urban_chic` |
| 35 | 曼哈顿第五大道黄昏街景 (Manhattan Golden-Hour Avenue) | `urban_fifth_avenue` | `urban_chic` |
| 36 | 摩天大楼暮色天台微风露台 (Twilight Skyline Rooftop Terrace) | `urban_rooftop_terrace` | `urban_chic` |

### 6.6 🌊 阳光海岛与无边泳池度假 (Tropical Resort & Infinity Pool)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 37 | 悬崖海景无边际泳池畔 (Cliffside Ocean Infinity Pool) | `resort_cliff_infinity_pool` | `resort_swimwear` |
| 38 | 黄金时刻橘子海湿润镜面沙滩 (Golden Hour Wet Mirror Beach) | `resort_mirror_beach` | `resort_swimwear` |
| 39 | 马尔代夫碧海白纱木栈道水屋 (Maldives Overwater Cabana Deck) | `resort_maldives_deck` | `resort_swimwear` |
| 40 | 爱琴海圣托里尼纯白拱门露台 (Santorini Whitewashed Cliff Terrace) | `resort_santorini_terrace` | `resort_swimwear` |
| 41 | 热带棕榈半露天私密火山石温泉 (Tropical Palm Private Onsen Pool) | `resort_onsen_pool` | `resort_swimwear` |

### 6.7 🏮 东方美学与古韵庭院 (Oriental Aesthetics & Classical Courtyard)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 42 | 江南烟雨雕花木窗临水茶室 (Jiangnan Rainy Carved-Wood Teahouse) | `oriental_jiangnan_teahouse` | `neo_chinese` |
| 43 | 老上海复古霓虹百乐门舞厅 (1930s Shanghai Art Deco Ballroom) | `oriental_1930s_ballroom` | `neo_chinese` |
| 44 | 红墙宫灯瑞雪古典游廊 (Imperial Crimson Wall & Lantern Corridor) | `oriental_imperial_corridor` | `neo_chinese`（C1-66 改判后 `ethnic_exotic` 副本已取消） |
| 45 | 岚山翠竹晨雾丁达尔秘境 (Arashiyama Misty Bamboo Grove) | `oriental_bamboo_grove` | `neo_chinese` |
| 46 | 敦煌大漠落日流金沙丘 (Dunhuang Golden Desert Dunes at Sunset) | `oriental_dunhuang_dunes` | `neo_chinese` |

### 6.8 🎾 现代艺术与运动美学空间 (Editorial Gallery & Athletic Spaces)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 47 | 阳光镜面芭蕾普拉提形体房 (Sunlit Mirrored Ballet & Pilates Studio) | `sport_ballet_studio` | `sport_ballet` |
| 48 | 加州阳光复古绿网球场 (California Sunlit Green Tennis Court) | `sport_tennis_court` | `sport_ballet` |
| 49 | 安藤忠雄风清水混凝土光影美术馆 (Brutalist Concrete Light-Slit Gallery) | `sport_brutalist_gallery` | `sport_ballet` |
| 50 | 迷雾维多利亚玻璃温室植物园 (Misty Victorian Glass Conservatory) | `sport_glass_conservatory` | `sport_ballet` |

### 6.9 🌍 异域与传统古建实景 (World Heritage & Cultural Landmarks)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 51 | 首尔北村韩屋石墙古巷 (Seoul Bukchon Hanok Stone Alley) | `ethnic_bukchon_alley` | `ethnic_exotic` |
| 52 | 京都祇园花见小路暮色木町 (Kyoto Gion Twilight Machiya Street) | `ethnic_gion_street` | `ethnic_exotic` |
| 53 | 黔东南苗寨吊脚楼风雨桥 (Guizhou Miao Wooden Stilted Village Bridge) | `ethnic_miao_bridge` | `ethnic_exotic` |
| 54 | 斋浦尔粉红砂岩宫殿雕花回廊 (Jaipur Sandstone Palace Carved Colonnade) | `ethnic_jaipur_palace` | `ethnic_exotic` |
| 55 | 苏格兰爱丁堡老城石阶雾巷 (Edinburgh Old Town Misty Cobblestone Steps) | `ethnic_edinburgh_steps` | `ethnic_exotic` |
| 56 | 塞维利亚安达卢西亚瓷砖阳光庭院 (Seville Andalusian Tiled Courtyard) | `ethnic_seville_courtyard` | `ethnic_exotic` |

### 6.10 ✨ 红毯T台与秀场空间 (Red Carpet, Runway & Backstage)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 57 | 电影节红毯闪光灯媒体墙阶梯 (Film Festival Red Carpet & Press Wall) | `couture_red_carpet_presswall` | `haute_couture` |
| 58 | 暗场时装周高定秀场光束T台 (Darkened Haute Couture Fashion Runway) | `couture_runway_dark` | `haute_couture` |
| 59 | 时装周后台化妆镜台候场区 (Fashion Week Backstage Vanity Mirrors) | `couture_backstage_vanity` | `haute_couture` |
| 60 | 奢侈品高定艺术展馆大理石长廊 (Luxury Couture Exhibition Marble Hall) | `couture_exhibition_hall` | `haute_couture` |
| 61 | 颁奖礼晚宴烛光香槟宴会厅外廊 (Awards Gala Champagne Reception Terrace) | `couture_gala_terrace` | `haute_couture` |

### 6.11 🎭 漫展影棚与主题实景 (Cosplay Convention, Studio & Themed Sets)

| # | 原 label | scene_id | 目标 pack（副本标注） |
|---|---|---|---|
| 62 | 二次元漫展场馆自然光落地窗外廊 (Anime Convention Hall Daylight Concourse) | `cosplay_convention_concourse` | `anime_cosplay` |
| 63 | 哥特古堡石砌拱门与彩色玻璃窗 (Gothic Stone Castle Arch & Stained Glass) | `cosplay_gothic_castle` | `anime_cosplay` |
| 64 | 复古工业风红砖齿轮蒸汽机房 (Vintage Brick & Brass Steampunk Boiler Room) | `cosplay_steampunk_boiler` | `anime_cosplay` |
| 65 | 极简纯色无影墙自然光人像影棚 (Minimalist Cyclorama Daylight Photo Studio) | `cosplay_cyclorama_studio` | `anime_cosplay` |

**合计：65 个场景**，与 `scenes.json` 11 组 / 65 option 一致。

### 6.12 一致性核验记录（Node 实测，生成本文档时执行）

| # | 核验项 | 结果 |
|---|---|---|
| 1 | `wardrobe.json` 六槽合计 | **291**（inner_top 59 / outerwear 54 / bottom 53 / hosiery 35 / footwear 40 / accessories 50）|
| 2 | `wardrobe.json` 预设 outfits | **9** |
| 3 | `clothing.json` 套装 option | **97**（带 recommended_scene 49 条）|
| 4 | `scenes.json` 场景 option | **65**（11 组）|
| 5 | 表 5 覆盖 id 数 / 缺失 / 杜撰 | **291** / 0 / 0 |
| 6 | 表 6 覆盖场景数 | **65**，全部能在 `scenes.json` 找到 |
| 7 | 表 4 覆盖套装数（套号 1–97 全覆盖） | **97**，缺失 0，重复 0 |
| 8 | 拆件新增原子件合计 | **137**（A 表口径 137） |
| 9 | 新增 id 冲突 / 重名 / 前缀越界 | 137 个新增 id，冲突 0，重名 0 |
| 10 | 表 1 行和 / 列和 | **643 / 643** |
| 11 | 副本份数（表 5「目标 pack」列逐包展开，已含 4 条预设自足性副本） | **506** |
| 12 | 9 套预设目标包自足性（引用件均在目标包） | **9/9 PASS，0 跨包裸引用** |

**自动断言结果：✅ 全部通过（0 项异常）**

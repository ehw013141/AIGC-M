# AIGC-M Studio

> **Volcengine Ark Agent Plan · Seedream 5.5 + DeepSeek 视觉人像与物理穿搭创作工作台**

AIGC-M Studio 是一套面向**高写实手机直出人像创作**的本地全栈工作台，深度结合 **火山方舟 Agent Plan 专属端点提供的 Doubao Seedream** 图像生成模型与 **DeepSeek 多模态/文本物理先验引擎**，提供从「主题套装 + 配套场景联动」、「自由纸娃娃 + 可视化染色」、拟真环境痕迹控制、AI 看图拆衣/场景解析、全域可视化资产库管理到 PNG 元数据无损归档复现的完整创作闭环。

---

## 核心特性

### 1. 三栏单屏沉浸式工作台（1080p 零滚动）
* **左栏（参数控制与参考垫图）**：
  * `01 写实档位`：原相机生活照 / 生图抓拍 / 精致写真三档直切；
  * `02 拍摄与光学参数`：集成 **4 档拍摄方式**（朋友他拍 / 对镜自拍 / 玻璃对影 / 隔玻璃拍）与 4×2 自适应暗色下拉（画幅 / 分辨率 / 景别 / 构图 / 机位 / 朝向 / 光影 / 手机设备）；
  * `03 人物与神态参数`：东亚体型校准、纯 3D 物理体量、妆容、微表情 2×2 下拉，顶栏内嵌 0px 增高 **`💧 痕迹`** 触发浮层；
  * `04 锁脸与多图融合参考`：支持最多 10 张参考图与「仅锁五官（允许发型随场景自由变化）」开关，1080p 单屏直达无需滚动。
* **中栏（全高画布 + 提示词灵动岛 + 分裂渲染按钮）**：
  * **顶部三段式工具栏**：左侧集成 `📂 导入`、`✨ AI 解构`、`🧠 物理仲裁`；正中采用 **提示词灵动岛**（胶囊展示词数与 Lint 状态，悬停/点击展开检视、手动编辑、固定面板或一键复制）；右侧为 **渲染按钮**，直出 `Seedream 5.5`（当前仅此一个模型，模型下拉自动隐藏）。
  * **底部状态与操作条**：统一展示画幅/分辨率/像素/景别规格、复现回执、渲染耗时与本地归档路径，出图后提供 `🔍 放大`、`⬇️ PNG`、`🗑️ 清空` 快捷操作。
* **右栏（05 组合矩阵与三大视觉灵感库）**：
  * 支持 `🎲 随机灵感` 跨维度 6 步级联抽卡（含主题风格域与 65% 配套场景亲和度，锁定体型/罩杯/妆容不变）；
  * 统一浏览 `👗 服装与配饰`（**套装 / 纸娃娃**双轨）、`💃 姿态动作`、`🏞️ 环境场景` 三大视觉库，支持搜索、星标置顶与分类筛选。

### 2. 真实感四段式提示词引擎 & DeepSeek 物理先验仲裁
* **0ms 本地结构化编译**：按 `Shot & Subject / Attire, Skin & Pose / Scene & Lighting / Hard Boundaries` 四段式实时编译，内建 **5 态重力体量物理**、**多面镜/玻璃反射防穿帮**、服装袖长与皮肤区域联动收敛、场景光影防呆及实时 `lint.ts` 冲突校验。
* **自由纸娃娃 `3×2` 原子穿搭 + 可视化自由调色盘**：
  * 涵盖 `内搭上装`、`外套`、`下装`、`丝袜腿饰`、`鞋履`、`配饰（多选互斥）` 6 大槽位，实时标注各槽位遮挡状态（可见 / 局部 / 遮挡 / 画外），支持微调承托形态、外套穿法（敞开 / 披肩 / 闭合）与腰线塞衣状态；
  * **可视化衣物自由调色盘 (`colorDye.ts`)**：5 个可染色槽位内置 24 色写实穿搭色卡 + 原生自由取色盘，HSL 精准映射英文写实穿搭色词，无痕替换底色同时保护拉链五金、花边、肤色与球鞋鞋底，支持 DeepSeek 仲裁透传、套装预设持久化与归档无损复现。
* **💧 外界物理干扰与拟真痕迹系统 (`traces.ts`)**：
  * 支持 **皮肤与发丝**（运动微汗 / 雨后微湿 / 风吹发丝）与 **衣物与鞋帽**（运动汗渍 / 衣物微尘褶皱 / 鞋履微脏磨损）共 6 项痕迹、`轻微 / 明显` 两档强度、最多同时叠加 3 项；
  * 具备物理自适应能力：非全身/赤足自动静默鞋履磨损、戴帽自动追加帽檐微尘、微汗/雨湿/微风自动放行参考图发型锁并内置防塑料油光锚点，0ms 实时叠加且不破坏 DeepSeek 仲裁缓存。
* **🧠 DeepSeek 物理仲裁**：对多层穿搭执行 Z-Index 遮挡、织物垂坠重力与手持道具几何融合，并配备后端反保守化与防 AI 套话审计门禁。

### 3. 主题套装库大扩充 & 配套场景一键联动
* **主题套装库 (`clothing.json` · 12 组 / 88 套)**：在原有纯欲针织、曲线紧身、华美旗袍、泳装度假、晚宴礼服、都市御姐、运动芭蕾、东方国风基础上，新增 **🌍 全球民族特色**、**🎭 Cosplay 角色高定**（真实织物/皮革/拉丝金属工艺转译）、**🪽 维密与秀场高定**（真羽纹理与鱼骨刺绣）、**✨ 明星红毯与颁奖礼服** 四大主题库。
* **实拍与主题场景库 (`scenes.json` · 11 组 / 65 场景)**：涵盖 **🏠 真实日常与市井生活**、**🪞 日常镜面与玻璃反射空间**，以及 **🌍 异域与传统古建实景**、**✨ 红毯T台与秀场空间**、**🎭 漫展影棚与主题实景**。
* **✨ 一键切配套场景**：全库 40 套强主题套装已绑定 `recommended_scene`；选中套装后绝不强行覆盖当前场景，仅在场景不一致时于右栏 05 矩阵场景行亮起 **`✨ 切配套`** 按钮，点一下即可切换。

### 4. DeepSeek 多模态资产解构器（`✨ AI 解构`）& 全域资产库（`📁 资产库`）
* **AI 解构三模式**：支持 **🖼️ 看图拆衣**（上传/拖拽/`Ctrl + V` 粘贴截图，自动绑定单品缩略图并批量入库穿上）、**✍️ 文字拆衣** 与 **🏞️ 解析场景**（看图/文字双模式剥离人物与套话词，提炼真实环境材质与自然光）。
* **4 域统一资产库**：在一个弹窗内管理 **🧩 纸娃娃衣柜**（含 6 槽位与 **👗 套装预设**）、**👗 主题套装**（支持可视化编辑 `recommended_scene` 配套场景）、**💃 姿态动作**、**🏞️ 环境场景**；支持分类/分组增删改、跨槽位纠错迁移、批量管理及 360px 视觉缩略图引用计数自动清理。

### 5. 元数据无损归档与一键复现（`📂 导入`）
* 每次渲染自动归档至本地 `output/YYYY-MM-DD/` 目录，同时无损写入 **PNG `iTXt` 块（`aigc_m_meta`）** 与 **同名 `.json` 侧车文件**（含完整 `state_snapshot`，覆盖纸娃娃单品、`color_overrides` 自定义染色与 `environmental_traces` 拟真痕迹）并追加 `output/index.jsonl` 台账。
* 点击画布顶栏 **`📂 导入`**，读取历史 `.json` 或 `.png` 原图即可一键还原全部参数与穿搭，并自动兼容旧版 v1 归档。

### 6. AB 反差双拍 & 小红书文案
* **AB 反差双拍**：以已生成的 **A 面**（主图）为基准，**锁脸、锁衣、锁发型**生成一张「真实生活」**B 面**对照图，画布进入左 A 右 B 并排对比视图。
  * 内置 **吃 / 行 / 住** 三大日常维度共 12 个反差预设（`contrast_b.json`：外卖袋蹲店门口 / 地铁换乘抓扶手 / 阳台洗衣机旁 等），也可直接输入自定义一句话；
  * 编译入口与出口均设 **双语安全白名单守卫**，命中即拦截且不调用 DeepSeek；
  * 开跑前 **锁存 A 面快照**，B 面跑完不再读取实时状态，避免错配；A 面重新生成后自动清理残留 B 面与文案。
* **导出**：`⬇️ 双图下载`（A/B 各一张）与 `🖼️ 导出 AB 拼图`（前端 Canvas 横向拼接，中间留 24px 间距）。
* **📕 小红书文案**：A/B 双面就绪后一键生成 **多候选标题 + 正文 + 标签**，标题可切换选择，支持一键复制；生成走确定性后置整形，避免模型自由发挥跑偏。

### 7. 全屏作品库（Gallery）：父原图 + 衍生图谱系与 WebP 缩略图缓存
* **谱系分组浏览**：只读扫描 `output/index.jsonl`，按 **父原图 + 子衍生图（AB 反差 B 面 / 2D 拼豆）** 归组为 `group`，父图永远排首位、子图按生成时间顺序跟随，分组之间按最新时间倒序；5×5 网格铺满全屏，右侧固定检视区展示当前选中图的时间、模型、分辨率、画幅、穿搭/姿态/场景与可展开的完整提示词。
* **筛选与放大**：支持按 **日期目录 / 类型（全部 · 有衍生 · 反差 B 面 · 拼豆）/ 关键词** 组合筛选并分页；点击缩略图进右侧检视区，点检视区预览图即唤起灯箱看无损原图并滚轮缩放。
* **缩略图缓存（`output/.thumbs/`）**：首次请求时用 **Pillow** 生成 **长边 480px · WebP quality 82** 的缩略图并落盘 `output/.thumbs/{日期目录}/{stem}.webp`；已有缩略图 **mtime 不旧于原图即直接复用**、过期才重建；写入走 **唯一临时文件 + `os.replace` 原子落盘**，失败即清理残留。
* **缩略图与原图分流**：网格、小图预览与右侧检视一律走缩略图；**灯箱放大、`⬇️` 下载、归档复现、载入画布严格回源无损原图**，绝不拿缩略图当成品，保证元数据与像素零损失。
* **常驻视图**：前端首次进入才挂载 `GalleryView`，之后切走仅 `v-show` 隐藏，DOM 与已解码缩略图不销毁、不重拉；隐藏期间收到刷新信号只记账（`refresh-key`），下次可见时才真正发起一次请求。

---

## 技术栈与目录结构

* **后端**：Python + FastAPI + Uvicorn + HTTPX / Requests（原子写盘 `.tmp -> os.replace`）+ **Pillow**（作品库 WebP 缩略图，可选依赖，缺失时 `/api/gallery/thumb/...` 自动回退原图）
* **前端**：Vue 3 (Composition API) + TypeScript + Vite（零重型 UI 框架依赖，全组件化原生暗色主题）

```text
AIGC-M/
├── api/
│   ├── index.py                         # FastAPI 主入口（生图网关、归档、全域资产 CRUD、缩略图与套装接口）
│   ├── deepseek_prior.py                # DeepSeek 物理遮挡仲裁、看图/文字拆衣与场景解析引擎
│   └── data/
│       ├── global.json                  # 全局模型、画幅、景别、体型、纯物理体量与构图配置
│       ├── styles/                      # 风格清单 manifest（photography.json）
│       └── assets/photography/
│           ├── wardrobe.json            # 纸娃娃 6 槽单品、自定义分类与套装预设 (outfits)
│           ├── clothing.json            # 主题套装分组词库（12 组 / 88 套，支持 recommended_scene）
│           ├── scenes.json              # 环境场景分组词库（11 组 / 65 场景）
│           ├── pose.json                # 姿态动作分组词库
│           ├── lighting.json            # 光影预设词库
│           ├── contrast_b.json          # B 面反差预设（吃 / 行 / 住 3 维度 × 4 预设）
│           ├── makeup.json              # 妆容风格词库
│           ├── camera.json              # 手机主摄直出预设
│           └── thumbs/                  # 单品与套装本地 360px 视觉缩略图（不入云端审计同步）
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js                   # Vite 构建配置（输出至 ../public）
│   └── src/
│       ├── main.js                      # 前端入口（挂载 App 与全局样式 workbench.css）
│       ├── App.vue                      # 三栏工作台主控编排与全局状态真相源
│       ├── styles/
│       │   └── workbench.css            # 全局主题变量、三栏骨架、共享原子类与关键帧动画
│       ├── config/
│       │   ├── studioOptions.ts         # 静态选项枚举、分辨率像素表与 PRIOR_SENSITIVE_KEYS
│       │   └── promptEffects.ts         # 风格特效预设（提示词侧叠加文本块与建议分辨率）
│       ├── composables/
│       │   └── useDerivativePipeline.ts # 衍生管线（AB 反差 / 2D 拼豆 / 小红书文案）请求编排与源图锁存
│       ├── utils/
│       │   ├── archiveReplay.ts         # PNG iTXt 元数据提取与新旧归档纸娃娃复现
│       │   ├── imageUtils.ts            # 图片压缩、360px 缩略图生成与原图下载
│       │   ├── renderErrors.ts          # 火山方舟错误码分类诊断目录
│       │   └── smartRandomizer.ts       # 主题风格域与 6 步上下文感知智能随机引擎
│       ├── components/
│       │   ├── ActivityRail.vue         # 左侧纵向活动条（创作台 / 资产中心 / 作品库 / AI 解构）
│       │   ├── TopbarGatewayHeader.vue  # 顶栏品牌、全网关额度/用量监控浮层与运行状态
│       │   ├── LeftControlPanel.vue     # 左栏 01-04 参数控制与参考垫图面板
│       │   ├── StudioDropdown.vue       # 通用自适应翻转暗色下拉组件（平铺/分组/可清空）
│       │   ├── EnvironmentalTracesPopover.vue  # 拟真痕迹 0px 增高悬浮配置面板
│       │   ├── FaceVaultPopover.vue     # 04 卡片内的人设库浮层（载入垫图 / 另存人设 / 进库）
│       │   ├── PromptIslandBar.vue      # 画布顶栏工具、提示词灵动岛与模型分裂渲染按钮
│       │   ├── CanvasViewportStage.vue  # 画布 4 态视口（加载扫描/错误诊断/成片/取景器）与底栏
│       │   ├── RightInspirationPanel.vue  # 右栏 05 组合矩阵、主题套装/纸娃娃与配套场景联动
│       │   ├── WardrobeDyePopover.vue   # 24 色写实色卡 + HSL 自由取色悬浮调色盘
│       │   ├── DerivativesPopover.vue   # 衍生浮层（反差母版选择 / 拼豆 / 自定义一句话与小红书文案入口）
│       │   ├── XhsCopyPopover.vue       # 小红书文案（标题切换 / 正文 / 标签 / 一键复制）
│       │   ├── DeconstructModal.vue     # DeepSeek 资产解构器（看图拆衣/文字拆衣/解析场景）
│       │   ├── AssetManagerModal.vue    # 全域可视化资产库弹窗（4 域统一管理）
│       │   ├── LibraryView.vue          # 全屏资产中心视图（复用资产库弹窗的工作区模式）
│       │   ├── GroupedAssetView.vue     # 主题套装 / 姿态 / 场景分组管理与配套场景编辑视图
│       │   ├── FaceVaultView.vue        # 人脸人设库视图（人设与参考图 CRUD）
│       │   ├── ContrastPresetView.vue   # 反差母版库视图（contrast_b 预设 CRUD）
│       │   ├── GalleryView.vue          # 全屏作品库：谱系分组、5×5 网格、筛选与右侧检视区
│       │   └── LightboxModal.vue        # 全屏高清原图滚轮缩放检视灯箱
│       └── prompt/
│           ├── lint.ts                  # 实时物理、景别、拍摄方式与拟真痕迹冲突校验
│           └── builders/
│               ├── registry.ts          # 编译器注册入口
│               ├── types.ts             # 编译上下文与结果契约
│               └── photography/
│                   ├── index.ts         # 摄影提示词四段式总装管线
│                   ├── engine.ts        # 5 态重力体量、多面反射防穿帮、姿态与光学协调引擎
│                   ├── wardrobe.ts      # 纸娃娃 6 槽遮挡树与自然语言编译器
│                   ├── colorDye.ts      # HSL 写实穿搭色词映射与无痕染色替换引擎
│                   └── traces.ts        # 外界物理干扰与拟真痕迹自适应编译引擎
├── output/                              # 本地成片自动归档目录（PNG + 同名 JSON 侧车 + index.jsonl），含 `.thumbs/` WebP 缩略图缓存（派生数据，可随时删除重建）
├── start.bat                            # Windows 一键启动脚本
├── sync_ai_audit.ps1                    # 严格白名单纯净云端审计镜像脚本（含密钥守卫与 rclone sync）
└── .env                                 # 本地密钥配置（严格隔离，严禁提交或同步）
```

---

## 快速开始

### 1. 环境配置

在项目根目录准备 `.env` 文件，填入 Agent Plan 专属 Key 与 DeepSeek 凭证（MiniMax 分支已休眠，凭证可保留以便复测）：

```env
# Agent Plan 专属生图 Key（变量名沿用 ARK_API_KEY，其语义即 Agent Plan 专属 Key）
ARK_API_KEY=your_agent_plan_api_key
# 可选：覆盖默认模型（默认 doubao-seedream-5.5）
# ARK_MODEL=doubao-seedream-5.5

# MiniMax 开放平台（H3-Image 文生图 / 参考图编辑，CN 站 · 分支已休眠）
MINIMAX_API_KEY=your_minimax_api_key
MINIMAX_BASE_URL=https://api.minimax.cn
# 可选：强制关闭服务端提示词增强（默认开启；增强会重写最终 prompt）
# MINIMAX_DISABLE_PROMPT_ENHANCED=1

# DeepSeek（物理遮挡仲裁 / 看图拆衣 / 场景解析）
DEEPSEEK_API_KEY=your_deepseek_api_key
DEEPSEEK_VISION_MODEL=your_vision_model_name
```

> **Agent Plan 生图端点固定为 `https://ark.cn-beijing.volces.com/api/plan/v3/images/generations`**，不读取 `ARK_BASE_URL`，也不会回退普通 `/api/v3` 付费通道；缺少 `ARK_API_KEY` 时直接返回鉴权错误。默认监听 `127.0.0.1:8000`（可用 `AIGC_HOST` / `AIGC_PORT` 覆盖），CORS 仅放行本地单端口 8000 与 Vite 开发端口 5173 的 `localhost` / `127.0.0.1` 来源。

> **环境变量迁移提示**：若此前使用 `VOLCENGINE_ARK_API_KEY` / `ARK_BASE_URL`，当前版本已不再读取这两个变量；请统一改用 `ARK_API_KEY`（Agent Plan 专属 Key），否则将收到鉴权失败。

> **当前仅提供 `Doubao Seedream 5.5` 一个文生图模型**，`api/data/global.json` 的 `models` 中只登记 `doubao-seedream-5.5` 这一项，前端模型下拉因此自动隐藏。MiniMax 后端分支已休眠：`MiniMax-H3-Image` 实测不达标已下架，凭证、错误映射与 edits 通路全部保留，仅需在 `models` 中重新登记即可复测（模型名以 `minimax` 开头即路由到该分支，Agent Plan 流程零改动）。

### 2. 启动工作台

双击或命令行运行根目录启动脚本即可拉起服务：

```powershell
.\start.bat
```

### 3. 日常开发校验与纯净云端同步

每次修改前后端代码或资产词库后，按以下顺序校验、构建并同步：

```powershell
# 1. 校验 Python 语法与核心资产 JSON 完整性
cd D:\AIGC-M
python -m py_compile api\index.py api\deepseek_prior.py
python -c "import json; [json.load(open(p, encoding='utf-8')) for p in ['api/data/global.json','api/data/assets/photography/wardrobe.json','api/data/assets/photography/clothing.json','api/data/assets/photography/pose.json','api/data/assets/photography/scenes.json']]; print('ASSETS_OK')"

# 2. 前端类型校验（先跑，发现类型错误立即停下）
cd D:\AIGC-M\frontend
npm run typecheck

# 3. 构建前端生产包
cd D:\AIGC-M\frontend
npm run build

# 4. 同步严格白名单纯净云端镜像（自动重建 _ai_audit 并经 rclone sync 清理云端孤儿文件）
powershell -ExecutionPolicy Bypass -File D:\AIGC-M\sync_ai_audit.ps1
```

构建完成后重启 `start.bat`，并在浏览器按 `Ctrl + F5` 强制刷新页面即可生效。

---

## 核心 API 接口速览

| 模块 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| **配置与网关** | `GET /api/init` / `GET /api/styles/{style_id}` | 读取全局参数配置、风格清单与各槽位分组词库 |
| | `GET /api/gateway/overview` | 聚合查询 Agent Plan 配置状态与 DeepSeek 连通状态、余额及本会话用量（休眠中的 MiniMax 字段仍返回，前端不展示） |
| **生图与归档** | `POST /api/generate` | 调用 Agent Plan 固定端点生图，无损写入 PNG `iTXt` 元数据并落盘 `output/`；模型名以 `minimax` 开头时改走 MiniMax H3-Image（该分支已休眠，实现保留） |
| | `POST /api/prior/arbitrate` | DeepSeek 纸娃娃多层穿搭物理遮挡与重力仲裁 |
| **纸娃娃单品** | `GET /api/wardrobe/{style_id}` | 读取 6 槽单品、自定义分类与套装预设 |
| | `POST /api/wardrobe/{style_id}/items` / `/items/batch` | 新增单个或批量入库单品 |
| | `PUT / DELETE /api/wardrobe/{style_id}/items/{slot}/{item_id}` | 编辑单品（支持跨槽位迁移）或删除并清理孤立缩略图 |
| | `POST /api/wardrobe/{style_id}/items/bulk` | 批量归类、批量跨槽位移动、批量标星或删除 |
| | `PUT /api/wardrobe/{style_id}/categories` | 纸娃娃自定义分类新增 / 重命名 / 删除 |
| **缩略图与套装** | `POST /api/wardrobe/{style_id}/thumbs` · `GET /api/wardrobe/{style_id}/thumbs/{filename}` | 上传 / 读取 360px 视觉缩略图封面 |
| | `POST /api/wardrobe/{style_id}/outfits` · `PUT / DELETE /api/wardrobe/{style_id}/outfits/{outfit_id}` | 收藏、编辑、删除纸娃娃套装预设（支持持久化 `color_overrides`） |
| **全域分组资产** | `POST / PUT /api/assets/{style_id}/{slot_key}/items` | `clothing` / `pose` / `scene` 新增、编辑与跨组迁移（支持 `recommended_scene`） |
| | `POST /api/assets/{style_id}/{slot_key}/items/bulk` | 分组资产批量移组或批量删除 |
| | `PUT /api/assets/{style_id}/{slot_key}/groups` | 分组目录新增 / 重命名 / 安全删除 |
| **DeepSeek 解构** | `POST /api/prior/deconstruct-item` | 中文一句话解构单品与物理 `meta` |
| | `POST /api/prior/deconstruct-image` | 看图批量拆衣解构 |
| | `POST /api/prior/deconstruct-scene` | 看图或文字解析真实实拍场景（剥离人物与套话） |
| **AB 反差与文案** | `GET /api/contrast-b/presets` | 读取 B 面反差预设（吃 / 行 / 住 维度） |
| | `POST /api/prior/compile-contrast-b` | A 面提示词 + B 面母版/自定义一句话 → 锁脸锁衣锁发型的 B 面提示词（含双语安全白名单守卫） |
| | `POST /api/prior/xhs-copy` | 基于 A/B 双面提示词生成小红书标题 / 正文 / 标签（确定性后置整形） |
| **作品库** | `GET /api/gallery` | 只读分页列出 `output/` 成片，按谱系（父图 + 子衍生图）分组，支持 `date` / `filter_type` / `q` 筛选并返回 `thumb_url` |
| | `GET /api/gallery/meta/{date_folder}/{filename}` | 读取同 stem 的 `.json` 侧车归档元数据（用于右侧检视区） |
| | `GET /api/gallery/media/{date_folder}/{filename}` | 回源无损原图（灯箱 / 下载 / 复现 / 载入画布专用） |
| | `GET /api/gallery/thumb/{date_folder}/{filename}` | 480px WebP 缩略图，缓存于 `output/.thumbs/`（`max-age=604800`），无 Pillow 或生成失败时自动回退原图 |

---

## 更新日志（近期里程碑）

### 2026-12-09 · 生图链路切换至 Agent Plan 专属端点

* **固定端点与模型**：生图统一走 `https://ark.cn-beijing.volces.com/api/plan/v3/images/generations`，默认模型 `doubao-seedream-5.5`；`ARK_API_KEY` 语义明确为 Agent Plan 专属 Key，不读取 `ARK_BASE_URL`，也不回退普通 `/api/v3` 付费通道。
* **响应与归档**：普通生图与图层拆分均优先使用 `response_format=url`，复用现有 URL 拉取、PNG 元数据注入与 `output/` 归档链路。
* **本地暴露收紧**：后端默认仅监听 `127.0.0.1:8000`，CORS 仅放行本地单端口 8000 与 Vite 开发端口 5173 的 `localhost` / `127.0.0.1` 来源；网关状态文案改为套餐额度/抵扣口径，不再声称“已连通”。

### 2026-12-07 · MiniMax H3-Image 双引擎接入（同画幅对比）

* **后端 provider 分支**：`POST /api/generate` 在入口按模型名前缀 `minimax` 分流至独立函数，火山方舟链路零改动；文生图走 `/v1/images/generations`，上传参考图（1–16 张）自动切 `/v1/images/edits` 以 data URI 直传，无需公网托管。
* **同画幅对比**：输出 `size` 复用 Seedream 像素表（实测 MiniMax 接受精确宽高，如 1344×1792），两模型同档位出图可直接并排比对；`response_format=b64_json` 拿回 Base64 后照常注入元数据并归档 `output/`。
* **错误码对齐**：MiniMax 业务码（1004 鉴权 / 1008·2053·2067·2068 额度 / 1026·1027 安全 / 1002·2056 限流 / 2013 参数）映射为前端既有错误枚举，诊断卡片无需改动。
* **会话用量与网关面板**：`SESSION_USAGE` 新增 `minimax` 计数，`/api/gateway/overview` 返回 MiniMax 就绪状态与用量，顶栏全网关浮层新增 MiniMax 条目。
* **前端**：`global.json` 登记 `MiniMax-H3-Image`（Highspeed 版本因单价更高暂不开放），模型徽标、协议标签与加载文案按引擎切换；模型下拉标题泛化。
* **后续结论（同日）**：经实测对比，`Doubao Seedream 5.0 Pro` 与 `MiniMax H3-Image` 效果不达标已下架；MiniMax 后端分支保留休眠以便后续复测，`models` 现仅剩 Agent Plan 模型 `doubao-seedream-5.5`，模型下拉随之隐藏。

### 2026-12-05 · 作品库性能根治（WebP 缩略图缓存 + 侧车重读归零 + 常驻视图）

* **缩略图缓存与接口**：新增 `output/.thumbs/{日期目录}/{stem}.webp` 缓存与 `GET /api/gallery/thumb/{date_folder}/{filename}`（长边 480 · WebP quality 82 · `max-age=604800`），已有缩略图 mtime 不旧于原图即复用，写入用唯一临时文件 + `os.replace` 原子落盘；Pillow 缺失或生成失败一律回退原图，服务不受影响。
* **侧车重读归零**：`_gallery_sidecar_derivative` 对台账行已显式携带非空 `derivative_type`（含 `original`）的情况直接信任，不再为每张图读一次 `.json` 侧车；仅旧台账行（字段缺失）仍回退读侧车补齐谱系。
* **前端常驻与分流**：`GalleryView` 改为首次进入才挂载、之后 `v-show` 常驻；网格 / 小图 / 右侧检视走 `thumb_url`，灯箱 / 下载 / 复现 / 载入画布严格走原图 `media_url`；隐藏期间收到刷新信号只记账，下次可见才请求。

### 2026-11-28 · 三大可玩性系统 + 前端全组件化重构 + 云端纯净同步 + AB 反差双拍 / 小红书文案

* **主题套装库 & 配套场景联动（T-07 / T-08）**：高定栏升级为「主题套装库」，新增 4 大主题分组 28 套高写实套装（总计 12 组 / 88 套）与 3 大配套实景分组 15 个场景（总计 11 组 / 65 场景），打通后端 `recommended_scene` 持久化、资产库编辑与右栏 0px 增高 `✨ 切配套` 一键联动。
* **外界物理干扰与拟真痕迹系统（T-06 / T-06b）**：新增 `traces.ts` 与 `EnvironmentalTracesPopover.vue`，支持 6 项皮肤/发丝/衣物/鞋帽拟真痕迹 × 2 档强度（上限 3 项）、景别/赤足/帽饰自适应、发型锁联动及单一真相源预览与 Lint 校验。
* **云端纯净白名单同步（T-05）**：改造 `sync_ai_audit.ps1` 为严格白名单 + 密钥内容守卫 + 全量重建 + `rclone sync` 孤儿清理模式，云端仅留核心源码、配置与词库。
* **前端三栏全组件化瘦身（T-01 ~ T-04）**：外迁 5 个纯 TS 模块与全局样式 `workbench.css`（清理 30 个死类），拆出 8 个独立高内聚子组件，`App.vue` 体积压缩 75%+，修复旧归档复现空指针、仲裁缓存失效与换装串色等隐性缺陷。
* **可视化衣物自由调色盘**：新增 `colorDye.ts` 与 `WardrobeDyePopover.vue`，支持 24 色写实穿搭色卡 + HSL 自由取色无痕染色，打通仲裁透传、套装持久化与归档复现。
* **AB 反差双拍**：新增 `contrast_b.json`（吃 / 行 / 住 3 维度 × 4 预设）、B 面反差预设浮层（现已并入 `DerivativesPopover.vue`）与 `GET /api/contrast-b/presets`、`POST /api/prior/compile-contrast-b`，实现锁脸锁衣锁发型的真实生活 B 面生成、A 面快照锁存与左 A 右 B 并排对比视图。
* **导出能力**：新增 A/B 双图分别下载与前端 Canvas 横向拼接的 AB 拼图导出。
* **小红书文案**：新增 `XhsCopyPopover.vue` 与 `POST /api/prior/xhs-copy`，基于 A/B 双面提示词生成多候选标题、正文与标签，支持标题切换与一键复制。

### 2026-11-27 · 拍摄方式 4 档、纯 3D 物理体量与全域资产纳管

* 新增朋友他拍 / 对镜自拍 / 玻璃对影 / 隔玻璃拍 4 档光学与反射防穿帮、东亚体型校准与 5 态重力物理。
* 资产库升级为 4 域统一管理，新增 DeepSeek「🏞️ 解析场景」与日常市井/镜面反射场景库。

### 早期基线（Phase 1 – Phase 3）

* 完成三栏单屏 1080p 零滚动工作台、提示词灵动岛、分裂渲染按钮、可视化资产管理库、360px 缩略图封面与 PNG iTXt 无损归档复现闭环。

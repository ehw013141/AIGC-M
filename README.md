# AIGC-M Studio

> **v1.0 preview · 插件化三层资产架构 · BYOK 4 模生图网关 · DeepSeek 视觉人像与物理穿搭创作工作台**

AIGC-M Studio 是一套面向**高写实手机直出人像创作**的本地全栈工作台：以「大厅选包 → 工作台」为入口，资产按 `core` 底座 / `packs` 风格包 / `vault` 全局仓库三层插件化组织，生图接入 **Seedream 5.5（默认）/ MiniMax H3-Image / Nano Banana 3 / GPT-Image 四路 BYOK 网关**，并深度结合 **DeepSeek 多模态/文本物理先验引擎**，提供从「主题套装 + 配套场景联动」、「自由纸娃娃 + 可视化染色」、拟真环境痕迹控制、AI 看图拆衣/场景解析、全域可视化资产库管理到 PNG 元数据无损归档复现的完整创作闭环。

---

## 核心特性

### 1. 三栏单屏沉浸式工作台（1080p 零滚动）
* **入口（大厅选包 → 工作台）**：启动后先进入风格包大厅，按封面、副标题与套装/场景规模浏览已启用风格包，点选即载入对应包的套装、纸娃娃与场景资产进入工作台；在资产中心的 DLC 管理中可随时返回大厅切换风格包。
* **左栏（参数控制与参考垫图）**：
  * `01 写实档位`：原相机生活照 / 生图抓拍 / 精致写真三档直切；
  * `02 拍摄与光学参数`：集成 **4 档拍摄方式**（朋友他拍 / 对镜自拍 / 玻璃对影 / 隔玻璃拍）与 4×2 自适应暗色下拉（画幅 / 分辨率 / 景别 / 构图 / 机位 / 朝向 / 光影 / 手机设备）；
  * `03 人物与神态参数`：东亚体型校准、纯 3D 物理体量、妆容、微表情 2×2 下拉，顶栏内嵌 0px 增高 **`💧 痕迹`** 触发浮层；
  * `04 锁脸与多图融合参考`：支持最多 10 张参考图与「仅锁五官（允许发型随场景自由变化）」开关，1080p 单屏直达无需滚动。
* **中栏（全高画布 + 提示词灵动岛 + 分裂渲染按钮）**：
  * **顶部三段式工具栏**：左侧集成 `📂 导入`、`✨ 创意中心`、`🧠 物理仲裁`；正中采用 **提示词灵动岛**（胶囊展示词数与 Lint 状态，悬停/点击展开检视、手动编辑、固定面板或一键复制）；右侧为 **渲染按钮**，直出当前选定的 BYOK provider（默认 `Seedream 5.5`，可在网关配置中切换 4 模并填入自己的 Key）。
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

### 3. 主题套装库 & 配套场景一键联动（按风格包统计）
* **主题套装库（9 包合计 97 套）**：主题套装随风格包（pack）分发，跨包合计 **97 套主题套装**，涵盖纯欲针织、曲线紧身、华美旗袍、泳装度假、晚宴礼服、都市御姐、运动芭蕾、东方国风、全球民族特色、Cosplay 角色高定与明星红毯礼服等；当前启用 **urban_chic / intimate_boudoir / ethnic_exotic / neo_chinese** 4 包，其余 5 包暂时 `disabled` 但数据完整保留，可随时重新启用。
* **实拍与主题场景库（9 包合计 69 场景）**：场景同样按包组织，跨包合计 **69 个实拍与主题场景**，涵盖真实日常市井、镜面玻璃反射、异域传统古建、红毯 T 台秀场与漫展影棚等。
* **✨ 一键切配套场景**：套装可绑定 `recommended_scene` 配套场景；选中套装后绝不强行覆盖当前场景，仅在场景不一致时于右栏 05 矩阵场景行亮起 **`✨ 切配套`** 按钮，点一下即可切换。

### 4. DeepSeek 多模态资产解构器（`✨ AI 解构`）& 4 作用域资产中心（`📁 资产库`）
* **AI 解构三模式**：支持 **🖼️ 看图拆衣**（上传/拖拽/`Ctrl + V` 粘贴截图，自动绑定单品缩略图并批量入库穿上）、**✍️ 文字拆衣** 与 **🏞️ 解析场景**（看图/文字双模式剥离人物与套话词，提炼真实环境材质与自然光）。
* **4 作用域资产中心**：按作用域分层管理 **🧩 DLC 管理**（风格包启停与切换）、**🌐 全局仓库（Vault）**（跨风格包共享的单品、套装与场景）、**🧱 Core 底座**（内置核心资产）与 **📦 当前风格包资产**（当前启用包内的纸娃娃、主题套装与场景）；支持分组增删改、跨作用域迁移、批量管理与缩略图引用计数自动清理。

### 5. 元数据无损归档与一键复现（`📂 导入`）
* 每次渲染自动归档至本地 `output/YYYY-MM-DD/` 目录，同时无损写入 **PNG `iTXt` 块（`aigc_m_meta`）** 与 **同名 `.json` 侧车文件**（含完整 `state_snapshot`，覆盖纸娃娃单品、`color_overrides` 自定义染色与 `environmental_traces` 拟真痕迹）并追加 `output/index.jsonl` 台账。
* 点击画布顶栏 **`📂 导入`**，读取历史 `.json` 或 `.png` 原图即可一键还原全部参数与穿搭，并自动兼容旧版 v1 归档。

### 6. 统一创意中心：AI 解构 / AB 反差双拍 / 2D 拼豆 / 看图说话
* **统一入口**：画布顶栏 **`✨ 创意中心`** 聚合 AI 解构、AB 反差双拍、2D 拼豆与看图说话四类衍生创作，共用同一套画布状态与源图锁存。
* **AB 反差双拍**：以已生成的 **A 面**（主图）为基准，**锁脸、锁衣、锁发型**生成一张「真实生活」**B 面**对照图，画布进入左 A 右 B 并排对比视图。
  * 内置 **吃 / 行 / 住** 三大日常维度共 12 个反差预设（`contrast_b.json`：外卖袋蹲店门口 / 地铁换乘抓扶手 / 阳台洗衣机旁 等），也可直接输入自定义一句话；
  * 编译入口与出口均设 **双语安全白名单守卫**，命中即拦截且不调用 DeepSeek；
  * 开跑前 **锁存 A 面快照**，B 面跑完不再读取实时状态，避免错配；A 面重新生成后自动清理残留 B 面与衍生结果。
* **2D 拼豆**：将写真主图转译为 2D 拼豆（像素珠）风格衍生图。
* **看图说话**：调用 `POST /api/prior/image-story`，为当前成片生成图注 / 故事化描述。
* **导出**：`⬇️ 双图下载`（A/B 各一张）与 `🖼️ 导出 AB 拼图`（前端 Canvas 横向拼接，中间留 24px 间距）。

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
│   ├── index.py                         # FastAPI 主入口（应用装配、归档、缩略图与通用路由）
│   ├── packs_api.py                     # 风格包（DLC）启停、切换与当前包资产路由
│   ├── gateway_providers.py             # BYOK 4 模生图网关（Seedream / MiniMax / Nano Banana / GPT-Image）
│   ├── security.py                      # 安全盾（Admin Token 校验、输出文件上限与写端点守卫）
│   ├── storage.py                       # 原子写盘与 core/packs/vault 三层资产存储访问
│   ├── deepseek_prior.py                # DeepSeek 物理仲裁、看图/文字拆衣、场景解析与看图说话引擎
│   └── data/
│       ├── global.json                  # 全局模型、画幅、景别、体型、纯物理体量与构图配置
│       ├── core/                        # Core 底座资产（内置通用词库与基础配置）
│       ├── packs/                       # 风格包（9 包，各含 wardrobe / clothing / scenes / pose 等资产）
│       └── vault/                       # 全局仓库（跨风格包共享的单品、套装与场景资产）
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
│       │   └── useDerivativePipeline.ts # 衍生管线（AB 反差 / 2D 拼豆 / 看图说话）请求编排与源图锁存
│       ├── utils/
│       │   ├── archiveReplay.ts         # PNG iTXt 元数据提取与新旧归档纸娃娃复现
│       │   ├── imageUtils.ts            # 图片压缩、360px 缩略图生成与原图下载
│       │   ├── renderErrors.ts          # 生图网关错误码分类诊断目录
│       │   └── smartRandomizer.ts       # 主题风格域与 6 步上下文感知智能随机引擎
│       ├── components/
│       │   ├── LaunchLobby.vue          # 风格包大厅（封面 / 副标题 / 套装场景规模浏览与选包载入）
│       │   ├── ActivityRail.vue         # 左侧纵向活动条（创作台 / 资产中心 / 作品库 / 创意中心）
│       │   ├── TopbarGatewayHeader.vue  # 顶栏品牌、全网关额度/用量监控浮层与运行状态
│       │   ├── LeftControlPanel.vue     # 左栏 01-04 参数控制与参考垫图面板
│       │   ├── StudioDropdown.vue       # 通用自适应翻转暗色下拉组件（平铺/分组/可清空）
│       │   ├── EnvironmentalTracesPopover.vue  # 拟真痕迹 0px 增高悬浮配置面板
│       │   ├── FaceVaultPopover.vue     # 04 卡片内的人设库浮层（载入垫图 / 另存人设 / 进库）
│       │   ├── PromptIslandBar.vue      # 画布顶栏工具、提示词灵动岛与模型分裂渲染按钮
│       │   ├── CanvasViewportStage.vue  # 画布 4 态视口（加载扫描/错误诊断/成片/取景器）与底栏
│       │   ├── RightInspirationPanel.vue  # 右栏 05 组合矩阵、主题套装/纸娃娃与配套场景联动
│       │   ├── WardrobeDyePopover.vue   # 24 色写实色卡 + HSL 自由取色悬浮调色盘
│       │   ├── CreativeCenterModal.vue  # 统一创意中心（AI 解构 / AB 反差双拍 / 2D 拼豆 / 看图说话）
│       │   ├── DeconstructModal.vue     # DeepSeek 资产解构器（看图拆衣/文字拆衣/解析场景）
│       │   ├── DlcManagerView.vue       # DLC 管理（风格包启停与切换）
│       │   ├── VaultRepoView.vue        # 全局仓库（跨风格包共享资产管理）
│       │   ├── AssetManagerModal.vue    # 4 作用域资产中心弹窗（DLC / Vault / Core / 当前包）
│       │   ├── LibraryView.vue          # 全屏资产中心视图（复用资产中心弹窗的工作区模式）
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
├── start.bat                            # Windows 一键启动脚本（start.bat dev 双端口）
├── .env.example                         # 密钥配置模板（四 provider + 安全盾，可安全提交）
└── .env                                 # 本地密钥配置（严格隔离，严禁提交）
```

---

## 快速开始

### 1. 环境配置

在项目根目录准备 `.env` 文件（可从 `.env.example` 复制模板）。生图支持四路 BYOK 网关，DeepSeek 负责物理仲裁与多模态解构：

```env
# 四路 BYOK 生图网关（按需填写，缺省时对应 provider 不可用）
# 1) 火山方舟 · Seedream（默认，原生方舟 /api/v3）
ARK_API_KEY=your_ark_api_key
# 可选：默认 https://ark.cn-beijing.volces.com/api/v3（自动补齐 /images/generations）
ARK_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
# 可选：原生模型 ID 或推理接入点 ep-...，默认 doubao-seedream-5-5-261028
ARK_MODEL=doubao-seedream-5-5-261028
# 2) MiniMax 开放平台 · H3-Image（分支休眠，可保留凭证复测）
MINIMAX_API_KEY=your_minimax_api_key
MINIMAX_BASE_URL=https://api.minimax.cn
# 3) Google · Nano Banana
GEMINI_API_KEY=your_gemini_api_key
# 4) OpenAI · GPT-Image
OPENAI_API_KEY=your_openai_api_key

# DeepSeek（物理遮挡仲裁 / 看图拆衣 / 场景解析 / 看图说话）
DEEPSEEK_API_KEY=your_deepseek_api_key
DEEPSEEK_VISION_MODEL=your_vision_model_name

# 安全盾（可选，生产或局域网暴露时强烈建议配置）
AIGC_M_ADMIN_TOKEN=your_admin_token
AIGC_M_MAX_OUTPUT_FILES=2000
```

> **BYOK 即用即焚**：前端可临时填入自有 Key，经请求头 `X-Image-Api-Key`（生图）与 `X-Deepseek-Api-Key`（DeepSeek）透传，**优先级高于 `.env`**，用后即焚、不落盘、不回显。
>
> **安全盾**：配置 `AIGC_M_ADMIN_TOKEN` 后，资产写端点（packs / faces / contrast-b 等 CRUD）须携带 `X-Admin-Token` 请求头；生图（`POST /api/generate`）与 AI 辅助（`POST /api/prior/*`）为**选项 A 二选一**——正确管理员口令，或自带 `X-Image-Api-Key` / `X-Deepseek-Api-Key`，两者皆无时返回 403 `ADMIN_AUTH_REQUIRED`。`AIGC_M_MAX_OUTPUT_FILES` 是 `output/` 的 **FIFO 滚动清理上限**：**设为正整数后，每次新出图归档超出上限将按修改时间永久删除最旧的成图、同名 .json 侧车与缩略图并重写 index.jsonl；设为 0（默认）表示不删除任何历史作品**。未配置 Token 时仅限本地回环使用。
>
> **`.env.example`** 已提供四 provider 与安全盾变量占位模板，复制为 `.env` 后按需填写即可；`.env` 严格隔离，已被 `.gitignore` 忽略，禁止提交。

> **默认生图端点走原生火山方舟 `https://ark.cn-beijing.volces.com/api/v3/images/generations`**：后端读取 `.env` 的 `ARK_BASE_URL`（去空白/末尾斜杠，未带 `/images/generations` 时自动补齐；留空回落原生默认端点），仅接受后端内置默认或 `.env`，绝不接受客户端传入 URL；缺少 `ARK_API_KEY` 时直接返回鉴权错误。默认监听 `127.0.0.1:8000`（可用 `AIGC_HOST` / `AIGC_PORT` 覆盖），CORS 仅放行本地单端口 8000 与 Vite 开发端口 5173 的 `localhost` / `127.0.0.1` 来源。

> **环境变量迁移提示**：生图关键变量为 `ARK_API_KEY`（原生方舟 API Key）、`ARK_MODEL`（原生模型 ID 如 `doubao-seedream-5-5-261028`，或已创建推理接入点 `ep-...`；留空使用默认原生模型）、`ARK_BASE_URL`（可选，默认 `https://ark.cn-beijing.volces.com/api/v3`）。旧 Agent Plan 专属端点 `/api/plan/v3` 已不再使用；历史模型名 `doubao-seedream-5.5` / `doubao-seedream-5-5` 会自动映射到当前配置的 `ARK_MODEL`。

> **默认生图模型为原生方舟 `doubao-seedream-5-5-261028`（Doubao Seedream 5.5）**，其余三路（MiniMax H3-Image / Nano Banana / GPT-Image）按填写的 Key 与前端选择路由；MiniMax 后端分支仍处休眠，凭据保留即可复测。

### 2. 启动工作台

双击或命令行运行根目录启动脚本即可拉起服务：

```powershell
.\start.bat          # 默认仅本机：127.0.0.1:8000
.\start.bat dev      # 开发模式：同时拉起前后端双端口（8000 后端 + 5173 Vite）
```

> **局域网访问**：需在启动前设置 `AIGC_HOST=0.0.0.0`（CORS 已按需放行本地来源；对外暴露请务必配置 `AIGC_M_ADMIN_TOKEN`）。

### 3. 日常开发校验

每次修改前后端代码或资产词库后，按以下顺序校验：

```powershell
# 1. Python 语法校验
cd D:\AIGC-M
python -m py_compile api\index.py api\packs_api.py api\gateway_providers.py api\security.py api\storage.py api\deepseek_prior.py

# 2. 后端测试
pytest tests/

# 3. 前端类型校验（先跑，发现类型错误立即停下）
cd D:\AIGC-M\frontend
npm run typecheck

# 4. 前端单元测试
npm run test

# 5. 构建前端生产包
npm run build
```

构建完成后重启 `start.bat`，并在浏览器按 `Ctrl + F5` 强制刷新页面即可生效。

---

## 核心 API 接口速览

| 模块 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| **核心配置** | `GET /api/core` | 读取 Core 底座与全局参数配置（模型、画幅、景别、体型、构图等） |
| **风格包（DLC）** | `GET /api/packs` · `GET /api/packs/{pack_id}` | 风格包清单（含启用状态与套装/场景规模）与单包资产 |
| | `PATCH /api/packs/{pack_id}/manifest` | 更新风格包元信息与启停状态（body `enabled: bool`，启用后于大厅可见并载入工作台） |
| **全局仓库** | `GET /api/vault` · `POST / PUT / DELETE /api/vault/items` | 跨风格包共享单品、套装与场景的读取与 CRUD |
| **BYOK 网关** | `GET /api/gateway/models` | 列出四路 BYOK provider 与可用模型 |
| | `GET /api/gateway/balance` · `/overview` | 查询各 provider 余额、配置状态与本会话用量概览 |
| | `POST /api/gateway/test` | 探测指定 provider 连通性（真实调用前建议先自检） |
| **安全盾** | `POST /api/admin/verify` | 校验 `X-Admin-Token` 有效性（写端点前置校验） |
| **生图与归档** | `POST /api/generate` | 调用当前选定 BYOK provider 生图，无损写入 PNG `iTXt` 元数据并落盘 `output/` |
| **物理先验** | `POST /api/prior/arbitrate` | DeepSeek 纸娃娃多层穿搭物理遮挡与重力仲裁 |
| | `POST /api/prior/compile-contrast-b` | A 面提示词 + B 面母版/自定义一句话 → 锁脸锁衣锁发型的 B 面提示词（含双语安全白名单守卫） |
| | `POST /api/prior/deconstruct-item` · `/deconstruct-image` · `/deconstruct-scene` | 中文一句话拆衣 / 看图批量拆衣 / 看图或文字场景解析（剥离人物与套话） |
| **看图说话** | `POST /api/prior/image-story` | 基于当前成片生成图注 / 故事化描述 |
| **反差预设** | `GET /api/contrast-b/presets` | 读取 B 面反差预设（吃 / 行 / 住 维度） |
| **人设库** | `GET /api/faces` · `POST / PUT / DELETE /api/faces/{id}` | 人脸人设与参考图 CRUD |
| **作品库** | `GET /api/gallery` | 只读分页列出 `output/` 成片，按谱系（父图 + 子衍生图）分组，支持 `date` / `filter_type` / `q` 筛选并返回 `thumb_url` |
| | `GET /api/gallery/meta/{date_folder}/{filename}` | 读取同 stem 的 `.json` 侧车归档元数据（用于右侧检视区） |
| | `GET /api/gallery/media/{date_folder}/{filename}` | 回源无损原图（灯箱 / 下载 / 复现 / 载入画布专用） |
| | `GET /api/gallery/thumb/{date_folder}/{filename}` | 480px WebP 缩略图，缓存于 `output/.thumbs/`（`max-age=604800`），无 Pillow 或生成失败时自动回退原图 |

---

## 更新日志（近期里程碑）

### 2026-12-15 · 默认生图切回原生火山方舟 `/api/v3`

* **端点与模型**：默认生图 provider `seedream_5_5` 从 Agent Plan 专属端点 `/api/plan/v3` 切回原生火山方舟 `https://ark.cn-beijing.volces.com/api/v3/images/generations`；请求 `model` 改为原生模型 ID `doubao-seedream-5-5-261028`（`.env` 的 `ARK_MODEL` 优先，可填原生模型 ID 或推理接入点 `ep-...`）。
* **`.env` 变量生效**：后端读取 `ARK_BASE_URL`（自动去空白/末尾斜杠，已带 `/images/generations` 不重复拼接，留空回落原生默认端点）、`ARK_API_KEY`、`ARK_MODEL`；端点仅来自后端默认或 `.env`，不接受客户端 URL。
* **兼容性**：旧 Agent Plan 模型名 `doubao-seedream-5.5` / `doubao-seedream-5-5` 自动映射到当前 `ARK_MODEL`（或默认原生模型 ID），历史缓存与旧归档复现不受影响；旧 `dola-*` / `seedream-5-0-260128` 别名保留。
* **协议与文案**：响应 `protocol`、网关接口 `provider` 与 `global.json` 统一切为 `volcengine_ark`；前端网关面板、错误诊断卡片与 README 文案同步改为原生火山方舟口径（按量计费，余额/账单在火山引擎控制台查看）。
* **生图参数**：请求参数拼装、图层拆分、归档与 4 路 provider 结构零改动；seedream_5_5 连通性探针仍返回 `None`（原生方舟图片 API 无官方零计费鉴权探针）。

### 2026-12-12 · v1.0 preview

* **插件化三层架构**：资产重构为 `core` 底座 / `packs` 风格包 / `vault` 全局仓库三层，新增风格包大厅与 DLC 启停管理；9 包含 97 套装 / 69 场景，默认启用 urban_chic / intimate_boudoir / ethnic_exotic / neo_chinese 四包，其余 5 包 disabled 但数据完整。
* **背面视野过滤器**：新增背面视野过滤器，规避背面视角下的穿帮与遮挡失真。
* **BYOK 4 模网关与安全盾**：生图接入 Seedream 5.5（默认）/ MiniMax H3-Image / Nano Banana / GPT-Image 四路 BYOK，Key 经 `X-Image-Api-Key` / `X-Deepseek-Api-Key` 即用即焚；新增 `security.py` 安全盾（`AIGC_M_ADMIN_TOKEN` 口令锁 + 自有 Key 旁路，`AIGC_M_MAX_OUTPUT_FILES` FIFO 滚动清理与写端点守卫）。
* **统一创意中心**：聚合 AI 解构 / AB 反差双拍 / 2D 拼豆 / 看图说话，新增 `POST /api/prior/image-story`，下线小红书文案浮层。
* **右栏双列 48px 卡片对齐**：右栏视觉库卡片改为双列 48px 对齐栅格，浏览更紧凑一致。
* **旧路由与旧数据清零**：移除 `/api/styles*`、`/api/wardrobe*`、`/api/assets*`、`/api/prior/xhs-copy` 等旧路由与旧资产数据，统一由 `/api/core`、`/api/packs*`、`/api/vault*` 承载。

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

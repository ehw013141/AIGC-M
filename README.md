# Genesis Prompt Generator (AIGC-M Studio)







**Genesis Prompt Generator (AIGC-M Studio)** 是一个高度模块化、配置驱动的 **AIGC 结构化提示词构建与多协议图像生成工作台**。

它并非简单的“提示词拼接器”，而是一套具备**构图裁切锁（Framing Crop Lock）、场景内源光校验（Diegetic Lighting）、人体与织物物理引擎（Unified Physics Engine）、防磨皮微纹理控制（Anti-Airbrush LOD）以及自动冲突消解（Prompt Lint）**的双端编译系统，面向**高保真商业人像摄影、日系二次元插画与宏大奇幻概念设计**提供工程级的可控生成体验。

当前版本 **v0.2.2** 标志着系统完成三大核心跃迁：
> 📌 **三栏悬浮式工作室重构（3-Column Floating Workbench）+ [4SToken AI Gateway](https://www.google.com/search?q=https%3A%2F%2Fwww.4stoken.cn%2Fdocs) 四大协议全量打通 + 真实摄影服装资产库扩充至 8 大类 60 款（新增华美旗袍与泳装度假高定）**

## 🖥️ 工作台界面预览



> **三栏协同布局**：**左栏**掌管创作风格、生成模型、画幅景别、人体几何与光学氛围参数；**中栏上部**为主视觉渲染画布（支持取景框预览、四阶段扫描过渡动画、8 类错误诊断卡片与全屏滚轮缩放灯箱），**中栏下部**为实时组合提示词与后端编译蓝图控制台；**右栏**为上下 50% : 50% 分栏的「服装 · 姿态 · 场景」三维视觉排列组合灵感库。

## ✨ 核心能力概览

### 🧠 1. 结构化 PromptBuilder 引擎（前后端双层编译）
- **多段式工程蓝图架构**：自动组织 `Role` / `Task` / `Render Priority` / `Framing & Crop Lock` / `Equipment` / `Subject Description` / `Attire & Styling` / `Environment & Cinematography` / `Realism Enhancers (Physics & Material)` / `Constraints & Negative`。
- **渲染优先级锁定（Render Priority）**：人脸参考身份与人体三维几何比例优先，画幅裁切锁次之，真实皮肤微纹理与自然光学紧随其后。
- **实时联动与自动回退防呆**：前端切换任意构图、服装、姿态或光学参数时，实时重算结构化草稿并自动解除过期的后端编译锁定，确保生图请求永远同步最新组合。

### 📸 2. 真实摄影专用引擎（Photography Builder v1.1.7）
- **双重画幅完整性锁（Frame Integrity Lock）**：
  - **七分身硬性裁切锁（Mid-Thigh / American Shot Crop Lock）**：针对 `3:4` / `2:3` 竖幅搭配长裙、旗袍或和服时模型易退远画全身的痛点，强制画幅底边在大腿中部（膝盖以上）水平截断，自动剥离服装描述中的鞋袜脚链词汇并注入 `knees/feet/shoes out of frame` 双向负向约束。
  - **全身构图锁（Full-Body Lock）**：全身与广角景别下强制从头到脚完整入画，并根据场景（榻榻米和室、卧室泳池、运动场、晚宴礼服、海滩泳装）智能匹配专属鞋履或赤足细节。
- **反 AI 磨皮微纹理引擎（Anti-Airbrush Skin Realism）**：在特写、半身与七分身景别下强制保留真实表皮毛孔、面颊细微绒毛（Vellus Fuzz）、次表面散射（SSS）与 T 区自然高光，杜绝塑料感与网红滤镜磨皮。
- **人体几何与织物受力物理引擎（Unified Physics Engine）**：
  - **胸腰三维张力映射**：覆盖 `A Cup` 至 `G Cup` 的真实软组织重力分布、下胸接触遮蔽阴影（Underbust Occlusion）与胸腰纵深比约束。
  - **六大材质光学与物理响应**：内置**东方旗袍与新中式盘扣张力**、**高弹莱卡泳装与肌肤水珠折射（Hydro-Surface Physics）**、**罗纹针织拉伸**、**真丝缎面高光滚落**、**蕾丝薄纱透肉梯度**以及**珠宝项链锁骨贴合反射**。
  - **姿态生物力学耦合（Pose Biomechanics）**：根据前倾撑台、卧姿侧躺、S 型扭腰反差、抬臂展肩等动作动态计算软组织重心偏移与布料褶皱走向。
- **场景内源光合法性校验（Diegetic Lighting & Lint）**：自动拦截“影棚柔光箱 / 虚假硬轮廓光”等非物理光源，并在“夜景暗室 + 正午阳光”冲突时自动修正为场景合理的霓虹反射、壁炉火光或暖调室内氛围光。

### 🎨 3. 悬浮式三栏工作室 UI（v0.2.2 全新架构）
- **左栏（基础构图、人体几何与光学参数）**：
  - **01 创作模式与生成模型**：一键切换「摄影写实 / 二次元动漫 / 奇幻概念」，支持 10 款 4SToken 主力模型及协议速率标签展示。
  - **02 画幅构图与人体几何**：7 种画幅比例胶囊、镜头景别、体型轮廓、6 档胸围张力标尺、机位高度与人物朝向控制。
  - **03 光学氛围与质感参数**：采用自定义暗色无滚动条悬浮下拉菜单（`.studio-dropdown`），支持妆容风格、光影氛围、摄影器材、胶片色调（或动漫名家画风与笔触）平滑选配。
  - **04 锁脸与多图融合参考**：支持最多 10 张参考人脸或风格垫图上传预览。
- **中栏（上大画布渲染舞台 + 下紧凑实时提示词控制台）**：
  - **上部主视觉画布（约占 68% 高度）**：空闲态提供动态比例光学取景框与三元组速览；生图时呈现四阶段激光扫描与旋转光圈动画（含 0.1s 计时与随时中止）；完成后支持悬浮操作坞、**全屏灯箱无极滚轮缩放（50%–350%）**与智能命名 PNG 原图下载。
  - **全方位错误诊断面板**：内置账户余额不足（402）、深度推理超时（504）、安全审核拦截（403）、密钥无效（401）、并发限流（429）、通道维护（404）、垫图超限（413）与网络中断 8 类可视化诊断卡片，支持一键切换极速模型或 NSFW 渠道重试。
  - **下部实时提示词面板（约占 32% 高度）**：支持「实时组合提示词」与「后端编译蓝图」双标签切换、词数字符统计、构图/光照冲突实时胶囊预警与一键复制。
- **右栏（三大视觉排列组合灵感库）**：
  - **05 当前排列组合矩阵**：实时速览「服装 + 姿态 + 场景」激活组合，支持**🎲 随机灵感抽取**与一键重置。
  - **上下 50% : 50% 对半分栏视觉库**：上半区集成「服装与配饰 / 姿态动作 / 环境场景」3-Tab 切换、实时关键词搜索与全展开二级分类胶囊矩阵；下半区展示双列高密度细节卡片网格，全程无灰白滚动条干扰。

## 🔌 4SToken AI Gateway 多协议路由矩阵

后端 `api/index.py` 基于 [4SToken 官方接口规范](https://www.google.com/search?q=https%3A%2F%2Fwww.4stoken.cn%2Fdocs) 实现了 `detect_protocol()` 自动协议分流与跨端点降级重试，彻底移除旧版已废弃的 `Z-image` 逻辑：

| 协议标准 | 4SToken 官方端点路径 | 适用模型系列 | 垫图 / 锁脸传参格式 | 核心特性与容错机制 |
| :--- | :--- | :--- | :--- | :--- |
| **Volcengine Standard**<br>（火山方舟标准） | `POST /api/v3/images/generations`<br>*(自动回退 `/v1/images/generations`)* | `dola-seedream-5-0-pro-260628`<br>`dola-seedream-5-0-flash-260915`<br>`seedream-5-0-260128`<br>`seedream-4-5-251128` | JSON `"image": ["data:image/..."]`（支持最多 10 张多图参考） | 自动映射 2K 精确像素（如 `3:4` → `1728x2304`），默认关闭水印，400 时自动回退 `"2K"` 档位词 |
| **Vendor-Native Standard**<br>（Google 原生标准） | `POST /v1beta/models/{model}:generateContent` | `gemini-3-pro-image-preview`<br>`gemini-3-pro-image`<br>`gemini-nano-banana-2.1`<br>`gemini-3.1-flash-lite-image` | `contents[].parts[].inline_data`（自动嗅探 PNG/JPEG/WebP） | 声明 `["TEXT", "IMAGE"]` 多模态输出，上游渠道不支持 `2K` 参数时自动无损降级重试 |
| **OpenAI-Compatible Standard**<br>（OpenAI 兼容标准） | `POST /v1/images/generations`<br>`GET /v1/models` | `gpt-image-2.5`<br>`gpt-image-2`<br>`gpt-image-1` | JSON `"image": [...]` 数组透传 | 自动映射竖屏 `1024x1536`、横屏 `1536x1024` 与方图 `1024x1024` |
| **Gateway Extension & NewAPI**<br>（网关扩展与账户标准） | `GET /v1/images/tasks/{taskId}`<br>`GET /api/user/self` | 所有异步任务通道与顶栏网关状态检测 | 自动轮询无需手动传参 | 识别 `taskId` 自动轮询出图；临时签名 URL（24h 过期）自动由后端下载并转为永久 Base64 Data URI |

## 🏗️ 技术架构与目录结构

```text
AIGC-M/
├── docs/
│   └── preview.jpg                       # 工作台主界面高清预览图 (供 README 展示)
├── api/                                  # FastAPI 后端服务与配置真相源
│   ├── index.py                          # 4SToken 四大协议网关路由、蓝图编译净化、异步轮询与静态托管
│   └── data/
│       ├── global.json                   # 全局模型列表 (10款)、画幅比例、景别、体型与胸围标尺配置
│       ├── styles/                       # 三大风格 Manifest 定义 (photography / anime / fantasy)
│       └── assets/
│           ├── photography/              # 真实摄影资产库 (服装8类60款 / 姿态30款 / 场景32款 / 妆容15款 / 光影15款 / 相机11款 / 胶片9款)
│           └── anime/                    # 二次元资产库 (画风 / 笔触 / 服装 / 姿态 / 头饰 / 武器 / 场景 / VFX)
├── frontend/                             # Vue 3 + TypeScript + Vite 前端工程
│   ├── src/
│   │   ├── App.vue                       # 悬浮式三栏工作室主界面 (左栏控制 | 中栏画布+提示词 | 右栏视觉库)
│   │   ├── main.js                       # 轻量化应用入口 (零冗余 UI 库体积，构建包缩减 69%)
│   │   └── prompt/
│   │       ├── registry.ts               # 风格 Builder 注册中心 (支持 photography / anime / fantasy 别名映射)
│   │       └── builders/
│   │           ├── photography/          # 摄影写实 Builder (engine.ts 物理与光学引擎 + index.ts 结构拼装)
│   │           ├── anime/                # 二次元动漫 Builder (画师基调、笔触与夸张动态适配)
│   │           └── template_style/       # 通用模板 Builder (服务奇幻概念风格与自定义扩展风格)
│   └── vite.config.js                    # Vite 构建配置 (默认编译输出至 ../public 供后端单端口托管)
├── public/                               # 前端生产环境构建产物目录 (npm run build 自动生成)
├── requirements.txt                      # Python 后端依赖清单 (fastapi, uvicorn, httpx, requests, python-dotenv, pydantic)
└── vercel.json                           # Vercel 全栈路由重写配置
```

## 📦 真实摄影视觉资产矩阵（v0.2.2 统计）

| 资产模块 | 配置文件路径 | 分类 / 数量 | 核心覆盖内容 |
| :--- | :--- | :--- | :--- |
| **👗 服装与配饰** | `api/data/assets/photography/clothing.json` | **8 大类 · 60 款** | 纯欲私享针织 (5)、极致曲线紧身 (7)、**🪭 华美旗袍与新中式高定 (16)**、**👙 泳装与海滩度假 (14)**、都会权力剪裁 (4)、红毯高定礼服 (6)、运动芭蕾风尚 (4)、松弛感日常与和服 (4) |
| **💃 姿态与动作** | `api/data/assets/photography/pose.json` | **5 大类 · 30 款** | 胸部曲线与前倾张力 (8)、腰臀比与 S 曲线站姿 (7)、私享卧姿与慵懒沙发 (6)、局部特写与玉足美腿 (5)、日常松弛与对镜自拍 (4) |
| **🏞️ 环境与场景** | `api/data/assets/photography/scene.json` | **5 大类 · 32 款** | 私密闺房与奢华套房 (8)、高定商业与都市摩登 (6)、东方美学与静谧庭院 (6)、水光浴场与度假秘境 (6)、自然光影与生活空间 (6) |
| **💄 妆容与肤质** | `api/data/assets/photography/makeup.json` | **5 大类 · 15 款** | 伪素颜水光肌、微醺宿醉纯欲妆、清冷疏离厌世颜、港风复古红唇、日杂蜜桃元气妆、出水芙蓉湿发素颜等 |
| **☀️ 光影氛围** | `api/data/assets/photography/lighting.json` | **5 大类 · 15 款** | 黄金时刻侧逆光、漫射窗光、伦勃朗立体光、王家卫霓虹冷暖撞色、烛光壁炉暖调、水波焦散折射光等 |
| **📷 相机与胶片** | `camera.json` / `film_type.json` | **11 款相机 · 9 款胶片** | 哈苏 X2D 100C、徕卡 M11 Noctilux、索尼 A7R V 85mm GM；柯达 Portra 400/800、富士 Pro 400H/Velvia 50、CineStill 800T |

## 🚀 快速开始（本地开发与运行）

### 1. 环境要求
- **Python**：3.10+
- **Node.js**：18+（推荐 LTS）
- **API 令牌**：在 [4SToken 控制台](https://www.google.com/search?q=https%3A%2F%2Fwww.4stoken.cn%2Fdocs) 创建的 API Key（`sk-...`）

### 2. 克隆仓库并安装依赖
```bash
git clone https://github.com/shingo0083/AIGC-M.git
cd AIGC-M

# 安装 Python 后端依赖（含异步连接池 httpx）
pip install -r requirements.txt

# 安装前端依赖
cd frontend
npm install
cd ..
```

### 3. 配置 `.env` 环境变量
在项目根目录 `AIGC-M/.env` 创建配置文件（切勿将 `.env` 提交至 Git 仓库）：

```ini
# 4SToken AI Gateway 根地址（默认 https://api.4stoken.cn）
FOURSTOKEN_API_URL=https://api.4stoken.cn

# 你的 4SToken Client API Key
FOURSTOKEN_API_KEY=sk-your_4stoken_api_key_here
```
> 兼容说明：后端同时向后兼容旧版变量名 `GEMINI_API_URL` 与 `GEMINI_API_KEY`。

### 4. 启动方式 A：前后端分离热更新开发模式（推荐日常调试）
**终端 1 — 启动 FastAPI 后端（端口 `8000`）**：
```bash
python api/index.py
```
**终端 2 — 启动 Vite 前端开发服（端口 `5173`）**：
```bash
cd frontend
npm run dev
```
浏览器打开 `http://localhost:5173` 即可使用。

### 5. 启动方式 B：单端口生产打包模式
前端构建产物会自动输出至根目录 `public/` 并由 FastAPI 直接托管：
```bash
cd frontend
npm run build
cd ..
python api/index.py
```
浏览器直接访问 `http://127.0.0.1:8000` 即可体验完整单端口应用。

## 🌐 部署指南（Vercel）

- **Framework Preset**：`Vite`（或结合 `vercel.json` 使用 Python Serverless Functions + 静态产物）
- **Build Command**：
  ```bash
  cd frontend && npm install && npm run build
  ```
- **Output Directory**：`public`
- **Environment Variables**：
  - `FOURSTOKEN_API_URL` = `https://api.4stoken.cn`
  - `FOURSTOKEN_API_KEY` = `sk-...`

## 🏷️ 版本演进历史

- **`v0.2.2`（当前稳定版）**：
  - 重构为「左 · 中（上画布 + 下提示词） · 右（上下 50%:50% 视觉组合库）」三栏悬浮式工作台，整体调亮为星雾珍珠岩灰蓝工作室色板。
  - 左栏 `03 光学氛围与质感参数` 升级为自定义暗色无滚动条悬浮下拉菜单，彻底消除 Windows 原生下拉框灰白滚动条。
  - 画布集成四阶段光学扫描过渡动画、8 类可视化错误诊断卡片、全屏滚轮无极缩放灯箱与语义化文件命名下载。
  - 移除全部废弃 `Z-image` 代码与未使用的全量 `ElementPlus` 依赖，前端构建体积缩减 69%。
- **`v0.2.1`**：
  - 全面对接 [4SToken AI Gateway](https://www.google.com/search?q=https%3A%2F%2Fwww.4stoken.cn%2Fdocs) 四大协议，支持 Seedream 5.0 Pro/Flash、Gemini 3 Pro Image、GPT-Image 2.5 等 10 款主力模型、异步任务轮询与远程 URL 自动转永久 Base64。
  - 新增「👙 泳装与海滩度假」14 款高定资产与水光/莱卡拉伸物理引擎。
- **`v0.1.5` – `v0.2.0`**：
  - 扩充「🪭 华美旗袍与新中式高定」16 款资产，实装七分身硬性裁切锁（Mid-Thigh Crop Lock）与反 AI 磨皮微纹理规则。
- **`v0.1.1`**：
  - Photography PromptBuilder 初始稳定版（Full-Body Lock + Diegetic Lighting + 初始物理引擎）。

## 📜 License

MIT License

> **Genesis Prompt Generator (AIGC-M Studio)**
> 从“拼凑提示词标签”进化为“控制三维构图几何、材质物理与多协议光学渲染”。

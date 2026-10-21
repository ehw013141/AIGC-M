<script setup lang="ts">
import { ref, onMounted, onUnmounted, reactive, computed, watch } from "vue"
import type { BuildContext } from "./prompt/builders/types"
import { getBuilder } from "./prompt/builders/registry"

// 内置轻量级 Prompt Lint 校验
type LintIssue = {
  id: string
  level: "error" | "warn" | "info"
  message: string
  suggestion?: string
}

function runPromptLint(
  prompt: string,
  ctx: {
    styleId: string
    aspectRatio?: string
    shotType?: string
    pose?: string
    clothing?: string
    scene?: string
    lighting?: string
    hasImages?: boolean
  }
): LintIssue[] {
  const issues: LintIssue[] = []
  const p = (prompt || "").toLowerCase()
  const shot = (ctx.shotType || "").toLowerCase()
  const scene = (ctx.scene || "").toLowerCase()
  const light = (ctx.lighting || "").toLowerCase()

  const isMidThigh =
    shot.includes("mid-thigh") ||
    shot.includes("american") ||
    shot.includes("cowboy") ||
    shot.includes("七分")

  if (isMidThigh && p.includes("full-body lock")) {
    issues.push({
      id: "midthigh-fullbody-conflict",
      level: "error",
      message: "检测到七分身构图与 FULL-BODY LOCK 冲突，可能导致画面出现双脚。",
      suggestion: "点击「同步后端蓝图」自动净化并注入 MID-THIGH CROP LOCK。",
    })
  }

  const isNightScene =
    scene.includes("night") ||
    scene.includes("midnight") ||
    scene.includes("speakeasy") ||
    scene.includes("jazz bar")
  const isDayLight =
    light.includes("sunlight") ||
    light.includes("daylight") ||
    light.includes("overcast") ||
    light.includes("noon")

  if (isNightScene && isDayLight) {
    issues.push({
      id: "night-daylight-conflict",
      level: "info",
      message: "当前为夜景/暗调室内场景，引擎已自动将白天光源修正为实景环境光。",
    })
  }

  return issues
}

// 兼容开发模式 (Vite 5173 -> 8000) 与生产单端口托管模式
const API_BASE =
  (import.meta as any).env?.VITE_API_BASE ||
  ((import.meta as any).env?.DEV ? "http://127.0.0.1:8000" : "")

// --- 基础数据状态 ---
const globalConfig = ref<any>(null)
const styleList = ref<any[]>([])
const currentStyleId = ref<string>("")
const currentManifest = ref<any>(null)
const currentSlots = ref<Record<string, any>>({})

// 右栏：三大视觉排列组合库切换 ('clothing' | 'pose' | 'scene')
const VisualSlotKeys = ["clothing", "pose", "scene"] as const
type VisualSlotKey = (typeof VisualSlotKeys)[number]
const activeVisualSlot = ref<VisualSlotKey>("clothing")

// 每个视觉库当前选中的二级分类（默认 'ALL'）及搜索关键词
const activeCategoryMap = reactive<Record<VisualSlotKey, string>>({
  clothing: "ALL",
  pose: "ALL",
  scene: "ALL",
})
const visualSearchQuery = ref<string>("")

const visualTabsMeta: Array<{
  key: VisualSlotKey
  icon: string
  label: string
}> = [
    { key: "clothing", icon: "👗", label: "服装与配饰" },
    { key: "pose", icon: "💃", label: "姿态动作" },
    { key: "scene", icon: "🏞️", label: "环境场景" },
  ]

// 表单状态
const formState = reactive<Record<string, any>>({
  model: "dola-seedream-5-0-pro-260628",
  aspect_ratio: "3:4",
  shot_type: "",
  body_type: "",
  cup_size: "",
  character_identity: "An East Asian female model",
  face_prompt:
    "Balanced facial proportions, natural skin tone, realistic human features",
  camera_height: "Eye-Level",
  camera_direction: "Three-Quarter",
  lens_policy: "suggest",
})

// 垫图状态 (Base64数组)
const refImages = ref<string[]>([])
const fileInput = ref<HTMLInputElement | null>(null)

// 画布与生图状态
const loading = ref(false)
const compiling = ref(false)
const generatedImage = ref<string | null>(null)
const isUsingCompiled = ref(false)
const lastRenderDuration = ref<string>("")
const lastRenderedModel = ref<string>("")

// 提示词显示模式
type PromptStage = "draft" | "compiled"
const activeStage = ref<PromptStage>("draft")
const compiledBlueprint = ref("")
const copySuccess = ref(false)

// 计时器与中止控制器
const elapsedSeconds = ref<number>(0)
let timerInterval: ReturnType<typeof setInterval> | null = null
let activeAbortController: AbortController | null = null

// 全屏灯箱预览状态 (Lightbox)
const lightboxOpen = ref(false)
const lightboxZoom = ref(1)

// 账户余额在线查询状态
const balanceInfo = ref<string>("")
const checkingBalance = ref(false)

// ==================== 全方位错误诊断系统 ====================
type ErrorCodeType =
  | "INSUFFICIENT_BALANCE"
  | "TIMEOUT"
  | "SAFETY_BLOCKED"
  | "AUTH_INVALID"
  | "RATE_LIMITED"
  | "MODEL_UNAVAILABLE"
  | "IMAGE_INVALID"
  | "UPSTREAM_BUSY"
  | "NETWORK_ERROR"
  | "INVALID_PARAM"
  | "UNKNOWN_ERROR"

interface RenderErrorState {
  code: ErrorCodeType
  icon: string
  badge: string
  title: string
  message: string
  tips: string[]
  detail?: string
  httpStatus?: number
}

const renderError = ref<RenderErrorState | null>(null)
const showErrorDetail = ref(false)
const demoStateSelect = ref<string>("")

const ERROR_CATALOG: Record<
  ErrorCodeType,
  { icon: string; badge: string; title: string; defaultMsg: string; tips: string[] }
> = {
  INSUFFICIENT_BALANCE: {
    icon: "💰",
    badge: "402 · QUOTA & BALANCE",
    title: "账户余额不足或令牌额度耗尽",
    defaultMsg:
      "当前 4SToken 账户可用余额不足，或该 Client Key 绑定的消费限额已用尽，上游网关拒绝了本次计费生图请求。",
    tips: [
      "前往 4SToken 控制台 (www.4stoken.cn) 检查钱包余额并充值。",
      "若使用子令牌，请检查令牌管理中的「额度上限」是否已耗尽。",
      "日常测试构图时可切换至 Dola Seedream 5.0 Flash ($0.018/张)，成本仅为 Pro 版的 1/7。",
    ],
  },
  TIMEOUT: {
    icon: "⏳",
    badge: "504 · RENDER TIMEOUT",
    title: "深度视觉推理渲染超时",
    defaultMsg:
      "上游生图节点在规定时间内未完成返回。Dola Seedream 5.0 Pro 属于深度推理模型，单张高分辨率渲染通常需要 110～130 秒。",
    tips: [
      "若需快速验证泳装/旗袍构图，建议切换至「Dola Seedream 5.0 Flash (15s)」或「Seedream 5.0 Lite (30s)」。",
      "减少单次上传的高清锁脸参考图数量（建议控制在 1～3 张以内）。",
      "点击下方「立即重试」重新提交请求，或切换至 Flash 极速模型。",
    ],
  },
  SAFETY_BLOCKED: {
    icon: "🛡️",
    badge: "403 · CONTENT SAFETY FILTER",
    title: "内容触发安全审核或敏感词拦截",
    defaultMsg:
      "当前所选模型的输入预检（Pre-filter）或输出图像审查拦截了本次生成请求（被拦截请求不计费）。",
    tips: [
      "测试 Level 2 / Level 3 泳装、比基尼或高张力写真时，请优先使用「Dola Seedream 5.0 Pro (4SToken官方NSFW)」渠道。",
      "避免在手动编辑中加入直白露骨词汇，优先保留系统内置的布料力学（fabric tension / silhouette）描述。",
      "若上传了参考垫图，请确认参考图本身未包含过度裸露元素。",
    ],
  },
  AUTH_INVALID: {
    icon: "🔑",
    badge: "401 · UNAUTHORIZED KEY",
    title: "API 密钥无效、未配置或权限受限",
    defaultMsg:
      "4SToken 网关未能通过 Bearer Token 鉴权，可能是项目根目录 .env 中的密钥未配置、填写有误或已被禁用。",
    tips: [
      "打开项目根目录 D:\\AIGC-M\\.env，确认已设置 FOURSTOKEN_API_KEY=sk-xxx。",
      "检查密钥首尾是否误带了多余的空格、引号或换行符。",
      "修改 .env 文件后请重启后端 Python 服务使其生效。",
    ],
  },
  RATE_LIMITED: {
    icon: "🚦",
    badge: "429 · RATE LIMIT EXCEEDED",
    title: "请求过于频繁或触发并发限流",
    defaultMsg:
      "当前令牌在短时间内发送的生图请求超过了 4SToken 通道的并发或每分钟请求上限（RPM）。",
    tips: [
      "请稍候 5～10 秒后再点击「立即重试」。",
      "避免在上一张图片尚未渲染完成时连续多次触发生成请求。",
      "如需更高企业级并发配额，可在 4SToken 控制台联系技术支持提升通道限额。",
    ],
  },
  MODEL_UNAVAILABLE: {
    icon: "🔌",
    badge: "404 · CHANNEL UNAVAILABLE",
    title: "模型通道不存在或正在维护",
    defaultMsg:
      "4SToken 网关未找到当前指定的模型 ID，或该模型的上游算力渠道正在临时维护升级。",
    tips: [
      "请在左侧「01 风格与模型」下拉框中切换至其他可用模型（如 Seedream 5.0 Lite 或 Gemini 3 Pro Image）。",
      "可点击左栏顶部的「查询网关状态」验证当前账号可用通道。",
      "核对 .env 中是否强制写死了错误的 FOURSTOKEN_MODEL 环境变量。",
    ],
  },
  IMAGE_INVALID: {
    icon: "🖼️",
    badge: "413 · PAYLOAD & IMAGE ERROR",
    title: "参考垫图体积超限或格式不受支持",
    defaultMsg:
      "上传的锁脸参考图 Base64 编码后请求体过大，或图片编码格式无法被上游视觉模型解析。",
    tips: [
      "建议使用标准 JPG / PNG 格式的人像参考图，单张文件大小控制在 4MB 以内。",
      "尝试在左栏底部移除部分参考图，仅保留最清晰的 1～2 张正面/四分之三侧面人像。",
      "清空参考图后可先测试纯文生图是否正常出图。",
    ],
  },
  UPSTREAM_BUSY: {
    icon: "🔥",
    badge: "502/503 · UPSTREAM BUSY",
    title: "上游算力集群繁忙或网关拥堵",
    defaultMsg:
      "4SToken 连接的上游模型推理集群（火山方舟 / Google Vertex / OpenAI）当前负载较高，未能及时返回响应。",
    tips: [
      "这属于上游算力波动，未成功出图的请求不会被扣费。",
      "点击下方「立即重试」通常即可恢复正常。",
      "若特定模型持续繁忙，可临时切换至备选模型通道继续创作。",
    ],
  },
  NETWORK_ERROR: {
    icon: "🌐",
    badge: "NETWORK · CONNECTION LOST",
    title: "本地后端或 4SToken 网关网络连接中断",
    defaultMsg:
      "前端无法连接至本地 FastAPI 后端服务 (127.0.0.1:8000)，或后端无法访问 https://api.4stoken.cn。",
    tips: [
      "请确认本地终端中的 Python 后端服务正在运行且未报错退出。",
      "检查本机网络连接，若开启了全局代理/VPN 导致国内域名 .cn 路由异常，请将 4stoken.cn 加入直连白名单。",
      "确认 .env 中的 FOURSTOKEN_API_URL 为 https://api.4stoken.cn。",
    ],
  },
  INVALID_PARAM: {
    icon: "⚙️",
    badge: "400 · PARAMETER REJECTED",
    title: "请求参数组合不被该模型支持",
    defaultMsg:
      "上游模型拒绝了当前的画幅尺寸或扩展参数（例如部分轻量模型仅支持固定比例或不支持多图参考）。",
    tips: [
      "尝试将画幅比例切换为最通用的 3:4 或 1:1 后重试。",
      "若当前选择了 Lite 测试模型，可切换回 Dola Seedream 5.0 Pro 或 Gemini 3 Pro Image。",
      "展开下方「查看原始技术详情」核对上游返回的具体字段说明。",
    ],
  },
  UNKNOWN_ERROR: {
    icon: "⚠️",
    badge: "ERROR · RENDER FAILED",
    title: "图像生成遇到未预期的异常",
    defaultMsg: "生图流程未能返回有效图像数据，请查看下方详情或重试。",
    tips: [
      "点击「立即重试」重新发起请求。",
      "展开「查看原始技术详情」检查上游网关返回的具体状态。",
      "尝试切换模型或简化自定义输入内容。",
    ],
  },
}

function buildRenderError(
  rawCode?: string,
  customMessage?: string,
  detail?: string,
  httpStatus?: number
): RenderErrorState {
  let code: ErrorCodeType = "UNKNOWN_ERROR"
  const upper = String(rawCode || "").toUpperCase()
  const combinedText = `${customMessage || ""} ${detail || ""}`.toLowerCase()

  if (upper in ERROR_CATALOG) {
    code = upper as ErrorCodeType
  } else if (
    httpStatus === 402 ||
    /quota|balance|余额|额度|欠费|insufficient/.test(combinedText)
  ) {
    code = "INSUFFICIENT_BALANCE"
  } else if (
    httpStatus === 504 ||
    /timeout|超时|timed out|aborted/.test(combinedText)
  ) {
    code = "TIMEOUT"
  } else if (
    /safety|sensitive|moderation|安全|审核|拦截|policy|nsfw|未返回图片数据/.test(
      combinedText
    )
  ) {
    code = "SAFETY_BLOCKED"
  } else if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    /api key|鉴权|unauthorized|密钥/.test(combinedText)
  ) {
    code = "AUTH_INVALID"
  } else if (httpStatus === 429 || /rate limit|频繁|限流|too many/.test(combinedText)) {
    code = "RATE_LIMITED"
  } else if (httpStatus === 404 || /not found|不存在|channel/.test(combinedText)) {
    code = "MODEL_UNAVAILABLE"
  } else if (httpStatus === 413 || /too large|垫图|image_size/.test(combinedText)) {
    code = "IMAGE_INVALID"
  } else if (
    httpStatus === 502 ||
    httpStatus === 503 ||
    httpStatus === 500 ||
    /5xx|繁忙|busy/.test(combinedText)
  ) {
    code = "UPSTREAM_BUSY"
  } else if (/network|fetch|connect|网络|连接/.test(combinedText)) {
    code = "NETWORK_ERROR"
  } else if (httpStatus === 400) {
    code = "INVALID_PARAM"
  }

  const tpl = ERROR_CATALOG[code]
  return {
    code,
    icon: tpl.icon,
    badge: tpl.badge,
    title: tpl.title,
    message: customMessage || tpl.defaultMsg,
    tips: tpl.tips,
    detail: detail || "",
    httpStatus,
  }
}

// 供用户在画布顶栏随时切换预览过渡动画与各种错误卡片
const triggerDemoState = () => {
  const val = demoStateSelect.value
  if (!val) {
    loading.value = false
    renderError.value = null
    stopTimer()
    return
  }
  if (val === "LOADING_DEMO") {
    renderError.value = null
    loading.value = true
    startTimer()
    return
  }
  loading.value = false
  stopTimer()
  showErrorDetail.value = false
  renderError.value = buildRenderError(
    val,
    undefined,
    `[演示诊断数据] ErrorCode=${val} | Gateway=https://api.4stoken.cn | Model=${formState.model}`
  )
}

// --- 计时器与加载阶段提示 ---
const startTimer = () => {
  stopTimer()
  elapsedSeconds.value = 0
  timerInterval = setInterval(() => {
    elapsedSeconds.value = Number((elapsedSeconds.value + 0.1).toFixed(1))
  }, 100)
}

const stopTimer = () => {
  if (timerInterval) {
    clearInterval(timerInterval)
    timerInterval = null
  }
}

onUnmounted(() => {
  stopTimer()
})

const currentModelMeta = computed(() => {
  const m = String(formState.model || "").toLowerCase()
  if (m.includes("5-0-pro") || m.includes("5.0-pro")) {
    return {
      protocolLabel: "Volcengine Ark · 官方 NSFW 通道",
      estSeconds: 115,
      speedTag: "深度推理 (~110s)",
    }
  }
  if (m.includes("flash")) {
    return {
      protocolLabel: "Volcengine Ark · 极速通道",
      estSeconds: 18,
      speedTag: "极速渲染 (~15s)",
    }
  }
  if (m.includes("seedream")) {
    return {
      protocolLabel: "Volcengine Ark · 高清通道",
      estSeconds: 32,
      speedTag: "高清均衡 (~30s)",
    }
  }
  if (m.includes("gemini") || m.includes("nano-banana")) {
    return {
      protocolLabel: "Gemini Native · 原生图像通道",
      estSeconds: 22,
      speedTag: "原生多模态 (~20s)",
    }
  }
  return {
    protocolLabel: "OpenAI Images · 标准图像通道",
    estSeconds: 25,
    speedTag: "标准渲染 (~25s)",
  }
})

const loadingProgressPercent = computed(() => {
  const est = currentModelMeta.value.estSeconds || 30
  const ratio = (elapsedSeconds.value / est) * 100
  if (ratio < 85) return Math.min(85, Math.max(6, Math.round(ratio)))
  // 超过预估时间后缓慢逼近 98%
  return Math.min(98, Math.round(85 + (ratio - 85) * 0.15))
})

const loadingStageInfo = computed(() => {
  const s = elapsedSeconds.value
  if (s < 2.5) {
    return {
      step: 1,
      title: "正在编译三维人体几何与光影物理蓝图…",
      sub: "注入景别裁切锁 (Crop Lock)、面料张力与真实皮肤微纹理约束",
    }
  }
  if (s < 6.5) {
    return {
      step: 2,
      title: `正在通过 4SToken 网关握手 (${currentModelMeta.value.protocolLabel})…`,
      sub: `目标模型：${formState.model} · 画幅比例：${formState.aspect_ratio}`,
    }
  }
  if (loadingProgressPercent.value < 88) {
    return {
      step: 3,
      title: "上游扩散与深度视觉推理渲染中…",
      sub:
        currentModelMeta.value.estSeconds > 60
          ? "Seedream 5.0 Pro 正在执行多轮高精细节推理（单张约需 90～120 秒，请耐心等待）"
          : "正在高维潜空间中合成主体光影、布料褶皱与景深细节",
    }
  }
  return {
    step: 4,
    title: "正在拉取高清原图并注入永久 Base64 数据流…",
    sub: "消除 24 小时临时链接过期风险，即将呈现最终成片",
  }
})

// --- 视觉资产分组与非视觉插槽过滤 ---
const isGroupedSlot = (slotKey: string) => {
  const opts = currentSlots.value?.[slotKey]?.options
  return (
    Array.isArray(opts) &&
    opts.length > 0 &&
    opts[0] &&
    "options" in opts[0]
  )
}

const visibleVisualTabs = computed(() =>
  visualTabsMeta.filter(
    t => !currentSlots.value?.[t.key]?.disabled && isGroupedSlot(t.key)
  )
)

const hasVisualTabs = computed(() => visibleVisualTabs.value.length > 0)

// 左栏 03 模块：除 clothing / pose / scene 外的光学与氛围插槽（妆容、光影、相机、胶片 / 画风、笔触）
const regularSlots = computed(() => {
  const res: Array<{ key: string; slot: any }> = []
  for (const [k, s] of Object.entries(currentSlots.value || {})) {
    if (s?.disabled) continue
    if (
      VisualSlotKeys.includes(k as VisualSlotKey) &&
      isGroupedSlot(k)
    ) {
      continue
    }
    res.push({ key: k, slot: s })
  }
  return res
})

const getSlotGroups = (
  slotKey: string
): Array<{
  label: string
  options: Array<{ label: string; value: string; disabled?: boolean }>
}> => {
  if (!isGroupedSlot(slotKey)) return []
  return currentSlots.value[slotKey].options || []
}

const getSlotCategories = (slotKey: string) => {
  const groups = getSlotGroups(slotKey)
  return groups.map(g => ({
    label: g.label,
    shortLabel: g.label.split("(")[0].trim(),
    count: Array.isArray(g.options) ? g.options.length : 0,
  }))
}

const getTotalSlotCount = (slotKey: string) => {
  return getSlotGroups(slotKey).reduce(
    (acc, g) => acc + (Array.isArray(g.options) ? g.options.length : 0),
    0
  )
}

const getFlatFilteredOptions = (slotKey: VisualSlotKey) => {
  const groups = getSlotGroups(slotKey)
  const activeCat = activeCategoryMap[slotKey] || "ALL"
  const targetGroups =
    activeCat === "ALL" ? groups : groups.filter(g => g.label === activeCat)

  const q = visualSearchQuery.value.trim().toLowerCase()
  const result: Array<{ label: string; value: string; categoryLabel: string }> = []

  for (const g of targetGroups) {
    const catShort = g.label.split("(")[0].trim()
    for (const opt of g.options || []) {
      if (q) {
        const matchLabel = String(opt.label || "").toLowerCase().includes(q)
        const matchVal = String(opt.value || "").toLowerCase().includes(q)
        if (!matchLabel && !matchVal) continue
      }
      result.push({
        label: opt.label,
        value: opt.value,
        categoryLabel: catShort,
      })
    }
  }
  return result
}

const getSelectedShortLabel = (slotKey: string): string => {
  const val = formState[slotKey]
  if (!val) return "未选择 (默认)"
  if (slotKey === "shot_type" && globalConfig.value?.shot_types) {
    const found = globalConfig.value.shot_types.find((s: any) => s.value === val)
    if (found?.label) return String(found.label).split("(")[0].trim()
  }
  const groups = getSlotGroups(slotKey)
  for (const g of groups) {
    for (const opt of g.options || []) {
      if (opt.value === val) return opt.label.split("(")[0].trim()
    }
  }
  const flatOpts = currentSlots.value?.[slotKey]?.options || []
  for (const opt of flatOpts) {
    if (opt?.value === val) return String(opt.label || val).split("(")[0].trim()
  }
  return "已自定义"
}

// 左栏 03 自定义暗色下拉框状态（彻底消除原生 <select> 展开时的灰白色滚动条）
const openDropdownKey = ref<string | null>(null)

const toggleRegularDropdown = (slotKey: string) => {
  openDropdownKey.value = openDropdownKey.value === slotKey ? null : slotKey
}

const selectRegularOption = (slotKey: string, val: string) => {
  formState[slotKey] = val
  openDropdownKey.value = null
  isUsingCompiled.value = false
  activeStage.value = "draft"
}

const getRegularSlotDisplayLabel = (item: { key: string; slot: any }): string => {
  const val = formState[item.key]
  if (!val) return "-- 默认/不指定 --"
  const opts = item.slot?.options || []
  if (opts.length > 0 && "options" in opts[0]) {
    for (const group of opts) {
      for (const opt of group.options || []) {
        if (opt.value === val) return opt.label
      }
    }
  } else {
    for (const opt of opts) {
      if (opt?.value === val) return opt.label
    }
  }
  return String(val)
}

const handleGlobalClickOutside = (e: MouseEvent) => {
  if (!openDropdownKey.value) return
  const target = e.target as HTMLElement | null
  if (target && !target.closest(".studio-dropdown")) {
    openDropdownKey.value = null
  }
}

const selectSlotOption = (slotKey: string, val: string) => {
  formState[slotKey] = formState[slotKey] === val ? "" : val
  isUsingCompiled.value = false
  activeStage.value = "draft"
}

// 随机灵感组合（一键随机挑选服装 + 姿态 + 场景）
const randomizeVisualCombo = () => {
  VisualSlotKeys.forEach(key => {
    const groups = getSlotGroups(key)
    const allOpts: string[] = []
    groups.forEach(g => {
      ; (g.options || []).forEach(o => {
        if (o.value) allOpts.push(o.value)
      })
    })
    if (allOpts.length > 0) {
      const idx = Math.floor(Math.random() * allOpts.length)
      formState[key] = allOpts[idx]
    }
  })
  isUsingCompiled.value = false
  activeStage.value = "draft"
}

// 重置三大视觉组合为各分类第一项
const resetVisualCombo = () => {
  VisualSlotKeys.forEach(key => {
    const groups = getSlotGroups(key)
    if (groups.length > 0 && groups[0].options?.length > 0) {
      formState[key] = groups[0].options[0].value
    } else {
      formState[key] = ""
    }
    activeCategoryMap[key] = "ALL"
  })
  visualSearchQuery.value = ""
  isUsingCompiled.value = false
  activeStage.value = "draft"
}

const resetRegularSlots = () => {
  const optionalEmptySlots = new Set(["weapon", "acc_head"])
  regularSlots.value.forEach(({ key, slot }) => {
    if (optionalEmptySlots.has(key)) {
      formState[key] = ""
    } else if (slot.options?.length > 0) {
      const first = slot.options[0]
      if (first && "options" in first && first.options?.length > 0) {
        formState[key] = first.options[0].value
      } else {
        formState[key] = first?.value || ""
      }
    } else {
      formState[key] = ""
    }
  })
  isUsingCompiled.value = false
  activeStage.value = "draft"
}

// 监听左栏/右栏任意构图或属性变动，自动切回实时提示词预览态，防止发送旧的编译蓝图
watch(
  () => ({ ...formState }),
  (newVal, oldVal) => {
    if (
      oldVal &&
      newVal.model !== oldVal.model &&
      Object.keys(newVal).every(k => k === "model" || newVal[k] === oldVal[k])
    ) {
      return
    }
    if (activeStage.value === "compiled") {
      isUsingCompiled.value = false
      activeStage.value = "draft"
    }
  },
  { deep: true }
)

// 常见罩杯快捷胶囊名称提取
const getCupBadgeLabel = (label: string) => {
  const m = String(label || "").match(/^([A-Z]\s*Cup)/i)
  return m ? m[1] : String(label || "").split("(")[0].trim()
}

// 画布动态取景框长宽比样式
const viewfinderAspectStyle = computed(() => {
  const ar = String(formState.aspect_ratio || "3:4")
  const map: Record<string, { w: string; h: string }> = {
    "3:4": { w: "225px", h: "300px" },
    "2:3": { w: "204px", h: "306px" },
    "4:5": { w: "240px", h: "300px" },
    "9:16": { w: "180px", h: "320px" },
    "1:1": { w: "260px", h: "260px" },
    "16:9": { w: "352px", h: "198px" },
    "21:9": { w: "378px", h: "162px" },
  }
  const dim = map[ar] || { w: "225px", h: "300px" }
  return { width: dim.w, height: dim.h }
})

// --- 初始化 ---
onMounted(async () => {
  window.addEventListener("keydown", handleGlobalKeydown)
  window.addEventListener("mousedown", handleGlobalClickOutside)
  try {
    const [initRes, stylesRes] = await Promise.all([
      fetch(`${API_BASE}/api/init`),
      fetch(`${API_BASE}/api/styles`),
    ])
    globalConfig.value = await initRes.json()
    styleList.value = await stylesRes.json()

    if (globalConfig.value?.models?.length > 0) {
      const hasModel = globalConfig.value.models.some(
        (m: any) => m.id === formState.model
      )
      if (!hasModel) {
        formState.model = globalConfig.value.models[0].id
      }
    }

    if (globalConfig.value?.shot_types?.length > 0) {
      const midThigh = globalConfig.value.shot_types.find((s: any) =>
        String(s.value).toLowerCase().includes("mid-thigh")
      )
      formState.shot_type = midThigh
        ? midThigh.value
        : globalConfig.value.shot_types[0].value
    }
    if (globalConfig.value?.body_types?.length > 0) {
      const plump = globalConfig.value.body_types.find((b: any) =>
        String(b.label).includes("丰满")
      )
      formState.body_type = plump
        ? plump.value
        : globalConfig.value.body_types[0].value
    }
    if (globalConfig.value?.cup_sizes?.length > 0) {
      const dCup = globalConfig.value.cup_sizes.find((c: any) =>
        String(c.label).startsWith("D Cup")
      )
      formState.cup_size = dCup
        ? dCup.value
        : globalConfig.value.cup_sizes[2]?.value || ""
    }

    if (styleList.value.length > 0) {
      await selectStyle(styleList.value[0].id)
    }
  } catch (e) {
    console.error("Initialization Failed:", e)
  }
})

onUnmounted(() => {
  window.removeEventListener("keydown", handleGlobalKeydown)
  window.removeEventListener("mousedown", handleGlobalClickOutside)
})

const handleGlobalKeydown = (e: KeyboardEvent) => {
  if (e.key === "Escape") {
    if (openDropdownKey.value) {
      openDropdownKey.value = null
    }
    if (lightboxOpen.value) {
      lightboxOpen.value = false
    }
  }
}

// --- 在线查询 4SToken 网关余额/连通状态 ---
const checkGatewayBalance = async () => {
  checkingBalance.value = true
  balanceInfo.value = ""
  try {
    const res = await fetch(`${API_BASE}/api/gateway/balance`)
    if (!res.ok) {
      balanceInfo.value = `网关响应 HTTP ${res.status}`
      return
    }
    const data = await res.json()
    const quota = data?.data?.quota ?? data?.quota
    if (typeof quota === "number") {
      // NewAPI 标准配额转换显示
      const usd = (quota / 500000).toFixed(2)
      balanceInfo.value = `4SToken 正常 · 余额约 $${usd}`
    } else {
      balanceInfo.value = "4SToken 网关已连通 ✓"
    }
  } catch {
    balanceInfo.value = "本地后端未连接"
  } finally {
    checkingBalance.value = false
  }
}

// --- 切换风格 ---
const selectStyle = async (styleId: string) => {
  currentStyleId.value = styleId
  activeCategoryMap.clothing = "ALL"
  activeCategoryMap.pose = "ALL"
  activeCategoryMap.scene = "ALL"
  visualSearchQuery.value = ""
  try {
    const res = await fetch(`${API_BASE}/api/styles/${styleId}`)
    const data = await res.json()
    currentManifest.value = data.manifest
    currentSlots.value = data.slots_data

    const optionalEmptySlots = new Set(["weapon", "acc_head"])
    Object.keys(currentSlots.value).forEach(key => {
      const slot = currentSlots.value[key]
      if (optionalEmptySlots.has(key)) {
        formState[key] = ""
      } else if (!slot.disabled && slot.options?.length > 0) {
        const firstGroup = slot.options[0]
        if (
          firstGroup &&
          "options" in firstGroup &&
          firstGroup.options?.length > 0
        ) {
          formState[key] = firstGroup.options[0].value
        } else if (firstGroup && "value" in firstGroup) {
          formState[key] = firstGroup.value
        } else {
          formState[key] = ""
        }
      } else {
        formState[key] = ""
      }
    })

    isUsingCompiled.value = false
    compiledBlueprint.value = ""
    activeStage.value = "draft"
  } catch (e) {
    console.error("Failed to load style:", e)
  }
}

// --- 实时计算基础 Prompt (Live Draft) ---
const buildResult = computed(() => {
  if (!currentManifest.value) {
    return {
      prompt: "",
      negative: "",
      meta: { styleId: currentStyleId.value || "unknown", version: "0.0.0" },
    }
  }

  const ctx: BuildContext = {
    styleId: currentStyleId.value,
    manifest: currentManifest.value,
    form: formState as Record<string, any>,
    assets: currentSlots.value,
    hasImages: refImages.value.length > 0,
  }

  const builder = getBuilder(currentStyleId.value)
  return builder.build(ctx)
})

const computedDraftPrompt = computed(() => buildResult.value.prompt)

const displayedPrompt = computed({
  get() {
    if (activeStage.value === "draft") return computedDraftPrompt.value
    return compiledBlueprint.value || computedDraftPrompt.value
  },
  set(val: string) {
    compiledBlueprint.value = val
    isUsingCompiled.value = true
    activeStage.value = "compiled"
  },
})

const promptStats = computed(() => {
  const text = displayedPrompt.value || ""
  const chars = text.length
  const words = text.trim() ? text.trim().split(/\s+/).length : 0
  return { chars, words }
})

const lintIssues = computed<LintIssue[]>(() => {
  if (!currentManifest.value) return []
  return runPromptLint(displayedPrompt.value, {
    styleId: currentStyleId.value,
    aspectRatio: formState.aspect_ratio,
    shotType: formState.shot_type,
    pose: formState.pose,
    clothing: formState.clothing,
    scene: formState.scene,
    lighting: formState.lighting,
    hasImages: refImages.value.length > 0,
  })
})

// --- 垫图上传处理 ---
const triggerUpload = () => fileInput.value?.click()

const handleFileChange = (e: Event) => {
  const files = (e.target as HTMLInputElement).files
  if (!files) return

  Array.from(files).forEach(file => {
    const reader = new FileReader()
    reader.onload = ev => {
      if (ev.target?.result) {
        refImages.value.push(ev.target.result as string)
        isUsingCompiled.value = false
      }
    }
    reader.readAsDataURL(file)
  })
}

const removeImage = (index: number) => {
  refImages.value.splice(index, 1)
  isUsingCompiled.value = false
}

// --- 核心动作 1: 同步后端编译蓝图 (Compile) ---
const handleCompile = async () => {
  compiling.value = true
  try {
    const res = await fetch(`${API_BASE}/api/compile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: computedDraftPrompt.value,
        images: refImages.value,
        aspect_ratio: formState.aspect_ratio,
        style_config: currentManifest.value?.controller,
        disable_backend_physics:
          currentStyleId.value === "photography" ||
          currentStyleId.value === "anime_v1",
      }),
    })
    const data = await res.json()
    if (data.status === "success") {
      compiledBlueprint.value = data.blueprint
      isUsingCompiled.value = true
      activeStage.value = "compiled"
    }
  } catch (e: any) {
    renderError.value = buildRenderError(
      "NETWORK_ERROR",
      "同步后端编译蓝图失败：无法连接到本地后端服务。",
      String(e?.message || e)
    )
  } finally {
    compiling.value = false
  }
}

const copyCurrentPrompt = async () => {
  if (!displayedPrompt.value) return
  try {
    await navigator.clipboard.writeText(displayedPrompt.value)
    copySuccess.value = true
    setTimeout(() => {
      copySuccess.value = false
    }, 2000)
  } catch {
    // 兼容剪贴板降级
    const ta = document.createElement("textarea")
    ta.value = displayedPrompt.value
    document.body.appendChild(ta)
    ta.select()
    document.execCommand("copy")
    document.body.removeChild(ta)
    copySuccess.value = true
    setTimeout(() => {
      copySuccess.value = false
    }, 2000)
  }
}

// 中止当前生图等待
const cancelGeneration = () => {
  if (activeAbortController) {
    activeAbortController.abort()
    activeAbortController = null
  }
  loading.value = false
  stopTimer()
}

// 一键切换模型并立即重试（供错误诊断卡片快捷调用）
const switchModelAndRetry = (targetModelId: string) => {
  formState.model = targetModelId
  handleGenerate()
}

// --- 核心动作 2: 生成图片 (Generate) ---
const handleGenerate = async () => {
  if (loading.value) return
  demoStateSelect.value = ""
  loading.value = true
  renderError.value = null
  showErrorDetail.value = false
  startTimer()

  activeAbortController = new AbortController()

  try {
    const promptToSend =
      activeStage.value === "compiled" && compiledBlueprint.value
        ? compiledBlueprint.value
        : computedDraftPrompt.value

    const res = await fetch(`${API_BASE}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: activeAbortController.signal,
      body: JSON.stringify({
        prompt: promptToSend,
        model: formState.model,
        aspect_ratio: formState.aspect_ratio,
        images: refImages.value,
        style_config: currentManifest.value?.controller,
        disable_backend_physics:
          currentStyleId.value === "photography" ||
          currentStyleId.value === "anime_v1",
      }),
    })

    let data: any = null
    const rawText = await res.text()
    try {
      data = rawText ? JSON.parse(rawText) : null
    } catch {
      data = null
    }

    if (!res.ok) {
      renderError.value = buildRenderError(
        data?.error_code,
        data?.message || `上游或后端返回 HTTP ${res.status} 错误`,
        data?.detail || rawText,
        res.status
      )
      return
    }

    if (data?.status === "success" && data?.url) {
      generatedImage.value = data.url
      lastRenderDuration.value = `${elapsedSeconds.value.toFixed(1)}s`
      lastRenderedModel.value = formState.model
      if (data.final_prompt) {
        compiledBlueprint.value = data.final_prompt
      }
      return
    }

    renderError.value = buildRenderError(
      data?.error_code,
      data?.message || "未返回有效图片数据",
      data?.detail || rawText,
      data?.http_status
    )
  } catch (e: any) {
    if (e?.name === "AbortError") {
      return
    }
    const msg = e?.message ? String(e.message) : String(e)
    renderError.value = buildRenderError("NETWORK_ERROR", undefined, msg)
  } finally {
    loading.value = false
    stopTimer()
    activeAbortController = null
  }
}

// --- 预览与下载功能 ---
const openLightbox = () => {
  if (!generatedImage.value) return
  lightboxZoom.value = 1
  lightboxOpen.value = true
}

const adjustZoom = (delta: number) => {
  const next = Number((lightboxZoom.value + delta).toFixed(2))
  lightboxZoom.value = Math.min(3.5, Math.max(0.5, next))
}

const handleLightboxWheel = (e: WheelEvent) => {
  e.preventDefault()
  adjustZoom(e.deltaY < 0 ? 0.15 : -0.15)
}

const getDownloadFilename = () => {
  const s = String(currentStyleId.value || "photo").toLowerCase()
  const prefix = s.includes("photo")
    ? "photo"
    : s.includes("anime")
      ? "anime"
      : "fantasy"
  const d = new Date()
  const yy = String(d.getFullYear()).slice(-2)
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const dd = String(d.getDate()).padStart(2, "0")
  const hh = String(d.getHours()).padStart(2, "0")
  const mi = String(d.getMinutes()).padStart(2, "0")
  const rand4 = Math.random().toString(36).slice(2, 6)
  return `AIGC-M_${prefix}_${yy}${mm}${dd}_${hh}${mi}_${rand4}.png`
}

const downloadGeneratedImage = async () => {
  if (!generatedImage.value) return
  const filename = getDownloadFilename()
  try {
    if (generatedImage.value.startsWith("data:")) {
      const a = document.createElement("a")
      a.href = generatedImage.value
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      return
    }
    const res = await fetch(generatedImage.value)
    const blob = await res.blob()
    const blobUrl = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = blobUrl
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(blobUrl)
  } catch {
    window.open(generatedImage.value, "_blank")
  }
}
</script>

<template>
  <!-- 外层画布：柔和明亮的星雾岩灰蓝背景，四周留白 -->
  <div class="viewport-backdrop">
    <!-- 悬浮居中三栏工作台 (Floating 3-Column Workbench) -->
    <div class="floating-workbench">
      <!-- 顶部全局导航栏 -->
      <header class="topbar">
        <div class="brand">
          <div class="logo-dot"></div>
          <div class="brand-text">
            <span class="brand-title">AIGC-M Studio</span>
            <span class="brand-divider">/</span>
            <span class="brand-sub">4SToken Multi-Protocol Visual Workbench</span>
          </div>
        </div>

        <div class="topbar-center-pills">
          <span class="arch-pill">◀ 左栏：构图·人体·光学</span>
          <span class="arch-pill active">● 中栏：画布渲染 & 实时提示词</span>
          <span class="arch-pill">右栏：服饰·姿态·场景组合 ▶</span>
        </div>

        <div class="topbar-actions">
          <button class="gateway-check-btn" @click="checkGatewayBalance" :disabled="checkingBalance"
            title="点击检测 4SToken 网关连通性与余额">
            <span>{{
              checkingBalance
                ? "检测中…"
                : balanceInfo || "🔌 检测 4SToken 网关"
            }}</span>
          </button>

          <div class="status-pill">
            <span class="status-dot" :class="{
              busy: loading || compiling,
              err: !!renderError && !loading,
            }"></span>
            <span>{{
              loading
                ? `渲染中 ${elapsedSeconds.toFixed(1)}s`
                : compiling
                  ? "编译蓝图中…"
                  : renderError
                    ? "渲染异常"
                    : "就绪 Ready"
            }}</span>
          </div>
          <div class="ver-pill">v0.2.2</div>
        </div>
      </header>

      <!-- 主体三栏工作区：左栏 (基础与光学) | 中栏 (上画布 + 下提示词) | 右栏 (三大视觉灵感库) -->
      <div class="workbench-body">
        <!-- ==================== 左栏：基础模型、人体几何、光学氛围、锁脸垫图 ==================== -->
        <aside class="left-pane">
          <!-- 01 创作模式与生成模型 -->
          <section class="card">
            <div class="card-hd">
              <span class="step-badge">01</span>
              <span class="card-title">创作模式与生成模型</span>
              <span class="card-hint" v-if="currentManifest">{{
                currentManifest.name
                }}</span>
            </div>

            <div class="style-pills">
              <button v-for="s in styleList" :key="s.id" :class="['style-pill', { active: currentStyleId === s.id }]"
                @click="selectStyle(s.id)">
                {{ s.name }}
              </button>
            </div>

            <div class="field-item">
              <div class="field-label-row">
                <label class="field-label">4SToken 生成模型</label>
                <span class="protocol-tag">{{
                  currentModelMeta.speedTag
                  }}</span>
              </div>
              <select v-model="formState.model" class="ctrl-select" :disabled="!globalConfig">
                <option v-for="m in globalConfig?.models" :key="m.id" :value="m.id">
                  {{ m.name }}
                </option>
              </select>
              <div class="model-sub-info">
                <span>通道协议：{{ currentModelMeta.protocolLabel }}</span>
              </div>
            </div>
          </section>

          <!-- 02 画幅构图与人体几何 -->
          <section class="card" v-if="globalConfig">
            <div class="card-hd">
              <span class="step-badge">02</span>
              <span class="card-title">画幅构图与人体几何</span>
              <span class="card-hint">比例·景别·身形·机位</span>
            </div>

            <!-- 画幅比例胶囊组 -->
            <div class="field-item" style="margin-top: 0">
              <label class="field-label">画幅比例 (Aspect Ratio)</label>
              <div class="ratio-pills">
                <button v-for="r in globalConfig.aspect_ratios" :key="r.value" type="button" :class="[
                  'ratio-pill',
                  { active: formState.aspect_ratio === r.value },
                ]" @click="formState.aspect_ratio = r.value" :title="r.label">
                  {{ r.value }}
                </button>
              </div>
            </div>

            <!-- 镜头景别 -->
            <div class="field-item">
              <label class="field-label">镜头景别 (Shot Framing)</label>
              <select v-model="formState.shot_type" class="ctrl-select">
                <option v-for="s in globalConfig.shot_types" :key="s.value" :value="s.value">
                  {{ s.label }}
                </option>
              </select>
            </div>

            <!-- 体型特征 -->
            <div class="field-item">
              <label class="field-label">体型轮廓 (Body Silhouette)</label>
              <select v-model="formState.body_type" class="ctrl-select">
                <option v-for="b in globalConfig.body_types" :key="b.value" :value="b.value">
                  {{ b.label }}
                </option>
              </select>
            </div>

            <!-- 胸围张力胶囊快选 -->
            <div class="field-item">
              <label class="field-label">胸围张力标尺 (Bust Geometry)</label>
              <div class="cup-pills">
                <button v-for="c in globalConfig.cup_sizes" :key="c.label" type="button" :class="[
                  'cup-pill',
                  { active: formState.cup_size === c.value },
                ]" @click="formState.cup_size = c.value" :title="c.label">
                  {{ getCupBadgeLabel(c.label) }}
                </button>
              </div>
            </div>

            <!-- 机位高度与拍摄朝向 -->
            <div class="grid-2col" style="margin-top: 8px">
              <div class="field-item" style="margin-top: 0">
                <label class="field-label">机位高度</label>
                <select v-model="formState.camera_height" class="ctrl-select">
                  <option value="Eye-Level">平视 (Eye-Level)</option>
                  <option value="Low-Angle">低机位仰拍 (Low-Angle)</option>
                  <option value="Overhead">高机位俯拍 (Overhead)</option>
                  <option value="Ground-Level">贴地视角 (Ground)</option>
                </select>
              </div>
              <div class="field-item" style="margin-top: 0">
                <label class="field-label">人物朝向</label>
                <select v-model="formState.camera_direction" class="ctrl-select">
                  <option value="Three-Quarter">3/4 侧身黄金角</option>
                  <option value="Front-Facing">正面直视 (Front)</option>
                  <option value="Side-Profile">正侧面轮廓 (Profile)</option>
                </select>
              </div>
            </div>
          </section>

          <!-- 03 光学氛围与质感参数（妆容/光影/相机/胶片 或 动漫名家画风/笔触） -->
          <section
            class="card"
            :class="{ 'card-dropdown-active': openDropdownKey !== null }"
            v-if="regularSlots.length > 0"
          >
            <div class="card-hd">
              <span class="step-badge">03</span>
              <span class="card-title">光学氛围与质感参数</span>
              <button type="button" class="mini-link-btn" @click="resetRegularSlots">
                重置默认
              </button>
            </div>

            <div class="regular-slots-grid">
              <div v-for="item in regularSlots" :key="item.key" class="field-item" style="margin-top: 0">
                <label class="field-label" :title="item.slot.label">{{ item.slot.label }}</label>
                <div class="studio-dropdown" :class="{ open: openDropdownKey === item.key }">
                  <button
                    type="button"
                    class="studio-dropdown-trigger"
                    @click.stop="toggleRegularDropdown(item.key)"
                    :title="getRegularSlotDisplayLabel(item)"
                  >
                    <span class="studio-dropdown-label">{{ getRegularSlotDisplayLabel(item) }}</span>
                    <span class="studio-dropdown-arrow">▾</span>
                  </button>

                  <Transition name="dropdown-fade">
                    <div
                      v-if="openDropdownKey === item.key"
                      class="studio-dropdown-menu"
                      @click.stop
                    >
                      <button
                        type="button"
                        class="studio-dropdown-item"
                        :class="{ active: !formState[item.key] }"
                        @click="selectRegularOption(item.key, '')"
                      >
                        <span class="dd-item-txt">-- 默认/不指定 --</span>
                        <span v-if="!formState[item.key]" class="dd-check">✓</span>
                      </button>

                      <template
                        v-if="
                          item.slot.options?.length > 0 &&
                          'options' in item.slot.options[0]
                        "
                      >
                        <div
                          v-for="group in item.slot.options"
                          :key="group.label"
                          class="studio-dropdown-group"
                        >
                          <div class="studio-dropdown-group-title">{{ group.label }}</div>
                          <button
                            v-for="opt in group.options"
                            :key="opt.label"
                            type="button"
                            class="studio-dropdown-item"
                            :class="{ active: formState[item.key] === opt.value, disabled: opt.disabled }"
                            :disabled="opt.disabled"
                            @click="!opt.disabled && selectRegularOption(item.key, opt.value)"
                          >
                            <span class="dd-item-txt">{{ opt.label }}</span>
                            <span v-if="formState[item.key] === opt.value" class="dd-check">✓</span>
                          </button>
                        </div>
                      </template>

                      <template v-else>
                        <button
                          v-for="opt in item.slot.options"
                          :key="opt.label || opt.value"
                          type="button"
                          class="studio-dropdown-item"
                          :class="{ active: formState[item.key] === opt.value, disabled: opt.disabled }"
                          :disabled="opt.disabled"
                          @click="!opt.disabled && selectRegularOption(item.key, opt.value)"
                        >
                          <span class="dd-item-txt">{{ opt.label }}</span>
                          <span v-if="formState[item.key] === opt.value" class="dd-check">✓</span>
                        </button>
                      </template>
                    </div>
                  </Transition>
                </div>
              </div>
            </div>
          </section>

          <!-- 04 锁脸参考垫图 -->
          <section class="card">
            <div class="card-hd">
              <span class="step-badge">04</span>
              <span class="card-title">锁脸与多图融合参考</span>
              <span class="card-hint">已传 {{ refImages.length }} 张</span>
            </div>

            <div class="upload-row">
              <div class="upload-trigger" @click="triggerUpload">
                <input type="file" ref="fileInput" @change="handleFileChange" multiple accept="image/*"
                  style="display: none" />
                <span class="upload-icon">🖼️</span>
                <div class="upload-text-col">
                  <span class="upload-main-txt">点击上传参考人脸 / 风格垫图</span>
                  <span class="upload-sub-txt">Seedream & Gemini 支持最多 10 张多图参考</span>
                </div>
              </div>
              <button v-if="refImages.length > 0" class="clear-img-btn" @click="refImages = []">
                清空
              </button>
            </div>

            <div class="preview-strip" v-if="refImages.length > 0">
              <div v-for="(img, idx) in refImages" :key="idx" class="preview-thumb">
                <img :src="img" />
                <button class="thumb-del" @click="removeImage(idx)">×</button>
              </div>
            </div>
          </section>
        </aside>

        <!-- ==================== 中栏：上部大画布 (含过渡动画与全方位错误提示) + 下部实时提示词 ==================== -->
        <main class="center-pane">
          <!-- 上部分 (大占比)：画布与渲染中心 -->
          <section class="canvas-stage-card">
            <!-- 画布顶部控制栏 -->
            <div class="canvas-header">
              <div class="canvas-header-left">
                <span class="stage-indicator"></span>
                <span class="canvas-title">主视觉渲染画布</span>
                <span class="canvas-meta-pill">
                  {{ formState.aspect_ratio }} ·
                  {{ getSelectedShortLabel("shot_type") }}
                </span>
              </div>

              <div class="canvas-header-right">
                <!-- 状态演示切换器：方便随时检视过渡动画与 8 类错误提示 -->
                <select v-model="demoStateSelect" @change="triggerDemoState" class="demo-state-select"
                  title="可随时预览生图过渡动画及各类错误诊断卡片">
                  <option value="">🛠️ 状态预览 (正常模式)</option>
                  <option value="LOADING_DEMO">✨ 预览：生图渲染过渡动画</option>
                  <option value="INSUFFICIENT_BALANCE">
                    💰 预览：账户余额/配额不足 (402)
                  </option>
                  <option value="TIMEOUT">⏳ 预览：深度推理渲染超时 (504)</option>
                  <option value="SAFETY_BLOCKED">
                    🛡️ 预览：安全审核/敏感词拦截 (403)
                  </option>
                  <option value="AUTH_INVALID">
                    🔑 预览：API 密钥无效或未配置 (401)
                  </option>
                  <option value="RATE_LIMITED">
                    🚦 预览：并发过高触发限流 (429)
                  </option>
                  <option value="MODEL_UNAVAILABLE">
                    🔌 预览：模型通道不存在或维护 (404)
                  </option>
                  <option value="IMAGE_INVALID">
                    🖼️ 预览：参考垫图超限或格式错误 (413)
                  </option>
                  <option value="NETWORK_ERROR">
                    🌐 预览：网关网络连接中断 (Network)
                  </option>
                </select>

                <!-- 生图完成后的预览与下载按钮组 -->
                <template v-if="generatedImage && !loading">
                  <button type="button" class="canvas-tool-btn" @click="openLightbox" title="全屏放大检视细节">
                    🔍 预览大图
                  </button>
                  <button type="button" class="canvas-tool-btn download-accent" @click="downloadGeneratedImage"
                    title="下载高清 PNG 原图">
                    ⬇️ 下载原图
                  </button>
                </template>

                <button type="button" class="primary-render-btn" @click="handleGenerate" :disabled="loading">
                  <span>{{
                    loading ? "⏳ 正在渲染中…" : "✨ 立即渲染生成"
                    }}</span>
                </button>
              </div>
            </div>

            <!-- 画布核心视口 -->
            <div class="canvas-viewport">
              <Transition name="canvas-fade" mode="out-in">
                <!-- 状态 1：生图渲染过渡动画 (Loading Transition) -->
                <div v-if="loading" key="state-loading" class="canvas-loading-stage">
                  <div class="optical-scanner-frame" :style="viewfinderAspectStyle">
                    <div class="scanner-laser"></div>
                    <div class="corner-mark tl"></div>
                    <div class="corner-mark tr"></div>
                    <div class="corner-mark bl"></div>
                    <div class="corner-mark br"></div>

                    <div class="orbital-aperture">
                      <div class="ring ring-1"></div>
                      <div class="ring ring-2"></div>
                      <div class="ring ring-3"></div>
                      <div class="aperture-core">
                        <span class="timer-num">{{ elapsedSeconds.toFixed(1) }}s</span>
                      </div>
                    </div>
                  </div>

                  <div class="loading-status-box">
                    <div class="stage-step-row">
                      <span class="stage-step-badge">STEP {{ loadingStageInfo.step }} / 4</span>
                      <span class="stage-percent">{{ loadingProgressPercent }}%</span>
                    </div>
                    <h4 class="loading-stage-title">
                      {{ loadingStageInfo.title }}
                    </h4>
                    <p class="loading-stage-sub">{{ loadingStageInfo.sub }}</p>

                    <div class="progress-track">
                      <div class="progress-fill" :style="{ width: loadingProgressPercent + '%' }"></div>
                    </div>

                    <div class="loading-combo-tags">
                      <span class="l-tag">👗 {{ getSelectedShortLabel("clothing") }}</span>
                      <span class="l-tag">💃 {{ getSelectedShortLabel("pose") }}</span>
                      <span class="l-tag">🏞️ {{ getSelectedShortLabel("scene") }}</span>
                    </div>

                    <button type="button" class="abort-render-btn" @click="cancelGeneration">
                      ✕ 中止本次等待
                    </button>
                  </div>
                </div>

                <!-- 状态 2：全方位错误诊断面板 (Error Diagnostic Card) -->
                <div v-else-if="renderError" key="state-error" class="canvas-error-stage">
                  <div class="error-diag-card" :class="'err-theme-' + renderError.code.toLowerCase()">
                    <div class="err-card-top">
                      <div class="err-icon-wrap">{{ renderError.icon }}</div>
                      <div class="err-head-info">
                        <span class="err-code-badge">{{
                          renderError.badge
                          }}</span>
                        <h3 class="err-title">{{ renderError.title }}</h3>
                      </div>
                      <button class="err-close-x" @click="
                        renderError = null;
                      demoStateSelect = '';
                      " title="关闭错误提示">
                        ×
                      </button>
                    </div>

                    <p class="err-desc">{{ renderError.message }}</p>

                    <div class="err-tips-box">
                      <div class="err-tips-hd">💡 排查与解决建议：</div>
                      <ul class="err-tips-list">
                        <li v-for="(tip, tIdx) in renderError.tips" :key="tIdx">
                          {{ tip }}
                        </li>
                      </ul>
                    </div>

                    <div v-if="renderError.detail" class="err-detail-section">
                      <button type="button" class="err-detail-toggle" @click="showErrorDetail = !showErrorDetail">
                        {{
                          showErrorDetail
                            ? "▼ 收起网关原始响应详情"
                            : "▶ 展开查看网关原始响应详情"
                        }}
                      </button>
                      <pre v-if="showErrorDetail" class="err-raw-pre">{{
                        renderError.detail
                      }}</pre>
                    </div>

                    <div class="err-actions-row">
                      <button type="button" class="err-action-btn primary" @click="handleGenerate">
                        🔄 立即重试
                      </button>

                      <button v-if="
                        renderError.code === 'TIMEOUT' ||
                        renderError.code === 'INSUFFICIENT_BALANCE' ||
                        renderError.code === 'UPSTREAM_BUSY'
                      " type="button" class="err-action-btn accent" @click="
                          switchModelAndRetry('dola-seedream-5-0-flash-260915')
                          ">
                        ⚡ 切换至 5.0 Flash (15s极速) 重试
                      </button>

                      <button v-if="
                        renderError.code === 'SAFETY_BLOCKED' &&
                        formState.model !== 'dola-seedream-5-0-pro-260628'
                      " type="button" class="err-action-btn accent" @click="
                          switchModelAndRetry('dola-seedream-5-0-pro-260628')
                          ">
                        🛡️ 切换至 Dola Seedream 5.0 Pro (NSFW) 重试
                      </button>

                      <button type="button" class="err-action-btn ghost" @click="
                        renderError = null;
                      demoStateSelect = '';
                      ">
                        返回画布
                      </button>
                    </div>
                  </div>
                </div>

                <!-- 状态 3：生图完成展示与交互 (Generated Image Result) -->
                <div v-else-if="generatedImage" key="state-result" class="canvas-result-stage">
                  <div class="image-showcase-wrap">
                    <img :src="generatedImage" class="rendered-main-img" alt="Generated Artwork" @click="openLightbox"
                      title="点击打开全屏高清放大预览" />

                    <!-- 悬浮快捷操作坞 -->
                    <div class="floating-image-dock">
                      <button type="button" class="dock-btn" @click="openLightbox">
                        🔍 全屏放大预览
                      </button>
                      <button type="button" class="dock-btn primary" @click="downloadGeneratedImage">
                        ⬇️ 下载 PNG 原图
                      </button>
                      <button type="button" class="dock-btn" @click="handleGenerate">
                        🔄 再生成一张
                      </button>
                      <button type="button" class="dock-btn danger" @click="generatedImage = null" title="清空当前画布图片">
                        🗑️
                      </button>
                    </div>
                  </div>

                  <div class="result-telemetry-bar">
                    <span>✅ 渲染完成 · 耗时
                      <strong>{{ lastRenderDuration || "—" }}</strong></span>
                    <span>模型：{{ lastRenderedModel || formState.model }}</span>
                    <span>画幅：{{ formState.aspect_ratio }}</span>
                    <span>提示：点击图片可开启滚轮无极缩放检视</span>
                  </div>
                </div>

                <!-- 状态 4：画布空闲取景器待机态 (Idle Aspect-Ratio Viewfinder) -->
                <div v-else key="state-idle" class="canvas-idle-stage">
                  <div class="viewfinder-preview-box" :style="viewfinderAspectStyle" @click="handleGenerate"
                    title="点击直接开始渲染生图">
                    <div class="corner-mark tl"></div>
                    <div class="corner-mark tr"></div>
                    <div class="corner-mark bl"></div>
                    <div class="corner-mark br"></div>

                    <div class="vf-header-tag">
                      {{ formState.aspect_ratio }} 画幅取景框
                    </div>

                    <div class="vf-center-icon">📸</div>
                    <div class="vf-title">点击开始渲染成片</div>
                    <div class="vf-sub">{{ formState.model }}</div>

                    <div class="vf-combo-Readout">
                      <div class="vf-row">
                        <span>👗</span>
                        <span class="vf-txt">{{
                          getSelectedShortLabel("clothing")
                          }}</span>
                      </div>
                      <div class="vf-row">
                        <span>💃</span>
                        <span class="vf-txt">{{
                          getSelectedShortLabel("pose")
                          }}</span>
                      </div>
                      <div class="vf-row">
                        <span>🏞️</span>
                        <span class="vf-txt">{{
                          getSelectedShortLabel("scene")
                          }}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </Transition>
            </div>
          </section>

          <!-- 下部分 (紧凑占比)：实时组合提示词与一键复制面板 -->
          <section class="prompt-console-card">
            <div class="console-header">
              <div class="console-header-left">
                <div class="prompt-mode-tabs">
                  <button type="button" :class="[
                    'pm-tab',
                    { active: activeStage === 'draft' },
                  ]" @click="activeStage = 'draft'">
                    📝 实时组合提示词
                  </button>
                  <button type="button" :class="[
                    'pm-tab',
                    { active: activeStage === 'compiled' },
                  ]" @click="
                      compiledBlueprint
                        ? (activeStage = 'compiled')
                        : handleCompile()
                      ">
                    🧠 后端编译蓝图
                  </button>
                </div>

                <span class="prompt-counter">
                  {{ promptStats.words }} 词 · {{ promptStats.chars }} 字符
                </span>

                <span v-if="lintIssues.length === 0" class="lint-ok-pill">
                  ✓ 构图与物理逻辑校验通过
                </span>
                <span v-else class="lint-warn-pill">
                  ⚡ {{ lintIssues[0].message }}
                </span>
              </div>

              <div class="console-header-right">
                <button type="button" class="console-btn" @click="handleCompile" :disabled="compiling">
                  {{ compiling ? "同步中…" : "🪄 同步后端蓝图" }}
                </button>
                <button type="button" :class="['console-copy-btn', { copied: copySuccess }]" @click="copyCurrentPrompt">
                  {{
                    copySuccess ? "✅ 已复制到剪贴板！" : "📋 一键复制提示词"
                  }}
                </button>
              </div>
            </div>

            <textarea class="console-textarea" v-model="displayedPrompt"
              placeholder="在左右两栏点选参数与视觉卡片后，此处将实时生成结构化提示词，也可直接手动编辑…"></textarea>
          </section>
        </main>

        <!-- ==================== 右栏：三大视觉排列组合灵感库 (服装 / 姿态 / 场景) ==================== -->
        <aside class="right-pane" v-if="hasVisualTabs">
          <!-- 顶部：当前排列组合速览与随机灵感按钮 -->
          <section class="combo-summary-card">
            <div class="card-hd" style="margin-bottom: 8px">
              <span class="step-badge">05</span>
              <span class="card-title">当前排列组合矩阵</span>
              <div class="combo-actions">
                <button type="button" class="combo-rand-btn" @click="randomizeVisualCombo" title="随机抽取一套服装+姿态+场景灵感组合">
                  🎲 随机灵感
                </button>
                <button type="button" class="mini-link-btn" @click="resetVisualCombo">
                  重置
                </button>
              </div>
            </div>

            <div class="active-combo-list">
              <div v-for="tab in visibleVisualTabs" :key="tab.key" :class="[
                'combo-slot-pill',
                { focusing: activeVisualSlot === tab.key },
              ]" @click="activeVisualSlot = tab.key">
                <span class="cs-icon">{{ tab.icon }}</span>
                <span class="cs-name">{{ tab.label.slice(0, 2) }}：</span>
                <span class="cs-val">{{
                  getSelectedShortLabel(tab.key)
                  }}</span>
                <button v-if="formState[tab.key]" type="button" class="cs-clear" @click.stop="formState[tab.key] = ''"
                  title="清空该项">
                  ×
                </button>
              </div>
            </div>
          </section>

          <!-- 主体：上半区 50%（3-Tab + 搜索 + 分类胶囊区）+ 下半区 50%（具体细节卡片网格） -->
          <section class="visual-library-card">
            <!-- 上半区 (50%)：绿色框导航与二级分类矩阵 -->
            <div class="visual-top-zone">
              <!-- 3-Tab 导航栏 -->
              <div class="visual-tabs-bar">
                <button v-for="tab in visibleVisualTabs" :key="tab.key" type="button" :class="[
                  'v-tab-btn',
                  { active: activeVisualSlot === tab.key },
                ]" @click="activeVisualSlot = tab.key">
                  <span class="v-tab-top">
                    <span>{{ tab.icon }} {{ tab.label }}</span>
                    <span class="v-tab-count">{{
                      getTotalSlotCount(tab.key)
                      }}</span>
                  </span>
                </button>
              </div>

              <!-- 实时关键词搜索框 -->
              <div class="visual-search-bar">
                <span class="search-ic">🔍</span>
                <input v-model="visualSearchQuery" type="text" class="visual-search-input" :placeholder="activeVisualSlot === 'clothing'
                    ? '搜索服装（如：旗袍 / 比基尼 / 泳衣 / 真丝 / 针织）…'
                    : activeVisualSlot === 'pose'
                      ? '搜索姿态（如：前倾 / 侧身 / 跪姿 / 回眸 / 逆光）…'
                      : '搜索场景（如：泳池 / 海滩 / 榻榻米 / 落地窗 / 温泉）…'
                  " />
                <button v-if="visualSearchQuery" type="button" class="search-clear-btn" @click="visualSearchQuery = ''">
                  ×
                </button>
              </div>

              <!-- 二级分类胶囊栏（自动占满上半区剩余空间，隐藏灰白滚动条） -->
              <div class="cat-pills-bar">
                <button type="button" :class="[
                  'cat-pill',
                  { active: activeCategoryMap[activeVisualSlot] === 'ALL' },
                ]" @click="activeCategoryMap[activeVisualSlot] = 'ALL'">
                  全部 ({{ getTotalSlotCount(activeVisualSlot) }})
                </button>
                <button v-for="cat in getSlotCategories(activeVisualSlot)" :key="cat.label" type="button" :class="[
                  'cat-pill',
                  {
                    active: activeCategoryMap[activeVisualSlot] === cat.label,
                  },
                ]" @click="activeCategoryMap[activeVisualSlot] = cat.label">
                  {{ cat.shortLabel }} ({{ cat.count }})
                </button>
              </div>
            </div>

            <!-- 下半区 (50%)：具体细节内容卡片网格 -->
            <div class="right-options-scroll">
              <div v-if="getFlatFilteredOptions(activeVisualSlot).length === 0" class="empty-search-state">
                未找到匹配的选项，请尝试清空搜索词或切换分类。
              </div>

              <div class="options-grid-2col" v-else>
                <button v-for="opt in getFlatFilteredOptions(activeVisualSlot)" :key="opt.label" type="button" :class="[
                  'option-card',
                  { selected: formState[activeVisualSlot] === opt.value },
                ]" @click="selectSlotOption(activeVisualSlot, opt.value)" :title="opt.value">
                  <div class="opt-card-top">
                    <span class="opt-main-title">{{
                      opt.label.split("(")[0].trim()
                      }}</span>
                    <span class="opt-check" v-if="formState[activeVisualSlot] === opt.value">✓</span>
                  </div>
                  <span class="opt-sub-title" v-if="opt.label.includes('(')">
                    {{
                      opt.label
                        .slice(opt.label.indexOf("(") + 1)
                        .replace(/\)$/, "")
                    }}
                  </span>
                </button>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </div>

    <!-- ==================== 全屏高清预览灯箱 (Lightbox Modal) ==================== -->
    <Transition name="canvas-fade">
      <div v-if="lightboxOpen && generatedImage" class="lightbox-backdrop" @click.self="lightboxOpen = false"
        @wheel="handleLightboxWheel">
        <div class="lightbox-topbar">
          <div class="lb-info">
            <span class="lb-title">🔍 高清原图检视器</span>
            <span class="lb-sub">缩放比例：{{ Math.round(lightboxZoom * 100) }}%（支持鼠标滚轮缩放）</span>
          </div>
          <div class="lb-controls">
            <button type="button" class="lb-btn" @click="adjustZoom(-0.25)">
              ➖ 缩小
            </button>
            <button type="button" class="lb-btn" @click="lightboxZoom = 1">
              100% 原始适应
            </button>
            <button type="button" class="lb-btn" @click="adjustZoom(0.25)">
              ➕ 放大
            </button>
            <button type="button" class="lb-btn primary" @click="downloadGeneratedImage">
              ⬇️ 下载高清原图
            </button>
            <button type="button" class="lb-btn close" @click="lightboxOpen = false">
              ✕ 关闭 (ESC)
            </button>
          </div>
        </div>

        <div class="lightbox-stage" @click.self="lightboxOpen = false">
          <img :src="generatedImage" class="lightbox-img" :style="{ transform: `scale(${lightboxZoom})` }"
            alt="Fullscreen Preview" />
        </div>
      </div>
    </Transition>
  </div>
</template>

<style>
:root {
  color-scheme: dark;
  /* 明亮通透的珍珠岩灰蓝工作室色板 (Luminous Slate & Pearl Studio Theme) */
  --bg-backdrop: #1e2638;
  --bg-workbench: rgba(42, 52, 74, 0.94);
  --bg-card: rgba(53, 65, 92, 0.78);
  --bg-card-hover: rgba(62, 76, 107, 0.92);
  --bg-input: #232c40;
  --border-subtle: rgba(226, 232, 240, 0.14);
  --border-highlight: rgba(129, 140, 248, 0.65);
  --accent: #6366f1;
  --accent-bright: #818cf8;
  --accent-cyan: #38bdf8;
  --accent-emerald: #10b981;
  --text-main: #f8fafc;
  --text-sec: #cbd5e1;
  --text-muted: #94a3b8;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background-color: var(--bg-backdrop);
  color: var(--text-main);
  font-family:
    "Inter",
    -apple-system,
    BlinkMacSystemFont,
    "PingFang SC",
    "Microsoft YaHei",
    sans-serif;
  overflow: hidden;
}

/* 外层视口：调亮后的柔和工作室光晕 */
.viewport-backdrop {
  width: 100vw;
  height: 100vh;
  padding: 18px 24px;
  background:
    radial-gradient(circle at 12% 14%,
      rgba(99, 102, 241, 0.24),
      transparent 45%),
    radial-gradient(circle at 88% 84%,
      rgba(56, 189, 248, 0.2),
      transparent 48%),
    linear-gradient(160deg, #1b2234 0%, #242e44 50%, #1c2538 100%);
  display: flex;
  align-items: center;
  justify-content: center;
}

/* 悬浮居中三栏工作台容器 */
.floating-workbench {
  width: 100%;
  max-width: 1880px;
  height: 100%;
  max-height: 1060px;
  background: var(--bg-workbench);
  backdrop-filter: blur(24px);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 22px;
  box-shadow:
    0 24px 68px rgba(7, 11, 20, 0.55),
    0 0 0 1px rgba(255, 255, 255, 0.06) inset;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* 顶部栏 */
.topbar {
  height: 54px;
  padding: 0 22px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: rgba(34, 43, 62, 0.72);
  flex-shrink: 0;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.logo-dot {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: linear-gradient(135deg, #818cf8, #38bdf8);
  box-shadow: 0 0 12px rgba(56, 189, 248, 0.75);
}

.brand-text {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.brand-title {
  font-size: 1rem;
  font-weight: 800;
  letter-spacing: 0.4px;
  color: #ffffff;
}

.brand-divider {
  color: var(--text-muted);
}

.brand-sub {
  font-size: 0.78rem;
  color: var(--text-sec);
  font-weight: 500;
}

.topbar-center-pills {
  display: flex;
  align-items: center;
  gap: 8px;
}

.arch-pill {
  font-size: 0.72rem;
  color: var(--text-sec);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  padding: 4px 10px;
  border-radius: 999px;
}

.arch-pill.active {
  color: #e0e7ff;
  background: rgba(99, 102, 241, 0.24);
  border-color: rgba(129, 140, 248, 0.45);
  font-weight: 600;
}

.topbar-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.gateway-check-btn {
  padding: 4px 11px;
  border-radius: 999px;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.35);
  color: #bae6fd;
  font-size: 0.73rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
}

.gateway-check-btn:hover:not(:disabled) {
  background: rgba(56, 189, 248, 0.25);
  color: #ffffff;
}

.status-pill {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 4px 11px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid var(--border-subtle);
  font-size: 0.74rem;
  color: var(--text-main);
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent-emerald);
  box-shadow: 0 0 8px rgba(16, 185, 129, 0.8);
}

.status-dot.busy {
  background: #f59e0b;
  box-shadow: 0 0 10px rgba(245, 158, 11, 0.9);
  animation: pulseDot 1s infinite ease-in-out;
}

.status-dot.err {
  background: #f43f5e;
  box-shadow: 0 0 10px rgba(244, 63, 94, 0.9);
}

@keyframes pulseDot {

  0%,
  100% {
    transform: scale(1);
    opacity: 1;
  }

  50% {
    transform: scale(1.35);
    opacity: 0.65;
  }
}

.ver-pill {
  font-size: 0.72rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #e0e7ff;
  background: rgba(99, 102, 241, 0.28);
  border: 1px solid rgba(129, 140, 248, 0.45);
  padding: 3px 9px;
  border-radius: 6px;
  font-weight: 700;
}

/* ==================== 三栏主体网格布局 (Left | Center | Right) ==================== */
.workbench-body {
  flex: 1;
  display: grid;
  grid-template-columns: 336px minmax(460px, 1fr) 416px;
  gap: 14px;
  padding: 14px;
  min-height: 0;
  overflow: hidden;
}

/* 左栏：参数控制区 */
.left-pane {
  display: flex;
  flex-direction: column;
  gap: 11px;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 2px;
  min-height: 0;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

/* 彻底隐藏左栏、右栏分类胶囊框、右栏细节列表与自定义下拉框的灰白色滚动条，保留丝滑滚轮体验 */
.left-pane::-webkit-scrollbar,
.cat-pills-bar::-webkit-scrollbar,
.right-options-scroll::-webkit-scrollbar,
.studio-dropdown-menu::-webkit-scrollbar,
.preview-strip::-webkit-scrollbar {
  width: 0 !important;
  height: 0 !important;
  display: none !important;
}

.console-textarea {
  scrollbar-width: thin;
  scrollbar-color: rgba(148, 163, 184, 0.25) transparent;
}

.console-textarea::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

.console-textarea::-webkit-scrollbar-track {
  background: transparent;
}

.console-textarea::-webkit-scrollbar-thumb {
  background: rgba(148, 163, 184, 0.25);
  border-radius: 4px;
}

/* 通用卡片容器 */
.card {
  position: relative;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  padding: 12px 13px;
  flex-shrink: 0;
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.18);
}

.card.card-dropdown-active {
  z-index: 60;
}

.card-hd {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.step-badge {
  font-size: 0.68rem;
  font-weight: 800;
  font-family: ui-monospace, SFMono-Regular, monospace;
  color: #ffffff;
  background: linear-gradient(135deg, #6366f1, #38bdf8);
  padding: 2px 7px;
  border-radius: 6px;
}

.card-title {
  font-size: 0.85rem;
  font-weight: 700;
  color: #ffffff;
}

.card-hint {
  margin-left: auto;
  font-size: 0.71rem;
  color: var(--text-sec);
}

.mini-link-btn {
  margin-left: auto;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: var(--text-sec);
  font-size: 0.7rem;
  padding: 2px 8px;
  border-radius: 6px;
  cursor: pointer;
}

.mini-link-btn:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.15);
}

/* 风格选择胶囊 */
.style-pills {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin-bottom: 10px;
}

.style-pill {
  padding: 7px 6px;
  border-radius: 9px;
  border: 1px solid var(--border-subtle);
  background: rgba(35, 44, 64, 0.75);
  color: var(--text-sec);
  font-size: 0.77rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
  text-align: center;
}

.style-pill:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}

.style-pill.active {
  background: linear-gradient(135deg,
      rgba(99, 102, 241, 0.42),
      rgba(56, 189, 248, 0.32));
  border-color: var(--border-highlight);
  color: #ffffff;
  box-shadow: 0 3px 12px rgba(99, 102, 241, 0.25);
}

/* 表单控件 */
.field-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
  min-width: 0;
  max-width: 100%;
}

.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.field-label {
  font-size: 0.72rem;
  color: var(--text-sec);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.protocol-tag {
  font-size: 0.67rem;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.16);
  padding: 1px 6px;
  border-radius: 4px;
}

.model-sub-info {
  font-size: 0.68rem;
  color: var(--text-muted);
  margin-top: 2px;
}

.ctrl-select {
  color-scheme: dark;
  width: 100%;
  min-width: 0;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input);
  color: var(--text-main);
  font-size: 0.78rem;
  outline: none;
  transition: border-color 0.15s;
}

.ctrl-select:focus {
  border-color: var(--accent-bright);
}

.ctrl-select option,
.ctrl-select optgroup {
  background-color: #1e273a;
  color: var(--text-main);
}

/* 左栏 03 自定义暗色无滚动条下拉菜单（严格锁定列宽防撑开错位） */
.studio-dropdown {
  position: relative;
  width: 100%;
  min-width: 0;
  max-width: 100%;
}

.studio-dropdown.open {
  z-index: 70;
}

.studio-dropdown-trigger {
  width: 100%;
  min-width: 0;
  max-width: 100%;
  height: 33px;
  padding: 0 9px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input);
  color: var(--text-main);
  font-family: inherit;
  font-size: 0.78rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  cursor: pointer;
  outline: none;
  transition: border-color 0.15s ease, background-color 0.15s ease;
  text-align: left;
  overflow: hidden;
  box-sizing: border-box;
}

.studio-dropdown-trigger:hover,
.studio-dropdown.open .studio-dropdown-trigger {
  border-color: var(--accent-bright);
  background: rgba(39, 50, 74, 0.95);
}

.studio-dropdown-label {
  flex: 1 1 0%;
  width: 0;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: block;
}

.studio-dropdown-arrow {
  font-size: 0.72rem;
  color: var(--text-sec);
  flex-shrink: 0;
  transition: transform 0.18s ease;
}

.studio-dropdown.open .studio-dropdown-arrow {
  transform: rotate(180deg);
  color: #ffffff;
}

.studio-dropdown-menu {
  position: absolute;
  top: calc(100% + 5px);
  left: 0;
  width: calc(200% + 8px);
  max-height: 260px;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
  background: #1e273b;
  border: 1px solid rgba(129, 140, 248, 0.55);
  border-radius: 10px;
  padding: 5px;
  z-index: 120;
  box-shadow: 0 14px 34px rgba(7, 11, 20, 0.78);
}

/* 右侧列（第 2、4 项）的下拉菜单向右对齐，确保与整个两列网格左右边缘完全齐平 */
.regular-slots-grid > .field-item:nth-child(2n) .studio-dropdown-menu {
  left: auto;
  right: 0;
}

/* 第二行（第 3、4 项：摄影器材/胶片色调）向上展开，防止触碰左栏底部边界被截断 */
.regular-slots-grid > .field-item:nth-child(n + 3) .studio-dropdown-menu {
  top: auto;
  bottom: calc(100% + 5px);
}

.studio-dropdown-group {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid rgba(226, 232, 240, 0.08);
}

.studio-dropdown-group:first-of-type {
  margin-top: 2px;
}

.studio-dropdown-group-title {
  padding: 3px 8px;
  font-size: 0.67rem;
  font-weight: 700;
  color: #93c5fd;
  letter-spacing: 0.2px;
}

.studio-dropdown-item {
  width: 100%;
  padding: 6px 9px;
  border-radius: 7px;
  border: none;
  background: transparent;
  color: var(--text-sec);
  font-family: inherit;
  font-size: 0.74rem;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  transition: all 0.12s ease;
}

.studio-dropdown-item:hover:not(.disabled) {
  background: rgba(99, 102, 241, 0.22);
  color: #ffffff;
}

.studio-dropdown-item.active {
  background: linear-gradient(135deg, rgba(99, 102, 241, 0.42), rgba(56, 189, 248, 0.25));
  color: #ffffff;
  font-weight: 700;
}

.studio-dropdown-item.disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.dd-item-txt {
  flex: 1;
  min-width: 0;
  line-height: 1.35;
}

.dd-check {
  color: #38bdf8;
  font-weight: 900;
  font-size: 0.72rem;
  flex-shrink: 0;
}

.dropdown-fade-enter-active,
.dropdown-fade-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}

.dropdown-fade-enter-from,
.dropdown-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

/* 画幅比例与罩杯快捷胶囊 */
.ratio-pills {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
}

.ratio-pill,
.cup-pill {
  padding: 5px 4px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.15);
  background: var(--bg-input);
  color: var(--text-sec);
  font-size: 0.73rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.14s;
}

.ratio-pill:hover,
.cup-pill:hover {
  color: #ffffff;
  border-color: rgba(255, 255, 255, 0.3);
}

.ratio-pill.active,
.cup-pill.active {
  background: rgba(99, 102, 241, 0.38);
  border-color: #818cf8;
  color: #ffffff;
  font-weight: 700;
}

.cup-pills {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 4px;
}

.grid-2col,
.regular-slots-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
  align-items: end;
}

/* 04 垫图上传 */
.upload-row {
  display: flex;
  gap: 8px;
  align-items: stretch;
}

.upload-trigger {
  flex: 1;
  border: 1px dashed rgba(203, 213, 225, 0.32);
  background: rgba(35, 44, 64, 0.55);
  border-radius: 10px;
  padding: 8px 11px;
  display: flex;
  align-items: center;
  gap: 9px;
  cursor: pointer;
  transition: all 0.15s;
}

.upload-trigger:hover {
  border-color: var(--accent-cyan);
  background: rgba(56, 189, 248, 0.1);
}

.upload-icon {
  font-size: 1.15rem;
}

.upload-text-col {
  display: flex;
  flex-direction: column;
}

.upload-main-txt {
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--text-main);
}

.upload-sub-txt {
  font-size: 0.67rem;
  color: var(--text-muted);
}

.clear-img-btn {
  padding: 0 11px;
  border-radius: 9px;
  border: 1px solid rgba(244, 63, 94, 0.4);
  background: rgba(244, 63, 94, 0.15);
  color: #fda4af;
  font-size: 0.74rem;
  cursor: pointer;
}

.preview-strip {
  display: flex;
  gap: 7px;
  margin-top: 8px;
  overflow-x: auto;
  padding-bottom: 2px;
}

.preview-thumb {
  position: relative;
  width: 48px;
  height: 48px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.22);
  flex-shrink: 0;
}

.preview-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.thumb-del {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.85);
  color: #fff;
  border: none;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}

/* ==================== 中栏：上下分栏 (上大画布 + 下小提示词) ==================== */
.center-pane {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* 中栏上部：大画布卡片 (占比约 68%) */
.canvas-stage-card {
  flex: 1 1 68%;
  min-height: 0;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: 16px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.22);
}

.canvas-header {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-subtle);
  background: rgba(38, 48, 68, 0.75);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.canvas-header-left {
  display: flex;
  align-items: center;
  gap: 9px;
}

.stage-indicator {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent-cyan);
  box-shadow: 0 0 8px var(--accent-cyan);
}

.canvas-title {
  font-size: 0.88rem;
  font-weight: 700;
  color: #ffffff;
}

.canvas-meta-pill {
  font-size: 0.72rem;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.3);
  padding: 2px 9px;
  border-radius: 999px;
}

.canvas-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.demo-state-select {
  padding: 5px 9px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.2);
  background: rgba(35, 44, 64, 0.9);
  color: var(--text-sec);
  font-size: 0.72rem;
  outline: none;
  cursor: pointer;
}

.canvas-tool-btn {
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.22);
  background: rgba(255, 255, 255, 0.09);
  color: #ffffff;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
}

.canvas-tool-btn:hover {
  background: rgba(255, 255, 255, 0.18);
}

.canvas-tool-btn.download-accent {
  background: rgba(16, 185, 129, 0.22);
  border-color: rgba(16, 185, 129, 0.5);
  color: #a7f3d0;
}

.canvas-tool-btn.download-accent:hover {
  background: rgba(16, 185, 129, 0.35);
  color: #ffffff;
}

.primary-render-btn {
  padding: 7px 16px;
  border-radius: 9px;
  border: 1px solid rgba(129, 140, 248, 0.6);
  background: linear-gradient(135deg, #6366f1 0%, #3b82f6 55%, #0ea5e9 100%);
  color: #ffffff;
  font-size: 0.8rem;
  font-weight: 700;
  cursor: pointer;
  box-shadow: 0 4px 14px rgba(99, 102, 241, 0.4);
  transition: all 0.16s ease;
}

.primary-render-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 6px 18px rgba(56, 189, 248, 0.5);
}

.primary-render-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

/* 画布主视口背景（明快棋盘微网格） */
.canvas-viewport {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background:
    radial-gradient(circle at center,
      rgba(56, 189, 248, 0.08),
      transparent 65%),
    linear-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
  background-size:
    100% 100%,
    24px 24px,
    24px 24px;
  background-color: #222b3e;
  overflow: hidden;
}

/* 过渡动画 Vue Transition */
.canvas-fade-enter-active,
.canvas-fade-leave-active {
  transition:
    opacity 0.25s ease,
    transform 0.25s ease;
}

.canvas-fade-enter-from,
.canvas-fade-leave-to {
  opacity: 0;
  transform: scale(0.98);
}

/* ==================== 画布状态 1：生图过渡动画 ==================== */
.canvas-loading-stage {
  display: flex;
  align-items: center;
  gap: 28px;
  max-width: 760px;
  width: 100%;
  justify-content: center;
  padding: 12px;
}

.optical-scanner-frame {
  position: relative;
  border-radius: 14px;
  background: rgba(30, 41, 59, 0.78);
  border: 1px solid rgba(129, 140, 248, 0.45);
  box-shadow: 0 0 32px rgba(99, 102, 241, 0.25) inset;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
}

.scanner-laser {
  position: absolute;
  left: 0;
  right: 0;
  height: 3px;
  background: linear-gradient(90deg,
      transparent,
      #38bdf8,
      #818cf8,
      #38bdf8,
      transparent);
  box-shadow: 0 0 16px #38bdf8;
  animation: laserScan 2.6s ease-in-out infinite;
}

@keyframes laserScan {
  0% {
    top: 6%;
    opacity: 0.4;
  }

  50% {
    top: 92%;
    opacity: 1;
  }

  100% {
    top: 6%;
    opacity: 0.4;
  }
}

.orbital-aperture {
  position: relative;
  width: 112px;
  height: 112px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ring {
  position: absolute;
  border-radius: 50%;
  border: 2px solid transparent;
}

.ring-1 {
  width: 108px;
  height: 108px;
  border-top-color: #818cf8;
  border-right-color: rgba(129, 140, 248, 0.3);
  animation: spinRing 2.2s linear infinite;
}

.ring-2 {
  width: 84px;
  height: 84px;
  border-bottom-color: #38bdf8;
  border-left-color: rgba(56, 189, 248, 0.35);
  animation: spinRingReverse 1.8s linear infinite;
}

.ring-3 {
  width: 62px;
  height: 62px;
  border-top-color: #34d399;
  animation: spinRing 1.4s linear infinite;
}

@keyframes spinRing {
  to {
    transform: rotate(360deg);
  }
}

@keyframes spinRingReverse {
  to {
    transform: rotate(-360deg);
  }
}

.aperture-core {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.86rem;
  font-weight: 800;
  color: #ffffff;
}

.loading-status-box {
  flex: 1;
  max-width: 380px;
  background: rgba(45, 56, 80, 0.85);
  border: 1px solid rgba(226, 232, 240, 0.16);
  border-radius: 14px;
  padding: 18px 20px;
}

.stage-step-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}

.stage-step-badge {
  font-size: 0.7rem;
  font-weight: 800;
  color: #38bdf8;
  background: rgba(56, 189, 248, 0.16);
  padding: 2px 8px;
  border-radius: 6px;
}

.stage-percent {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.82rem;
  font-weight: 700;
  color: #e0e7ff;
}

.loading-stage-title {
  margin: 4px 0 6px;
  font-size: 0.95rem;
  color: #ffffff;
}

.loading-stage-sub {
  margin: 0 0 12px;
  font-size: 0.76rem;
  color: var(--text-sec);
  line-height: 1.45;
}

.progress-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.55);
  overflow: hidden;
  margin-bottom: 12px;
}

.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #6366f1, #38bdf8, #34d399);
  transition: width 0.3s ease;
}

.loading-combo-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}

.l-tag {
  font-size: 0.7rem;
  color: var(--text-sec);
  background: rgba(255, 255, 255, 0.07);
  padding: 3px 8px;
  border-radius: 6px;
}

.abort-render-btn {
  padding: 5px 12px;
  border-radius: 7px;
  border: 1px solid rgba(244, 63, 94, 0.45);
  background: rgba(244, 63, 94, 0.14);
  color: #fecdd3;
  font-size: 0.73rem;
  cursor: pointer;
}

.abort-render-btn:hover {
  background: rgba(244, 63, 94, 0.28);
  color: #ffffff;
}

/* ==================== 画布状态 2：全方位错误诊断面板 ==================== */
.canvas-error-stage {
  width: 100%;
  max-width: 620px;
  padding: 8px;
}

.error-diag-card {
  background: rgba(44, 54, 78, 0.96);
  border: 1px solid rgba(244, 63, 94, 0.45);
  border-radius: 16px;
  padding: 18px 20px;
  box-shadow: 0 18px 42px rgba(15, 23, 42, 0.45);
}

.error-diag-card.err-theme-insufficient_balance,
.error-diag-card.err-theme-rate_limited {
  border-color: rgba(245, 158, 11, 0.55);
}

.error-diag-card.err-theme-timeout {
  border-color: rgba(56, 189, 248, 0.55);
}

.err-card-top {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
}

.err-icon-wrap {
  width: 42px;
  height: 42px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.08);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.4rem;
  flex-shrink: 0;
}

.err-head-info {
  flex: 1;
}

.err-code-badge {
  display: inline-block;
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.67rem;
  font-weight: 800;
  color: #fda4af;
  background: rgba(244, 63, 94, 0.18);
  padding: 2px 7px;
  border-radius: 5px;
  margin-bottom: 3px;
}

.err-title {
  margin: 0;
  font-size: 0.98rem;
  color: #ffffff;
}

.err-close-x {
  background: transparent;
  border: none;
  color: var(--text-muted);
  font-size: 1.3rem;
  cursor: pointer;
}

.err-desc {
  margin: 0 0 12px;
  font-size: 0.8rem;
  color: #e2e8f0;
  line-height: 1.5;
}

.err-tips-box {
  background: rgba(30, 39, 56, 0.78);
  border: 1px solid rgba(226, 232, 240, 0.12);
  border-radius: 10px;
  padding: 10px 13px;
  margin-bottom: 12px;
}

.err-tips-hd {
  font-size: 0.74rem;
  font-weight: 700;
  color: #bae6fd;
  margin-bottom: 5px;
}

.err-tips-list {
  margin: 0;
  padding-left: 18px;
  font-size: 0.74rem;
  color: var(--text-sec);
  line-height: 1.55;
}

.err-detail-section {
  margin-bottom: 12px;
}

.err-detail-toggle {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 0.72rem;
  cursor: pointer;
  padding: 0;
}

.err-detail-toggle:hover {
  color: #ffffff;
}

.err-raw-pre {
  margin-top: 6px;
  padding: 8px 10px;
  border-radius: 8px;
  background: #192030;
  color: #cbd5e1;
  font-size: 0.69rem;
  max-height: 90px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
}

.err-actions-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.err-action-btn {
  padding: 7px 13px;
  border-radius: 8px;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid transparent;
  transition: all 0.15s;
}

.err-action-btn.primary {
  background: var(--accent);
  color: #ffffff;
}

.err-action-btn.accent {
  background: rgba(56, 189, 248, 0.2);
  border-color: rgba(56, 189, 248, 0.45);
  color: #bae6fd;
}

.err-action-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-sec);
}

/* ==================== 画布状态 3：生图完成展示与悬浮操作坞 ==================== */
.canvas-result-stage {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 0;
}

.image-showcase-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.rendered-main-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: 12px;
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.45);
  cursor: zoom-in;
  border: 1px solid rgba(255, 255, 255, 0.16);
}

.floating-image-dock {
  position: absolute;
  bottom: 12px;
  display: flex;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 12px;
  background: rgba(30, 39, 56, 0.88);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  opacity: 0.94;
  transition: opacity 0.2s;
}

.image-showcase-wrap:hover .floating-image-dock {
  opacity: 1;
}

.dock-btn {
  padding: 5px 11px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.09);
  color: #ffffff;
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
}

.dock-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.dock-btn.primary {
  background: linear-gradient(135deg, #10b981, #059669);
  border-color: rgba(16, 185, 129, 0.6);
}

.dock-btn.danger:hover {
  background: rgba(244, 63, 94, 0.35);
}

.result-telemetry-bar {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 12px;
  border-radius: 8px;
  background: rgba(35, 44, 64, 0.78);
  font-size: 0.72rem;
  color: var(--text-sec);
  flex-shrink: 0;
}

/* ==================== 画布状态 4：空闲动态画幅取景框 ==================== */
.canvas-idle-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
}

.viewfinder-preview-box {
  position: relative;
  border-radius: 14px;
  border: 1px dashed rgba(148, 163, 184, 0.45);
  background: rgba(42, 53, 76, 0.55);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 16px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.viewfinder-preview-box:hover {
  border-color: var(--accent-cyan);
  background: rgba(53, 67, 96, 0.72);
  transform: translateY(-2px);
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.35);
}

.corner-mark {
  position: absolute;
  width: 12px;
  height: 12px;
  border-color: var(--accent-cyan);
  border-style: solid;
}

.corner-mark.tl {
  top: 8px;
  left: 8px;
  border-width: 2px 0 0 2px;
}

.corner-mark.tr {
  top: 8px;
  right: 8px;
  border-width: 2px 2px 0 0;
}

.corner-mark.bl {
  bottom: 8px;
  left: 8px;
  border-width: 0 0 2px 2px;
}

.corner-mark.br {
  bottom: 8px;
  right: 8px;
  border-width: 0 2px 2px 0;
}

.vf-header-tag {
  font-size: 0.68rem;
  font-weight: 700;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.16);
  padding: 2px 8px;
  border-radius: 999px;
  margin-bottom: 8px;
}

.vf-center-icon {
  font-size: 1.7rem;
  margin-bottom: 4px;
}

.vf-title {
  font-size: 0.85rem;
  font-weight: 700;
  color: #ffffff;
}

.vf-sub {
  font-size: 0.68rem;
  color: var(--text-muted);
  margin-bottom: 10px;
}

.vf-combo-Readout {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: rgba(28, 36, 52, 0.68);
  padding: 7px 9px;
  border-radius: 8px;
}

.vf-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.69rem;
  color: var(--text-sec);
}

.vf-txt {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ==================== 中栏下部：实时组合提示词与一键复制面板 ==================== */
.prompt-console-card {
  flex: 0 0 218px;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: 16px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.18);
}

.console-header {
  padding: 8px 14px;
  border-bottom: 1px solid var(--border-subtle);
  background: rgba(38, 48, 68, 0.78);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

.console-header-left {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}

.prompt-mode-tabs {
  display: flex;
  background: rgba(25, 32, 48, 0.75);
  padding: 2px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.pm-tab {
  padding: 4px 10px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--text-sec);
  font-size: 0.73rem;
  font-weight: 600;
  cursor: pointer;
}

.pm-tab.active {
  background: rgba(99, 102, 241, 0.38);
  color: #ffffff;
}

.prompt-counter {
  font-size: 0.7rem;
  color: var(--text-muted);
  font-family: ui-monospace, SFMono-Regular, monospace;
}

.lint-ok-pill {
  font-size: 0.7rem;
  color: #6ee7b7;
  background: rgba(16, 185, 129, 0.15);
  padding: 2px 8px;
  border-radius: 999px;
}

.lint-warn-pill {
  font-size: 0.7rem;
  color: #fcd34d;
  background: rgba(245, 158, 11, 0.18);
  padding: 2px 8px;
  border-radius: 999px;
}

.console-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.console-btn {
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.2);
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-sec);
  font-size: 0.73rem;
  font-weight: 600;
  cursor: pointer;
}

.console-btn:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.15);
}

.console-copy-btn {
  padding: 5px 13px;
  border-radius: 7px;
  border: 1px solid rgba(129, 140, 248, 0.55);
  background: rgba(99, 102, 241, 0.32);
  color: #ffffff;
  font-size: 0.74rem;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s;
}

.console-copy-btn:hover {
  background: rgba(99, 102, 241, 0.5);
}

.console-copy-btn.copied {
  background: rgba(16, 185, 129, 0.38);
  border-color: rgba(16, 185, 129, 0.7);
  color: #ecfdf5;
}

.console-textarea {
  flex: 1;
  width: 100%;
  border: none;
  background: var(--bg-input);
  color: #f1f5f9;
  padding: 10px 14px;
  font-family: "JetBrains Mono", Consolas, ui-monospace, monospace;
  font-size: 0.76rem;
  line-height: 1.52;
  resize: none;
  outline: none;
}

/* ==================== 右栏：三大视觉排列组合库 (服装 / 姿态 / 场景) ==================== */
.right-pane {
  display: flex;
  flex-direction: column;
  gap: 11px;
  min-height: 0;
  overflow: hidden;
}

.combo-summary-card {
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  padding: 11px 13px;
  flex-shrink: 0;
}

.combo-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
}

.combo-rand-btn {
  padding: 3px 9px;
  border-radius: 7px;
  border: 1px solid rgba(56, 189, 248, 0.45);
  background: rgba(56, 189, 248, 0.18);
  color: #e0f2fe;
  font-size: 0.71rem;
  font-weight: 700;
  cursor: pointer;
}

.combo-rand-btn:hover {
  background: rgba(56, 189, 248, 0.32);
  color: #ffffff;
}

.active-combo-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.combo-slot-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border-radius: 8px;
  background: rgba(35, 44, 64, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.1);
  font-size: 0.74rem;
  cursor: pointer;
  transition: all 0.14s;
}

.combo-slot-pill.focusing {
  border-color: var(--accent-bright);
  background: rgba(99, 102, 241, 0.2);
}

.cs-name {
  color: var(--text-sec);
  font-weight: 600;
  flex-shrink: 0;
}

.cs-val {
  color: #ffffff;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
}

.cs-clear {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 0.9rem;
  cursor: pointer;
  padding: 0 2px;
}

.cs-clear:hover {
  color: #fda4af;
}

/* 右栏视觉库主卡片（占满剩余高度） */
.visual-library-card {
  flex: 1;
  min-height: 0;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  overflow: hidden;
}

.visual-tabs-bar {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  flex-shrink: 0;
}

.v-tab-btn {
  padding: 8px 8px;
  border-radius: 9px;
  border: 1px solid var(--border-subtle);
  background: rgba(35, 44, 64, 0.75);
  color: var(--text-sec);
  cursor: pointer;
  transition: all 0.15s;
}

.v-tab-btn:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.1);
}

.v-tab-btn.active {
  background: linear-gradient(135deg,
      rgba(99, 102, 241, 0.42),
      rgba(56, 189, 248, 0.28));
  border-color: var(--border-highlight);
  color: #ffffff;
}

.v-tab-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.76rem;
  font-weight: 700;
}

.v-tab-count {
  font-size: 0.66rem;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.45);
  color: #cbd5e1;
}

/* 搜索框 */
.visual-search-bar {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 10px;
  border-radius: 9px;
  background: var(--bg-input);
  border: 1px solid rgba(226, 232, 240, 0.16);
  flex-shrink: 0;
}

.search-ic {
  font-size: 0.8rem;
}

.visual-search-input {
  flex: 1;
  background: transparent;
  border: none;
  color: #ffffff;
  font-size: 0.76rem;
  outline: none;
}

.visual-search-input::placeholder {
  color: var(--text-muted);
}

.search-clear-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 1rem;
  cursor: pointer;
}

/* 右栏上半区 (50%)：包含 3-Tab + 搜索框 + 二级分类胶囊矩阵 */
.visual-top-zone {
  flex: 1 1 50%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-subtle);
}

/* 二级分类胶囊栏（占满上半区剩余空间，彻底移除灰白滚动条） */
.cat-pills-bar {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  gap: 6px;
  overflow-y: auto;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.cat-pill {
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid rgba(226, 232, 240, 0.14);
  background: rgba(35, 44, 64, 0.7);
  color: var(--text-sec);
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.14s;
}

.cat-pill:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.12);
}

.cat-pill.active {
  background: #6366f1;
  border-color: #818cf8;
  color: #ffffff;
}

/* 右栏下半区 (50%)：具体细节内容卡片网格（无滚动条干扰） */
.right-options-scroll {
  flex: 1 1 50%;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
  -ms-overflow-style: none;
  padding-top: 2px;
}

.options-grid-2col {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 7px;
}

.option-card {
  text-align: left;
  padding: 9px 10px;
  border-radius: 10px;
  border: 1px solid rgba(226, 232, 240, 0.13);
  background: rgba(35, 44, 64, 0.78);
  color: var(--text-main);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
  transition: all 0.14s ease;
}

.option-card:hover {
  background: var(--bg-card-hover);
  border-color: rgba(129, 140, 248, 0.45);
  transform: translateY(-1px);
}

.option-card.selected {
  background: linear-gradient(135deg,
      rgba(99, 102, 241, 0.38),
      rgba(56, 189, 248, 0.22));
  border-color: #818cf8;
  box-shadow: 0 4px 12px rgba(99, 102, 241, 0.25);
}

.opt-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}

.opt-main-title {
  font-size: 0.76rem;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.32;
}

.opt-check {
  font-size: 0.72rem;
  font-weight: 900;
  color: #38bdf8;
  flex-shrink: 0;
}

.opt-sub-title {
  font-size: 0.66rem;
  color: var(--text-sec);
  line-height: 1.25;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.empty-search-state {
  padding: 32px 16px;
  text-align: center;
  color: var(--text-muted);
  font-size: 0.78rem;
}

/* ==================== 全屏灯箱预览 Modal ==================== */
.lightbox-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: rgba(15, 21, 34, 0.92);
  backdrop-filter: blur(16px);
  display: flex;
  flex-direction: column;
}

.lightbox-topbar {
  height: 58px;
  padding: 0 24px;
  background: rgba(30, 39, 56, 0.9);
  border-bottom: 1px solid rgba(255, 255, 255, 0.14);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
}

.lb-info {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.lb-title {
  font-size: 0.95rem;
  font-weight: 700;
  color: #ffffff;
}

.lb-sub {
  font-size: 0.76rem;
  color: var(--text-sec);
}

.lb-controls {
  display: flex;
  gap: 8px;
}

.lb-btn {
  padding: 6px 13px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.09);
  color: #ffffff;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}

.lb-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.lb-btn.primary {
  background: #10b981;
  border-color: #34d399;
}

.lb-btn.close {
  background: rgba(244, 63, 94, 0.25);
  border-color: rgba(244, 63, 94, 0.5);
}

.lightbox-stage {
  flex: 1;
  overflow: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.lightbox-img {
  max-width: 92vw;
  max-height: 86vh;
  object-fit: contain;
  border-radius: 10px;
  transition: transform 0.15s ease-out;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65);
}

/* 响应式窄屏适配 */
@media (max-width: 1360px) {
  .workbench-body {
    grid-template-columns: 300px minmax(380px, 1fr) 360px;
  }

  .topbar-center-pills {
    display: none;
  }
}
</style>

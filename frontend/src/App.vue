<script setup lang="ts">
import { ref, onMounted, onUnmounted, reactive, computed, watch, watchEffect, nextTick } from "vue"
import type { BuildContext } from "./prompt/builders/types"
import { getBuilder } from "./prompt/builders/registry"
import { lintPrompt as runPromptLint, type LintIssue } from "./prompt/lint"
import {
  createEmptyTraces,
  formatTracesShortLabel,
  normalizeEnvironmentalTraces,
  type EnvironmentalTracesSelection,
} from "./prompt/builders/photography/traces"
import {
  compileModularWardrobe,
  type ModularWardrobeSelection,
  type WardrobeCatalog,
  type WardrobeItem,
  type WardrobeOutfitPreset,
  type WardrobeSlotKey,
} from "./prompt/builders/photography/wardrobe"
import {
  hexToFashionColor,
  resolveDyedWardrobeItem,
  type DyeableWardrobeSlot,
  type WardrobeColorOverrides,
} from "./prompt/builders/photography/colorDye"
import {
  getBustImpactLevel,
  type CaptureMode,
} from "./prompt/builders/photography/engine"
import type { AssetManagerDomain } from "./components/AssetManagerModal.vue"
import type { AssetManagerScope } from "./components/AssetManagerModal.vue"
import type { FacePersona } from "./components/FaceVaultView.vue"
import type { GroupedAssetGroup, GroupedAssetSlotKey } from "./components/GroupedAssetView.vue"
import ActivityRail from "./components/ActivityRail.vue"
import LaunchLobby from "./components/LaunchLobby.vue"
import LibraryView from "./components/LibraryView.vue"
import GalleryView, { type GalleryItem } from "./components/GalleryView.vue"
import LightboxModal from "./components/LightboxModal.vue"
import PackCoverPickerModal from "./components/PackCoverPickerModal.vue"
import TopbarGatewayHeader from "./components/TopbarGatewayHeader.vue"
import CanvasViewportStage from "./components/CanvasViewportStage.vue"
import PromptIslandBar from "./components/PromptIslandBar.vue"
import DeconstructModal from "./components/DeconstructModal.vue"
import CreativeCenterModal from "./components/CreativeCenterModal.vue"
import LeftControlPanel from "./components/LeftControlPanel.vue"
import RightInspirationPanel from "./components/RightInspirationPanel.vue"
import {
  VisualSlotKeys,
  type VisualSlotKey,
  visualTabsMeta,
  DEFAULT_COMPOSITIONS,
  CAMERA_HEIGHT_OPTIONS,
  EXPRESSION_OPTIONS,
  RESOLUTION_PIXEL_TABLE,
  PRIOR_SENSITIVE_KEYS,
  getCupBadgeLabel,
} from "./config/studioOptions"
import { buildRenderError, type RenderErrorState } from "./utils/renderErrors"
import {
  getDownloadFilename as buildDownloadFilename,
  downloadImageUri,
} from "./utils/imageUtils"
import { blobToDataUrl, resolveGalleryMediaDataUrl } from "./utils/galleryMedia"
import {
  extractAigcMetaFromPngBuffer,
  resolveStaticOptionValue,
  resolveSlotValueByLabelOrValue as resolveSlotValueFromOptions,
  replayModularWardrobeSnapshot,
  replayLegacyModularWardrobe,
  applyModularWardrobeReplay,
  serializeCameraDirectionForArchive,
  resolveArchiveCameraDirection,
  buildArchivePackFields,
  buildStateSnapshotPackFields,
  replayArchiveRecord,
  LEGACY_ARCHIVE_REPLAY_MESSAGE,
} from "./utils/archiveReplay"
import { randomizeVisualCombo as runSmartRandomize } from "./utils/smartRandomizer"
import { parseArchivedPath } from "./utils/copywriting"
import type { GalleryRef } from "./types/packs"
import { resolveViewBadge } from "./prompt/builders/photography/viewVisibility"
import { useDerivativePipeline } from "./composables/useDerivativePipeline"
import { useHd2dPipeline, type Hd2dSourcePayload } from "./composables/useHd2dPipeline"
import { usePackSession, WARDROBE_SLOT_KEYS } from "./composables/usePackSession"
import { useCoreState } from "./composables/useCoreState"
import {
  applyPackSelectionToForm,
  buildAtomicLockMap,
  enterPackSession,
  leavePackSession,
  resolveEscapeView,
  type AppView,
} from "./utils/lobbyWiring"
import { NO_EFFECT_ID, findPromptEffect } from "./config/promptEffects"
import { getStyleManifest } from "./config/styleManifest"
import { synthesizeCurrentSlots } from "./utils/slotSynthesis"
import {
  applyDeletionCleanupToModular,
  captureSelectionSnapshot,
  planDeletionCleanup,
} from "./utils/assetSelectionCleanup"
import GatewayConfigModal from "./components/GatewayConfigModal.vue"
import AdminUnlockModal from "./components/AdminUnlockModal.vue"
import {
  gatewayConfig,
  gatewayHeaders,
  resolveDeepseekConnected,
  setAdminToken,
} from "./composables/useGatewayConfig"
import { decidePackEntry, resolvePendingEntry } from "./utils/packEntryGate"
import { setAdminUnlockHandler } from "./api/http"

// 兼容开发模式 (Vite 5173 -> 8000) 与生产单端口托管模式
const API_BASE =
  (import.meta as any).env?.VITE_API_BASE ||
  ((import.meta as any).env?.DEV ? "http://127.0.0.1:8000" : "")

// ARC-1：归档链路最小接线，包会话仅供归档复现/写回使用（完整工作台接线属 UI-1）
const packSession = usePackSession({ apiBase: API_BASE })
// Phase 3A：Core 跨包常驻底座（与旧 /api/init 链路并行预热，UI-2 才接管左右栏渲染）
const coreState = useCoreState({ apiBase: API_BASE })

// --- 基础数据状态（专注真实摄影单引擎） ---
const globalConfig = ref<any>(null)
const currentStyleId = ref<string>("photography")
const currentManifest = ref<any>(null)
const currentSlots = ref<Record<string, any>>({})

// 右栏：三大视觉排列组合库切换 ('clothing' | 'pose' | 'scene')
const activeVisualSlot = ref<VisualSlotKey>("clothing")

// 每个视觉库当前选中的二级分类（默认 'ALL'）及搜索关键词
const activeCategoryMap = reactive<Record<VisualSlotKey, string>>({
  clothing: "ALL",
  pose: "ALL",
  scene: "ALL",
})
const visualSearchQuery = ref<string>("")

// 表单状态
const formState = reactive<Record<string, any>>({
  model: "doubao-seedream-5.5",
  realism_mode: "candid" as "candid" | "raw" | "editorial",
  capture_mode: "third_person" as CaptureMode,
  aspect_ratio: "3:4",
  image_size: "1.5K",
  shot_type: "",
  wardrobe_mode: "preset" as "preset" | "modular",
  modular_wardrobe: {
    support_mode: "default",
    inner_top: null,
    outerwear: null,
    outerwear_state: "open",
    tuck_state: "auto",
    bottom: null,
    hosiery: null,
    footwear: null,
    accessories: [],
    color_overrides: {} as WardrobeColorOverrides,
  } as ModularWardrobeSelection,
  deepseek_prior_override: null as any,
  composition: DEFAULT_COMPOSITIONS[0].value,
  body_type: "",
  cup_size: "",
  character_identity: "An East Asian female model",
  face_prompt:
    "Expressive East Asian female features with natural human facial micro-asymmetry and realistic bone structure",
  camera_height: "Eye-Level",
  camera_direction: "Three-Quarter",
  expression: EXPRESSION_OPTIONS[1].value,
  unlock_hairstyle: false,
  lens_policy: "suggest",
  // 风格特效（提示词侧叠加）：none = 原片直出
  prompt_effect: NO_EFFECT_ID as string,
  environmental_traces: createEmptyTraces(),
})

const compositionOptions = computed<Array<{ label: string; value: string }>>(() => {
  return globalConfig.value?.compositions?.length > 0
    ? globalConfig.value.compositions
    : DEFAULT_COMPOSITIONS
})

const resolvedPixelBadge = computed(() => {
  const tierMap = RESOLUTION_PIXEL_TABLE[formState.image_size] || RESOLUTION_PIXEL_TABLE["1.5K"]
  const [w, h] = tierMap[formState.aspect_ratio] || tierMap["3:4"]
  const mp = Math.round((w * h) / 10000)
  return `${w}×${h} · ${mp}万`
})

// ==================== 外界物理干扰与拟真痕迹 ====================
const tracesPopoverOpen = ref(false)

const toggleTracesPopover = () => {
  if (!tracesPopoverOpen.value) {
    openDropdownKey.value = null
    dyePopoverSlot.value = null
  }
  tracesPopoverOpen.value = !tracesPopoverOpen.value
}

const handleOpenDropdownKey = (key: string | null) => {
  openDropdownKey.value = key
  if (key) tracesPopoverOpen.value = false
}

const handleModelDropdownToggle = () => {
  openDropdownKey.value = openDropdownKey.value === "model" ? null : "model"
  if (openDropdownKey.value) tracesPopoverOpen.value = false
}

const updateEnvironmentalTraces = (next: EnvironmentalTracesSelection) => {
  formState.environmental_traces = next
  isUsingCompiled.value = false
  activeStage.value = "draft"
}

const tracesPreviewText = computed(() =>
  String((buildResult.value.meta as any)?.debug?.tracesPreview || "")
)

// 垫图状态 (Base64数组)
const refImages = ref<string[]>([])

// 画布与生图状态
const loading = ref(false)
const generatedImage = ref<string | null>(null)

// ==================== 提示词灵动岛（交互已内聚至 PromptIslandBar） ====================
const promptIslandRef = ref<InstanceType<typeof PromptIslandBar> | null>(null)

const resetManualPrompt = () => {
  compiledBlueprint.value = ""
  isUsingCompiled.value = false
  activeStage.value = "draft"
}
const isUsingCompiled = ref(false)
const lastRenderDuration = ref<string>("")
const lastRenderedModel = ref<string>("")
const lastArchivedPath = ref<string>("")
const lastArchivedFilename = ref<string>("")

// 提示词显示模式
type PromptStage = "draft" | "compiled"
const activeStage = ref<PromptStage>("draft")
const compiledBlueprint = ref("")

// 计时器与中止控制器
const elapsedSeconds = ref<number>(0)
let timerInterval: ReturnType<typeof setInterval> | null = null
let activeAbortController: AbortController | null = null

// 全屏灯箱预览状态 (Lightbox)
const lightboxOpen = ref(false)
const lightboxTarget = ref<string | null>(null)
const lightboxFilename = ref<string>("")
/** Phase 3B：灯箱来源若为作品库，则携带内部坐标用于「设为封面」 */
const lightboxGalleryRef = ref<GalleryRef | null>(null)

// ==================== 全屏视图（大厅 / 创作台 / 资产中心 / 作品库） ====================
const activeView = ref<AppView>("lobby")
// 大厅入口失败提示（进入插件包失败时留在大厅，不半进入工作台）
const lobbyEntryError = ref("")
// 作品库刷新信号：正向生图 / 衍生图归档成功后 ++，Gallery 自行重新拉取
const galleryRefreshKey = ref(0)
// 作品库是否已挂载过：首次进入后常驻（v-show），切走再切回不销毁 DOM、不重解缩略图
const galleryMounted = ref(false)

// 全网关配置状态、额度与会话用量监控状态
const gatewayOverview = ref<any>(null)
const checkingGateway = ref(false)
const gatewayPopoverOpen = ref(false)

// ==================== Phase 3D Batch 3：网关配置 / 连通门禁 / 管理员解锁 ====================
const gatewayConfigOpen = ref(false)
// 未连通时点击主题：记住目标包，保存连通后自动进入
const pendingPackId = ref<string | null>(null)
const adminUnlockOpen = ref(false)
let adminUnlockResolve: ((token: string | null) => void) | null = null

// 注册 403 ADMIN_AUTH_REQUIRED 解锁处理器：弹窗 → 解析口令 → http.ts 自动重试
setAdminUnlockHandler(
  () =>
    new Promise<string | null>(resolve => {
      adminUnlockResolve = resolve
      adminUnlockOpen.value = true
    })
)

const handleAdminUnlocked = (token: string) => {
  adminUnlockOpen.value = false
  setAdminToken(token)
  adminUnlockResolve?.(token)
  adminUnlockResolve = null
}

const handleAdminCancel = () => {
  adminUnlockOpen.value = false
  adminUnlockResolve?.(null)
  adminUnlockResolve = null
}

/** DeepSeek 依赖动作守卫：未连通时友好引导开网关配置弹窗，不白屏不报错 */
const ensureDeepseekReady = (): boolean => {
  if (resolveDeepseekConnected(gatewayOverview.value, gatewayConfig.deepseekApiKey)) return true
  gatewayConfigOpen.value = true
  return false
}

/** 传给 CanvasViewportStage：看图说话面板开启前的 DeepSeek 连通态 */
const deepseekReady = computed(() =>
  resolveDeepseekConnected(gatewayOverview.value, gatewayConfig.deepseekApiKey)
)
// ==================== 全方位错误诊断系统 ====================
const renderError = ref<RenderErrorState | null>(null)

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

const currentModelMeta = computed(() => {
  const m = String(formState.model || "").toLowerCase()
  if (m.startsWith("minimax")) {
    return {
      protocolLabel: "MiniMax 开放平台 · /v1/images",
      estSeconds: 15,
      speedTag: "H3 Image",
    }
  }
  // Doubao Seedream 5.5（Agent Plan 专属端点）及自定义方舟接入点
  return {
    protocolLabel: "Volcengine Ark Agent Plan · /api/plan/v3",
    estSeconds: 35,
    speedTag: "旗舰精修 (~30s)",
  }
})

const modelShortBadge = computed(() => {
  const m = String(formState.model || "").toLowerCase()
  if (m.startsWith("minimax")) return "H3 Image"
  if (m.includes("5-0-pro") || m.includes("5.0-pro")) return "5.0 Pro"
  if (m.includes("5-0-flash") || m.includes("5.0-flash")) return "5.0 Flash"
  if (m.includes("5-5") || m.includes("5.5")) return "5.5"
  return "Ark"
})

// 顶栏 / 加载文案用的引擎品牌名（不改变任何请求参数）
const providerBrand = computed(() =>
  String(formState.model || "").toLowerCase().startsWith("minimax") ? "MiniMax" : "火山方舟 Agent Plan"
)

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
      title: `正在连接${providerBrand.value}生图网关 (${currentModelMeta.value.protocolLabel})…`,
      sub: `目标模型：${formState.model} · ${formState.aspect_ratio} (${resolvedPixelBadge.value})`,
    }
  }
  if (loadingProgressPercent.value < 88) {
    return {
      step: 3,
      title: "上游扩散与深度视觉推理渲染中…",
      sub: `${providerBrand.value} ${providerBrand.value === "MiniMax" ? formState.model.replace(/^MiniMax-?/i, "MiniMax ") : "Doubao Seedream"} 正在合成主体光影、材质纹理与景深细节`,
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

// ==================== 自由纸娃娃双轨穿搭状态与 DeepSeek 先验交互 ====================
const wardrobeCatalog = ref<WardrobeCatalog>({
  version: "1.1.0",
  slots: {
    inner_top: [],
    outerwear: [],
    bottom: [],
    hosiery: [],
    footwear: [],
    accessories: [],
  },
  categories: {
    inner_top: [],
    outerwear: [],
    bottom: [],
    hosiery: [],
    footwear: [],
    accessories: [],
  },
  outfits: [],
})
const activeWardrobeSubSlot = ref<WardrobeSlotKey>("inner_top")
const rightPanelRef = ref<InstanceType<typeof RightInspirationPanel> | null>(null)

const slotGroupsMap = computed(() => ({
  clothing: getSlotGroups("clothing"),
  pose: getSlotGroups("pose"),
  scene: getSlotGroups("scene"),
}))

const selectedValues = computed(() => ({
  clothing: formState.clothing,
  pose: formState.pose,
  scene: formState.scene,
}))

const selectedShortLabels = computed(() => ({
  clothing: getSelectedShortLabel("clothing"),
  pose: getSelectedShortLabel("pose"),
  scene: getSelectedShortLabel("scene"),
}))

const hasSlotValues = computed(() => ({
  clothing: hasVisualSlotValue("clothing"),
  pose: hasVisualSlotValue("pose"),
  scene: hasVisualSlotValue("scene"),
}))

const assetManagerDomain = ref<AssetManagerDomain>("wardrobe")
/** Phase 3B 四作用域（DLC / Vault / Core / 当前包资产），默认当前包 */
const assetManagerScope = ref<AssetManagerScope>("pack")

// ==================== 脸模人设库（全局唯一数据源） ====================
const facePersonas = ref<FacePersona[]>([])
const faceVaultOpen = ref(false)
const activeFaceId = ref("")
const activeFaceName = ref("")
const faceLoading = ref(false)
/** 全屏资产中心「脸模人设」页的载入失败/繁忙拦截提示：studio 里的提示条在资产中心不可见，故独立透传 */
const faceActionError = ref("")

// 右柏入口：直接切到全屏资产中心视图并定位到当前 Tab 对应域
const openAssetManagerForCurrentTab = () => {
  if (activeVisualSlot.value === "clothing") {
    assetManagerDomain.value = formState.wardrobe_mode === "modular" ? "wardrobe" : "clothing"
  } else {
    assetManagerDomain.value = activeVisualSlot.value
  }
  activeView.value = "asset"
}

const selectedGroupedValuesForManager = computed<Record<GroupedAssetSlotKey, string>>(() => ({
  clothing: String(formState.clothing || ""),
  pose: String(formState.pose || ""),
  scene: String(formState.scene || ""),
}))

const handleGroupedAssetUpdated = (payload: {
  slotKey: GroupedAssetSlotKey
  groups: GroupedAssetGroup[]
  replacedValue?: { oldValue: string; newValue: string }
}) => {
  if (currentSlots.value[payload.slotKey]) {
    currentSlots.value[payload.slotKey].options = payload.groups
  }
  const curVal = String(formState[payload.slotKey] || "")
  if (payload.replacedValue && curVal === payload.replacedValue.oldValue) {
    formState[payload.slotKey] = payload.replacedValue.newValue
    clearPriorOverride()
  } else if (curVal) {
    const stillExists = payload.groups.some(g => g.options.some(o => o.value === curVal))
    if (!stillExists) {
      formState[payload.slotKey] = ""
      clearPriorOverride()
    }
  }
  const activeCat = activeCategoryMap[payload.slotKey]
  if (activeCat !== "ALL" && !payload.groups.some(g => g.label === activeCat)) {
    activeCategoryMap[payload.slotKey] = "ALL"
  }
}

const handleSelectGroupedFromManager = (payload: { slotKey: GroupedAssetSlotKey; value: string }) => {
  if (payload.slotKey === "clothing") {
    formState.wardrobe_mode = "preset"
  }
  activeVisualSlot.value = payload.slotKey
  selectSlotOption(payload.slotKey, payload.value)
}
const arbitratingPrior = ref(false)


const liveModularCompiled = computed(() =>
  compileModularWardrobe(
    formState.modular_wardrobe as ModularWardrobeSelection,
    formState.shot_type,
    formState.cup_size,
    formState.body_type,
    formState.pose,
    formState.realism_mode
  )
)

const activeOcclusionMap = computed(() => {
  if (formState.deepseek_prior_override?.occlusion_map) {
    return formState.deepseek_prior_override.occlusion_map
  }
  return liveModularCompiled.value.occlusionMap
})

const wornWardrobeIdMap = computed<Record<WardrobeSlotKey, string[]>>(() => {
  const mw = formState.modular_wardrobe as ModularWardrobeSelection
  return {
    inner_top: mw.inner_top ? [mw.inner_top.id] : [],
    outerwear: mw.outerwear ? [mw.outerwear.id] : [],
    bottom: mw.bottom ? [mw.bottom.id] : [],
    hosiery: mw.hosiery ? [mw.hosiery.id] : [],
    footwear: mw.footwear ? [mw.footwear.id] : [],
    accessories: mw.accessories.map(a => a.id),
  }
})

const handleAssetCatalogUpdated = (payload: {
  slots: Record<WardrobeSlotKey, WardrobeItem[]>
  categories: Record<WardrobeSlotKey, string[]>
  outfits?: WardrobeOutfitPreset[]
}) => {
  wardrobeCatalog.value.slots = payload.slots
  wardrobeCatalog.value.categories = payload.categories
  if (Array.isArray(payload.outfits)) {
    wardrobeCatalog.value.outfits = payload.outfits
  }
  const mw = formState.modular_wardrobe as ModularWardrobeSelection
  const singleSlots: Array<Exclude<WardrobeSlotKey, "accessories">> = [
    "inner_top",
    "outerwear",
    "bottom",
    "hosiery",
    "footwear",
  ]
  for (const s of singleSlots) {
    const cur = mw[s]
    if (cur) {
      const updated = (payload.slots[s] || []).find(x => x.id === cur.id) || null
      mw[s] = updated
      if (s === "outerwear" && !updated) mw.outerwear_state = "none"
      if (!updated && mw.color_overrides?.[s]) {
        delete mw.color_overrides[s]
      }
    }
  }
  mw.accessories = mw.accessories
    .map(a => (payload.slots.accessories || []).find(x => x.id === a.id))
    .filter((x): x is WardrobeItem => Boolean(x))
  clearPriorOverride()
}

const handleModalEquipItem = (payload: { slot: WardrobeSlotKey; item: WardrobeItem }) => {
  formState.wardrobe_mode = "modular"
  activeVisualSlot.value = "clothing"
  activeWardrobeSubSlot.value = payload.slot
  toggleWardrobeItem(payload.slot, payload.item)
}

const handleOpenAiFromManager = (payload: { slot: WardrobeSlotKey }) => {
  activeWardrobeSubSlot.value = payload.slot
  openDeconstructModal("image")
}

// ==================== Phase 3：视觉缩略图 & 套装预设收藏 ====================
const applyOutfitPreset = (outfit: WardrobeOutfitPreset) => {
  const slots = wardrobeCatalog.value.slots
  const mw = formState.modular_wardrobe as ModularWardrobeSelection
  formState.wardrobe_mode = "modular"
  activeVisualSlot.value = "clothing"
  mw.support_mode = outfit.support_mode || "default"
  mw.outerwear_state = outfit.outerwear_state || "open"
  mw.tuck_state = outfit.tuck_state || "auto"
  mw.inner_top = slots.inner_top.find(x => x.id === outfit.inner_top_id) || null
  mw.outerwear = slots.outerwear.find(x => x.id === outfit.outerwear_id) || null
  mw.bottom = slots.bottom.find(x => x.id === outfit.bottom_id) || null
  mw.hosiery = slots.hosiery.find(x => x.id === outfit.hosiery_id) || null
  mw.footwear = slots.footwear.find(x => x.id === outfit.footwear_id) || null
  mw.accessories = (outfit.accessory_ids || [])
    .map(id => slots.accessories.find(x => x.id === id))
    .filter((x): x is WardrobeItem => Boolean(x))
  mw.color_overrides = outfit.color_overrides ? { ...outfit.color_overrides } : {}
  dyePopoverSlot.value = null
  clearPriorOverride()
  showImportReplayMsg(`👗 已一键换装「${outfit.label}」`)
}

const clearPriorOverride = () => {
  formState.deepseek_prior_override = null
  isUsingCompiled.value = false
  activeStage.value = "draft"
}

// ==================== 可视化衣物自由调色盘状态与逻辑 ====================
const DYEABLE_SLOTS: DyeableWardrobeSlot[] = [
  "inner_top",
  "outerwear",
  "bottom",
  "hosiery",
  "footwear",
]

const isDyeableSlot = (slot: WardrobeSlotKey): slot is DyeableWardrobeSlot =>
  (DYEABLE_SLOTS as string[]).includes(slot)

const dyePopoverSlot = ref<DyeableWardrobeSlot | null>(null)

// ==================== 右栏回传事件编排 ====================
const handleWearStateUpdate = (
  field: "support_mode" | "outerwear_state" | "tuck_state",
  value: string
) => {
  const mw = formState.modular_wardrobe as ModularWardrobeSelection
  ; (mw as any)[field] = value
  clearPriorOverride()
}

const handleOutfitSaved = (payload: { outfits: WardrobeOutfitPreset[]; label: string }) => {
  wardrobeCatalog.value.outfits = payload.outfits
  showImportReplayMsg(`👗 已收藏套装「${payload.label}」`)
}

const handleApplyRecommendedScene = (payload: {
  label: string
  shortLabel: string
  value: string
}) => {
  formState.scene = payload.value
  activeCategoryMap.scene = "ALL"
  clearPriorOverride()
  showImportReplayMsg(`✨ 已切换至配套场景「${payload.shortLabel}」`)
}

const openDyePopover = (slot: DyeableWardrobeSlot) => {
  tracesPopoverOpen.value = false
  activeWardrobeSubSlot.value = slot
  dyePopoverSlot.value = dyePopoverSlot.value === slot ? null : slot
}

const applyDyeHex = (slot: DyeableWardrobeSlot, hex: string) => {
  const mw = formState.modular_wardrobe as ModularWardrobeSelection
  if (!mw.color_overrides) mw.color_overrides = {}
  mw.color_overrides[slot] = hexToFashionColor(hex)
  clearPriorOverride()
}

const clearSlotDye = (slot: DyeableWardrobeSlot) => {
  const mw = formState.modular_wardrobe as ModularWardrobeSelection
  if (mw.color_overrides && mw.color_overrides[slot]) {
    delete mw.color_overrides[slot]
    clearPriorOverride()
  }
}

const toggleWardrobeItem = (slot: WardrobeSlotKey, item: WardrobeItem) => {
  const mw = formState.modular_wardrobe as ModularWardrobeSelection
  if (slot === "accessories") {
    const idx = mw.accessories.findIndex(a => a.id === item.id)
    if (idx >= 0) {
      mw.accessories.splice(idx, 1)
    } else {
      const zone = String(item.meta?.zone || "")
      if (zone) {
        const sameZoneIdx = mw.accessories.findIndex(a => String(a.meta?.zone || "") === zone)
        if (sameZoneIdx >= 0) {
          mw.accessories.splice(sameZoneIdx, 1, item)
          clearPriorOverride()
          return
        }
      }
      if (mw.accessories.length < 4) {
        mw.accessories.push(item)
      }
    }
  } else {
    mw[slot] = mw[slot]?.id === item.id ? null : item
    if (slot === "outerwear" && mw.outerwear && mw.outerwear_state === "none") {
      mw.outerwear_state = "open"
    }
    if (isDyeableSlot(slot) && mw.color_overrides?.[slot]) {
      delete mw.color_overrides[slot]
    }
    if (dyePopoverSlot.value === slot && !mw[slot]) {
      dyePopoverSlot.value = null
    }
  }
  clearPriorOverride()
}

const setWardrobeMode = (mode: "preset" | "modular") => {
  formState.wardrobe_mode = mode
  if (mode === "preset") dyePopoverSlot.value = null
  clearPriorOverride()
}

const runDeepSeekPriorArbitration = async () => {
  if (arbitratingPrior.value) return
  if (!ensureDeepseekReady()) return
  arbitratingPrior.value = true
  try {
    const mw = formState.modular_wardrobe as ModularWardrobeSelection
    const bustImpact = formState.cup_size ? getBustImpactLevel(formState.cup_size) : "moderate"
    const compactCupTier =
      bustImpact === "minimal"
        ? "minimal_low_profile"
        : bustImpact === "compact"
          ? "compact_modest"
          : bustImpact === "moderate"
            ? "medium_full"
            : bustImpact === "broad"
              ? "generous_high_volume"
              : "abundant_heavy_volume"
    const compactBodyTier = /plump|voluptuous|gravure|full-figured|fleshy/i.test(
      formState.body_type || ""
    )
      ? "curvy_full"
      : /soft feminine/i.test(formState.body_type || "")
        ? "soft_feminine"
        : /slender|slim|petite|lean/i.test(formState.body_type || "")
          ? "slender"
          : "balanced"
    const res = await fetch(`${API_BASE}/api/prior/arbitrate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shot_type: formState.shot_type,
        body_type: compactBodyTier,
        cup_size: compactCupTier,
        support_mode: mw.support_mode,
        realism_mode: formState.realism_mode,
        inner_top: resolveDyedWardrobeItem(mw.inner_top, mw.color_overrides?.inner_top),
        outerwear: resolveDyedWardrobeItem(mw.outerwear, mw.color_overrides?.outerwear),
        outerwear_state: mw.outerwear ? mw.outerwear_state : "none",
        tuck_state: mw.tuck_state,
        bottom: resolveDyedWardrobeItem(mw.bottom, mw.color_overrides?.bottom),
        hosiery: resolveDyedWardrobeItem(mw.hosiery, mw.color_overrides?.hosiery),
        footwear: resolveDyedWardrobeItem(mw.footwear, mw.color_overrides?.footwear),
        accessories: mw.accessories,
        pose: formState.pose,
        scene: formState.scene,
        lighting: formState.lighting,
        expression: formState.expression,
        camera_direction: formState.camera_direction,
      }),
    })
    const data = await res.json()
    if (data?.status === "success" && data?.data) {
      formState.deepseek_prior_override = data.data
      isUsingCompiled.value = false
      activeStage.value = "draft"
      fetchGatewayOverview()
    } else {
      formState.deepseek_prior_override = null
    }
  } catch (e: any) {
    formState.deepseek_prior_override = null
  } finally {
    arbitratingPrior.value = false
  }
}

// ==================== 「✨ AI 添新衣」文字 / 看图拆衣双模式解构弹窗 ====================
const deconstructModalOpen = ref(false)
const deconstructInitialTab = ref<"image" | "text" | "scene">("image")
const deconstructInitialSlot = ref<WardrobeSlotKey>("inner_top")

const openDeconstructModal = (initialTab?: "image" | "text" | "scene" | MouseEvent) => {
  if (!ensureDeepseekReady()) return
  const tab =
    initialTab === "image" || initialTab === "text" || initialTab === "scene"
      ? initialTab
      : activeVisualSlot.value === "scene"
        ? "scene"
        : "image"
  deconstructInitialTab.value = tab
  deconstructInitialSlot.value = activeWardrobeSubSlot.value
  deconstructModalOpen.value = true
}

// ==================== 解构弹窗回传事件编排（写入资产目录与纸娃娃） ====================
const handleDeconstructBatchSaved = (payload: {
  slots: any
  categories?: any
  saved?: Array<{ slot: WardrobeSlotKey; item: WardrobeItem }>
  equipNow: boolean
}) => {
  wardrobeCatalog.value.slots = payload.slots
  if (payload.categories) wardrobeCatalog.value.categories = payload.categories
  if (payload.equipNow && Array.isArray(payload.saved)) {
    formState.wardrobe_mode = "modular"
    const mw = formState.modular_wardrobe as ModularWardrobeSelection
    for (const entry of payload.saved) {
      if (entry.slot === "accessories") {
        if (!mw.accessories.some(a => a.id === entry.item.id)) {
          if (mw.accessories.length >= 4) mw.accessories.shift()
          mw.accessories.push(entry.item)
        }
      } else {
        mw[entry.slot] = entry.item
        // 换装后旧染色对不上新单品，必须清理对应可染色槽位的 color_overrides
        if (isDyeableSlot(entry.slot) && mw.color_overrides?.[entry.slot]) {
          delete mw.color_overrides[entry.slot]
        }
        if (entry.slot === "outerwear" && mw.outerwear_state === "none") {
          mw.outerwear_state = "open"
        }
      }
    }
    if (payload.saved[0]?.slot) {
      activeWardrobeSubSlot.value = payload.saved[0].slot
    }
    clearPriorOverride()
  }
  deconstructModalOpen.value = false
}

const handleDeconstructItemSaved = (payload: {
  slot: WardrobeSlotKey
  item: WardrobeItem
  slots: any
  categories?: any
}) => {
  wardrobeCatalog.value.slots = payload.slots
  if (payload.categories) wardrobeCatalog.value.categories = payload.categories
  formState.wardrobe_mode = "modular"
  activeWardrobeSubSlot.value = payload.slot
  const mw = formState.modular_wardrobe as ModularWardrobeSelection
  if (payload.slot === "accessories") {
    if (mw.accessories.length >= 4) mw.accessories.shift()
    mw.accessories.push(payload.item)
  } else {
    mw[payload.slot] = payload.item
    // 换装后旧染色对不上新单品，必须清理对应可染色槽位的 color_overrides
    if (isDyeableSlot(payload.slot) && mw.color_overrides?.[payload.slot]) {
      delete mw.color_overrides[payload.slot]
    }
    if (payload.slot === "outerwear" && mw.outerwear_state === "none") {
      mw.outerwear_state = "open"
    }
  }
  clearPriorOverride()
  deconstructModalOpen.value = false
}

const handleDeconstructSceneSaved = (payload: {
  groups: any
  item: any
  applyNow: boolean
  label: string
}) => {
  handleGroupedAssetUpdated({ slotKey: "scene", groups: payload.groups })
  if (payload.applyNow) {
    formState.scene = payload.item.value
    activeVisualSlot.value = "scene"
    activeCategoryMap.scene = "ALL"
    clearPriorOverride()
  }
  deconstructModalOpen.value = false
  showImportReplayMsg(
    payload.applyNow
      ? `🏞️ 新场景「${payload.label}」已入库并应用`
      : `🏞️ 新场景「${payload.label}」已入库`
  )
}

// Phase 3B：解构入库统一写 Vault → 更新网关用量并给出成功提示（不触碰包内资产）
const handleDeconstructVaultSaved = (payload: { kind: "item" | "scene"; count: number }) => {
  fetchGatewayOverview()
  showImportReplayMsg(
    payload.kind === "item"
      ? `🗄️ ${payload.count} 件单品已存入全局 Vault`
      : `🗄️ ${payload.count} 个场景已存入全局 Vault`
  )
}

// 一键跳转资产中心 · 全局仓库作用域
const openVaultScope = () => {
  deconstructModalOpen.value = false
  assetManagerScope.value = "vault"
  assetManagerDomain.value = "wardrobe"
  activeView.value = "asset"
}

const getSelectedShortLabel = (slotKey: string): string => {  if (
    slotKey === "clothing" &&
    currentStyleId.value === "photography" &&
    formState.wardrobe_mode === "modular"
  ) {
    const mw = formState.modular_wardrobe as ModularWardrobeSelection
    const fmt = (slot: DyeableWardrobeSlot, item: WardrobeItem | null) => {
      if (!item) return ""
      const dye = mw.color_overrides?.[slot]
      return dye ? `${item.label}(${dye.labelZh})` : item.label
    }
    const names = [
      fmt("inner_top", mw.inner_top),
      fmt("outerwear", mw.outerwear),
      fmt("bottom", mw.bottom),
    ].filter(Boolean)
    return names.length > 0 ? `🧩 ${names.join(" + ")}` : "🧩 自由纸娃娃 (未选)"
  }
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

// ==================== 全局统一自适应暗色下拉引擎（实时检测屏幕与容器位置自动翻转弹出方向） ====================
const openDropdownKey = ref<string | null>(null)

const selectRegularOption = (slotKey: string, val: string) => {
  formState[slotKey] = val
  if (
    slotKey === "makeup" &&
    /\b(tear-stained|crying|soft gothic)\b/i.test(val) &&
    /\b(smile|laugh|playful|amusement)\b/i.test(formState.expression || "")
  ) {
    formState.expression = ""
  }
  openDropdownKey.value = null
  isUsingCompiled.value = false
  activeStage.value = "draft"
}

const getStaticDropdownLabel = (
  options: Array<{ label?: string; name?: string; value?: string; id?: string }> | undefined,
  currentVal: string,
  fallback = "-- 请选择 --"
): string => {
  if (!currentVal) return fallback
  for (const opt of options || []) {
    const v = opt.value ?? opt.id ?? ""
    if (v === currentVal) return opt.label || opt.name || String(currentVal)
  }
  return String(currentVal)
}

const handleGlobalClickOutside = (e: MouseEvent) => {
  const target = e.target as HTMLElement | null
  if (openDropdownKey.value && target && !target.closest(".studio-dropdown")) {
    openDropdownKey.value = null
  }
  if (gatewayPopoverOpen.value && target && !target.closest(".topbar-gateway-wrap")) {
    gatewayPopoverOpen.value = false
  }
  if (target && !target.closest(".prompt-island-wrap") && !target.closest(".prompt-island-panel")) {
    promptIslandRef.value?.closeIsland()
  }
  if (dyePopoverSlot.value && target && !target.closest(".dye-popover") && !target.closest(".sub-dye-dot")) {
    dyePopoverSlot.value = null
  }
  if (
    tracesPopoverOpen.value &&
    target &&
    !target.closest(".traces-popover") &&
    !target.closest(".traces-trigger-btn")
  ) {
    tracesPopoverOpen.value = false
  }
}

const selectSlotOption = (slotKey: string, val: string) => {
  formState[slotKey] = formState[slotKey] === val ? "" : val
  clearPriorOverride()
}

// 提取指定视觉插槽的全部可用 value 列表
const getAllSlotValues = (slotKey: string): string[] => {
  const groups = getSlotGroups(slotKey)
  const allOpts: string[] = []
  groups.forEach(g => {
    ; (g.options || []).forEach(o => {
      if (!o?.disabled && o?.value) allOpts.push(o.value)
    })
  })
  return allOpts
}

// 全域上下文感知智能随机灵感组合（6 步级联逻辑已抽离至 utils/smartRandomizer.ts）
const randomizeVisualCombo = () => {
  const mw = formState.modular_wardrobe as ModularWardrobeSelection
  const clothingRecommendedSceneMap: Record<string, string> = {}
  const sceneOptionsForMatch = getSlotGroups("scene").flatMap(group => group.options || [])
  for (const group of getSlotGroups("clothing")) {
    for (const option of group.options || []) {
      const recommended = String((option as any).recommended_scene || "").trim()
      if (!recommended) continue
      const matched =
        sceneOptionsForMatch.find(o => o.label === recommended) ||
        sceneOptionsForMatch.find(o => o.label.split("(")[0].trim() === recommended) ||
        sceneOptionsForMatch.find(o => o.label.toLowerCase().includes(recommended.toLowerCase()))
      if (matched) clothingRecommendedSceneMap[option.value] = matched.value
    }
  }
  runSmartRandomize({
    currentStyleId: currentStyleId.value,
    wardrobeMode: formState.wardrobe_mode,
    formState,
    modularWardrobe: mw,
    wardrobeSlots: wardrobeCatalog.value.slots,
    globalConfig: globalConfig.value,
    compositionOptions: compositionOptions.value,
    allClothOpts: getAllSlotValues("clothing"),
    allSceneOpts: getAllSlotValues("scene"),
    allPoseOpts: getAllSlotValues("pose"),
    regularSlots: regularSlots.value,
    activeCategoryMap,
    clothingRecommendedSceneMap,
    onDyeOverridesReset: () => {
      mw.color_overrides = {}
      dyePopoverSlot.value = null
    },
    onPriorReset: () => {
      formState.deepseek_prior_override = null
    },
    onAfterRandomize: () => {
      visualSearchQuery.value = ""
      openDropdownKey.value = null
      isUsingCompiled.value = false
      activeStage.value = "draft"
      // 自动将右侧下方卡片列表平滑滚动至新选中的高亮卡片处
      nextTick(() => {
        const selectedEl = document.querySelector(
          ".right-options-scroll .option-card.selected"
        )
        if (selectedEl) {
          selectedEl.scrollIntoView({ behavior: "smooth", block: "nearest" })
        }
      })
    },
  })
}

// 重置三大视觉组合为各分类第一项
const resetVisualCombo = () => {
  if (formState.wardrobe_mode === "modular") {
    const slots = wardrobeCatalog.value.slots
    const mw = formState.modular_wardrobe as ModularWardrobeSelection
    mw.support_mode = "default"
    mw.inner_top = slots.inner_top?.[0] || null
    mw.outerwear = null
    mw.outerwear_state = "none"
    mw.tuck_state = "auto"
    mw.bottom = slots.bottom?.[0] || null
    mw.hosiery = null
    mw.footwear = null
    mw.accessories = []
    mw.color_overrides = {}; dyePopoverSlot.value = null
    formState.deepseek_prior_override = null
  }
  VisualSlotKeys.forEach(key => {
    const groups = getSlotGroups(key)
    const firstGroup = groups.find(
      g => Array.isArray(g?.options) && g.options.length > 0
    )
    formState[key] = firstGroup ? firstGroup.options[0].value : ""
    activeCategoryMap[key] = "ALL"
  })
  visualSearchQuery.value = ""
  isUsingCompiled.value = false
  activeStage.value = "draft"
}

// ==================== 一键导入归档 (.json / .png) 复现搭配 ====================
const importArchiveInputRef = ref<HTMLInputElement | null>(null)
const importReplayMsg = ref<string>("")
let importReplayTimer: ReturnType<typeof setTimeout> | null = null

const showImportReplayMsg = (msg: string) => {
  importReplayMsg.value = msg
  if (importReplayTimer) clearTimeout(importReplayTimer)
  importReplayTimer = setTimeout(() => {
    importReplayMsg.value = ""
  }, 8000)
}

const triggerImportArchive = () => importArchiveInputRef.value?.click()

const resolveSlotValueByLabelOrValue = (
  slotKey: string,
  labelHint?: string,
  valueHint?: string
): string | null =>
  resolveSlotValueFromOptions(currentSlots.value?.[slotKey]?.options || [], labelHint, valueHint)

const applyArchiveRecord = (
  record: any,
  options: { skipWardrobe?: boolean; skipScene?: boolean } = {}
) => {
  if (!record || typeof record !== "object") {
    throw new Error("无效的归档 JSON 结构")
  }
  const meta = (record.metadata && typeof record.metadata === "object" ? record.metadata : {}) as Record<string, any>
  const snap = (meta.state_snapshot && typeof meta.state_snapshot === "object" ? meta.state_snapshot : {}) as Record<string, any>

  // 1. 基础画幅、模型、写实档位
  const targetModel = String(snap.model || record.model || "").trim()
  if (targetModel) formState.model = targetModel

  const targetRealism = String(snap.realism_mode || meta.realism_mode || "").trim()
  if (targetRealism === "candid" || targetRealism === "raw" || targetRealism === "editorial") {
    formState.realism_mode = targetRealism
  }
  const targetCapture = String(snap.capture_mode || meta.capture_mode || "third_person").trim()
  formState.capture_mode =
    targetCapture === "mirror_selfie" ||
      targetCapture === "glass_reflection" ||
      targetCapture === "through_glass"
      ? targetCapture
      : "third_person"
  const targetRatio = String(snap.aspect_ratio || record.aspect_ratio || "").trim()
  if (targetRatio) formState.aspect_ratio = targetRatio

  const targetSize = String(snap.image_size || record.image_size || "").trim()
  if (targetSize === "1K" || targetSize === "1.5K" || targetSize === "2K") {
    formState.image_size = targetSize
  }

  // 2. 景别、构图、体型、罩杯、机位、微表情、发型开关
  const shotVal = resolveStaticOptionValue(globalConfig.value?.shot_types, meta.shot_type_label, snap.shot_type)
  if (shotVal !== null) formState.shot_type = shotVal

  const compVal = resolveStaticOptionValue(compositionOptions.value, meta.composition_label, snap.composition)
  if (compVal !== null) formState.composition = compVal

  const bodyVal = resolveStaticOptionValue(
    globalConfig.value?.body_types,
    meta.body_type_label,
    snap.body_type,
    (o, lbl) => {
      const ol = String(o.label || "")
      if (lbl.includes("丰满") && ol.includes("柔美丰盈")) return true
      if (lbl.includes("健壮") && ol.includes("普拉提紧致")) return true
      if ((lbl.includes("默认") || lbl.includes("纤细")) && ol.includes("纤细匀称")) return true
      return false
    }
  )
  if (bodyVal !== null) formState.body_type = bodyVal

  const cupVal = resolveStaticOptionValue(
    globalConfig.value?.cup_sizes,
    meta.cup_size_label,
    snap.cup_size,
    (o, lbl) => {
      const ol = String(o.label || "")
      if (getCupBadgeLabel(ol) === lbl) return true
      const letterMatch = lbl.match(/\b([A-G])\s*(?:cup|\+)?\b/i)
      if (letterMatch) {
        const letter = letterMatch[1].toUpperCase()
        if ((letter === "F" || letter === "G") && ol.includes("约 F+")) return true
        if (ol.includes(`约 ${letter}`)) return true
      }
      return false
    }
  )
  if (cupVal !== null) formState.cup_size = cupVal

  const heightVal = String(snap.camera_height || meta.camera_height || "").trim()
  if (CAMERA_HEIGHT_OPTIONS.some(h => h.value === heightVal)) {
    formState.camera_height = heightVal
  }

  const dirVal = resolveArchiveCameraDirection(snap, meta)
  if (dirVal !== null) {
    formState.camera_direction = dirVal
  }

  const exprVal = resolveStaticOptionValue(EXPRESSION_OPTIONS, meta.expression_label, snap.expression)
  if (exprVal !== null) formState.expression = exprVal

  if (typeof snap.unlock_hairstyle === "boolean") {
    formState.unlock_hairstyle = snap.unlock_hairstyle
  } else if (typeof meta.unlock_hairstyle === "boolean") {
    formState.unlock_hairstyle = meta.unlock_hairstyle
  }

  // 3. 左栏 03 光学插槽与右栏姿态/场景（优先按标签匹配最新词库，自动吃进最新补丁）
  const makeupVal = resolveSlotValueByLabelOrValue("makeup", meta.makeup_label, snap.makeup)
  if (makeupVal !== null) formState.makeup = makeupVal

  const lightVal = resolveSlotValueByLabelOrValue("lighting", meta.lighting_label, snap.lighting)
  if (lightVal !== null) formState.lighting = lightVal

  const camVal = resolveSlotValueByLabelOrValue("camera", meta.camera_label, snap.camera)
  if (camVal !== null) formState.camera = camVal

  const poseVal = resolveSlotValueByLabelOrValue("pose", meta.pose_label, snap.pose)
  if (poseVal !== null) formState.pose = poseVal

  if (!options.skipScene) {
    const sceneVal = resolveSlotValueByLabelOrValue("scene", meta.scene_label, snap.scene)
    if (sceneVal !== null) formState.scene = sceneVal
  }

  // 4. 服装双轨复现（整套高定 / 自由纸娃娃）
  const mode = (snap.wardrobe_mode || meta.wardrobe_mode) === "modular" ? "modular" : "preset"
  if (!options.skipWardrobe) {
    formState.wardrobe_mode = mode

    if (mode === "modular") {
      const slots = wardrobeCatalog.value.slots
      const mw = formState.modular_wardrobe as ModularWardrobeSelection
      const mwSnap = snap.modular_wardrobe

      if (mwSnap && typeof mwSnap === "object") {
        // 新版无损快照精确还原（含 modular_wardrobe.color_overrides 染色）
        applyModularWardrobeReplay(mw, replayModularWardrobeSnapshot(mwSnap, slots))
      } else {
        // 兼容旧版 v1 归档：按中文名 + final_prompt 穿搭段智能回填
        applyModularWardrobeReplay(mw, replayLegacyModularWardrobe(record, meta, slots))
      }
    } else {
      const clothVal = resolveSlotValueByLabelOrValue("clothing", meta.clothing_label, snap.clothing)
      if (clothVal !== null) formState.clothing = clothVal
    }
    // 无论 modular 还是 preset 归档，导入后都关闭可能残留的调色盘
    dyePopoverSlot.value = null
  }

  // 风格特效：归档里没有该字段（历史图）时回落「原片直出」，不污染旧图复现
  formState.prompt_effect = findPromptEffect(snap.prompt_effect || meta.prompt_effect)
    ? String(snap.prompt_effect || meta.prompt_effect)
    : NO_EFFECT_ID

  // 拟真痕迹：历史归档缺失时安全回落为空选择
  formState.environmental_traces = normalizeEnvironmentalTraces(snap.environmental_traces)
  tracesPopoverOpen.value = false

  activeCategoryMap.clothing = "ALL"
  activeCategoryMap.pose = "ALL"
  activeCategoryMap.scene = "ALL"
  visualSearchQuery.value = ""
  clearPriorOverride()

  const hints: string[] = ["✅ 已复现搭配（已按最新词库重编）"]
  if (mode === "modular" && meta.used_deepseek_prior) {
    hints.push("可点「🧠 物理仲裁」按新规则重算")
  }
  if (Number(meta.ref_image_count || 0) > 0 && refImages.value.length === 0) {
    hints.push("提醒：左栏 04 尚未上传参考脸")
  }
  showImportReplayMsg(hints.join(" · "))

  nextTick(() => {
    const selectedEl = document.querySelector(".right-options-scroll .option-card.selected")
    if (selectedEl) {
      selectedEl.scrollIntoView({ behavior: "smooth", block: "nearest" })
    }
  })
}

const handleImportArchiveFile = async (e: Event) => {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file) return

  try {
    let parsed: any = null
    if (file.name.toLowerCase().endsWith(".png") || file.type === "image/png") {
      const buf = await file.arrayBuffer()
      parsed = extractAigcMetaFromPngBuffer(buf)
      if (!parsed) {
        showImportReplayMsg("⚠️ 该 PNG 未包含 AIGC-M 元数据，请导入 output/ 下的原图或同名 .json")
        return
      }
    } else {
      const text = await file.text()
      parsed = JSON.parse(text)
    }
    // Phase 3B：统一走 archiveReplay v2（跨包复现）；v1 归档给非阻断提示，绝不抛错
    const outcome = await replayArchiveRecord(parsed, {
      pack: packSession,
      // Core 底座照常回填，纸娃娃六槽交给包会话水合
      applyCoreState: rec => applyArchiveRecord(rec, { skipWardrobe: true }),
      enterWorkbench: () => {
        activeView.value = "studio"
      },
    })
    if (outcome.status === "replayed") {
      applyPackReplayToFormState()
      showImportReplayMsg(
        `✅ 已复现「${packSession.manifest.value?.name || outcome.pack_id}」的作品参数`
      )
    } else if (outcome.status === "legacy-unsupported") {
      showImportReplayMsg(LEGACY_ARCHIVE_REPLAY_MESSAGE)
    } else {
      showImportReplayMsg(outcome.message)
    }
  } catch (err: any) {
    showImportReplayMsg(`⚠️ 导入解析失败：${err?.message || err}`)
  }
}

// 获取插槽的推荐默认初始值（针对 makeup 默认优先选中真实感最佳的「伪素颜 No-Makeup Makeup」）
const getPreferredDefaultSlotValue = (key: string, slot: any): string => {
  if (!slot || slot.disabled || !slot.options?.length) {
    return ""
  }
  const firstGroup = slot.options.find(
    (g: any) => Array.isArray(g?.options) && g.options.length > 0
  )
  if (firstGroup && "options" in firstGroup && firstGroup.options?.length > 0) {
    if (key === "makeup") {
      const noMakeupOpt = firstGroup.options.find(
        (o: any) =>
          String(o.label || "").includes("伪素颜") ||
          String(o.value || "").toLowerCase().includes("no-makeup")
      )
      if (noMakeupOpt?.value) return noMakeupOpt.value
    }
    return firstGroup.options[0].value
  }
  const flatOptions = slot.options.filter(
    (o: any) => o && !("options" in o) && !o.disabled
  )
  if (key === "makeup") {
    const noMakeupOpt = flatOptions.find(
      (o: any) =>
        String(o.label || "").includes("伪素颜") ||
        String(o.value || "").toLowerCase().includes("no-makeup")
    )
    if (noMakeupOpt?.value) return noMakeupOpt.value
  }
  const firstFlat = flatOptions.find((o: any) => o.value)
  if (firstFlat?.value) return firstFlat.value
  return slot.options[0]?.value || ""
}

// Phase 3C：currentManifest / currentSlots 一律由数据真源合成（静态 manifest + Core + 当前包）。
watchEffect(() => {
  currentManifest.value = getStyleManifest(currentStyleId.value)
  currentSlots.value = synthesizeCurrentSlots({
    corePose: coreState.coreLibraries.pose,
    coreMakeup: coreState.coreLibraries.makeup,
    coreLighting: coreState.coreLibraries.lighting,
    coreCamera: coreState.coreLibraries.camera,
    sets: packSession.setsData.value,
    scenes: packSession.scenesData.value,
  })
})

// 自由纸娃娃目录改由当前包 wardrobe 合成（字段为 custom_outfits）
watchEffect(() => {
  const doc = packSession.wardrobeData.value
  const emptyCategories: Record<string, string[]> = {
    inner_top: [],
    outerwear: [],
    bottom: [],
    hosiery: [],
    footwear: [],
    accessories: [],
  }
  const slots = {} as Record<string, any>
  for (const key of WARDROBE_SLOT_KEYS) slots[key] = doc?.slots?.[key] || []
  wardrobeCatalog.value = {
    version: doc?.schema_version || "1.2.0",
    slots: slots as WardrobeCatalog["slots"],
    categories: (doc?.categories as Record<string, string[]>) || emptyCategories,
    outfits: Array.isArray(doc?.custom_outfits) ? (doc?.custom_outfits as any[]) : [],
  }
})

// 首次拿到 Core 词库 / 当前包时，仅补齐「从未赋过值」的表单槽，绝不覆盖用户清空后的空串。
watchEffect(() => {
  for (const [key, slot] of Object.entries(currentSlots.value)) {
    if (formState[key] === undefined) {
      const preferred = getPreferredDefaultSlotValue(key, slot)
      if (preferred) formState[key] = preferred
    }
  }
})

const resetRegularSlots = () => {
  regularSlots.value.forEach(({ key, slot }) => {
    formState[key] = getPreferredDefaultSlotValue(key, slot)
  })
  formState.expression = EXPRESSION_OPTIONS[1].value
  formState.environmental_traces = createEmptyTraces()
  tracesPopoverOpen.value = false
  isUsingCompiled.value = false
  activeStage.value = "draft"
}

const getModularSignature = (mw: ModularWardrobeSelection) =>
  [
    mw.support_mode,
    mw.inner_top?.id || "",
    mw.outerwear?.id || "",
    mw.outerwear_state,
    mw.tuck_state,
    mw.bottom?.id || "",
    mw.hosiery?.id || "",
    mw.footwear?.id || "",
    mw.accessories.map(a => a.id).join(","),
    JSON.stringify(mw.color_overrides || {}),
  ].join("|")

// 监听左栏/右栏构图或属性变动：仅在影响物理遮挡的字段（含纸娃娃嵌套字段）变动时清空 DeepSeek 仲裁缓存
watch(
  (): Record<string, any> => ({
    ...formState,
    modular_wardrobe: getModularSignature(
      formState.modular_wardrobe as ModularWardrobeSelection
    ),
  }),
  (newVal, oldVal) => {
    if (!oldVal) return
    const changedKeys = Object.keys(newVal).filter(
      k => k !== "deepseek_prior_override" && newVal[k] !== oldVal[k]
    )
    if (
      (changedKeys.length === 0 &&
        newVal.deepseek_prior_override !== oldVal.deepseek_prior_override) ||
      (changedKeys.length > 0 &&
        changedKeys.every(k => k === "model" || k === "image_size"))
    ) {
      return
    }
    if (
      formState.deepseek_prior_override &&
      changedKeys.some(k => PRIOR_SENSITIVE_KEYS.has(k))
    ) {
      formState.deepseek_prior_override = null
    }
    if (activeStage.value === "compiled") {
      isUsingCompiled.value = false
      activeStage.value = "draft"
    }
  }
)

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
  // Phase 3A：Core 底座与旧 /api/init 链路并行预热，不替代、不覆盖既有初始化顺序
  void coreState.loadCore()
  fetchContrastBPresets()
  fetchFacePersonas()
  try {
    const initRes = await fetch(`${API_BASE}/api/init`)
    globalConfig.value = await initRes.json()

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
      const slimDefault = globalConfig.value.body_types.find((b: any) =>
        String(b.label).includes("纤细匀称")
      )
      formState.body_type = slimDefault
        ? slimDefault.value
        : globalConfig.value.body_types[0].value
    }
    if (globalConfig.value?.cup_sizes?.length > 0) {
      const dTier = globalConfig.value.cup_sizes.find((c: any) => {
        const lbl = String(c.label || "")
        return lbl.includes("约 D") || lbl.startsWith("D Cup")
      })
      formState.cup_size = dTier
        ? dTier.value
        : globalConfig.value.cup_sizes[3]?.value || globalConfig.value.cup_sizes[2]?.value || ""
    }

    await selectStyle("photography")
    fetchGatewayOverview()
  } catch (e) {
    console.error("Initialization Failed:", e)
  }
  // DEV-ONLY：?mockpacks=1&enterpack=<packId> 挂载后自动进包，仅供本地截图，生产流程不触发
  try {
    const params = new URLSearchParams(window.location.search)
    const mockFlag = String(params.get("mockpacks") || "")
    const presetPack = String(params.get("enterpack") || "").trim()
    if (mockFlag === "1" || mockFlag === "empty") {
      if (presetPack) await enterPack(presetPack)
    }
  } catch {
    // 截图钩子异常不影响正常初始化
  }
})

onUnmounted(() => {
  stopTimer()
  activeAbortController?.abort()
  activeAbortController = null
  window.removeEventListener("keydown", handleGlobalKeydown)
  window.removeEventListener("mousedown", handleGlobalClickOutside)
  if (importReplayTimer) clearTimeout(importReplayTimer)
})

const handleGlobalKeydown = (e: KeyboardEvent) => {
  if (e.key === "Escape") {
    // 灯箱优先级最高：任何视图下第一下 Esc 先关大图
    if (lightboxOpen.value) {
      lightboxOpen.value = false
    } else if (openDropdownKey.value) {
      openDropdownKey.value = null
    } else if (dyePopoverSlot.value) {
      dyePopoverSlot.value = null
    } else if (tracesPopoverOpen.value) {
      tracesPopoverOpen.value = false
    } else if (deconstructModalOpen.value) {
      deconstructModalOpen.value = false
    } else {
      // 大厅不响应 Esc（lobby 例外）；资产中心 / 作品库回创作台；创作台交给灵动岛
      const nextView = resolveEscapeView(activeView.value)
      if (nextView) activeView.value = nextView
      else if (activeView.value === "studio") promptIslandRef.value?.closeIsland()
    }
  }
}

// --- 查询全网关（Agent Plan + DeepSeek）配置状态、DeepSeek 余额与本会话用量 ---
const fetchGatewayOverview = async () => {
  checkingGateway.value = true
  try {
    const res = await fetch(`${API_BASE}/api/gateway/overview`, { headers: gatewayHeaders() })
    if (!res.ok) return
    gatewayOverview.value = await res.json()
  } catch {
    gatewayOverview.value = null
  } finally {
    checkingGateway.value = false
  }
}

// --- 切换风格 ---
// Phase 3C：manifest 与 currentSlots 由下方 watchEffect 从「静态 manifest + Core 底座 + 当前包」
// 合成，不再保留旧风格/衣柜读取请求。
const selectStyle = async (styleId: string) => {
  currentStyleId.value = styleId
  activeCategoryMap.clothing = "ALL"
  activeCategoryMap.pose = "ALL"
  activeCategoryMap.scene = "ALL"
  visualSearchQuery.value = ""

  isUsingCompiled.value = false
  compiledBlueprint.value = ""
  formState.deepseek_prior_override = null
  activeStage.value = "draft"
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
  const effectiveCloth =
    formState.wardrobe_mode === "modular"
      ? liveModularCompiled.value.visibleClothingForPose
      : formState.clothing
  return runPromptLint(displayedPrompt.value, {
    styleId: currentStyleId.value,
    aspectRatio: formState.aspect_ratio,
    shotType: formState.shot_type,
    pose: formState.pose,
    clothing: effectiveCloth,
    wardrobeMode: formState.wardrobe_mode,
    modularWardrobe: formState.modular_wardrobe,
    scene: formState.scene,
    lighting: formState.lighting,
    makeup: formState.makeup,
    expression: formState.expression,
    realismMode: formState.realism_mode,
    hasImages: refImages.value.length > 0,
    captureMode: formState.capture_mode,
    cameraHeight: formState.camera_height,
    cameraDirection: formState.camera_direction,
    environmentalTraces: formState.environmental_traces,
    suppressedTraces: (buildResult.value.meta as any)?.debug?.suppressedTraces || [],
  })
})

const viewBadge = computed(() =>
  resolveViewBadge(formState.camera_direction, formState.shot_type)
)

const blockingLintIssues = computed(() =>
  lintIssues.value.filter(i => i.level === "error" || i.level === "warn")
)

const infoLintIssues = computed(() =>
  lintIssues.value.filter(i => i.level === "info")
)

const hasVisualSlotValue = (slotKey: VisualSlotKey): boolean => {
  if (
    slotKey === "clothing" &&
    currentStyleId.value === "photography" &&
    formState.wardrobe_mode === "modular"
  ) {
    const mw = formState.modular_wardrobe as ModularWardrobeSelection
    return Boolean(
      mw.inner_top ||
      mw.outerwear ||
      mw.bottom ||
      mw.hosiery ||
      mw.footwear ||
      mw.accessories.length > 0
    )
  }
  return Boolean(formState[slotKey])
}

const clearVisualSlot = (slotKey: VisualSlotKey) => {
  if (
    slotKey === "clothing" &&
    currentStyleId.value === "photography" &&
    formState.wardrobe_mode === "modular"
  ) {
    const mw = formState.modular_wardrobe as ModularWardrobeSelection
    mw.inner_top = null
    mw.outerwear = null
    mw.outerwear_state = "none"
    mw.bottom = null
    mw.hosiery = null
    mw.footwear = null
    mw.accessories = []
    mw.color_overrides = {}; dyePopoverSlot.value = null
    clearPriorOverride()
    return
  }
  formState[slotKey] = ""
  clearPriorOverride()
}

// --- 垫图上传处理 ---
const removeImage = (index: number) => {
  refImages.value.splice(index, 1)
  isUsingCompiled.value = false
}

const isManualPromptEdited = computed(
  () => activeStage.value === "compiled" && Boolean(compiledBlueprint.value)
)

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

// ARC-1：归档 v2 关联字段输入（包会话 + 当前工作台六槽快照）
const buildArchivePackInput = () => ({
  pack_id: packSession.activePackId.value || null,
  set_id: packSession.selectedSetId.value || null,
  wardrobe_mode: formState.wardrobe_mode,
  selected_scene_id: packSession.selectedSceneId.value || null,
  modular_wardrobe: formState.modular_wardrobe as ModularWardrobeSelection,
})

// --- 统一构建归档元数据（A/B 共用，A 面键名与取值保持原样） ---
const buildRenderMetadata = () => {
  const archivePack = buildArchivePackFields(buildArchivePackInput())
  return {
  realism_mode: formState.realism_mode,
  capture_mode: formState.capture_mode,
  shot_type_label: getSelectedShortLabel("shot_type"),
  composition_label: getStaticDropdownLabel(compositionOptions.value, formState.composition, "默认"),
  body_type_label: getStaticDropdownLabel(globalConfig.value?.body_types, formState.body_type, ""),
  cup_size_label: getCupBadgeLabel(
    getStaticDropdownLabel(globalConfig.value?.cup_sizes, formState.cup_size, "")
  ),
  camera_height: formState.camera_height,
  camera_direction: serializeCameraDirectionForArchive(formState.camera_direction),
  expression_label: getStaticDropdownLabel(EXPRESSION_OPTIONS, formState.expression, "默认"),
  unlock_hairstyle: Boolean(formState.unlock_hairstyle),
  makeup_label: getSelectedShortLabel("makeup"),
  lighting_label: getSelectedShortLabel("lighting"),
  camera_label: getSelectedShortLabel("camera"),
  wardrobe_mode: formState.wardrobe_mode,
  clothing_label: getSelectedShortLabel("clothing"),
  pose_label: getSelectedShortLabel("pose"),
  scene_label: getSelectedShortLabel("scene"),
  environmental_traces_label: formatTracesShortLabel(formState.environmental_traces),
  used_deepseek_prior: Boolean(formState.deepseek_prior_override),
  ref_image_count: refImages.value.length,
  prompt_stage: activeStage.value,
  // v2 顶层关联字段：后端 archive_linkage 只认 metadata.pack_id，禁止只藏在 state_snapshot
  ...archivePack,
  state_snapshot: {
    model: formState.model,
    realism_mode: formState.realism_mode,
    capture_mode: formState.capture_mode,
    aspect_ratio: formState.aspect_ratio,
    image_size: formState.image_size,
    prompt_effect: formState.prompt_effect,
    shot_type: formState.shot_type,
    composition: formState.composition,
    body_type: formState.body_type,
    cup_size: formState.cup_size,
    camera_height: formState.camera_height,
    camera_direction: serializeCameraDirectionForArchive(formState.camera_direction),
    expression: formState.expression,
    unlock_hairstyle: Boolean(formState.unlock_hairstyle),
    makeup: formState.makeup,
    lighting: formState.lighting,
    camera: formState.camera,
    wardrobe_mode: formState.wardrobe_mode,
    clothing: formState.clothing,
    pose: formState.pose,
    scene: formState.scene,
    ...buildStateSnapshotPackFields(buildArchivePackInput()),
    modular_wardrobe: {
      support_mode: formState.modular_wardrobe.support_mode,
      outerwear_state: formState.modular_wardrobe.outerwear_state,
      tuck_state: formState.modular_wardrobe.tuck_state,
      inner_top_id: formState.modular_wardrobe.inner_top?.id || null,
      outerwear_id: formState.modular_wardrobe.outerwear?.id || null,
      bottom_id: formState.modular_wardrobe.bottom?.id || null,
      hosiery_id: formState.modular_wardrobe.hosiery?.id || null,
      footwear_id: formState.modular_wardrobe.footwear?.id || null,
      accessory_ids: (formState.modular_wardrobe.accessories || []).map(
        (a: WardrobeItem) => a.id
      ),
      color_overrides: { ...(formState.modular_wardrobe.color_overrides || {}) },
    },
    environmental_traces: {
      items: [...(formState.environmental_traces?.items || [])],
      intensity: formState.environmental_traces?.intensity || "subtle",
    },
  },
  }
}

// ==================== 衍生管线（AB 反差 / 2D 拼豆 / 小红书文案） ====================
// 全部衍生状态与请求逻辑内聚于 composable（对 formState / refImages 只读）
const resolveCurrentPrompt = () =>
  activeStage.value === "compiled" && compiledBlueprint.value
    ? compiledBlueprint.value
    : computedDraftPrompt.value

const {
  derivativeLoading,
  derivativeType,
  derivativeImage,
  derivativeFilename,
  derivativeStage,
  derivativeElapsed,
  derivativeError,
  derivativeArchivedPath,
  sourceImage,
  sourceFilename,
  historySource,
  historyGalleryRef,
  setHistorySource,
  contrastPresetTabs: contrastTabs,
  contrastPresetTab: contrastTab,
  contrastSelectedId,
  contrastCustomText,
  xhsReady,
  fetchContrastBPresets,
  runContrastB,
  cancelDerivative,
  backToSingle,
  downloadBoth,
  exportCollage,
} = useDerivativePipeline({
  apiBase: API_BASE,
  formState: formState as Record<string, any>,
  refImages: () => refImages.value,
  generatedImage: () => generatedImage.value,
  lastArchivedFilename: () => lastArchivedFilename.value,
  lastArchivedPath: () => lastArchivedPath.value,
  currentManifest: () => currentManifest.value,
  resolvePrompt: resolveCurrentPrompt,
  buildRenderMetadata,
  onGatewayRefresh: fetchGatewayOverview,
  isPrimaryLoading: () => loading.value,
  getShortLabel: (slotKey: string) => getSelectedShortLabel(slotKey),
})

const derivativeStageLabel = computed(() => derivativeStage.value || "编译衍生提示词")

// ==================== HD-2D 箱庭独立双路管线（与衍生单例锁隔离） ====================
/** 把画布成片 / 远程 URL 统一解析为 Data URL；历史作品库走内部坐标回源 */
const resolveHd2dSource = async (): Promise<Hd2dSourcePayload> => {
  const history = historySource.value
  if (history) {
    const image = history.dataUrl || (await resolveGalleryMediaDataUrl(history, API_BASE))
    return { image_data_url: image, filename: history.filename, sidecar_context: null }
  }
  const canvas = generatedImage.value
  if (!canvas) throw new Error("当前图源不可用，请先选择画布成片或历史作品")
  if (canvas.startsWith("data:")) {
    return {
      image_data_url: canvas,
      filename: lastArchivedFilename.value,
      sidecar_context: null,
    }
  }
  const absolute = canvas.startsWith("http")
    ? canvas
    : `${API_BASE}${canvas.startsWith("/") ? "" : "/"}${canvas}`
  const res = await fetch(absolute)
  if (!res.ok) throw new Error(`画布成片回源失败（HTTP ${res.status}）`)
  const dataUrl = await blobToDataUrl(await res.blob())
  return {
    image_data_url: dataUrl,
    filename: lastArchivedFilename.value,
    sidecar_context: null,
  }
}

const hd2dPipeline = useHd2dPipeline({
  apiBase: API_BASE,
  resolveSource: resolveHd2dSource,
  onGatewayRefresh: fetchGatewayOverview,
  model: () => formState.model,
})

// ==================== ✨ 创意中心接线（Phase 3E 子单②） ====================
const creativeCenterOpen = ref(false)
const creativeCenterRef = ref<InstanceType<typeof CreativeCenterModal> | null>(null)
/** 自增信号：请求 CanvasViewportStage 打开既有「看图说话」面板（不重复挂载） */
const copyOpenSignal = ref(0)

const openCreativeCenter = () => {
  creativeCenterOpen.value = true
}

// 本地历史图选中 → 同步 pipeline 历史源（clear 时传 null）；图源变更即清空 HD-2D 旧状态
const handleCreativeSelectHistory = (ref: { date_folder: string; filename: string; dataUrl?: string } | null) => {
  setHistorySource(ref)
  hd2dPipeline.resetForSource()
}

// AB 反差：沿用 DeepSeek 门禁；生成期间保持创意中心打开，失败原因在面板内可见
const handleCreativeGenerateContrast = (payload: { master: any; custom: string } | null) => {
  if (!ensureDeepseekReady()) return
  runContrastB(payload?.master ?? null, payload?.custom ?? "")
}

// HD-2D 归档成功：刷新作品库，让新成片尽快在历史作品库出现
const handleCreativeHd2dArchived = () => {
  galleryRefreshKey.value++
}

// 创意中心关闭：先兜底清理 HD-2D 在途请求（面板内部 requestClose 也会 dispose，双保险幂等）
const handleCreativeClose = () => {
  hd2dPipeline.dispose()
  creativeCenterOpen.value = false
}

// AI 解构：关闭创意中心，复用既有 DeconstructModal 全量逻辑
const handleCreativeOpenDeconstruct = () => {
  creativeCenterOpen.value = false
  openDeconstructModal()
}

// 看图说话：确保历史源已同步，再驱动既有面板打开
const handleCreativeOpenCopywriting = (ref: { date_folder: string; filename: string; dataUrl?: string } | null) => {
  if (ref) setHistorySource(ref)
  creativeCenterOpen.value = false
  nextTick(() => {
    copyOpenSignal.value += 1
  })
}

// 作品库 / 灯箱 ✨ 快捷入口：预选该历史图并直达「看图说话」
const handleOpenCreativeWithHistory = (ref: { date_folder: string; filename: string } | null) => {
  if (!ref) return
  creativeCenterOpen.value = true
  nextTick(() => {
    creativeCenterRef.value?.openWithHistory({
      date_folder: ref.date_folder,
      filename: ref.filename,
    })
  })
}

const handleGalleryOpenCreative = (item: GalleryItem) => {
  handleOpenCreativeWithHistory(item)
}

const handleLightboxOpenCreative = () => {
  if (!lightboxGalleryRef.value) return
  const ref = { ...lightboxGalleryRef.value }
  lightboxOpen.value = false
  lightboxTarget.value = null
  lightboxFilename.value = ""
  lightboxGalleryRef.value = null
  handleOpenCreativeWithHistory(ref)
}

// 看图说话：只接受内部作品库坐标（历史图源优先，其次 B 面衍生图，回落当前成片归档）
const galleryRefForCopy = computed(
  () =>
    historyGalleryRef.value ||
    parseArchivedPath(derivativeArchivedPath.value) ||
    parseArchivedPath(lastArchivedPath.value)
)


// --- 核心动作 2: 生成图片 (Generate) ---
const handleGenerate = async () => {
  if (loading.value || derivativeLoading.value) return
  loading.value = true
  renderError.value = null
  startTimer()

  activeAbortController = new AbortController()

  try {
    // 归档导入可能带回已下架的旧模型 ID：不在当前清单内则回落到首个模型，避免后端 400
    const availableModels = globalConfig.value?.models || []
    if (
      availableModels.length > 0 &&
      !availableModels.some((m: any) => m.id === formState.model)
    ) {
      formState.model = availableModels[0].id
    }

    const promptToSend =
      activeStage.value === "compiled" && compiledBlueprint.value
        ? compiledBlueprint.value
        : computedDraftPrompt.value

    const res = await fetch(`${API_BASE}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...gatewayHeaders() },
      signal: activeAbortController.signal,
      body: JSON.stringify({
        prompt: promptToSend,
        model: formState.model,
        aspect_ratio: formState.aspect_ratio,
        image_size: formState.image_size,
        images: refImages.value,
        style_config: currentManifest.value?.controller,
        disable_backend_physics: true,
        metadata: buildRenderMetadata(),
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
      // A 面重新生成后无条件清理残留 B 面与文案，避免错配
      backToSingle()
      generatedImage.value = data.url
      lastRenderDuration.value = `${elapsedSeconds.value.toFixed(1)}s`
      lastRenderedModel.value = formState.model
      lastArchivedPath.value = data.archived_path || ""
      lastArchivedFilename.value = data.filename || ""
      // 新成品已归档：通知作品库下次打开时重新拉取
      galleryRefreshKey.value++
      if (data.final_prompt) {
        compiledBlueprint.value = data.final_prompt
      }
      fetchGatewayOverview()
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

// --- 清空画布 / 预览与下载 ---
const handleClearImage = () => {
  backToSingle()
  generatedImage.value = null
  lightboxTarget.value = null
  lightboxFilename.value = ""
}

// --- 预览与下载功能 ---
const openLightbox = () => {
  // 对比态 / 衍生加载态：左图优先取锁存源图（可能是左栏上传图），否则回落当前成片
  const target =
    derivativeImage.value || derivativeLoading.value
      ? sourceImage.value || generatedImage.value
      : generatedImage.value
  if (!target) return
  lightboxTarget.value = target
  lightboxGalleryRef.value = null
  lightboxOpen.value = true
}

const openLightboxB = () => {
  if (!derivativeImage.value) return
  lightboxTarget.value = derivativeImage.value
  lightboxGalleryRef.value = null
  lightboxOpen.value = true
}

const getDownloadFilename = () => buildDownloadFilename(lastArchivedFilename.value)

const downloadGeneratedImage = async () => {
  if (!generatedImage.value) return
  await downloadImageUri(generatedImage.value, getDownloadFilename())
}

const downloadLightboxImage = async () => {
  // 作品库预览：非工作台三源（成片/锁存源图/衍生图）时按下发的文件名直接下载原图
  if (
    lightboxTarget.value &&
    lightboxFilename.value &&
    lightboxTarget.value !== generatedImage.value &&
    lightboxTarget.value !== sourceImage.value &&
    lightboxTarget.value !== derivativeImage.value
  ) {
    await downloadImageUri(lightboxTarget.value, lightboxFilename.value)
    return
  }
  if (
    lightboxTarget.value &&
    lightboxTarget.value === sourceImage.value &&
    lightboxTarget.value !== generatedImage.value
  ) {
    await downloadImageUri(
      lightboxTarget.value,
      sourceFilename.value || buildDownloadFilename("")
    )
    return
  }
  if (lightboxTarget.value && lightboxTarget.value === derivativeImage.value) {
    await downloadImageUri(
      lightboxTarget.value,
      derivativeFilename.value || buildDownloadFilename("")
    )
    return
  }
  await downloadGeneratedImage()
}

// ==================== 作品库 Gallery 桥接（只读回源，不碰左右栏参数语义） ====================
const galleryActionError = ref("")
const galleryActionBusy = ref(false)

// 进入作品库时清空上一轮的操作反馈；首次进入时把作品库标记为常驻挂载
watch(activeView, (next) => {
  if (next === "gallery") {
    galleryActionError.value = ""
    galleryMounted.value = true
  }
})

const mediaUrlToDataUri = async (mediaUrl: string): Promise<string> => {
  try {
    const res = await fetch(`${API_BASE}${mediaUrl}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ""))
      reader.onerror = () => reject(new Error("本地读取图片失败"))
      reader.readAsDataURL(blob)
    })
  } catch (err: any) {
    throw new Error(`原图回源失败：${err?.message || err}`)
  }
}

const isRenderBusy = () => {
  if (loading.value || derivativeLoading.value) {
    showImportReplayMsg("⚠️ 正在生成中，请等待本轮出来后再载入")
    return true
  }
  return false
}

const handleGalleryPreview = (mediaUrl: string, filename?: string) => {
  if (!mediaUrl) return
  lightboxTarget.value = `${API_BASE}${mediaUrl}`
  lightboxFilename.value = filename || ""
  // /api/gallery/media/{date_folder}/{filename} → 内部坐标（仅作品库来源可设封面）
  const parts = String(mediaUrl).split("/").filter(Boolean)
  const idx = parts.indexOf("media")
  lightboxGalleryRef.value =
    idx >= 0 && parts.length >= idx + 3
      ? { date_folder: parts[idx + 1], filename: parts[idx + 2] }
      : null
  lightboxOpen.value = true
}

// ==================== Phase 3B：设为风格包封面 ====================
const coverPickerRef = ref<GalleryRef | null>(null)
const coverPickerOpen = ref(false)
const coverToast = ref("")
let coverToastTimer: ReturnType<typeof setTimeout> | null = null

const showCoverToast = (msg: string) => {
  coverToast.value = msg
  if (coverToastTimer) clearTimeout(coverToastTimer)
  coverToastTimer = setTimeout(() => {
    coverToast.value = ""
    coverToastTimer = null
  }, 3000)
}

const openCoverPicker = (ref: GalleryRef | null) => {
  if (!ref?.date_folder || !ref?.filename) return
  coverPickerRef.value = ref
  coverPickerOpen.value = true
}

const handleGallerySetCover = (item: GalleryItem) => {
  openCoverPicker({ date_folder: item.date_folder, filename: item.filename })
}

const handleLightboxSetCover = () => {
  if (!lightboxGalleryRef.value) return
  const ref = { ...lightboxGalleryRef.value }
  lightboxOpen.value = false
  openCoverPicker(ref)
}

const handleCoverApplied = (payload: { packId: string; packName: string; coverUrl: string | null }) => {
  coverPickerOpen.value = false
  coverPickerRef.value = null
  showCoverToast(`✅ 已更新「${payload.packName}」封面`)
  // 大厅卡片封面走 ?v= 破缓存，仅需刷新包列表数据
  if (packSession.activePackId.value === payload.packId) handlePacksChanged()
}

// ARC-1：把包会话的复现结果写回当前工作台表单（套装/场景选择保留在 packSession，供 UI-1 工作台消费）
const applyPackReplayToFormState = () => {
  formState.wardrobe_mode = packSession.wardrobe_mode.value === "modular" ? "modular" : "preset"
  const target = formState.modular_wardrobe as ModularWardrobeSelection
  const source = packSession.modular_wardrobe.value
  applyModularWardrobeReplay(target, {
    ...source,
    color_overrides: source.color_overrides || {},
  })
  // 套组态整段描述与原子元数据不属于六槽，单独透传，避免套组复现丢失 set_value
  target.set_value = source.set_value ?? null
  if (typeof source.atomic_set === "boolean") target.atomic_set = source.atomic_set
  else delete target.atomic_set
  if (Array.isArray(source.replaces_slots)) target.replaces_slots = [...source.replaces_slots]
  else delete target.replaces_slots
}

// ==================== UI-1b：大厅 ↔ 工作台接线 ====================
// 视图切换统一走 openView：作品库需先置 galleryMounted，否则常驻 DOM 不会挂载
const openView = (view: AppView) => {
  if (view === "gallery") galleryMounted.value = true
  activeView.value = view
}

// 进入插件包：加载 → 入口套组水合 → 影楼套组态写回表单（preset + clothing = set.value）
const enterPackNow = async (packId: string) => {
  lobbyEntryError.value = ""
  const outcome = await enterPackSession(packSession, packId)
  if (!outcome.set) {
    lobbyEntryError.value = outcome.error || "插件包加载失败"
    return
  }
  applyPackSelectionToForm(formState, outcome.set, packSession.modular_wardrobe.value)
  // 推荐场景联动（之后仍可在场景库手动改选）
  const sceneValue = String(packSession.selectedScene.value?.value || "")
  if (sceneValue) formState.scene = sceneValue
  clearPriorOverride()
  activeView.value = "studio"
}

// 启动连通门禁：大厅浏览不拦截；点主题卡进包前查 image_connected（overview + 本地 Key）
const enterPack = async (packId: string) => {
  const decision = decidePackEntry(packId, gatewayOverview.value, gatewayConfig.imageApiKey)
  if (decision.action === "gate") {
    pendingPackId.value = decision.packId
    gatewayConfigOpen.value = true
    return
  }
  await enterPackNow(decision.packId)
}

// 网关配置弹窗回调：保存并测试连通 → 自动进入刚才所选主题
const handleGatewaySaved = async () => {
  gatewayConfigOpen.value = false
  await fetchGatewayOverview()
  const decision = resolvePendingEntry(pendingPackId.value)
  pendingPackId.value = null
  if (decision.action === "enter") await enterPackNow(decision.packId)
}

// 「暂不配置，仅预览进入」：允许先浏览目标主题
const handleGatewaySkip = async () => {
  gatewayConfigOpen.value = false
  const decision = resolvePendingEntry(pendingPackId.value)
  pendingPackId.value = null
  if (decision.action === "enter") await enterPackNow(decision.packId)
}

const handleGatewayClose = () => {
  gatewayConfigOpen.value = false
  pendingPackId.value = null
}

// 返回大厅：只卸载 Pack 会话（Core 底座与工作台表单原样保留）
const returnToLobby = () => {
  leavePackSession(packSession)
  lobbyEntryError.value = ""
  activeView.value = "lobby"
}

// DLC / Vault 变更后热刷新当前包：重载包数据并尽量保住当前套组与场景选择
const handlePacksChanged = async () => {
  const pid = packSession.activePackId.value
  if (!pid) return
  const prevSetId = packSession.selectedSetId.value
  const outcome = await enterPackSession(packSession, pid)
  if (!outcome.set) return
  if (prevSetId && prevSetId !== packSession.selectedSetId.value
    && packSession.setList.value.some((s: any) => s.id === prevSetId)) {
    packSession.hydrateSet(prevSetId)
  }
  const set = packSession.selectedSet.value
  if (!set) return
  applyPackSelectionToForm(formState, set, packSession.modular_wardrobe.value)
  const sceneValue = String(packSession.selectedScene.value?.value || "")
  if (sceneValue) formState.scene = sceneValue
}

// Phase 3B 返工 P1-1 / Phase 3C：删除后先抓「生效中」快照，重载后按存活集合清理悬空选择
const handleAssetDeleted = async (payload: {
  assetType: "item" | "scene" | "set"
  assetId: string
  slot?: string
  switchedDefaultSetId: string | null
}) => {
  const snapshot = captureSelectionSnapshot({
    sceneValue: String(formState.scene || ""),
    clothingValue: String(formState.clothing || ""),
    // P2-1 清槽修复：读取实时工作台选区（用户手动改选后的真值），
    // 不再读 packSession.modular_wardrobe（切包/水合后才更新，手动改选会滞后）。
    modular: formState.modular_wardrobe as ModularWardrobeSelection,
  })
  await handlePacksChanged()
  const surviving = {
    sceneValues: packSession.sceneList.value.map(scene => scene.value),
    clothingValues: packSession.setList.value.map(set => set.value),
    slotIds: Object.fromEntries(
      WARDROBE_SLOT_KEYS.map(key => [
        key,
        (packSession.wardrobeSlots.value[key] || []).map(item => item.id),
      ])
    ),
  }
  const plan = planDeletionCleanup(snapshot, surviving)
  if (plan.clearScene) formState.scene = ""
  if (plan.clearClothing) formState.clothing = ""
  applyDeletionCleanupToModular(formState.modular_wardrobe, plan)
}

// 右栏影楼套组列表：包内 sets 按 group 附带分组名（packSetList 仅供展示，水合仍走 hydrateSet）
const packSetList = computed(() => {
  const groupLabels = new Map<string, string>(
    packSession.setGroups.value.map(group => [group.id, group.label])
  )
  return packSession.setList.value.map(set => ({
    id: set.id,
    label: set.label,
    group_id: set.group_id,
    group_label: groupLabels.get(set.group_id) || "",
  }))
})

// 原子一体件锁定槽位：实时按当前六槽派生（覆盖工作台内改选承载槽后的锁态）
const atomicLockMap = computed(() => buildAtomicLockMap(formState.modular_wardrobe as ModularWardrobeSelection))

// 右栏点选影楼套组：水合六槽 + 联动推荐场景，再写回套组态表单
const handleSelectPackSet = (setId: string) => {
  if (!packSession.hydrateSet(setId)) return
  const set = packSession.selectedSet.value
  if (!set) return
  applyPackSelectionToForm(formState, set, packSession.modular_wardrobe.value)
  const sceneValue = String(packSession.selectedScene.value?.value || "")
  if (sceneValue) formState.scene = sceneValue
  clearPriorOverride()
}

// 复现参数到创作台：v1 仅弹非阻断提示；v2 先切包水合并回写六槽，绝不因回填失败阻断看图/复制 Prompt
const handleGalleryApplyParams = async (item: GalleryItem, record: any) => {
  if (galleryActionBusy.value) return
  galleryActionError.value = ""
  if (isRenderBusy()) {
    galleryActionError.value = "⚠️ 正在生成中，请等待本轮出来后再载入"
    return
  }
  if (!record || typeof record !== "object") {
    galleryActionError.value = "⚠️ 该作品没有归档侧车，无法复现参数"
    showImportReplayMsg("⚠️ 该作品没有归档侧车，无法复现参数")
    return
  }
  galleryActionBusy.value = true
  try {
    // 先回源取图：失败直接进 catch，绝不在取图失败时覆写表单
    const dataUri = await mediaUrlToDataUri(item.media_url)
    backToSingle()
    renderError.value = null
    // 提示统一由本函数按结果落地，不向 replayArchiveRecord 传 notify，避免重复弹两次
    const outcome = await replayArchiveRecord(record, {
      pack: packSession,
      // Core 底座照常回填，纸娃娃六槽交给包会话水合，避免旧词库 ID 二次覆盖
      applyCoreState: (rec) => applyArchiveRecord(rec, { skipWardrobe: true }),
      enterWorkbench: () => {
        activeView.value = "studio"
      },
    })
    if (outcome.status === "replayed") {
      applyPackReplayToFormState()
    } else if (outcome.status === "legacy-unsupported") {
      showImportReplayMsg(LEGACY_ARCHIVE_REPLAY_MESSAGE)
    } else {
      showImportReplayMsg(outcome.message)
    }
    // 无论参数回填是否成功，都展示原图与原始 Prompt，保证看图 / 复制 Prompt 不阻断
    generatedImage.value = dataUri
    lastArchivedPath.value = item.image_path
    lastArchivedFilename.value = item.filename
    if (record.final_prompt) {
      compiledBlueprint.value = record.final_prompt
      isUsingCompiled.value = true
      activeStage.value = "compiled"
    } else {
      compiledBlueprint.value = ""
      isUsingCompiled.value = false
      activeStage.value = "draft"
    }
    activeView.value = "studio"
  } catch (err: any) {
    const msg = `⚠️ ${err?.message || err}`
    galleryActionError.value = msg
    showImportReplayMsg(msg)
  } finally {
    galleryActionBusy.value = false
  }
}

// 载入画布去衍生：绝不调用 applyArchiveRecord，不覆写左右栏参数与参考图
const handleGalleryLoadToCanvas = async (item: GalleryItem, record: any) => {
  if (galleryActionBusy.value) return
  galleryActionError.value = ""
  if (isRenderBusy()) {
    galleryActionError.value = "⚠️ 正在生成中，请等待本轮出来后再载入"
    return
  }
  galleryActionBusy.value = true
  try {
    const dataUri = await mediaUrlToDataUri(item.media_url)
    backToSingle()
    renderError.value = null
    generatedImage.value = dataUri
    lastArchivedPath.value = item.image_path
    lastArchivedFilename.value = item.filename
    if (record && typeof record === "object" && record.final_prompt) {
      compiledBlueprint.value = record.final_prompt
      isUsingCompiled.value = true
      activeStage.value = "compiled"
    } else {
      compiledBlueprint.value = ""
      isUsingCompiled.value = false
      activeStage.value = "draft"
    }
    activeView.value = "studio"
    showImportReplayMsg("✅ 已载入画布，可直接打开 ✨ 衍生工坊")
  } catch (err: any) {
    const msg = `⚠️ ${err?.message || err}`
    galleryActionError.value = msg
    showImportReplayMsg(msg)
  } finally {
    galleryActionBusy.value = false
  }
}

// 衍生图归档成功（composable 不可改）→ 通过文件名变化向作品库发刷新信号
watch(derivativeFilename, (next, prev) => {
  if (next && next !== prev) galleryRefreshKey.value++
})

// ==================== 脸模人设：拉取 / 载入 / 打开人设库 ====================
// mutation 返回的 faces 已是权威快照，直接落地；无入参时才回源 GET
const fetchFacePersonas = async (list?: FacePersona[]) => {
  if (Array.isArray(list)) {
    facePersonas.value = list
  } else {
    try {
      const res = await fetch(`${API_BASE}/api/faces`)
      const data = await res.json()
      if (data?.status === "success" && Array.isArray(data.faces)) {
        facePersonas.value = data.faces
      }
    } catch {
      // 人设库不可用时静默降级，不打断主流程
    }
  }
  // 当前激活的人设已不在最新列表中（被删除）→ 清空左栏残留的人设名
  if (activeFaceId.value && !facePersonas.value.some((f) => f.id === activeFaceId.value)) {
    activeFaceId.value = ""
    activeFaceName.value = ""
  } else if (activeFaceId.value) {
    // 仍存在 → 同步最新名字（修复人设改名后 04 标题栏显示旧名）
    const matched = facePersonas.value.find((f) => f.id === activeFaceId.value)
    if (matched) activeFaceName.value = matched.name
  }
}

// 一键把人设载入为当前锁脸垫图（全部垫图必须转成 Data URI，火山方舟侧无法访问本机相对地址）
const handleLoadFacePersona = async (face: FacePersona) => {
  if (!face || faceLoading.value) return
  if (isRenderBusy()) {
    faceActionError.value = "当前有生成任务在跑，稍后再载入人设"
    showImportReplayMsg("⚠️ 当前有生成任务在跑，稍后再载入人设")
    return
  }
  faceLoading.value = true
  try {
    const urls: string[] = []
    const mediaUrls = Array.isArray(face.media_urls) ? face.media_urls : []
    for (const mediaUrl of mediaUrls) {
      try {
        urls.push(await mediaUrlToDataUri(mediaUrl))
      } catch {
        // 单张回源失败 → 继续尝试其余垫图
      }
    }
    if (urls.length === 0) {
      // 全部转 Data URI 失败 → 直接中止，不再拼 /api/faces/images/ 本地兜底（火山方舟侧取不到）
      const msg =
        mediaUrls.length === 0
          ? "该人设没有可用垫图，请到人设库补一张"
          : "人设垫图读取失败，请到人设库补图或重新上传"
      faceActionError.value = msg
      showImportReplayMsg(`⚠️ ${msg}`)
      return
    }
    refImages.value = urls.slice(0, 10)
    isUsingCompiled.value = false
    activeFaceId.value = face.id
    activeFaceName.value = face.name
    if (face.default_unlock_hairstyle) {
      formState.unlock_hairstyle = true
    }
    faceVaultOpen.value = false
    activeView.value = "studio"
    faceActionError.value = ""
    showImportReplayMsg(`✅ 已载入人设「${face.name}」（${refImages.value.length} 张垫图）`)
  } finally {
    faceLoading.value = false
  }
}

// 左栏「管理人设库」→ 直接进全屏资产中心的人设域
const openFaceLibrary = () => {
  faceVaultOpen.value = false
  // 进入资产中心时清空上一轮的载入失败提示，避免残留红条
  faceActionError.value = ""
  assetManagerDomain.value = "face"
  activeView.value = "asset"
}

// 垫图被清空时解绑当前人设，避免栏头显示过期的人设名
watch(
  () => refImages.value.length,
  (n) => {
    if (!n) {
      activeFaceId.value = ""
      activeFaceName.value = ""
    }
  }
)

// 左栏浮层互斥：人设库浮层 / 全局下拉 / 拟真痕迹浮层同一时刻只开一个
watch(faceVaultOpen, (open) => {
  if (!open) return
  // 注意：openDropdownKey 是 string | null，沿用现有 null 表示「无下拉」
  if (openDropdownKey.value !== null) openDropdownKey.value = null
  if (tracesPopoverOpen.value) tracesPopoverOpen.value = false
})

watch([openDropdownKey, tracesPopoverOpen], ([key, traces]) => {
  // 只在确实打开某个浮层时才动作，避免与上一个 watch 互相触发死循环
  if (key === null && !traces) return
  if (faceVaultOpen.value) faceVaultOpen.value = false
})
</script>

<template>
  <!-- 外层画布：柔和明亮的星雾岩灰蓝背景，四周留白 -->
  <div class="viewport-backdrop">
    <!-- 悬浮居中三栏工作台 (Floating 3-Column Workbench) -->
    <div class="floating-workbench">
      <!-- 顶部全局导航栏 -->
      <TopbarGatewayHeader
        :gateway-overview="gatewayOverview"
        :checking-gateway="checkingGateway"
        :popover-open="gatewayPopoverOpen"
        :loading="loading"
        :arbitrating-prior="arbitratingPrior"
        :has-error="!!renderError"
        :elapsed-seconds="elapsedSeconds"
        :mode="activeView === 'lobby' ? 'lobby' : 'studio'"
        :active-pack="packSession.manifest.value?.name || packSession.activePackId.value || ''"
        @toggle-popover="gatewayPopoverOpen = !gatewayPopoverOpen"
        @refresh="fetchGatewayOverview"
        @return-lobby="returnToLobby"
        @open-view="openView($event)"
        @open-gateway-config="gatewayConfigOpen = true"
      />

      <!-- 主体区：左侧 Activity Rail + 大厅 / 创作台三栏 / 全屏资产中心 -->
      <div class="workbench-main">
        <ActivityRail v-if="activeView !== 'lobby'" :active-view="activeView" @update:active-view="openView($event)"
          @open-creative-center="openCreativeCenter" />

        <!-- 大厅：插件包卡片流（进入后切创作台） -->
        <div v-if="activeView === 'lobby'" class="lobby-host">
          <p v-if="lobbyEntryError" class="lobby-entry-error" role="alert">{{ lobbyEntryError }}</p>
          <LaunchLobby :api-base="API_BASE" @enter-pack="enterPack" />
        </div>

        <!-- 创作台：用 v-show 保住表单 / 参考图 / 成片 DOM 状态 -->
        <div v-show="activeView === 'studio'" class="workbench-body">
        <!-- ==================== 左栏：基础构图、身材张力与光学控制 ==================== -->
        <LeftControlPanel
          :global-config="globalConfig"
          :current-slots="currentSlots"
          :composition-options="compositionOptions"
          :open-dropdown-key="openDropdownKey"
          :ref-images="refImages"
          :traces="formState.environmental_traces"
          :traces-open="tracesPopoverOpen"
          :traces-preview-text="tracesPreviewText"
          :values="(formState as any)"
          :face-vault-open="faceVaultOpen"
          :faces="facePersonas"
          :active-face-id="activeFaceId"
          :active-face-name="activeFaceName"
          :api-base="API_BASE"
          @update:open-dropdown-key="handleOpenDropdownKey"
          @update-field="(key, val) => formState[key] = val"
          @select-option="selectRegularOption"
          @reset-regular="resetRegularSlots"
          @add-ref-image="(url) => { refImages.push(url); isUsingCompiled = false }"
          @remove-ref-image="removeImage"
          @clear-ref-images="refImages = []"
          @toggle-traces="toggleTracesPopover"
          @close-traces="tracesPopoverOpen = false"
          @update-traces="updateEnvironmentalTraces"
          @toggle-face-vault="faceVaultOpen = !faceVaultOpen"
          @close-face-vault="faceVaultOpen = false"
          @load-face="handleLoadFacePersona"
          @faces-updated="fetchFacePersonas"
          @open-face-library="openFaceLibrary"
        />

        <!-- ==================== 中栏：全高沉浸渲染画布 + 提示词灵动岛 + 底部信息操作条 ==================== -->
        <main class="center-pane">
          <section class="canvas-stage-card">
            <input ref="importArchiveInputRef" type="file" accept=".json,application/json,image/png,.png"
              style="display: none" @change="handleImportArchiveFile" />

            <PromptIslandBar
              ref="promptIslandRef"
              :can-arbitrate="currentStyleId === 'photography' && formState.wardrobe_mode === 'modular'"
              :arbitrating-prior="arbitratingPrior"
              :has-prior-override="!!formState.deepseek_prior_override"
              :prompt-value="displayedPrompt"
              :prompt-stats="promptStats"
              :blocking-lint-issues="blockingLintIssues"
              :info-lint-issues="infoLintIssues"
              :view-badge="viewBadge"
              :is-manual-edited="isManualPromptEdited"
              :loading="loading || derivativeLoading"
              :elapsed-seconds="elapsedSeconds"
              :model="formState.model"
              :models="globalConfig?.models || null"
              :model-short-badge="modelShortBadge"
              :model-dropdown-open="openDropdownKey === 'model'"
              :model-display-label="getStaticDropdownLabel(globalConfig?.models, formState.model)"
              @update:prompt-value="displayedPrompt = $event"
              @trigger-import="triggerImportArchive"
              @run-arbitrate="runDeepSeekPriorArbitration"
              @reset-manual="resetManualPrompt"
              @generate="handleGenerate"
              @toggle-model-dropdown="handleModelDropdownToggle"
              @select-model="(id) => selectRegularOption('model', id)"
            />

            <CanvasViewportStage
              :loading="loading"
              :render-error="renderError"
              :generated-image="generatedImage"
              :aspect-ratio="formState.aspect_ratio"
              :image-size="formState.image_size"
              :resolved-pixel-badge="resolvedPixelBadge"
              :shot-type-label="getSelectedShortLabel('shot_type')"
              :viewfinder-aspect-style="viewfinderAspectStyle"
              :elapsed-seconds="derivativeLoading ? derivativeElapsed : elapsedSeconds"
              :loading-stage-info="loadingStageInfo"
              :loading-progress-percent="loadingProgressPercent"
              :combo-labels="{
                clothing: getSelectedShortLabel('clothing'),
                pose: getSelectedShortLabel('pose'),
                scene: getSelectedShortLabel('scene'),
              }"
              :model="formState.model"
              :protocol-label="currentModelMeta.protocolLabel"
              :import-replay-msg="importReplayMsg"
              :last-render-duration="lastRenderDuration"
              :last-rendered-model="lastRenderedModel"
              :last-archived-path="lastArchivedPath"
              :derivative-type="derivativeType"
              :derivative-image="derivativeImage"
              :source-image="sourceImage"
              :derivative-loading="derivativeLoading"
              :derivative-stage-label="derivativeStageLabel"
              :xhs-ready="xhsReady"
              :api-base="API_BASE"
              :xhs-gallery-ref="galleryRefForCopy"
              :derivative-error="derivativeError"
              :deepseek-ready="deepseekReady"
              :open-copy-signal="copyOpenSignal"
              @cancel="cancelGeneration"
              @retry="handleGenerate"
              @switch-model-retry="switchModelAndRetry"
              @clear-error="renderError = null"
              @open-lightbox="openLightbox"
              @open-lightbox-b="openLightboxB"
              @download="downloadGeneratedImage"
              @clear-image="handleClearImage"
              @clear-replay-msg="importReplayMsg = ''"
              @cancel-derivative="cancelDerivative"
              @toggle-xhs-popover="() => {}"
              @need-gateway="gatewayConfigOpen = true"
              @export-collage="exportCollage"
              @download-both="downloadBoth"
              @back-to-single="backToSingle"
            />
          </section>
        </main>

        <!-- ==================== 右栏：三大视觉排列组合灵感库 (服装 / 姿态 / 场景) ==================== -->
        <RightInspirationPanel
          ref="rightPanelRef"
          v-if="hasVisualTabs"
          :api-base="API_BASE"
          :style-id="currentStyleId || 'photography'"
          :visible-visual-tabs="visibleVisualTabs"
          :active-visual-slot="activeVisualSlot"
          :active-category-map="activeCategoryMap"
          :search-query="visualSearchQuery"
          :wardrobe-mode="formState.wardrobe_mode"
          :modular-wardrobe="formState.modular_wardrobe"
          :wardrobe-catalog="wardrobeCatalog"
          :active-wardrobe-sub-slot="activeWardrobeSubSlot"
          :active-occlusion-map="activeOcclusionMap"
          :dye-popover-slot="dyePopoverSlot"
          :slot-groups-map="slotGroupsMap"
          :selected-values="selectedValues"
          :selected-short-labels="selectedShortLabels"
          :has-slot-values="hasSlotValues"
          :generated-image="generatedImage"
          :pack-set-list="packSetList"
          :selected-set-id="packSession.selectedSetId.value"
          :atomic-lock-map="atomicLockMap"
          :pack-active="!!packSession.activePackId.value"
          :active-pack-id="packSession.activePackId.value"
          @update:active-visual-slot="activeVisualSlot = $event; visualSearchQuery = ''"
          @update:active-wardrobe-sub-slot="activeWardrobeSubSlot = $event"
          @update:search-query="visualSearchQuery = $event"
          @set-category="(slot, cat) => activeCategoryMap[slot] = cat"
          @randomize="randomizeVisualCombo"
          @reset-combo="resetVisualCombo"
          @clear-visual-slot="clearVisualSlot"
          @set-wardrobe-mode="setWardrobeMode"
          @open-asset-manager="openAssetManagerForCurrentTab"
          @toggle-wardrobe-item="toggleWardrobeItem"
          @select-slot-option="selectSlotOption"
          @update-wear-state="handleWearStateUpdate"
          @open-dye-popover="openDyePopover"
          @apply-dye-hex="applyDyeHex"
          @clear-slot-dye="clearSlotDye"
          @close-dye-popover="dyePopoverSlot = null"
          @apply-outfit="applyOutfitPreset"
          @outfit-saved="handleOutfitSaved"
          @apply-recommended-scene="handleApplyRecommendedScene"
          @select-set="handleSelectPackSet"
        />
        </div>

        <!-- ==================== 全屏资产中心（复用 AssetManagerModal 全能力） ==================== -->
        <LibraryView v-if="activeView === 'asset'" :api-base="API_BASE" :style-id="currentStyleId || 'photography'"
          :catalog="wardrobeCatalog" :initial-domain="assetManagerDomain" :initial-slot="activeWardrobeSubSlot"
          :initial-scope="assetManagerScope"
          :worn-id-map="wornWardrobeIdMap" :grouped-slots="slotGroupsMap"
          :selected-grouped-values="selectedGroupedValuesForManager" @close="activeView = 'studio'"
          :faces="facePersonas" :active-face-id="activeFaceId"
          :face-action-error="faceActionError"
          @catalog-updated="handleAssetCatalogUpdated" @equip-item="handleModalEquipItem"
          @open-ai-deconstruct="handleOpenAiFromManager" @apply-outfit="applyOutfitPreset"
          @open-save-outfit="activeView = 'studio'; formState.wardrobe_mode = 'modular'; activeVisualSlot = 'clothing'; nextTick(() => rightPanelRef?.openQuickSaveOutfit())"
          @grouped-updated="handleGroupedAssetUpdated" @select-grouped-item="handleSelectGroupedFromManager"
          @open-ai-scene="openDeconstructModal('scene')"
          @faces-updated="fetchFacePersonas"
          @contrast-updated="fetchContrastBPresets"
          @load-face="handleLoadFacePersona"
          @clear-face-action-error="faceActionError = ''"
          :active-pack-id="packSession.activePackId.value"
          :active-pack-name="packSession.manifest.value?.name || ''"
          @request-return-lobby="returnToLobby()"
          @packs-changed="handlePacksChanged"
          @asset-deleted="handleAssetDeleted" />

        <!-- ==================== 全屏作品库（父原图 + 衍生谱系） ==================== -->
        <GalleryView v-if="galleryMounted" v-show="activeView === 'gallery'" :api-base="API_BASE" :refresh-key="galleryRefreshKey"
          :active="activeView === 'gallery'"
          :action-error="galleryActionError" :action-busy="galleryActionBusy"
          @close="activeView = 'studio'" @preview="handleGalleryPreview"
          @apply-params="handleGalleryApplyParams" @load-to-canvas="handleGalleryLoadToCanvas"
          @set-cover="handleGallerySetCover"
          @open-creative="handleGalleryOpenCreative"
          @clear-action-error="galleryActionError = ''" />
      </div>
    </div>

    <!-- ==================== 全屏高清预览灯箱 (Lightbox Modal) ==================== -->
    <LightboxModal :open="lightboxOpen" :image-url="lightboxTarget || generatedImage"
      :gallery-ref="lightboxGalleryRef"
      @close="lightboxOpen = false; lightboxTarget = null; lightboxFilename = ''; lightboxGalleryRef = null"
      @download="downloadLightboxImage" @set-cover="handleLightboxSetCover"
      @open-creative="handleLightboxOpenCreative" />

    <!-- ==================== ✨ 创意中心（统一承载解构 / AB 反差 / 拼豆 / 看图说话） ==================== -->
    <CreativeCenterModal
      ref="creativeCenterRef"
      :open="creativeCenterOpen"
      :api-base="API_BASE"
      :has-canvas-image="Boolean(generatedImage)"
      :deepseek-ready="deepseekReady"
      :hd2d="hd2dPipeline"
      :contrast-tabs="contrastTabs"
      :contrast-tab="contrastTab"
      :contrast-selected-id="contrastSelectedId"
      :contrast-custom-text="contrastCustomText"
      :derivative-loading="derivativeLoading"
      :derivative-type="derivativeType"
      :derivative-stage="derivativeStage"
      :derivative-elapsed="derivativeElapsed"
      :derivative-error="derivativeError"
      @close="handleCreativeClose"
      @select-history="handleCreativeSelectHistory"
      @select-tab="contrastTab = $event"
      @select-master="contrastSelectedId = $event"
      @update:custom-text="contrastCustomText = $event"
      @generate-contrast="handleCreativeGenerateContrast"
      @hd2d-archived="handleCreativeHd2dArchived"
      @cancel="cancelDerivative"
      @open-deconstruct="handleCreativeOpenDeconstruct"
      @open-copywriting="handleCreativeOpenCopywriting"
    />

    <!-- Phase 3B：作品 → 风格包封面选择器（内部坐标，绝无上传 / 外链） -->
    <PackCoverPickerModal v-if="coverPickerOpen && coverPickerRef" :api-base="API_BASE" :gallery-ref="coverPickerRef"
      @applied="handleCoverApplied" @close="coverPickerOpen = false; coverPickerRef = null" />

    <p v-if="coverToast" class="cover-toast">{{ coverToast }}</p>
    <DeconstructModal
      :open="deconstructModalOpen"
      :api-base="API_BASE"
      :style-id="currentStyleId || 'photography'"
      :initial-tab="deconstructInitialTab"
      :initial-slot="deconstructInitialSlot"
      :scene-groups="getSlotGroups('scene')"
      @close="deconstructModalOpen = false"
      @wardrobe-batch-saved="handleDeconstructBatchSaved"
      @wardrobe-item-saved="handleDeconstructItemSaved"
      @scene-saved="handleDeconstructSceneSaved"
      @vault-saved="handleDeconstructVaultSaved"
      @open-vault="openVaultScope"
      @gateway-used="fetchGatewayOverview"
    />

    <!-- Phase 3D Batch 3：网关配置弹窗（大厅网关监控胶囊 / 连通门禁 / DeepSeek 降级引导） -->
    <GatewayConfigModal
      :open="gatewayConfigOpen"
      :api-base="API_BASE"
      :overview="gatewayOverview"
      @close="handleGatewayClose"
      @saved="handleGatewaySaved"
      @skip="handleGatewaySkip"
    />

    <!-- Phase 3D Batch 3：管理员口令解锁小弹窗（403 ADMIN_AUTH_REQUIRED 触发） -->
    <AdminUnlockModal
      :open="adminUnlockOpen"
      :api-base="API_BASE"
      @unlocked="handleAdminUnlocked"
      @cancel="handleAdminCancel"
    />
  </div>
</template>

<style scoped>
/* UI-1b：大厅宿主（LaunchLobby 根为 height:100%，需 flex:1 撑满 workbench-main 剩余宽度） */
.lobby-host {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
}

.lobby-entry-error {
  margin: 0;
  padding: 8px 16px;
  font-size: 0.78rem;
  color: #fecdd3;
  background: rgba(244, 63, 94, 0.16);
  border-bottom: 1px solid rgba(244, 63, 94, 0.4);
}

/* Phase 3B：封面更新轻提示 */
.cover-toast {
  position: fixed;
  left: 50%;
  bottom: 26px;
  transform: translateX(-50%);
  z-index: 90;
  margin: 0;
  padding: 8px 16px;
  border-radius: 10px;
  font-size: 0.78rem;
  font-weight: 700;
  color: #d1fae5;
  background: rgba(16, 185, 129, 0.2);
  border: 1px solid rgba(16, 185, 129, 0.45);
  backdrop-filter: blur(12px);
  animation: coverToastIn 150ms ease-out;
}

@keyframes coverToastIn {
  from {
    opacity: 0;
    transform: translate(-50%, 6px);
  }

  to {
    opacity: 1;
    transform: translate(-50%, 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .cover-toast {
    animation: none;
  }
}
</style>

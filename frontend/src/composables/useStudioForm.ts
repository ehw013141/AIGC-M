/* ==========================================================================
 * 写真工作室表单域 composable（Batch B / 域①）
 *
 * 承载：表单聚合态、左右栏插槽/纸娃娃/染色、解构弹窗回传、提示词编译 / lint /
 *       仲裁接线、Core + 当前包 → currentSlots / wardrobeCatalog 合成。
 *
 * 边界：本文件只做「写真业务编排」，不负责生图请求（useStudioRender）、
 *       不负责归档复现（useArchiveReplay）、不直接操作全屏视图导航。
 * ========================================================================== */

import { computed, nextTick, reactive, ref, watch, watchEffect, type Ref } from "vue"
import type { BuildContext, PromptBuildResult } from "../prompt/builders/types"
import { getBuilder } from "../prompt/builders/registry"
import { lintPrompt as runPromptLint, type LintIssue } from "../prompt/lint"
import {
  createEmptyTraces,
  type EnvironmentalTracesSelection,
} from "../prompt/builders/photography/traces"
import {
  compileModularWardrobe,
  type ModularWardrobeSelection,
  type WardrobeCatalog,
  type WardrobeItem,
  type WardrobeOutfitPreset,
  type WardrobeSlotKey,
} from "../prompt/builders/photography/wardrobe"
import {
  hexToFashionColor,
  resolveDyedWardrobeItem,
  type DyeableWardrobeSlot,
  type WardrobeColorOverrides,
} from "../prompt/builders/photography/colorDye"
import { getBustImpactLevel, type CaptureMode } from "../prompt/builders/photography/engine"
import type { GroupedAssetGroup, GroupedAssetSlotKey } from "../components/GroupedAssetView.vue"
import {
  VisualSlotKeys,
  type VisualSlotKey,
  visualTabsMeta,
  DEFAULT_COMPOSITIONS,
  EXPRESSION_OPTIONS,
  RESOLUTION_PIXEL_TABLE,
  PRIOR_SENSITIVE_KEYS,
} from "../config/studioOptions"
import { randomizeVisualCombo as runSmartRandomize } from "../utils/smartRandomizer"
import { resolveViewBadge, type ViewBadge } from "../prompt/builders/photography/viewVisibility"
import { NO_EFFECT_ID } from "../config/promptEffects"
import { getStyleManifest } from "../config/styleManifest"
import { synthesizeCurrentSlots } from "../utils/slotSynthesis"
import { WARDROBE_SLOT_KEYS, type PackSessionState } from "./usePackSession"
import type { CoreState } from "./useCoreState"

/** 写真表单聚合态（沿用既有松散键值 Schema，仅迁移不重构） */
export type StudioFormState = Record<string, any>

export type PromptStage = "draft" | "compiled"

export interface StudioFormDeps {
  apiBase: string
  packSession: PackSessionState
  coreState: CoreState
  /** DeepSeek 连通门禁（未连通时引导打开网关配置） */
  ensureDeepseekReady: () => boolean
  /** 网关用量刷新 */
  fetchGatewayOverview: () => Promise<void>
  /** 画布底部 / 解构类轻提示 */
  showImportReplayMsg: (msg: string) => void
}

export interface StudioFormApi {
  // 基础数据
  globalConfig: Ref<any>
  currentStyleId: Ref<string>
  currentManifest: Ref<any>
  currentSlots: Ref<Record<string, any>>
  // 视觉库切换
  activeVisualSlot: Ref<VisualSlotKey>
  activeCategoryMap: Record<VisualSlotKey, string>
  visualSearchQuery: Ref<string>
  // 表单
  formState: StudioFormState
  compositionOptions: Ref<Array<{ label: string; value: string }>>
  resolvedPixelBadge: Ref<string>
  refImages: Ref<string[]>
  // 拟真痕迹
  tracesPopoverOpen: Ref<boolean>
  toggleTracesPopover: () => void
  handleOpenDropdownKey: (key: string | null) => void
  handleModelDropdownToggle: () => void
  updateEnvironmentalTraces: (next: EnvironmentalTracesSelection) => void
  tracesPreviewText: Ref<string>
  // 提示词阶段
  isUsingCompiled: Ref<boolean>
  activeStage: Ref<PromptStage>
  compiledBlueprint: Ref<string>
  resetManualPrompt: () => void
  // 插槽视图
  isGroupedSlot: (slotKey: string) => boolean
  visibleVisualTabs: Ref<Array<{ key: VisualSlotKey; icon: string; label: string }>>
  hasVisualTabs: Ref<boolean>
  regularSlots: Ref<Array<{ key: string; slot: any }>>
  getSlotGroups: (slotKey: string) => Array<{
    label: string
    options: Array<{ label: string; value: string; disabled?: boolean }>
  }>
  slotGroupsMap: Ref<Record<VisualSlotKey, Array<{ label: string; options: Array<{ label: string; value: string; disabled?: boolean }> }>>>
  selectedValues: Ref<Record<VisualSlotKey, any>>
  selectedShortLabels: Ref<Record<VisualSlotKey, string>>
  hasSlotValues: Ref<Record<VisualSlotKey, boolean>>
  // 纸娃娃 / 染色
  wardrobeCatalog: Ref<WardrobeCatalog>
  activeWardrobeSubSlot: Ref<WardrobeSlotKey>
  dyePopoverSlot: Ref<DyeableWardrobeSlot | null>
  liveModularCompiled: Ref<ReturnType<typeof compileModularWardrobe>>
  activeOcclusionMap: Ref<Record<string, any>>
  wornWardrobeIdMap: Ref<Record<WardrobeSlotKey, string[]>>
  arbitratingPrior: Ref<boolean>
  // 下拉 / 选项
  openDropdownKey: Ref<string | null>
  selectRegularOption: (slotKey: string, val: string) => void
  selectSlotOption: (slotKey: string, val: string) => void
  getStaticDropdownLabel: (
    options: Array<{ label?: string; name?: string; value?: string; id?: string }> | undefined,
    currentVal: string,
    fallback?: string
  ) => string
  getSelectedShortLabel: (slotKey: string) => string
  // 解构弹窗
  deconstructModalOpen: Ref<boolean>
  deconstructInitialTab: Ref<"image" | "text" | "scene">
  deconstructInitialSlot: Ref<WardrobeSlotKey>
  openDeconstructModal: (initialTab?: "image" | "text" | "scene" | MouseEvent) => void
  handleDeconstructBatchSaved: (payload: {
    slots: any
    categories?: any
    saved?: Array<{ slot: WardrobeSlotKey; item: WardrobeItem }>
    equipNow: boolean
  }) => void
  handleDeconstructItemSaved: (payload: {
    slot: WardrobeSlotKey
    item: WardrobeItem
    slots: any
    categories?: any
  }) => void
  handleDeconstructSceneSaved: (payload: { groups: any; item: any; applyNow: boolean; label: string }) => void
  handleDeconstructVaultSaved: (payload: { kind: "item" | "scene"; count: number }) => void
  // 资产回传
  handleGroupedAssetUpdated: (payload: {
    slotKey: GroupedAssetSlotKey
    groups: GroupedAssetGroup[]
    replacedValue?: { oldValue: string; newValue: string }
  }) => void
  handleSelectGroupedFromManager: (payload: { slotKey: GroupedAssetSlotKey; value: string }) => void
  selectedGroupedValuesForManager: Ref<Record<GroupedAssetSlotKey, string>>
  handleAssetCatalogUpdated: (payload: {
    slots: Record<WardrobeSlotKey, WardrobeItem[]>
    categories: Record<WardrobeSlotKey, string[]>
    outfits?: WardrobeOutfitPreset[]
  }) => void
  handleModalEquipItem: (payload: { slot: WardrobeSlotKey; item: WardrobeItem }) => void
  handleOpenAiFromManager: (payload: { slot: WardrobeSlotKey }) => void
  applyOutfitPreset: (outfit: WardrobeOutfitPreset) => void
  handleWearStateUpdate: (
    field: "support_mode" | "outerwear_state" | "tuck_state",
    value: string
  ) => void
  handleOutfitSaved: (payload: { outfits: WardrobeOutfitPreset[]; label: string }) => void
  handleApplyRecommendedScene: (payload: { label: string; shortLabel: string; value: string }) => void
  openDyePopover: (slot: DyeableWardrobeSlot) => void
  applyDyeHex: (slot: DyeableWardrobeSlot, hex: string) => void
  clearSlotDye: (slot: DyeableWardrobeSlot) => void
  toggleWardrobeItem: (slot: WardrobeSlotKey, item: WardrobeItem) => void
  setWardrobeMode: (mode: "preset" | "modular") => void
  /** 清空 DeepSeek 先验仲裁缓存并回到草稿阶段（归档复现 / 套组切换依赖） */
  clearPriorOverride: () => void
  runDeepSeekPriorArbitration: () => Promise<void>
  // 组合 / 重置
  randomizeVisualCombo: () => void
  resetVisualCombo: () => void
  resetRegularSlots: () => void
  hasVisualSlotValue: (slotKey: VisualSlotKey) => boolean
  clearVisualSlot: (slotKey: VisualSlotKey) => void
  removeImage: (index: number) => void
  // 提示词派生
  buildResult: Ref<PromptBuildResult>
  computedDraftPrompt: Ref<string>
  displayedPrompt: Ref<string>
  promptStats: Ref<{ chars: number; words: number }>
  lintIssues: Ref<LintIssue[]>
  viewBadge: Ref<ViewBadge | null>
  blockingLintIssues: Ref<LintIssue[]>
  infoLintIssues: Ref<LintIssue[]>
  isManualPromptEdited: Ref<boolean>
  viewfinderAspectStyle: Ref<{ width: string; height: string }>
  // 风格切换
  selectStyle: (styleId: string) => Promise<void>
}

export function useStudioForm(deps: StudioFormDeps): StudioFormApi {
  const { apiBase, packSession, coreState } = deps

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
  const formState = reactive<StudioFormState>({
    model: "doubao-seedream-5-5-261028",
    realism_mode: "candid" as "candid" | "raw" | "editorial",
    capture_mode: "third_person" as CaptureMode,
    aspect_ratio: "3:4",
    image_size: "1.5K",
    shot_type: "",
    // 片场实拍（cinema_set）档位：镜头语感 + 必杀机位；其它包忽略
    cinema_optics: "epic_35mm" as string,
    hero_shot: "none" as string,
    // cut_in 专用肩上安全姿态文本（选择 cut_in 姿态时回填；其它场景留空）
    pose_cut_in: "" as string,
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

  // ==================== 提示词阶段状态 ====================
  const isUsingCompiled = ref(false)
  const activeStage = ref<PromptStage>("draft")
  const compiledBlueprint = ref("")

  const resetManualPrompt = () => {
    compiledBlueprint.value = ""
    isUsingCompiled.value = false
    activeStage.value = "draft"
  }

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
    if (payload.slotKey === "scene") syncSelectedSceneId(String(formState.scene || ""))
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
    deps.showImportReplayMsg(`👗 已一键换装「${outfit.label}」`)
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
  /**
   * 场景写入统一同步：按 value 反查包内 sceneList，保持 packSession.selectedSceneId
   * 与 formState.scene 一一对应（点场景卡 / 推荐场景 / 删改场景共用）。
   */
  const syncSelectedSceneId = (value: string) => {
    const target = String(value || "").trim()
    if (!target) {
      packSession.selectedSceneId.value = ""
      return
    }
    const matched = packSession.sceneList.value.find(scene => scene.value === target)
    packSession.selectedSceneId.value = matched ? matched.id : ""
  }

  const handleWearStateUpdate = (
    field: "support_mode" | "outerwear_state" | "tuck_state",
    value: string
  ) => {
    const mw = formState.modular_wardrobe as ModularWardrobeSelection
    ;(mw as any)[field] = value
    clearPriorOverride()
  }

  const handleOutfitSaved = (payload: { outfits: WardrobeOutfitPreset[]; label: string }) => {
    wardrobeCatalog.value.outfits = payload.outfits
    deps.showImportReplayMsg(`👗 已收藏套装「${payload.label}」`)
  }

  const handleApplyRecommendedScene = (payload: {
    label: string
    shortLabel: string
    value: string
  }) => {
    formState.scene = payload.value
    syncSelectedSceneId(formState.scene)
    activeCategoryMap.scene = "ALL"
    clearPriorOverride()
    deps.showImportReplayMsg(`✨ 已切换至配套场景「${payload.shortLabel}」`)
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
    if (!deps.ensureDeepseekReady()) return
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
      const res = await fetch(`${apiBase}/api/prior/arbitrate`, {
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
        void deps.fetchGatewayOverview()
      } else {
        formState.deepseek_prior_override = null
      }
    } catch {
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
    if (!deps.ensureDeepseekReady()) return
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
      syncSelectedSceneId(formState.scene)
      activeVisualSlot.value = "scene"
      activeCategoryMap.scene = "ALL"
      clearPriorOverride()
    }
    deconstructModalOpen.value = false
    deps.showImportReplayMsg(
      payload.applyNow
        ? `🏞️ 新场景「${payload.label}」已入库并应用`
        : `🏞️ 新场景「${payload.label}」已入库`
    )
  }

  // Phase 3B：解构入库统一写 Vault → 更新网关用量并给出成功提示（不触碰包内资产）
  const handleDeconstructVaultSaved = (payload: { kind: "item" | "scene"; count: number }) => {
    void deps.fetchGatewayOverview()
    deps.showImportReplayMsg(
      payload.kind === "item"
        ? `🗄️ ${payload.count} 件单品已存入全局 Vault`
        : `🗄️ ${payload.count} 个场景已存入全局 Vault`
    )
  }

  const getSelectedShortLabel = (slotKey: string): string => {
    if (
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

    // 片场包内姿态：poses.json 的真实中文 label 优先（currentSlots 不含 posesData）
    if (slotKey === "pose") {
      const packedPose = packSession.posesData.value?.poses?.find(p => p.value === val)
      if (packedPose?.label) return String(packedPose.label).split("(")[0].trim()
    }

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

  // ==================== 全局统一自适应暗色下拉引擎 ====================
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

  const selectSlotOption = (slotKey: string, val: string) => {
    formState[slotKey] = formState[slotKey] === val ? "" : val
    if (slotKey === "scene") syncSelectedSceneId(String(formState.scene || ""))
    clearPriorOverride()
  }

  // 提取指定视觉插槽的全部可用 value 列表
  const getAllSlotValues = (slotKey: string): string[] => {
    const groups = getSlotGroups(slotKey)
    const allOpts: string[] = []
    groups.forEach(g => {
      ;(g.options || []).forEach(o => {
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
        syncSelectedSceneId(String(formState.scene || ""))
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
    syncSelectedSceneId(String(formState.scene || ""))
    visualSearchQuery.value = ""
    isUsingCompiled.value = false
    activeStage.value = "draft"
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

    const renderProfile = String(packSession.manifest.value?.render_profile || "")

    const ctx: BuildContext = {
      styleId: currentStyleId.value,
      manifest: currentManifest.value,
      form: formState as Record<string, any>,
      assets: currentSlots.value,
      hasImages: refImages.value.length > 0,
      renderProfile,
    }

    const builder = getBuilder(currentStyleId.value, renderProfile)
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
    if (slotKey === "scene") syncSelectedSceneId("")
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

  return {
    globalConfig,
    currentStyleId,
    currentManifest,
    currentSlots,
    activeVisualSlot,
    activeCategoryMap,
    visualSearchQuery,
    formState,
    compositionOptions,
    resolvedPixelBadge,
    refImages,
    tracesPopoverOpen,
    toggleTracesPopover,
    handleOpenDropdownKey,
    handleModelDropdownToggle,
    updateEnvironmentalTraces,
    tracesPreviewText,
    isUsingCompiled,
    activeStage,
    compiledBlueprint,
    resetManualPrompt,
    isGroupedSlot,
    visibleVisualTabs,
    hasVisualTabs,
    regularSlots,
    getSlotGroups,
    slotGroupsMap,
    selectedValues,
    selectedShortLabels,
    hasSlotValues,
    wardrobeCatalog,
    activeWardrobeSubSlot,
    dyePopoverSlot,
    liveModularCompiled,
    activeOcclusionMap,
    wornWardrobeIdMap,
    arbitratingPrior,
    openDropdownKey,
    selectRegularOption,
    selectSlotOption,
    getStaticDropdownLabel,
    getSelectedShortLabel,
    deconstructModalOpen,
    deconstructInitialTab,
    deconstructInitialSlot,
    openDeconstructModal,
    handleDeconstructBatchSaved,
    handleDeconstructItemSaved,
    handleDeconstructSceneSaved,
    handleDeconstructVaultSaved,
    handleGroupedAssetUpdated,
    handleSelectGroupedFromManager,
    selectedGroupedValuesForManager,
    handleAssetCatalogUpdated,
    handleModalEquipItem,
    handleOpenAiFromManager,
    applyOutfitPreset,
    handleWearStateUpdate,
    handleOutfitSaved,
    handleApplyRecommendedScene,
    openDyePopover,
    applyDyeHex,
    clearSlotDye,
    toggleWardrobeItem,
    setWardrobeMode,
    clearPriorOverride,
    runDeepSeekPriorArbitration,
    randomizeVisualCombo,
    resetVisualCombo,
    resetRegularSlots,
    hasVisualSlotValue,
    clearVisualSlot,
    removeImage,
    buildResult,
    computedDraftPrompt,
    displayedPrompt,
    promptStats,
    lintIssues,
    viewBadge,
    blockingLintIssues,
    infoLintIssues,
    isManualPromptEdited,
    viewfinderAspectStyle,
    selectStyle,
  }
}

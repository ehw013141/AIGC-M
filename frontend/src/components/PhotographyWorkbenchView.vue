<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch, nextTick } from "vue"
import type { LintIssue } from "../prompt/lint"
import { formatTracesShortLabel } from "../prompt/builders/photography/traces"
import type {
  ModularWardrobeSelection,
  WardrobeItem,
  WardrobeSlotKey,
} from "../prompt/builders/photography/wardrobe"
import type { AssetManagerDomain } from "./AssetManagerModal.vue"
import type { AssetManagerScope } from "./AssetManagerModal.vue"
import type { FacePersona } from "./FaceVaultView.vue"
import type { GroupedAssetGroup, GroupedAssetSlotKey } from "./GroupedAssetView.vue"
import LibraryView from "./LibraryView.vue"
import GalleryView, { type GalleryItem } from "./GalleryView.vue"
import LightboxModal from "./LightboxModal.vue"
import PackCoverPickerModal from "./PackCoverPickerModal.vue"
import CanvasViewportStage from "./CanvasViewportStage.vue"
import PromptIslandBar from "./PromptIslandBar.vue"
import DeconstructModal from "./DeconstructModal.vue"
import CreativeCenterModal from "./CreativeCenterModal.vue"
import LeftControlPanel from "./LeftControlPanel.vue"
import RightInspirationPanel from "./RightInspirationPanel.vue"
import { CINEMA_OPTICS_OPTIONS, EXPRESSION_OPTIONS, getCupBadgeLabel } from "../config/studioOptions"
import {
  getDownloadFilename as buildDownloadFilename,
  downloadImageUri,
} from "../utils/imageUtils"
import { blobToDataUrl, resolveGalleryMediaDataUrl } from "../utils/galleryMedia"
import {
  serializeCameraDirectionForArchive,
  buildArchivePackFields,
  buildStateSnapshotPackFields,
  replayArchiveRecord,
  LEGACY_ARCHIVE_REPLAY_MESSAGE,
} from "../utils/archiveReplay"
import { parseArchivedPath } from "../utils/copywriting"
import type { GalleryRef, PackSet } from "../types/packs"
import { useDerivativePipeline } from "../composables/useDerivativePipeline"
import { useHd2dPipeline, type Hd2dSourcePayload } from "../composables/useHd2dPipeline"
import { WARDROBE_SLOT_KEYS, type PackSessionState } from "../composables/usePackSession"
import { useCoreState } from "../composables/useCoreState"
import { useStudioForm } from "../composables/useStudioForm"
import { useStudioRender } from "../composables/useStudioRender"
import { useArchiveReplay } from "../composables/useArchiveReplay"
import {
  applyPackSelectionToForm,
  buildAtomicLockMap,
  enterPackSession,
  resolveEscapeView,
  type AppView,
} from "../utils/lobbyWiring"
import {
  applyDeletionCleanupToModular,
  captureSelectionSnapshot,
  planDeletionCleanup,
} from "../utils/assetSelectionCleanup"

// ==================== 视图契约（壳层 App.vue 只保留全局导航 / 网关门禁 / 大厅） ====================
const props = defineProps<{
  /** 当前全屏视图（大厅 / 创作台 / 资产中心 / 作品库），由壳层唯一驱动 */
  activeView: AppView
  /** 包会话：壳层持有（Topbar 包名、进包 / 返大厅），视图内读写同一实例 */
  packSession: PackSessionState
  /** 壳层注入的 API 基址（开发 5173 → 8000 / 生产单端口托管） */
  apiBase: string
  /** DeepSeek 连通态（壳层按网关总览 + 本地 Key 解析） */
  deepseekReady: boolean
  /** DeepSeek 依赖动作守卫：未连通时由壳层打开网关配置弹窗 */
  ensureDeepseekReady: () => boolean
  /** 网关总览刷新（网关状态唯一读取入口在壳层） */
  fetchGatewayOverview: () => Promise<void>
}>()

const emit = defineEmits<{
  (e: "change-view", view: AppView): void
  (e: "return-lobby"): void
  (e: "need-gateway"): void
  (e: "dev-enter-pack", packId: string): void
}>()

// 兼容开发模式 (Vite 5173 -> 8000) 与生产单端口托管模式（由壳层透传，单一来源）
const API_BASE = props.apiBase
// ARC-1：包会话由壳层持有，归档复现 / 包内套组水合与工作台共用同一实例
const packSession = props.packSession
const ensureDeepseekReady = (): boolean => props.ensureDeepseekReady()
const fetchGatewayOverview = (): Promise<void> => props.fetchGatewayOverview()
// Phase 3A：Core 跨包常驻底座（与旧 /api/init 链路并行预热，UI-2 才接管左右栏渲染）
const coreState = useCoreState({ apiBase: API_BASE })

// P-FC2：渲染档位只读派生（cinema_set 走片场 UI 分支，其余包一律保持写真档行为）
const renderProfile = computed<"cinema_set" | "photography">(() =>
  packSession.manifest.value?.render_profile === "cinema_set" ? "cinema_set" : "photography"
)

// ==================== 全屏视图切换：统一抛给壳层（大厅不响应内部视图写入） ====================
const gotoView = (view: AppView) => emit("change-view", view)
// 作品库刷新信号：正向生图 / 衍生图归档成功后 ++，Gallery 自行重新拉取
const galleryRefreshKey = ref(0)
// 作品库是否已挂载过：首次进入后常驻（v-show），切走再切回不销毁 DOM、不重解缩略图
const galleryMounted = ref(false)

// ==================== Phase 3F：表单 / 渲染 / 归档复现三域状态内聚 composable ====================
// 依赖项均为 hoisted function / 已声明 ref，setup 期求值不做实际读写
const {
  globalConfig, currentStyleId,
  currentManifest, currentSlots,
  activeVisualSlot, activeCategoryMap,
  visualSearchQuery, formState,
  compositionOptions, resolvedPixelBadge,
  refImages, tracesPopoverOpen,
  toggleTracesPopover, handleOpenDropdownKey,
  handleModelDropdownToggle, updateEnvironmentalTraces,
  tracesPreviewText, isUsingCompiled,
  activeStage, compiledBlueprint,
  resetManualPrompt, isGroupedSlot,
  visibleVisualTabs, hasVisualTabs,
  regularSlots, getSlotGroups,
  slotGroupsMap, selectedValues,
  selectedShortLabels, hasSlotValues,
  wardrobeCatalog, activeWardrobeSubSlot,
  dyePopoverSlot, liveModularCompiled,
  activeOcclusionMap, wornWardrobeIdMap,
  arbitratingPrior, openDropdownKey,
  selectRegularOption, selectSlotOption,
  getStaticDropdownLabel, getSelectedShortLabel,
  deconstructModalOpen, deconstructInitialTab,
  deconstructInitialSlot, openDeconstructModal,
  handleDeconstructBatchSaved, handleDeconstructItemSaved,
  handleDeconstructSceneSaved, handleDeconstructVaultSaved,
  handleGroupedAssetUpdated, handleSelectGroupedFromManager,
  selectedGroupedValuesForManager, handleAssetCatalogUpdated,
  handleModalEquipItem, handleOpenAiFromManager,
  applyOutfitPreset, handleWearStateUpdate,
  handleOutfitSaved, handleApplyRecommendedScene,
  openDyePopover, applyDyeHex,
  clearSlotDye, toggleWardrobeItem,
  setWardrobeMode, clearPriorOverride,
  runDeepSeekPriorArbitration, randomizeVisualCombo,
  resetVisualCombo, resetRegularSlots,
  hasVisualSlotValue, clearVisualSlot,
  removeImage, buildResult,
  computedDraftPrompt, displayedPrompt,
  promptStats, lintIssues,
  viewBadge, blockingLintIssues,
  infoLintIssues, isManualPromptEdited,
  viewfinderAspectStyle, selectStyle,
} = useStudioForm({
  apiBase: API_BASE,
  packSession,
  coreState,
  ensureDeepseekReady,
  fetchGatewayOverview,
  showImportReplayMsg,
})

const {
  loading, generatedImage,
  renderError, elapsedSeconds,
  lastRenderDuration, lastRenderedModel,
  lastArchivedPath, lastArchivedFilename,
  currentModelMeta, modelShortBadge,
  providerBrand, loadingProgressPercent,
  loadingStageInfo, startTimer,
  stopTimer, handleGenerate,
  cancelGeneration, switchModelAndRetry,
  setDerivativeHooks,
} = useStudioRender({
  apiBase: API_BASE,
  formState,
  globalConfig,
  refImages,
  currentManifest,
  draftPrompt: computedDraftPrompt,
  activeStage,
  compiledBlueprint,
  resolvedPixelBadge,
  galleryRefreshKey,
  buildRenderMetadata,
  fetchGatewayOverview,
})

const {
  importArchiveInputRef, triggerImportArchive,
  handleImportArchiveFile, applyArchiveRecord,
  applyPackReplayToFormState,
} = useArchiveReplay({
  formState,
  wardrobeCatalog,
  currentSlots,
  globalConfig,
  compositionOptions,
  activeCategoryMap,
  visualSearchQuery,
  tracesPopoverOpen,
  dyePopoverSlot,
  refImages,
  clearPriorOverride,
  packSession,
  showImportReplayMsg,
  enterWorkbench: () => {
    gotoView("studio")
  },
})

// ==================== 提示词灵动岛（交互已内聚至 PromptIslandBar） ====================
const promptIslandRef = ref<InstanceType<typeof PromptIslandBar> | null>(null)

// 全屏灯箱预览状态 (Lightbox)
const lightboxOpen = ref(false)
const lightboxTarget = ref<string | null>(null)
const lightboxFilename = ref<string>("")
/** Phase 3B：灯箱来源若为作品库，则携带内部坐标用于「设为封面」 */
const lightboxGalleryRef = ref<GalleryRef | null>(null)

// 网关配置 / 连通门禁 / 管理员解锁均由壳层 App.vue 持有，视图只消费 deepseekReady / 守卫回调

const rightPanelRef = ref<InstanceType<typeof RightInspirationPanel> | null>(null)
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
  gotoView("asset")
}

// 一键跳转资产中心 · 全局仓库作用域
const openVaultScope = () => {
  deconstructModalOpen.value = false
  assetManagerScope.value = "vault"
  assetManagerDomain.value = "wardrobe"
  gotoView("asset")
}

// 资产中心「保存穿搭」→ 回创作台、切模块化、定位服装槽并打开快速保存浮层
const handleQuickSaveOutfit = () => {
  gotoView("studio")
  formState.wardrobe_mode = "modular"
  activeVisualSlot.value = "clothing"
  nextTick(() => rightPanelRef.value?.openQuickSaveOutfit())
}

// 子视图请求返回大厅 → 上抛壳层统一处理（由壳层卸载包会话）
const handleReturnLobby = () => emit("return-lobby")

const handleGlobalClickOutside = (e: MouseEvent) => {
  const target = e.target as HTMLElement | null
  if (openDropdownKey.value && target && !target.closest(".studio-dropdown")) {
    openDropdownKey.value = null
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

const importReplayMsg = ref<string>("")
let importReplayTimer: ReturnType<typeof setTimeout> | null = null

function showImportReplayMsg(msg: string) {
  importReplayMsg.value = msg
  if (importReplayTimer) clearTimeout(importReplayTimer)
  importReplayTimer = setTimeout(() => {
    importReplayMsg.value = ""
  }, 8000)
}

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
      if (presetPack) emit("dev-enter-pack", presetPack)
    }
  } catch {
    // 截图钩子异常不影响正常初始化
  }
})

onUnmounted(() => {
  // 计时器 / AbortController 由 useStudioRender 内部自清理，此处只收全局监听与提示定时器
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
      const nextView = resolveEscapeView(props.activeView)
      if (nextView) gotoView(nextView)
      else if (props.activeView === "studio") promptIslandRef.value?.closeIsland()
    }
  }
}

// --- 网关查询由壳层统一持有（fetchGatewayOverview 由 props 透传） ---

// ARC-1：归档 v2 关联字段输入（包会话 + 当前工作台六槽快照）
function buildArchivePackInput() {
  return {
    pack_id: packSession.activePackId.value || null,
    set_id: packSession.selectedSetId.value || null,
    wardrobe_mode: formState.wardrobe_mode,
    selected_scene_id: packSession.selectedSceneId.value || null,
    modular_wardrobe: formState.modular_wardrobe as ModularWardrobeSelection,
  }
}

// ==================== P-FC2：片场实拍（cinema_set）派生数据 ====================
/** 按套组 id 反查所属分组 franchise_id（groups 真源带 franchise_id，仅片场包有值） */
const resolveSetFranchiseId = (setId: string): string | null => {
  const set = packSession.setList.value.find(item => item.id === String(setId || ""))
  if (!set) return null
  const group = packSession.setGroups.value.find(item => item.id === set.group_id)
  return group?.franchise_id ? String(group.franchise_id) : null
}

/** 当前片场：selectedSet → default_set → 第一个带 franchise 的分组，逐级回落 */
const cinemaFranchiseId = computed<string | null>(() => {
  if (renderProfile.value !== "cinema_set") return null
  const direct = resolveSetFranchiseId(packSession.selectedSetId.value)
  if (direct) return direct
  const defaultId = String(packSession.manifest.value?.default_set_id || "")
  const fromDefault = resolveSetFranchiseId(defaultId)
  if (fromDefault) return fromDefault
  const firstGroup = packSession.setGroups.value.find(g => !!g.franchise_id)
  return firstGroup?.franchise_id ? String(firstGroup.franchise_id) : null
})

/** 片场配套场景：按选中套组的 recommended_scene_id 关联到真实场景 value（已选同景则不提示） */
const cinemaRecommendedScene = computed<{ label: string; shortLabel: string; value: string } | null>(() => {
  if (renderProfile.value !== "cinema_set") return null
  const sceneId = String(packSession.selectedSet.value?.recommended_scene_id || "")
  if (!sceneId) return null
  const scene = packSession.sceneList.value.find(item => item.id === sceneId)
  if (!scene || !scene.value) return null
  if (scene.value === formState.scene) return null
  return {
    label: scene.label,
    shortLabel: scene.label.split("(")[0].trim(),
    value: scene.value,
  }
})

/** 片场场景分组：由 scenes.json 的 group（带 franchise_id）× scene 合成，供右栏 scene 分支消费 */
const cinemaSceneGroups = computed<
  Array<{ franchiseId: string; label: string; scenes: Array<{ id: string; label: string; value: string }> }>
>(() => {
  if (renderProfile.value !== "cinema_set") return []
  const scenes = packSession.sceneList.value
  return packSession.sceneGroups.value
    .filter(group => !!group.franchise_id)
    .map(group => ({
      franchiseId: String(group.franchise_id),
      label: group.label,
      scenes: scenes
        .filter(scene => scene.group_id === group.id)
        .map(scene => ({ id: scene.id, label: scene.label, value: scene.value })),
    }))
})

/** 必杀机位：设 hero_shot 并把 shot_type 对齐现有合法值（匹配不到则保留原值） */
const handleApplyHeroShot = (hero: "cut_in" | "wide_hero") => {
  formState.hero_shot = hero
  const shots: Array<{ label?: string; value?: string }> = globalConfig.value?.shot_types || []
  const keywords = hero === "cut_in" ? ["特写", "close-up"] : ["全身照", "full body"]
  const match = (text: string) => keywords.some(k => text.toLowerCase().includes(k.toLowerCase()))
  const hit =
    shots.find(opt => match(String(opt.label || ""))) ||
    shots.find(opt => match(String(opt.value || "")))
  if (hit?.value) formState.shot_type = String(hit.value)
}

/** 统一选项选择：cinema 下手动改景别复位必杀机位；photography 路径零行为变化 */
const handleSelectOption = (slotKey: string, value: string) => {
  selectRegularOption(slotKey, value)
  if (slotKey === "shot_type" && renderProfile.value === "cinema_set") {
    formState.hero_shot = "none"
  }
  if (slotKey === "pose" && renderProfile.value === "cinema_set") {
    const hit = packSession.posesData?.value?.poses?.find((p: any) => p.value === value)
    formState.pose_cut_in = hit?.cut_in_value || ""
  }
}

/** 右栏槽位选择包装：cinema 下选中 pose 时回填 cut_in 安全姿态文本 */
const handleSelectSlotOption = (slotKey: string, value: string) => {
  selectSlotOption(slotKey, value)
  if (slotKey === "pose" && renderProfile.value === "cinema_set") {
    const hit = packSession.posesData?.value?.poses?.find((p: any) => p.value === value)
    formState.pose_cut_in = hit?.cut_in_value || ""
  }
}

// --- 统一构建归档元数据（A/B 共用，A 面键名与取值保持原样） ---
function buildRenderMetadata() {
  const archivePack = buildArchivePackFields(buildArchivePackInput())
  const cinemaOpticsLabel =
    CINEMA_OPTICS_OPTIONS.find(opt => opt.value === formState.cinema_optics)?.label ||
    CINEMA_OPTICS_OPTIONS[0].label
  return {
  realism_mode: renderProfile.value === "cinema_set" ? "cinema_set" : formState.realism_mode,
  // P-FC2：片场实拍档位（仅 cinema_set 包写入；写真档 metadata 保持零变化）
  ...(renderProfile.value === "cinema_set"
    ? {
        cinema_optics: cinemaOpticsLabel,
        cinema_optics_value: formState.cinema_optics,
        hero_shot: formState.hero_shot,
      }
    : {}),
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
  camera_label: renderProfile.value === "cinema_set" ? cinemaOpticsLabel : getSelectedShortLabel("camera"),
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
    realism_mode: renderProfile.value === "cinema_set" ? "cinema_set" : formState.realism_mode,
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
    camera: renderProfile.value === "cinema_set" ? cinemaOpticsLabel : formState.camera,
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

// 互斥守护：正向生图进行中阻断衍生；A 面重绘成功即清残留衍生图
setDerivativeHooks({
  isBusy: () => derivativeLoading.value,
  resetOnSuccess: backToSingle,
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
watch(
  () => props.activeView,
  (next) => {
    if (next === "gallery") {
      galleryActionError.value = ""
      galleryMounted.value = true
    }
  }
)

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

// ==================== UI-1b：进包后的套组态写回（包加载 / 门禁由壳层 App.vue 负责） ====================
// 进入插件包：壳层已完成 enterPackSession，这里只做入口套组水合 → 影楼套组态写回表单
// （preset + clothing = set.value），随后由壳层切到创作台
const applyEnteredPack = (set: PackSet) => {
  applyPackSelectionToForm(formState, set, packSession.modular_wardrobe.value)
  // 推荐场景联动（之后仍可在场景库手动改选）
  const sceneValue = String(packSession.selectedScene.value?.value || "")
  if (sceneValue) formState.scene = sceneValue
  // 片场实拍进包默认 16:9 电影画幅（仅入口写入，用户仍可手改 3:4）
  if (renderProfile.value === "cinema_set") formState.aspect_ratio = "16:9"
  clearPriorOverride()
}

defineExpose({
  // Topbar 网关胶囊 / 生成态需要的只读视图状态
  loading,
  renderError,
  elapsedSeconds,
  arbitratingPrior,
  // 壳层入口：Activity Rail 打开创意中心 / 进包后套组态写回
  openCreativeCenter,
  applyEnteredPack,
})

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
  if (plan.clearScene) {
    formState.scene = ""
    packSession.selectedSceneId.value = ""
  }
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
        gotoView("studio")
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
    gotoView("studio")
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
    gotoView("studio")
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
    gotoView("studio")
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
  gotoView("asset")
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
  <!-- 创作台面板：三栏主体 + 作品库 / 资产中心（v-show 保住表单 / 参考图 / 成片 DOM 状态） -->
  <div class="workbench-panels" v-show="activeView !== 'lobby'">
    <!-- 创作台三栏 -->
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
          :render-profile="renderProfile"
          :face-vault-open="faceVaultOpen"
          :faces="facePersonas"
          :active-face-id="activeFaceId"
          :active-face-name="activeFaceName"
          :api-base="apiBase"
          @update:open-dropdown-key="handleOpenDropdownKey"
          @update-field="(key, val) => formState[key] = val"
          @select-option="handleSelectOption"
          @apply-hero-shot="handleApplyHeroShot"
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
              :api-base="apiBase"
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
              @need-gateway="emit('need-gateway')"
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
          :api-base="apiBase"
          :style-id="currentStyleId || 'photography'"
          :render-profile="renderProfile"
          :poses-data="packSession.posesData.value"
          :franchise-id="cinemaFranchiseId"
          :recommended-scene="cinemaRecommendedScene"
          :hero-shot="formState.hero_shot"
          :cinema-scene-groups="cinemaSceneGroups"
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
          @select-slot-option="handleSelectSlotOption"
          @update-wear-state="handleWearStateUpdate"
          @open-dye-popover="openDyePopover"
          @apply-dye-hex="applyDyeHex"
          @clear-slot-dye="clearSlotDye"
          @close-dye-popover="dyePopoverSlot = null"
          @apply-outfit="applyOutfitPreset"
          @outfit-saved="handleOutfitSaved"
          @apply-recommended-scene="handleApplyRecommendedScene"
          @select-set="handleSelectPackSet"
          @apply-hero-shot="handleApplyHeroShot"
        />
    </div>

    <!-- ==================== 全屏资产中心（复用 AssetManagerModal 全能力） ==================== -->
    <LibraryView v-if="activeView === 'asset'" :api-base="apiBase" :style-id="currentStyleId || 'photography'"
      :catalog="wardrobeCatalog" :initial-domain="assetManagerDomain" :initial-slot="activeWardrobeSubSlot"
      :initial-scope="assetManagerScope"
      :worn-id-map="wornWardrobeIdMap" :grouped-slots="slotGroupsMap"
      :selected-grouped-values="selectedGroupedValuesForManager" @close="gotoView('studio')"
      :faces="facePersonas" :active-face-id="activeFaceId"
      :face-action-error="faceActionError"
      @catalog-updated="handleAssetCatalogUpdated" @equip-item="handleModalEquipItem"
      @open-ai-deconstruct="handleOpenAiFromManager" @apply-outfit="applyOutfitPreset"
      @open-save-outfit="handleQuickSaveOutfit"
      @grouped-updated="handleGroupedAssetUpdated" @select-grouped-item="handleSelectGroupedFromManager"
      @open-ai-scene="openDeconstructModal('scene')"
      @faces-updated="fetchFacePersonas"
      @contrast-updated="fetchContrastBPresets"
      @load-face="handleLoadFacePersona"
      @clear-face-action-error="faceActionError = ''"
      :active-pack-id="packSession.activePackId.value"
      :active-pack-name="packSession.manifest.value?.name || ''"
      @request-return-lobby="handleReturnLobby"
      @packs-changed="handlePacksChanged"
      @asset-deleted="handleAssetDeleted" />

    <!-- ==================== 全屏作品库（父原图 + 衍生谱系） ==================== -->
    <GalleryView v-if="galleryMounted" v-show="activeView === 'gallery'" :api-base="apiBase" :refresh-key="galleryRefreshKey"
      :active="activeView === 'gallery'"
      :action-error="galleryActionError" :action-busy="galleryActionBusy"
      @close="gotoView('studio')" @preview="handleGalleryPreview"
      @apply-params="handleGalleryApplyParams" @load-to-canvas="handleGalleryLoadToCanvas"
      @set-cover="handleGallerySetCover"
      @open-creative="handleGalleryOpenCreative"
      @clear-action-error="galleryActionError = ''" />
  </div>

  <!-- 四个 fixed 弹窗 + 封面提示统一 Teleport 到 body：
       规避 .floating-workbench 的 backdrop-filter 创建包含块、削弱 position:fixed 的定位问题
       （几何等价，仅把 DOM 挂载点上移到 body） -->
  <Teleport to="body">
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
      :api-base="apiBase"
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
    <PackCoverPickerModal v-if="coverPickerOpen && coverPickerRef" :api-base="apiBase" :gallery-ref="coverPickerRef"
      @applied="handleCoverApplied" @close="coverPickerOpen = false; coverPickerRef = null" />

    <!-- 解构弹窗 -->
    <DeconstructModal
      :open="deconstructModalOpen"
      :api-base="apiBase"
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

    <p v-if="coverToast" class="cover-toast">{{ coverToast }}</p>
  </Teleport>
</template>

<style scoped>
/* 工作台面板根：占据 Activity Rail 之外的全部槽位（等价原 workbench-body 直接挂 workbench-main 的布局） */
.workbench-panels {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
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

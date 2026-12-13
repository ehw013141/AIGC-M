<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue"
import {
  OUTERWEAR_STATE_OPTIONS,
  SUPPORT_MODE_OPTIONS,
  TUCK_STATE_OPTIONS,
  WARDROBE_SUB_TABS,
  type VisualSlotKey,
} from "../config/studioOptions"
import type {
  DyeableWardrobeSlot,
  WardrobeColorOverrides,
} from "../prompt/builders/photography/colorDye"
import type {
  ModularWardrobeSelection,
  WardrobeCatalog,
  WardrobeItem,
  WardrobeOutfitPreset,
  WardrobeSlotKey,
} from "../prompt/builders/photography/wardrobe"
import { compressDataUrlToThumb } from "../utils/imageUtils"
import { createPacksApi } from "../api/packsApi"
import type { PackPosesDoc } from "../types/packs"
import WardrobeDyePopover from "./WardrobeDyePopover.vue"

interface SlotGroup {
  label: string
  options: Array<{ label: string; value: string; disabled?: boolean; recommended_scene?: string }>
}

/** 影楼套组列表项（App 端由 packSession.setList + setGroups 派生） */
interface PackSetListItem {
  id: string
  label: string
  group_id: string
  group_label?: string
}

/** 原子锁映射：兼容 App 端 buildAtomicLockMap 的 {locked,reason} 与简化布尔值 */
type AtomicLockInput = Record<string, { locked: boolean; reason?: string } | boolean>

const props = defineProps<{
  apiBase: string
  styleId: string
  /** 当前激活风格包 id（packs 数据容器；为空时禁止写回包资产） */
  activePackId?: string
  visibleVisualTabs: Array<{ key: VisualSlotKey; icon: string; label: string }>
  activeVisualSlot: VisualSlotKey
  activeCategoryMap: Record<VisualSlotKey, string>
  searchQuery: string
  wardrobeMode: "preset" | "modular"
  modularWardrobe: ModularWardrobeSelection
  wardrobeCatalog: WardrobeCatalog
  activeWardrobeSubSlot: WardrobeSlotKey
  activeOcclusionMap: Record<string, { status: string; reason_zh?: string }>
  dyePopoverSlot: DyeableWardrobeSlot | null
  slotGroupsMap: Record<VisualSlotKey, SlotGroup[]>
  selectedValues: Record<VisualSlotKey, string>
  selectedShortLabels: Record<VisualSlotKey, string>
  hasSlotValues: Record<VisualSlotKey, boolean>
  generatedImage: string | null
  /** 当前插件包的影楼套组列表（空数组 = 本包暂无套组） */
  packSetList?: PackSetListItem[]
  /** 当前选中的影楼套组 id */
  selectedSetId?: string
  /** 原子一体件锁定的槽位映射（inner_top 永不入锁） */
  atomicLockMap?: AtomicLockInput
  /** 是否已进入插件包（false 时隐藏影楼套组块，避免大厅/未进包态显示「本包暂无套组」） */
  packActive?: boolean
  /** 渲染档位：cinema_set 走片场 UI 分支（其余包保持写真档行为） */
  renderProfile?: string
  /** 片场姿态文档（cinema_set 包才有；旧包为 null） */
  posesData?: PackPosesDoc | null
  /** 当前片场 franchise_id（由选中套组反查，缺少时回落） */
  franchiseId?: string | null
  /** 片场配套场景推荐（按推荐场景 id 关联） */
  recommendedScene?: { label: string; shortLabel: string; value: string } | null
  /** 当前必杀机位（none / cut_in / wide_hero），驱动必杀技联动 CTA */
  heroShot?: string
  /** 片场场景分组（父级按 scenes.json 的 group + franchise_id 合成） */
  cinemaSceneGroups?: Array<{
    franchiseId: string
    label: string
    scenes: Array<{ id: string; label: string; value: string }>
  }>
}>()

const emit = defineEmits<{
  (e: "update:activeVisualSlot", slot: VisualSlotKey): void
  (e: "update:activeWardrobeSubSlot", slot: WardrobeSlotKey): void
  (e: "update:searchQuery", query: string): void
  (e: "set-category", slot: VisualSlotKey, category: string): void
  (e: "randomize"): void
  (e: "reset-combo"): void
  (e: "clear-visual-slot", slot: VisualSlotKey): void
  (e: "set-wardrobe-mode", mode: "preset" | "modular"): void
  (e: "open-asset-manager"): void
  (e: "toggle-wardrobe-item", slot: WardrobeSlotKey, item: WardrobeItem): void
  (e: "select-slot-option", slot: VisualSlotKey, value: string): void
  (e: "update-wear-state", field: "support_mode" | "outerwear_state" | "tuck_state", value: string): void
  (e: "open-dye-popover", slot: DyeableWardrobeSlot): void
  (e: "apply-dye-hex", slot: DyeableWardrobeSlot, hex: string): void
  (e: "clear-slot-dye", slot: DyeableWardrobeSlot): void
  (e: "close-dye-popover"): void
  (e: "apply-outfit", outfit: WardrobeOutfitPreset): void
  (e: "outfit-saved", payload: { outfits: WardrobeOutfitPreset[]; label: string }): void
  (e: "apply-recommended-scene", payload: { label: string; shortLabel: string; value: string }): void
  (e: "select-set", setId: string): void
  (e: "apply-hero-shot", hero: "cut_in" | "wide_hero"): void
}>()

const packsApi = createPacksApi(props.apiBase)

const packSets = computed<PackSetListItem[]>(() =>
  Array.isArray(props.packSetList) ? props.packSetList : []
)

/**
 * 影楼套组卡片文案减负（Phase 3E）：
 * 卡片上方已有分组筛选胶囊，卡内不再重复「分组全名 + 套组名」双行全文，
 * 主标题只留干净套组名，副行只留去英文括号后的分组短名；完整名称保留在 title 属性。
 */
const stripBracketSuffix = (text: string): string =>
  String(text || "").split(/[\(（]/)[0].trim()

const packSetCardTitle = (label: string): string => stripBracketSuffix(label) || label

const packSetGroupShort = (groupLabel?: string): string => stripBracketSuffix(groupLabel || "")

// ==================== P-FC2：片场实拍（cinema_set）分支 ====================
const isCinemaProfile = computed(() => props.renderProfile === "cinema_set")

/** cinema 三 Tab 标题（条件覆盖；photography 仍用 visualTabsMeta 原值） */
const CINEMA_TAB_META: Record<VisualSlotKey, { icon: string; label: string }> = {
  clothing: { icon: "🎭", label: "角色套组" },
  pose: { icon: "🎬", label: "姿态与必杀技" },
  scene: { icon: "🏞️", label: "片场场景" },
}

const displayTabIcon = (tab: { key: VisualSlotKey; icon: string }): string =>
  isCinemaProfile.value ? CINEMA_TAB_META[tab.key].icon : tab.icon

const displayTabLabel = (tab: { key: VisualSlotKey; label: string }): string =>
  isCinemaProfile.value ? CINEMA_TAB_META[tab.key].label : tab.label

/** 片场大类短名：「🐺 魔兽片场 · 艾泽拉斯实拍」→「🐺 魔兽」 */
const cinemaGroupShort = (label?: string): string => {
  const first = String(label || "").split("·")[0].trim()
  const trimmed = first.replace(/片场$/, "").trim()
  return trimmed || first
}

/** 角色套组：按片场大类（packSetList.group_label）分组，全部片场用 ALL */
const cinemaFranchiseGroups = computed(() => {
  const seen = new Set<string>()
  const out: Array<{ label: string; short: string; count: number }> = []
  for (const set of packSets.value) {
    const label = set.group_label || set.group_id
    if (!label) continue
    if (seen.has(label)) {
      const hit = out.find(item => item.label === label)
      if (hit) hit.count += 1
      continue
    }
    seen.add(label)
    out.push({ label, short: cinemaGroupShort(label), count: 1 })
  }
  return out
})

const activeClothingCategory = computed<string>(() => {
  const cat = String(props.activeCategoryMap.clothing || "ALL")
  return cinemaFranchiseGroups.value.some(g => g.label === cat) ? cat : "ALL"
})

const cinemaCharacterSets = computed(() => {
  const q = props.searchQuery.trim().toLowerCase()
  return packSets.value.filter(set => {
    const groupLabel = set.group_label || set.group_id
    if (activeClothingCategory.value !== "ALL" && groupLabel !== activeClothingCategory.value) return false
    if (!q) return true
    return `${set.label} ${set.group_label || ""}`.toLowerCase().includes(q)
  })
})

/** 姿态：posesData 分组（专属技能组按 franchise_id 对齐，通用组为 franchise_id 缺省） */
const poseGroups = computed(() => props.posesData?.groups || [])
const poseList = computed(() => props.posesData?.poses || [])

const commonPoseGroupId = computed(
  () => poseGroups.value.find(group => !group.franchise_id)?.id || "fc_pose_grp_common"
)

const heroPoseGroup = computed(() => {
  const fid = String(props.franchiseId || "")
  if (!fid) return null
  return poseGroups.value.find(group => !!group.franchise_id && String(group.franchise_id) === fid) || null
})

const heroPoses = computed(() => {
  const gid = heroPoseGroup.value?.id
  return gid ? poseList.value.filter(pose => pose.group_id === gid) : []
})

const commonPoses = computed(() =>
  poseList.value.filter(pose => pose.group_id === commonPoseGroupId.value)
)

const selectedPoseGroupId = computed(
  () => poseList.value.find(pose => pose.value === props.selectedValues.pose)?.group_id || ""
)

/** 必杀技联动 CTA：选中专属必杀姿态且当前不是大魄力机位时出现 */
const showHeroShotCta = computed(() => {
  if (!isCinemaProfile.value || props.activeVisualSlot !== "pose") return false
  const heroGroup = heroPoseGroup.value
  if (!heroGroup || selectedPoseGroupId.value !== heroGroup.id) return false
  const heroShot = String(props.heroShot || "none")
  return heroShot !== "cut_in" && heroShot !== "wide_hero"
})

/** 片场场景：父级按 scenes.json 分组合成；默认聚焦当前片场分组 */
const cinemaSceneGroupList = computed(() => props.cinemaSceneGroups || [])

const cinemaSceneCategory = ref<string>("")

const currentCinemaSceneGroup = computed(() => {
  const fid = String(props.franchiseId || "")
  if (!fid) return null
  return cinemaSceneGroupList.value.find(group => group.franchiseId === fid) || null
})

const cinemaScenePills = computed(() => {
  const current = currentCinemaSceneGroup.value
  return current ? [current] : cinemaSceneGroupList.value
})

const cinemaScenes = computed(() => {
  if (cinemaSceneCategory.value === "ALL") {
    return cinemaSceneGroupList.value.flatMap(group => group.scenes)
  }
  const group = cinemaSceneGroupList.value.find(item => item.franchiseId === cinemaSceneCategory.value)
  return group ? group.scenes : []
})

const totalCinemaScenes = computed(() =>
  cinemaSceneGroupList.value.reduce((acc, group) => acc + group.scenes.length, 0)
)

watch(
  () => [props.activeVisualSlot, props.franchiseId, cinemaSceneGroupList.value.length] as const,
  () => {
    if (!isCinemaProfile.value || props.activeVisualSlot !== "scene") return
    const groups = cinemaSceneGroupList.value
    const valid =
      cinemaSceneCategory.value === "ALL" ||
      groups.some(group => group.franchiseId === cinemaSceneCategory.value)
    if (valid) return
    cinemaSceneCategory.value = currentCinemaSceneGroup.value?.franchiseId || "ALL"
  },
  { immediate: true }
)

/** Tab 计数：cinema 下按包内角色 / 姿态 / 场景数量展示 */
const tabCount = (key: VisualSlotKey): number => {
  if (!isCinemaProfile.value) return getTotalSlotCount(key)
  if (key === "clothing") return packSets.value.length
  if (key === "pose") return poseList.value.length
  return cinemaSceneGroupList.value.reduce((acc, group) => acc + group.scenes.length, 0)
}

/** combo-summary「✨ 切配套」：cinema 用父级 recommendedScene，写真沿用按 label 匹配 */
const sceneRecommendation = computed(() =>
  isCinemaProfile.value ? props.recommendedScene || null : recommendedSceneMatch.value
)

/** 原子锁判定：兼容 boolean 与 {locked} 两种入参 */
const isSlotLocked = (slot: string): boolean => {
  const entry = props.atomicLockMap?.[slot]
  if (entry === true) return true
  return Boolean(entry && typeof entry === "object" && entry.locked)
}

const slotLockReason = (slot: string): string => {
  const entry = props.atomicLockMap?.[slot]
  if (entry && typeof entry === "object" && entry.reason) return String(entry.reason)
  return "已由一体件覆盖"
}

const activeWardrobeCategory = ref<string>("ALL")

watch(
  () => props.activeWardrobeSubSlot,
  () => {
    // 仅当原类目已不在新槽位的类目值域内时才回退「全部」，仍在值域内则保留用户选择
    const cat = activeWardrobeCategory.value
    if (cat === "ALL") return
    const stillValid = cat === "__FAV__"
      ? currentSlotFavCount.value > 0
      : currentWardrobeCategories.value.includes(cat)
    if (!stillValid) activeWardrobeCategory.value = "ALL"
  }
)

// ==================== 分类 / 计数 / 过滤 ====================
const getSlotGroups = (slotKey: VisualSlotKey): SlotGroup[] => props.slotGroupsMap[slotKey] || []

/** Phase 3B：套装态（clothing + preset）不再渲染 legacy 主题套装网格，只留本包影楼套组 */
const isLegacyPresetGrid = computed(
  () => props.activeVisualSlot === "clothing" && props.styleId === "photography" && props.wardrobeMode === "preset"
)

const recommendedSceneMatch = computed(() => {
  if (props.wardrobeMode !== "preset") return null
  const clothingValue = String(props.selectedValues.clothing || "")
  if (!clothingValue) return null

  let recommended = ""
  for (const group of getSlotGroups("clothing")) {
    const hit = (group.options || []).find(
      option => option.value === clothingValue && option.recommended_scene
    )
    if (hit) {
      recommended = String(hit.recommended_scene || "").trim()
      break
    }
  }
  if (!recommended) return null

  const sceneOptions = getSlotGroups("scene").flatMap(group => group.options || [])
  const matched =
    sceneOptions.find(option => option.label === recommended) ||
    sceneOptions.find(option => option.label.split("(")[0].trim() === recommended) ||
    sceneOptions.find(option => option.label.toLowerCase().includes(recommended.toLowerCase()))
  if (!matched) return null
  if (matched.value === props.selectedValues.scene) return null

  return {
    label: matched.label,
    shortLabel: matched.label.split("(")[0].trim(),
    value: matched.value,
  }
})

const getSlotCategories = (slotKey: VisualSlotKey) => {
  const groups = getSlotGroups(slotKey)
  return groups.map(g => ({
    label: g.label,
    shortLabel: g.label.split("(")[0].trim(),
    count: Array.isArray(g.options) ? g.options.length : 0,
  }))
}

const getTotalSlotCount = (slotKey: VisualSlotKey) =>
  getSlotGroups(slotKey).reduce(
    (acc, g) => acc + (Array.isArray(g.options) ? g.options.length : 0),
    0
  )

const getFlatFilteredOptions = (slotKey: VisualSlotKey) => {
  const groups = getSlotGroups(slotKey)
  const activeCat = props.activeCategoryMap[slotKey] || "ALL"
  const targetGroups =
    activeCat === "ALL" ? groups : groups.filter(g => g.label === activeCat)

  const q = props.searchQuery.trim().toLowerCase()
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

const getOcclusionStatusTag = (status: string) => {
  if (status === "visible") return "可见"
  if (status === "partial") return "局部"
  if (status === "occluded") return "遮挡"
  if (status === "off_frame") return "画外"
  return "未选"
}

const currentWardrobeCategories = computed<string[]>(() => {
  const slot = props.activeWardrobeSubSlot
  const fromCatalog = props.wardrobeCatalog.categories?.[slot] || []
  const set = new Set<string>(fromCatalog.filter(Boolean))
  for (const it of props.wardrobeCatalog.slots[slot] || []) {
    if (it.category) set.add(it.category)
  }
  return Array.from(set)
})

const currentSlotFavCount = computed<number>(() =>
  (props.wardrobeCatalog.slots[props.activeWardrobeSubSlot] || []).filter(x => x.favorite).length
)

// 分类胶囊条溢出检测：全局滚动条被系统性隐藏，改用底部渐隐 mask 提示可滚动
const catStripRef = ref<HTMLElement | null>(null)
const catStripFadeBottom = ref(false)
let catStripObserver: ResizeObserver | null = null
let observedCatStripEl: HTMLElement | null = null

const refreshCatStripScrollable = () => {
  const el = catStripRef.value
  if (el !== observedCatStripEl) {
    if (observedCatStripEl) {
      observedCatStripEl.removeEventListener("scroll", refreshCatStripScrollable)
    }
    catStripObserver?.disconnect()
    observedCatStripEl = el
    if (el) {
      el.addEventListener("scroll", refreshCatStripScrollable, { passive: true })
      catStripObserver?.observe(el)
    }
  }
  // 仅当下方仍有内容时才显示底部渐隐；滚到底后撤掉，避免末行被永久淡出
  catStripFadeBottom.value = !!el && el.scrollHeight - el.scrollTop - el.clientHeight > 1
}

onMounted(() => {
  if (typeof ResizeObserver !== "undefined") {
    catStripObserver = new ResizeObserver(() => refreshCatStripScrollable())
  }
  refreshCatStripScrollable()
})

onUnmounted(() => {
  observedCatStripEl?.removeEventListener("scroll", refreshCatStripScrollable)
  catStripObserver?.disconnect()
  catStripObserver = null
  observedCatStripEl = null
})

watch(
  [
    catStripRef,
    () => props.activeWardrobeSubSlot,
    () => currentWardrobeCategories.value.length,
    () => currentSlotFavCount.value,
    () => (props.wardrobeCatalog.slots[props.activeWardrobeSubSlot] || []).length,
  ],
  () => nextTick(refreshCatStripScrollable)
)

const filteredWardrobeItems = computed<WardrobeItem[]>(() => {
  let list = (props.wardrobeCatalog.slots[props.activeWardrobeSubSlot] || []).slice()
  if (activeWardrobeCategory.value === "__FAV__") {
    list = list.filter(it => it.favorite)
  } else if (activeWardrobeCategory.value !== "ALL") {
    list = list.filter(it => it.category === activeWardrobeCategory.value)
  }
  const q = props.searchQuery.trim().toLowerCase()
  if (q) {
    list = list.filter(it =>
      [it.label, it.value, it.category || "", ...(it.tags || [])]
        .join(" ")
        .toLowerCase()
        .includes(q)
    )
  }
  return list.sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)))
})

// ==================== 纸娃娃选中 / 染色 ====================
const DYEABLE_SLOTS: DyeableWardrobeSlot[] = [
  "inner_top",
  "outerwear",
  "bottom",
  "hosiery",
  "footwear",
]

const isDyeableSlot = (slot: WardrobeSlotKey): slot is DyeableWardrobeSlot =>
  (DYEABLE_SLOTS as string[]).includes(slot)

const isWardrobeItemSelected = (slot: WardrobeSlotKey, item: WardrobeItem): boolean => {
  const mw = props.modularWardrobe
  if (slot === "accessories") {
    return mw.accessories.some(a => a.id === item.id)
  }
  return mw[slot]?.id === item.id
}

const isSlotEquipped = (slot: WardrobeSlotKey): boolean => {
  const mw = props.modularWardrobe
  if (slot === "accessories") return mw.accessories.length > 0
  return Boolean(mw[slot])
}

const getSlotDyeOverride = (slot: WardrobeSlotKey) => {
  if (!isDyeableSlot(slot)) return null
  return (props.modularWardrobe.color_overrides as WardrobeColorOverrides | undefined)?.[slot] || null
}

const activeDyeOverride = computed(() =>
  props.dyePopoverSlot ? getSlotDyeOverride(props.dyePopoverSlot) : null
)

const activeDyeItem = computed(() => {
  if (!props.dyePopoverSlot) return null
  return props.modularWardrobe[props.dyePopoverSlot] || null
})

const getWardrobeSlotLabel = (slot: WardrobeSlotKey) =>
  WARDROBE_SUB_TABS.find(t => t.key === slot)?.label || slot

// ==================== 套装预设 ====================
const outfitSaveOpen = ref(false)
const outfitSaveName = ref("")
const outfitSaveUseCanvas = ref(true)
const savingOutfit = ref(false)

const getWardrobeThumbUrl = (thumb?: string) =>
  thumb ? packsApi.thumbUrl((props.activePackId || "").trim(), thumb) : ""

const sortedOutfitPresets = computed<WardrobeOutfitPreset[]>(() =>
  (props.wardrobeCatalog.outfits || [])
    .slice()
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)))
)

const openQuickSaveOutfit = () => {
  const mw = props.modularWardrobe
  const autoName = [mw.inner_top?.label, mw.outerwear?.label, mw.bottom?.label]
    .filter(Boolean)
    .slice(0, 2)
    .join(" + ")
    .slice(0, 22)
  outfitSaveName.value = autoName || "自定义套装"
  outfitSaveUseCanvas.value = Boolean(props.generatedImage)
  outfitSaveOpen.value = true
}

const uploadWardrobeThumbDataUrl = async (dataUrl: string): Promise<string | null> => {
  const pid = (props.activePackId || "").trim()
  if (!pid) return null
  try {
    const small = await compressDataUrlToThumb(dataUrl, 360)
    const data = await packsApi.uploadThumb(pid, small)
    return data?.thumb ? String(data.thumb) : null
  } catch {
    return null
  }
}

const saveCurrentAsOutfitPreset = async () => {
  const label = outfitSaveName.value.trim()
  if (!label || savingOutfit.value) return
  const pid = (props.activePackId || "").trim()
  if (!pid) return
  savingOutfit.value = true
  try {
    const mw = props.modularWardrobe
    let thumbName: string | null = null
    if (outfitSaveUseCanvas.value && props.generatedImage?.startsWith("data:")) {
      thumbName = await uploadWardrobeThumbDataUrl(props.generatedImage)
    }
    await packsApi.createOutfit(pid, {
      label,
      thumb: thumbName,
      support_mode: mw.support_mode,
      outerwear_state: mw.outerwear ? mw.outerwear_state : "none",
      tuck_state: mw.tuck_state,
      inner_top_id: mw.inner_top?.id || null,
      outerwear_id: mw.outerwear?.id || null,
      bottom_id: mw.bottom?.id || null,
      hosiery_id: mw.hosiery?.id || null,
      footwear_id: mw.footwear?.id || null,
      accessory_ids: (mw.accessories || []).map(a => a.id),
      color_overrides: mw.color_overrides || {},
    })
    // 瘦契约：写响应只回 {outfit}，重取 pack 的 custom_outfits 作为权威 outfits
    const payload = await packsApi.getPack(pid)
    const outfits = Array.isArray(payload?.wardrobe?.custom_outfits)
      ? (payload.wardrobe.custom_outfits as WardrobeOutfitPreset[])
      : []
    outfitSaveOpen.value = false
    emit("outfit-saved", { outfits, label })
  } finally {
    savingOutfit.value = false
  }
}

defineExpose({ openQuickSaveOutfit })
</script>

<template>
  <aside class="right-pane">
    <!-- 顶部：当前排列组合速览与随机灵感按钮 -->
    <section class="combo-summary-card">
      <div class="card-hd" style="margin-bottom: 8px">
        <span class="step-badge">05</span>
        <span class="card-title">当前排列组合矩阵</span>
        <div class="combo-actions">
          <button type="button" class="combo-rand-btn" @click="emit('randomize')"
            :title="isCinemaProfile
              ? '随机抽取角色套组、姿态、场景并同步联动画幅、景别、机位、朝向与光影（保持体型、罩杯、妆容不变）'
              : '随机抽取服装、姿态、场景并同步联动画幅、景别、机位、朝向、光影与手机设备（保持体型、罩杯、妆容不变）'">
            🎲 随机灵感
          </button>
          <button type="button" class="mini-link-btn" @click="emit('reset-combo')">
            重置
          </button>
        </div>
      </div>

      <div class="active-combo-list">
        <div v-for="tab in visibleVisualTabs" :key="tab.key" :class="[
          'combo-slot-pill',
          { focusing: activeVisualSlot === tab.key },
        ]" @click="emit('update:activeVisualSlot', tab.key)">
          <span class="cs-icon">{{ displayTabIcon(tab) }}</span>
          <span class="cs-name">{{ displayTabLabel(tab).slice(0, 2) }}：</span>
          <span class="cs-val">{{ selectedShortLabels[tab.key] }}</span>
          <button v-if="tab.key === 'scene' && sceneRecommendation" type="button" class="cs-scene-link-btn"
            @click.stop="emit('apply-recommended-scene', sceneRecommendation)"
            :title="`切换至配套场景：${sceneRecommendation.shortLabel}`">
            ✨ 切配套
          </button>
          <button v-if="hasSlotValues[tab.key]" type="button" class="cs-clear"
            @click.stop="emit('clear-visual-slot', tab.key)" title="清空该项">
            ×
          </button>
        </div>
      </div>
    </section>

    <!-- 主体：顶部紧凑工具区 + 扩容卡片网格区 -->
    <section class="visual-library-card">
      <div class="visual-top-zone">
        <!-- 1. 3-Tab 导航栏 -->
        <div class="visual-tabs-bar">
          <button v-for="tab in visibleVisualTabs" :key="tab.key" type="button" :class="[
            'v-tab-btn',
            { active: activeVisualSlot === tab.key },
          ]" @click="emit('update:activeVisualSlot', tab.key)">
            <span class="v-tab-top">
              <span>{{ displayTabIcon(tab) }} {{ displayTabLabel(tab) }}</span>
              <span class="v-tab-count">{{ tabCount(tab.key) }}</span>
            </span>
          </button>
        </div>

        <!-- 2. 合并工具行：套装/纸娃娃双轨开关 + 关键词搜索框 -->
        <div class="visual-tools-row">
          <div v-if="!isCinemaProfile && activeVisualSlot === 'clothing' && styleId === 'photography'" class="wm-switch-group">
            <button type="button" :class="['wm-pill', { active: wardrobeMode === 'preset' }]"
              @click="emit('set-wardrobe-mode', 'preset')">
              影楼套组
            </button>
            <button type="button" :class="['wm-pill', { active: wardrobeMode === 'modular' }]"
              @click="emit('set-wardrobe-mode', 'modular')">
              纸娃娃自由搭配
            </button>
          </div>

          <div class="visual-search-bar" style="flex: 1; min-width: 0">
            <span class="search-ic">🔍</span>
            <input :value="searchQuery" type="text" class="visual-search-input"
              @input="emit('update:searchQuery', ($event.target as HTMLInputElement).value)"
              :placeholder="activeVisualSlot === 'clothing'
                ? (wardrobeMode === 'modular'
                  ? '搜索单品（罗纹 / 皮衣 / 黑丝 / 眼镜）…'
                  : '搜索套组（当前包影楼套组 / 套装名）…')
                : activeVisualSlot === 'pose'
                  ? '搜索姿态（前倾 / 侧身 / 回眸 / 坐姿）…'
                  : '搜索场景（泳池 / 榻榻米 / 咖啡 / 卧室）…'
                " />
            <button v-if="searchQuery" type="button" class="search-clear-btn"
              @click="emit('update:searchQuery', '')">
              ×
            </button>
          </div>

          <button v-if="!isCinemaProfile && styleId === 'photography'" type="button" class="wm-manage-btn"
            @click="emit('open-asset-manager')" title="打开全域可视化资产库管理服装、姿态与场景">
            📁 资产库
          </button>
        </div>

        <!-- 分支 A：自由纸娃娃模式（3×2 规整槽位网格 + 穿法微控条） -->
        <template v-if="!isCinemaProfile && activeVisualSlot === 'clothing' && styleId === 'photography' && wardrobeMode === 'modular'">
          <div class="modular-sub-grid-wrap">
            <div class="modular-sub-grid">
              <button v-for="sub in WARDROBE_SUB_TABS" :key="sub.key" type="button" :class="[
                'sub-slot-cell',
                'sub-occ-' + (activeOcclusionMap[sub.key]?.status || 'none'),
                {
                  active: activeWardrobeSubSlot === sub.key,
                  'sub-locked': isSlotLocked(sub.key),
                },
              ]" :title="isSlotLocked(sub.key) ? slotLockReason(sub.key) : (activeOcclusionMap[sub.key]?.reason_zh || '')"
                :aria-disabled="isSlotLocked(sub.key) ? 'true' : undefined"
                @click="isSlotLocked(sub.key) ? null : emit('update:activeWardrobeSubSlot', sub.key)">
                <span class="sub-dot"></span>
                <span class="sub-cell-name">{{ sub.label.replace("(多选)", "") }}</span>
                <span v-if="isDyeableSlot(sub.key) && isSlotEquipped(sub.key) && !isSlotLocked(sub.key)" role="button" tabindex="0"
                  class="sub-dye-dot" :class="{
                    dyed: !!getSlotDyeOverride(sub.key),
                    open: dyePopoverSlot === sub.key,
                  }"
                  :style="getSlotDyeOverride(sub.key) ? { backgroundColor: getSlotDyeOverride(sub.key)!.hex } : undefined"
                  :title="getSlotDyeOverride(sub.key)
                    ? `已染色：${getSlotDyeOverride(sub.key)!.labelZh}（点击调色或还原）`
                    : '点击为该件单品自由调色'" @click.stop="emit('open-dye-popover', sub.key)"
                  @keydown.enter.stop.prevent="emit('open-dye-popover', sub.key)"></span>
                <span v-if="isSlotLocked(sub.key)" class="sub-lock-badge" :title="slotLockReason(sub.key)">🔒 锁定</span>
                <span v-else class="sub-state-tag">{{
                  getOcclusionStatusTag(activeOcclusionMap[sub.key]?.status || "none")
                }}</span>
              </button>
            </div>

            <!-- 可视化衣物调色盘浮层（精准锚定在 3×2 槽位下方，零撑高右栏） -->
            <WardrobeDyePopover :slot-key="dyePopoverSlot"
              :slot-label="dyePopoverSlot ? getWardrobeSlotLabel(dyePopoverSlot) : ''" :item="activeDyeItem"
              :override="activeDyeOverride"
              @apply-hex="(s: DyeableWardrobeSlot, h: string) => emit('apply-dye-hex', s, h)"
              @clear="(s: DyeableWardrobeSlot) => emit('clear-slot-dye', s)"
              @close="emit('close-dye-popover')" />
          </div>

          <div v-if="currentWardrobeCategories.length > 0 || currentSlotFavCount > 0" ref="catStripRef"
            :class="['modular-cat-strip', { 'is-scrollable': catStripFadeBottom }]">
            <button type="button" :class="['mc-pill', { active: activeWardrobeCategory === 'ALL' }]"
              @click="activeWardrobeCategory = 'ALL'">
              全部
            </button>
            <button v-if="currentSlotFavCount > 0" type="button"
              :class="['mc-pill', { active: activeWardrobeCategory === '__FAV__' }]"
              @click="activeWardrobeCategory = '__FAV__'">
              ⭐ 常用 ({{ currentSlotFavCount }})
            </button>
            <button v-for="cat in currentWardrobeCategories" :key="cat" type="button"
              :class="['mc-pill', { active: activeWardrobeCategory === cat }]"
              @click="activeWardrobeCategory = cat">
              {{ cat }}
            </button>
          </div>

          <div class="wear-state-bar">
            <div class="ws-group">
              <span class="ws-lbl" :title="activeOcclusionMap.support?.reason_zh || ''">
                承托<em class="ws-occ-mini">({{ getOcclusionStatusTag(activeOcclusionMap.support?.status || "none")
                }})</em>：
              </span>
              <button v-for="sm in SUPPORT_MODE_OPTIONS" :key="sm.value" type="button" :class="[
                'ws-pill',
                { active: modularWardrobe.support_mode === sm.value },
              ]" @click="emit('update-wear-state', 'support_mode', sm.value)">
                {{ sm.label }}
              </button>
            </div>

            <div v-if="modularWardrobe.outerwear" class="ws-group">
              <span class="ws-lbl">外套：</span>
              <button v-for="os in OUTERWEAR_STATE_OPTIONS" :key="os.value" type="button" :class="[
                'ws-pill',
                { active: modularWardrobe.outerwear_state === os.value },
              ]" @click="emit('update-wear-state', 'outerwear_state', os.value)">
                {{ os.label }}
              </button>
            </div>

            <div v-if="
              modularWardrobe.inner_top &&
              modularWardrobe.bottom &&
              !(modularWardrobe.outerwear && modularWardrobe.outerwear_state === 'closed')
            " class="ws-group">
              <span class="ws-lbl">腰线：</span>
              <button v-for="ts in TUCK_STATE_OPTIONS" :key="ts.value" type="button" :class="[
                'ws-pill',
                { active: modularWardrobe.tuck_state === ts.value },
              ]" @click="emit('update-wear-state', 'tuck_state', ts.value)">
                {{ ts.label }}
              </button>
            </div>
          </div>
          <!-- 👗 套装预设快选与一键收藏当前穿搭 -->
          <div class="outfit-quick-strip">
            <span class="ws-lbl">套装：</span>
            <button type="button" class="oq-save-btn"
              @click="outfitSaveOpen ? (outfitSaveOpen = false) : openQuickSaveOutfit()"
              title="将当前纸娃娃 6 槽搭配与穿戴状态存为可复用套装">
              ＋ 存当前
            </button>
            <button v-for="of in sortedOutfitPresets" :key="of.id" type="button" class="oq-pill"
              @click="emit('apply-outfit', of)" :title="`一键换装：${of.label}`">
              <img v-if="of.thumb" :src="getWardrobeThumbUrl(of.thumb)" class="oq-mini-thumb" alt="" loading="lazy" />
              <span>{{ of.favorite ? "⭐" : "👗" }} {{ of.label }}</span>
            </button>
          </div>

          <div v-if="outfitSaveOpen" class="outfit-save-inline">
            <input v-model="outfitSaveName" type="text" class="os-inline-input" placeholder="输入套装名称（如：暮色天台针织裙）…"
              @keydown.enter="saveCurrentAsOutfitPreset" />
            <label v-if="generatedImage" class="os-chk" title="自动截取当前画布成片作为套装封面缩略图">
              <input v-model="outfitSaveUseCanvas" type="checkbox" />
              <span>用成片作封面</span>
            </label>
            <button type="button" class="ws-pill active" :disabled="!outfitSaveName.trim() || savingOutfit"
              @click="saveCurrentAsOutfitPreset">
              {{ savingOutfit ? "保存中…" : "保存" }}
            </button>
            <button type="button" class="ws-pill" @click="outfitSaveOpen = false">取消</button>
          </div>
        </template>

        <!-- cinema：角色套组片场胶囊（全部片场 + 各片场大类） -->
        <div v-else-if="isCinemaProfile && activeVisualSlot === 'clothing'" class="cat-pills-bar">
          <button type="button" :class="['cat-pill', { active: activeClothingCategory === 'ALL' }]"
            @click="emit('set-category', 'clothing', 'ALL')">
            全部片场 ({{ packSets.length }})
          </button>
          <button v-for="grp in cinemaFranchiseGroups" :key="grp.label" type="button"
            :class="['cat-pill', { active: activeClothingCategory === grp.label }]"
            @click="emit('set-category', 'clothing', grp.label)">
            {{ grp.short }} ({{ grp.count }})
          </button>
        </div>

        <!-- cinema：片场场景胶囊（全部片场 + 当前片场分组，默认聚焦当前片场） -->
        <div v-else-if="isCinemaProfile && activeVisualSlot === 'scene'" class="cat-pills-bar">
          <button type="button" :class="['cat-pill', { active: cinemaSceneCategory === 'ALL' }]"
            @click="cinemaSceneCategory = 'ALL'">
            全部片场 ({{ totalCinemaScenes }})
          </button>
          <button v-for="grp in cinemaScenePills" :key="grp.franchiseId" type="button"
            :class="['cat-pill', { active: cinemaSceneCategory === grp.franchiseId }]"
            @click="cinemaSceneCategory = grp.franchiseId">
            {{ cinemaGroupShort(grp.label) }} ({{ grp.scenes.length }})
          </button>
        </div>

        <!-- cinema：姿态与必杀技无二级分类胶囊，不渲染顶部行 -->
        <template v-else-if="isCinemaProfile"></template>

        <!-- 分支 B：主题套装 / 姿态 / 场景二级分类胶囊栏 -->
        <div v-else class="cat-pills-bar">
          <button type="button" :class="[
            'cat-pill',
            { active: activeCategoryMap[activeVisualSlot] === 'ALL' },
          ]" @click="emit('set-category', activeVisualSlot, 'ALL')">
            全部 ({{ getTotalSlotCount(activeVisualSlot) }})
          </button>
          <button v-for="cat in getSlotCategories(activeVisualSlot)" :key="cat.label" type="button" :class="[
            'cat-pill',
            { active: activeCategoryMap[activeVisualSlot] === cat.label },
          ]" @click="emit('set-category', activeVisualSlot, cat.label)">
            {{ cat.shortLabel }} ({{ cat.count }})
          </button>
        </div>
      </div>

      <!-- 下半区 (50%)：具体细节内容卡片网格 -->
      <div class="right-options-scroll">
        <!-- 分支 A：自由纸娃娃单品网格 -->
        <template v-if="!isCinemaProfile && activeVisualSlot === 'clothing' && styleId === 'photography' && wardrobeMode === 'modular'">
          <div v-if="filteredWardrobeItems.length === 0" class="empty-search-state">
            当前分类暂无匹配单品，可点击上方「📁 资产库」新增单品或调整筛选。
          </div>
          <div class="options-grid-2col" v-else>
            <button v-for="item in filteredWardrobeItems" :key="item.id" type="button" :class="[
              'option-card',
              'is-fixed-card',
              {
                selected: isWardrobeItemSelected(activeWardrobeSubSlot, item),
                'has-thumb': !!item.thumb,
              },
            ]" @click="emit('toggle-wardrobe-item', activeWardrobeSubSlot, item)" :title="item.value">
              <img v-if="item.thumb" :src="getWardrobeThumbUrl(item.thumb)" class="opt-item-thumb" alt="" loading="lazy" />
              <div class="opt-card-content">
                <div class="opt-card-top">
                  <span class="opt-main-title">
                    <span v-if="item.favorite" class="opt-fav-star">⭐</span>{{ item.label }}
                  </span>
                  <span class="opt-check" v-if="isWardrobeItemSelected(activeWardrobeSubSlot, item)">✓</span>
                </div>
                <span class="opt-sub-title">{{ item.value }}</span>
              </div>
            </button>
          </div>
        </template>

        <!-- cinema：角色套组（按片场分组的角色卡，点选水合六槽） -->
        <template v-else-if="isCinemaProfile && activeVisualSlot === 'clothing'">
          <div v-if="cinemaCharacterSets.length === 0" class="empty-search-state">
            当前片场暂无角色套组，换个片场分类看看。
          </div>
          <div v-else class="options-grid-2col">
            <button v-for="set in cinemaCharacterSets" :key="set.id" type="button"
              :class="['option-card', 'is-fixed-card', { selected: set.id === selectedSetId }]"
              :title="set.group_label ? `${set.group_label} · ${set.label}` : set.label"
              @click="emit('select-set', set.id)">
              <div class="opt-card-top">
                <span class="opt-main-title">{{ packSetCardTitle(set.label) }}</span>
                <span v-if="set.id === selectedSetId" class="opt-check">✓</span>
              </div>
              <span v-if="cinemaGroupShort(set.group_label)" class="opt-sub-title">
                {{ cinemaGroupShort(set.group_label) }}
              </span>
            </button>
          </div>
        </template>

        <!-- cinema：姿态与必杀技（专属必杀技置顶 + 通用电影姿态；触发大魄力机位联动） -->
        <template v-else-if="isCinemaProfile && activeVisualSlot === 'pose'">
          <div v-if="showHeroShotCta" class="pack-set-block">
            <button type="button" class="cs-scene-link-btn"
              @click="emit('apply-hero-shot', 'cut_in')"
              title="为当前必杀姿态自动切到宿命特写大魄力机位">
              ⚡ 切大魄力机位
            </button>
          </div>

          <div v-if="heroPoses.length" class="pack-set-block">
            <div class="pack-set-head">
              <span class="pack-set-title">⚡ 当前片场必杀技</span>
              <span class="pack-set-count">{{ heroPoses.length }}</span>
            </div>
            <div class="options-grid-2col">
              <button v-for="pose in heroPoses" :key="pose.id" type="button"
                :class="['option-card', 'is-fixed-card', { selected: selectedValues.pose === pose.value }]"
                :title="pose.value" @click="emit('select-slot-option', 'pose', pose.value)">
                <div class="opt-card-top">
                  <span class="opt-main-title">{{ pose.label }}</span>
                  <span v-if="selectedValues.pose === pose.value" class="opt-check">✓</span>
                </div>
              </button>
            </div>
          </div>

          <div v-if="commonPoses.length" class="pack-set-block">
            <div class="pack-set-head">
              <span class="pack-set-title">🎬 通用电影姿态</span>
              <span class="pack-set-count">{{ commonPoses.length }}</span>
            </div>
            <div class="options-grid-2col">
              <button v-for="pose in commonPoses" :key="pose.id" type="button"
                :class="['option-card', 'is-fixed-card', { selected: selectedValues.pose === pose.value }]"
                :title="pose.value" @click="emit('select-slot-option', 'pose', pose.value)">
                <div class="opt-card-top">
                  <span class="opt-main-title">{{ pose.label }}</span>
                  <span v-if="selectedValues.pose === pose.value" class="opt-check">✓</span>
                </div>
              </button>
            </div>
          </div>

          <div v-if="!heroPoses.length && !commonPoses.length" class="empty-search-state">
            本片场暂无姿态预设。
          </div>
        </template>

        <!-- cinema：片场场景（场景卡网格，配合 combo-summary「✨ 切配套」一键应用） -->
        <template v-else-if="isCinemaProfile && activeVisualSlot === 'scene'">
          <div v-if="cinemaScenes.length === 0" class="empty-search-state">
            当前片场暂无场景，试试「全部片场」。
          </div>
          <div v-else class="options-grid-2col">
            <button v-for="scene in cinemaScenes" :key="scene.id" type="button"
              :class="['option-card', 'is-fixed-card', { selected: selectedValues.scene === scene.value }]"
              :title="scene.value" @click="emit('select-slot-option', 'scene', scene.value)">
              <div class="opt-card-top">
                <span class="opt-main-title">{{ scene.label.split("(")[0].trim() }}</span>
                <span v-if="sceneRecommendation && sceneRecommendation.value === scene.value && selectedValues.scene !== scene.value"
                  class="opt-check">✨</span>
                <span v-if="selectedValues.scene === scene.value" class="opt-check">✓</span>
              </div>
              <span v-if="scene.label.includes('(')" class="opt-sub-title">
                {{ scene.label.slice(scene.label.indexOf("(") + 1).replace(/\)$/, "") }}
              </span>
            </button>
          </div>
        </template>

        <!-- 分支 B：主题套装 / 姿态 / 场景卡片网格 -->
        <template v-else>
          <!-- 影楼套组列表（当前插件包 sets.json，点选即水合六槽并联动推荐场景） -->
          <div v-if="activeVisualSlot === 'clothing' && styleId === 'photography' && wardrobeMode === 'preset' && packActive"
            class="pack-set-block">
            <div class="pack-set-head">
              <span class="pack-set-title">影楼套组</span>
              <span v-if="packSets.length" class="pack-set-count">{{ packSets.length }}</span>
            </div>
            <div v-if="!packSets.length" class="pack-set-empty">本包暂无套组</div>
            <div v-else class="options-grid-2col pack-set-strip">
              <button v-for="set in packSets" :key="set.id" type="button"
                :class="['option-card', 'is-fixed-card', { selected: set.id === selectedSetId }]"
                :title="set.group_label ? `${set.group_label} · ${set.label}` : set.label"
                @click="emit('select-set', set.id)">
                <div class="opt-card-top">
                  <span class="opt-main-title">{{ packSetCardTitle(set.label) }}</span>
                  <span v-if="set.id === selectedSetId" class="opt-check">✓</span>
                </div>
                <span v-if="packSetGroupShort(set.group_label)" class="opt-sub-title">
                  {{ packSetGroupShort(set.group_label) }}
                </span>
              </button>
            </div>
          </div>

          <!-- 套装态：仅保留「本包影楼套组」双轨之一，legacy 主题套装网格已下线 -->
          <div v-if="isLegacyPresetGrid" class="pack-set-hint">
            套装选择已收敛到「本包影楼套组」；想自由搭配请切到纸娃娃模式。
          </div>

          <div v-else-if="getFlatFilteredOptions(activeVisualSlot).length === 0" class="empty-search-state">
            未找到匹配的选项，请尝试清空搜索词或切换分类。
          </div>

          <div class="options-grid-2col" v-else>
            <button v-for="opt in getFlatFilteredOptions(activeVisualSlot)" :key="opt.label" type="button" :class="[
              'option-card',
              { selected: selectedValues[activeVisualSlot] === opt.value },
            ]" @click="emit('select-slot-option', activeVisualSlot, opt.value)" :title="opt.value">
              <div class="opt-card-top">
                <span class="opt-main-title">{{
                  opt.label.split("(")[0].trim()
                }}</span>
                <span class="opt-check" v-if="selectedValues[activeVisualSlot] === opt.value">✓</span>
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
        </template>
      </div>
    </section>
  </aside>
</template>

<style scoped>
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
.cs-scene-link-btn {
  flex-shrink: 0;
  font-size: 0.75rem;
  line-height: 1.1;
  padding: 4px 7px;
  min-height: 24px;
  border-radius: 5px;
  border: 1px solid rgba(129, 140, 248, 0.5);
  background: rgba(99, 102, 241, 0.22);
  color: #e0e7ff;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.14s;
}
.cs-scene-link-btn:hover {
  background: rgba(99, 102, 241, 0.4);
  color: #ffffff;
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
/* A7：输入框吸收剩余宽度并可省略，不挤压右侧按钮 */
.visual-search-input {
  min-width: 0;
  text-overflow: ellipsis;
}
.search-ic {
  font-size: 0.8rem;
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
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.option-card {
  text-align: left;
  padding: 8px 9px;
  border-radius: 10px;
  border: 1px solid rgba(226, 232, 240, 0.13);
  background: rgba(35, 44, 64, 0.78);
  color: var(--text-main);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-height: 56px;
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
/* Phase 3E：影楼套组 / 纸娃娃单品共用 48px 单卡锚点，两模式切换体量完全一致 */
.option-card.is-fixed-card {
  height: 48px;
  min-height: 48px;
  box-sizing: border-box;
  padding: 6px 10px;
  gap: 2px;
  justify-content: center;
  overflow: hidden;
}
.option-card.is-fixed-card .opt-main-title,
.option-card.is-fixed-card .opt-sub-title {
  line-height: 1.25;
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
  display: -webkit-box;
  -webkit-line-clamp: 1;
  line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.opt-check {
  font-size: 0.72rem;
  font-weight: 900;
  color: #38bdf8;
  flex-shrink: 0;
}
.opt-sub-title {
  font-size: 0.75rem;
  color: var(--text-sec);
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.empty-search-state {
  padding: 32px 16px;
  text-align: center;
  color: var(--text-muted);
  font-size: 0.78rem;
}
.wear-state-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px dashed rgba(255, 255, 255, 0.1);
  flex-shrink: 0;
}
.ws-group {
  display: flex;
  align-items: center;
  gap: 3px;
}
/* 上半区：按内容自适应高度（flex-basis:auto + 允许收缩），52% 上限作安全阀防止极端内容挤压下半区。
   与下半区 flex:1 1 0 配合，确保两模式（影楼套组 / 纸娃娃单品）滚动选框容器始终填满至卡片底边。 */
.visual-top-zone {
  flex: 0 1 auto !important;
  min-height: 0;
  max-height: 52%;
  overflow-y: auto;
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.visual-top-zone::-webkit-scrollbar {
  display: none;
}
.right-options-scroll {
  flex: 1 1 0 !important;
  min-height: 0;
}
.sub-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #64748b;
}
.sub-occ-visible .sub-dot {
  background: #10b981;
}
.sub-occ-partial .sub-dot {
  background: #38bdf8;
}
.sub-state-tag {
  font-size: 0.72rem;
  opacity: 0.82;
}
.ws-occ-mini {
  font-style: normal;
  color: #38bdf8;
  margin-left: 2px;
}
/* 右栏合并工具行 & 纸娃娃 3×2 规整网格 */
.visual-tools-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
/* A5-A8：开关组与搜索框统一 32px 高，避免高度参差 */
.visual-tools-row .wm-switch-group {
  height: 32px;
  align-items: center;
  flex-shrink: 0;
}
.visual-tools-row .wm-pill {
  height: 100%;
  display: inline-flex;
  align-items: center;
}
.visual-tools-row .visual-search-bar {
  height: 32px;
  box-sizing: border-box;
  padding-top: 0;
  padding-bottom: 0;
}
.modular-sub-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 5px;
  flex-shrink: 0;
}
.sub-slot-cell {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px 7px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.14);
  background: rgba(35, 44, 64, 0.72);
  color: var(--text-sec);
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
  min-width: 0;
  transition: all 0.14s ease;
}
.sub-slot-cell:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.11);
}
.sub-slot-cell.active {
  background: #6366f1;
  border-color: #818cf8;
  color: #ffffff;
}
/* UI-1b：原子一体件接管槽位（锁定态 + 覆盖徽章） */
.sub-slot-cell.sub-locked {
  opacity: 0.45;
  filter: grayscale(0.2);
  pointer-events: none;
  cursor: not-allowed;
}
.sub-lock-badge {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  height: 16px;
  padding: 0 4px;
  border-radius: 5px;
  font-size: 0.58rem;
  font-weight: 700;
  color: #c7d2fe;
  background: rgba(129, 140, 248, 0.18);
  border: 1px solid rgba(129, 140, 248, 0.4);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}
.sub-cell-name {
  flex: 1;
  min-width: 0;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sub-state-tag {
  font-size: 0.72rem;
  opacity: 0.85;
  flex-shrink: 0;
}
/* ==================== Phase 2：右栏资产库入口与分类胶囊条 ==================== */
.wm-manage-btn {
  padding: 5px 9px;
  border-radius: 8px;
  border: 1px solid rgba(129, 140, 248, 0.45);
  background: rgba(99, 102, 241, 0.2);
  color: #e0e7ff;
  font-size: 0.71rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0; /* A8：资产库按钮不参与收缩，避免与搜索框交叠 */
  transition: all 0.14s ease;
}
.wm-manage-btn:hover {
  background: rgba(99, 102, 241, 0.38);
  color: #ffffff;
}
.modular-cat-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  align-content: flex-start;
  gap: 5px;
  max-height: 56px;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
  flex-shrink: 0;
}
.modular-cat-strip::-webkit-scrollbar {
  display: none;
}
/* 溢出时用底部渐隐替代被隐藏的滚动条 */
.modular-cat-strip.is-scrollable {
  -webkit-mask-image: var(--fade-scroll);
  mask-image: var(--fade-scroll);
}
.mc-pill {
  height: var(--pill-sm-h);
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid rgba(226, 232, 240, 0.15);
  background: rgba(25, 32, 48, 0.72);
  color: var(--text-sec);
  font-size: 0.68rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.mc-pill:hover {
  color: #ffffff;
  border-color: rgba(129, 140, 248, 0.45);
}
.mc-pill.active {
  background: rgba(99, 102, 241, 0.42);
  border-color: #818cf8;
  color: #ffffff;
}
/* ==================== UI-1b：影楼套组列表（复用分类胶囊条样式） ==================== */
.pack-set-block {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex-shrink: 0;
  margin-bottom: 6px;
}
.pack-set-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.7rem;
  font-weight: 700;
  color: var(--text-sec);
}
.pack-set-count {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.66rem;
  color: #bae6fd;
}
.pack-set-empty {
  font-size: 0.68rem;
  color: var(--text-muted);
  padding: 4px 2px;
}
/* Phase 3B：legacy 主题套装网格下线后的说明（保留影楼套组 + 纸娃娃双轨） */
.pack-set-hint {
  font-size: 0.68rem;
  line-height: 1.5;
  color: var(--text-muted);
  padding: 6px 2px;
}
/* 影楼套组列表：与纸娃娃单品共用 2 列网格 + 8px 间距 + 48px 单卡，
   随下半区滚动容器正常垂直滚动（不再自成滚动条或压制高度）。 */
.pack-set-strip {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.opt-fav-star {
  margin-right: 3px;
  font-size: 0.68rem;
}
/* ==================== Phase 3：视觉缩略图 & 套装预设快选条 ==================== */
.outfit-quick-strip {
  display: flex;
  align-items: center;
  gap: 5px;
  overflow-x: auto;
  scrollbar-width: none;
  padding-top: 4px;
  border-top: 1px dashed rgba(255, 255, 255, 0.09);
  flex-shrink: 0;
}
.outfit-quick-strip::-webkit-scrollbar {
  display: none;
}
.oq-save-btn {
  padding: 4px 9px;
  border-radius: 6px;
  border: 1px dashed rgba(52, 211, 153, 0.55);
  background: rgba(16, 185, 129, 0.14);
  color: #a7f3d0;
  font-size: 0.75rem;
  font-weight: 700;
  min-height: 24px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.oq-save-btn:hover {
  background: rgba(16, 185, 129, 0.28);
  color: #ffffff;
}
.oq-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(56, 189, 248, 0.28);
  background: rgba(30, 41, 59, 0.82);
  color: #e0f2fe;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.oq-pill:hover {
  border-color: #38bdf8;
  background: rgba(56, 189, 248, 0.22);
  color: #ffffff;
}
.oq-mini-thumb {
  width: 15px;
  height: 15px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
}
.outfit-save-inline {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  padding: 5px 7px;
  border-radius: 8px;
  background: rgba(20, 28, 44, 0.88);
  border: 1px solid rgba(16, 185, 129, 0.35);
  flex-shrink: 0;
}
.os-inline-input {
  flex: 1;
  min-width: 110px;
  padding: 3px 7px;
  border-radius: 6px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input);
  color: #ffffff;
  font-size: 0.7rem;
  outline: none;
}
.os-chk {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 0.75rem;
  color: var(--text-sec);
  min-height: 24px;
  cursor: pointer;
  white-space: nowrap;
}
.os-chk input {
  accent-color: #10b981;
}
.option-card.has-thumb {
  flex-direction: row;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  min-height: 48px;
}
.opt-item-thumb {
  width: 32px;
  height: 32px;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  flex-shrink: 0;
  background: #171f30;
}
.opt-card-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
/* ==================== 可视化衣物自由调色盘 ==================== */
.modular-sub-grid-wrap {
  position: relative;
  flex-shrink: 0;
}
.sub-dye-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  flex-shrink: 0;
  border: 1.5px dashed rgba(226, 232, 240, 0.58);
  background: conic-gradient(from 0deg, #f87171, #fbbf24, #34d399, #60a5fa, #c084fc, #f87171);
  opacity: 0.78;
  cursor: pointer;
  transition: transform 0.14s ease, opacity 0.14s ease, box-shadow 0.14s ease;
}
.sub-dye-dot:hover,
.sub-dye-dot.open {
  opacity: 1;
  transform: scale(1.18);
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.65);
}
.sub-dye-dot.dyed {
  border: 1.5px solid #ffffff;
  opacity: 1;
  box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.75);
}
</style>

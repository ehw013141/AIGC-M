<script setup lang="ts">
import { ref, reactive, computed, watch } from "vue"
import type {
  WardrobeCatalog,
  WardrobeItem,
  WardrobeOutfitPreset,
  WardrobeSlotKey,
} from "../prompt/builders/photography/wardrobe"
import GroupedAssetView, {
  type GroupedAssetGroup,
  type GroupedAssetSlotKey,
} from "./GroupedAssetView.vue"
import FaceVaultView, { type FacePersona } from "./FaceVaultView.vue"
import ContrastPresetView from "./ContrastPresetView.vue"
import DlcManagerView from "./DlcManagerView.vue"
import VaultRepoView from "./VaultRepoView.vue"
import CascadeDeleteModal from "./CascadeDeleteModal.vue"

export type AssetManagerDomain = "wardrobe" | GroupedAssetSlotKey | "face" | "contrast"
/** Phase 3B 四作用域：DLC 管理 / 全局仓库 / Core 底座 / 当前风格包资产 */
export type AssetManagerScope = "dlc" | "vault" | "core" | "pack"

const props = withDefaults(defineProps<{
  open: boolean
  apiBase: string
  styleId: string
  catalog: WardrobeCatalog
  initialDomain?: AssetManagerDomain
  initialSlot: WardrobeSlotKey
  wornIdMap: Record<WardrobeSlotKey, string[]>
  groupedSlots: Record<GroupedAssetSlotKey, GroupedAssetGroup[]>
  selectedGroupedValues: Record<GroupedAssetSlotKey, string>
  /** modal = 居中弹窗（默认）；workspace = 全屏视图，由 LibraryView 复用 */
  displayMode?: "modal" | "workspace"
  /** 脸模人设列表（由 App.vue 集中托管） */
  faces?: FacePersona[]
  /** 当前画布已绑定的脸模人设 id */
  activeFaceId?: string
  /** 脸模人设载入失败/繁忙拦截提示（App.vue → LibraryView → 此处 → FaceVaultView） */
  faceActionError?: string
  /** 当前激活风格包 id（DLC 停用当前包 → 安全退回大厅） */
  activePackId?: string
  /** 当前激活风格包显示名 */
  activePackName?: string
  /** 初始作用域；默认进入「当前风格包资产」第 4 项 */
  initialScope?: AssetManagerScope
}>(), {
  faces: () => [],
  faceActionError: "",
})

const emit = defineEmits<{
  (e: "close"): void
  (
    e: "catalog-updated",
    payload: {
      slots: Record<WardrobeSlotKey, WardrobeItem[]>
      categories: Record<WardrobeSlotKey, string[]>
      outfits?: WardrobeOutfitPreset[]
    }
  ): void
  (e: "equip-item", payload: { slot: WardrobeSlotKey; item: WardrobeItem }): void
  (e: "open-ai-deconstruct", payload: { slot: WardrobeSlotKey }): void
  (e: "apply-outfit", outfit: WardrobeOutfitPreset): void
  (e: "open-save-outfit"): void
  (
    e: "grouped-updated",
    payload: {
      slotKey: GroupedAssetSlotKey
      groups: GroupedAssetGroup[]
      replacedValue?: { oldValue: string; newValue: string }
    }
  ): void
  (e: "select-grouped-item", payload: { slotKey: GroupedAssetSlotKey; value: string }): void
  (e: "open-ai-scene"): void
  (e: "faces-updated", faces?: FacePersona[]): void
  (e: "contrast-updated"): void
  (e: "load-face", face: FacePersona): void
  (e: "clear-face-action-error"): void
  /** DLC：停用了当前激活包 → 上层退回 XMB 大厅并刷新启用包列表 */
  (e: "request-return-lobby", packId: string): void
  /** 包列表 / 包内资产变更 → 上层刷新大厅与工作台 */
  (e: "packs-changed"): void
  /** 级联删除完成 → 上层清空被删资产的当前选中态（绝不悬空白屏） */
  (
    e: "asset-deleted",
    payload: {
      assetType: "item" | "scene" | "set"
      assetId: string
      slot?: string
      cleanedSets: any[]
      cleanedOutfits: any[]
      removedThumbFile: string | null
      switchedDefaultSetId: string | null
    }
  ): void
}>()

// 全屏视图下没有遮罩层，点击空白不关闭（关闭入口只有右上 ×）
const onBackdropClick = () => {
  if (props.displayMode === "workspace") return
  emit("close")
}

const DOMAIN_TABS: Array<{ key: AssetManagerDomain; label: string }> = [
  { key: "wardrobe", label: "🧩 纸娃娃衣柜" },
  { key: "clothing", label: "👗 主题套装" },
  { key: "pose", label: "💃 姿态动作" },
  { key: "scene", label: "🏞️ 环境场景" },
  { key: "face", label: "👤 脸模人设" },
  { key: "contrast", label: "⚡️ 反差母版" },
]

const activeDomain = ref<AssetManagerDomain>("wardrobe")

/* ------------------------------ Phase 3B 作用域 ------------------------------ */

const SCOPE_TABS: Array<{ key: AssetManagerScope; label: string }> = [
  { key: "dlc", label: "🧩 DLC 管理" },
  { key: "vault", label: "🗄️ 全局仓库" },
  { key: "core", label: "🧱 Core 底座" },
  { key: "pack", label: "📦 当前风格包资产" },
]

/** 进包态默认高亮第 4 项；显式 initialScope 优先 */
const activeScope = ref<AssetManagerScope>(props.initialScope || "pack")
/** Core 底座子页：人脸人设 / 反差母版（均为全局资产，不随包切换） */
const coreTab = ref<"face" | "contrast">("face")

watch(
  () => props.initialScope,
  value => {
    if (value) activeScope.value = value
  }
)

const onDlcReturnLobby = (packId: string) => emit("request-return-lobby", packId)

/** 只有 wardrobe 之外的分组槽位才渲染 GroupedAssetView */
const isGroupedDomain = computed(
  (): boolean => activeDomain.value !== "wardrobe" && activeDomain.value !== "face" && activeDomain.value !== "contrast"
)
/** GroupedAssetView 需要一个确定的槽位键（face / contrast 分支下不会用到） */
const activeGroupedSlot = computed<GroupedAssetSlotKey>(() => {
  const key = activeDomain.value
  if (key === "clothing" || key === "pose" || key === "scene") return key
  return "clothing"
})

const SLOT_TABS: Array<{ key: WardrobeSlotKey; label: string }> = [
  { key: "inner_top", label: "内搭上装" },
  { key: "outerwear", label: "外套" },
  { key: "bottom", label: "下装" },
  { key: "hosiery", label: "丝袜腿饰" },
  { key: "footwear", label: "鞋履" },
  { key: "accessories", label: "配饰" },
]

const META_OPTIONS = {
  fit: [
    { value: "tight", label: "紧身 (tight)" },
    { value: "fitted", label: "修身 (fitted)" },
    { value: "loose", label: "宽松 (loose)" },
  ],
  thickness: [
    { value: "thin", label: "轻薄 (thin)" },
    { value: "medium", label: "适中 (medium)" },
    { value: "heavy", label: "厚重 (heavy)" },
  ],
  opacity: [
    { value: "opaque", label: "不透 (opaque)" },
    { value: "semi_sheer", label: "半透 (semi_sheer)" },
    { value: "sheer", label: "透视 (sheer)" },
  ],
  neckline: [
    { value: "closed", label: "封闭/圆领/高领 (closed)" },
    { value: "open", label: "开放/微露 (open)" },
    { value: "deep", label: "深V/低领 (deep)" },
    { value: "strapless", label: "抹胸/露肩 (strapless)" },
  ],
  topLength: [
    { value: "cropped", label: "短款露腰 (cropped)" },
    { value: "regular", label: "常规长度 (regular)" },
    { value: "long", label: "加长款 (long)" },
  ],
  outerLength: [
    { value: "cropped", label: "短款 (cropped)" },
    { value: "hip", label: "及胯中款 (hip)" },
    { value: "long", label: "长款大衣/风衣 (long)" },
  ],
  closedNeckline: [
    { value: "v_lapel", label: "V领/西装翻领 (v_lapel)" },
    { value: "collar", label: "常规翻领 (collar)" },
    { value: "high_closed", label: "高领全封闭 (high_closed)" },
  ],
  bottomKind: [
    { value: "mini_skirt", label: "迷你短裙 (mini_skirt)" },
    { value: "midi_skirt", label: "中长裙 (midi_skirt)" },
    { value: "long_skirt", label: "长裙 (long_skirt)" },
    { value: "shorts", label: "短裤 (shorts)" },
    { value: "pants", label: "长裤 (pants)" },
    { value: "leggings", label: "瑜伽裤/打底裤 (leggings)" },
  ],
  waistRise: [
    { value: "high", label: "高腰 (high)" },
    { value: "mid", label: "中腰 (mid)" },
    { value: "low", label: "低腰 (low)" },
  ],
  coverage: [
    { value: "full", label: "连裤丝袜 (full)" },
    { value: "thigh_high", label: "过膝大腿袜 (thigh_high)" },
    { value: "knee_high", label: "及膝中筒袜 (knee_high)" },
    { value: "ankle", label: "短袜 (ankle)" },
  ],
  denier: [
    { value: "sheer", label: "薄透 (sheer)" },
    { value: "opaque", label: "不透 (opaque)" },
  ],
  footStyle: [
    { value: "formal", label: "正式高跟 (formal)" },
    { value: "casual_chic", label: "休闲轻熟 (casual_chic)" },
    { value: "sport", label: "运动板鞋 (sport)" },
    { value: "preppy", label: "学院复古 (preppy)" },
    { value: "edgy", label: "靴类酷感 (edgy)" },
  ],
  zone: [
    { value: "eyewear", label: "眼镜 (eyewear)" },
    { value: "ear", label: "耳饰 (ear)" },
    { value: "neck", label: "项链 (neck)" },
    { value: "headwear", label: "帽子/头饰 (headwear)" },
    { value: "hand", label: "手链/戒指 (hand)" },
    { value: "waist", label: "腰带/腰链 (waist)" },
  ],
}

const defaultMetaForSlot = (slot: WardrobeSlotKey, prev: Record<string, any> = {}): Record<string, any> => {
  if (slot === "inner_top") {
    return {
      fit: prev.fit || "fitted",
      thickness: prev.thickness || "thin",
      opacity: prev.opacity || "opaque",
      neckline: prev.neckline || "open",
      length: prev.length || "regular",
      material: prev.material || "cotton",
      hasStrap: Boolean(prev.hasStrap),
    }
  }
  if (slot === "outerwear") {
    return {
      thickness: prev.thickness || "medium",
      length: prev.length || "hip",
      closedNeckline: prev.closedNeckline || "v_lapel",
      material: prev.material || "wool",
    }
  }
  if (slot === "bottom") {
    return {
      kind: prev.kind || "mini_skirt",
      waistRise: prev.waistRise || "high",
      hasSlit: Boolean(prev.hasSlit),
      material: prev.material || "cotton",
    }
  }
  if (slot === "hosiery") {
    return {
      coverage: prev.coverage || "full",
      denier: prev.denier || "sheer",
    }
  }
  if (slot === "footwear") {
    return {
      style: prev.style || "casual_chic",
    }
  }
  return {
    zone: prev.zone || "neck",
  }
}

// --- 列表与筛选状态 ---
const viewMode = ref<"slot" | "outfits">("slot")
const activeSlot = ref<WardrobeSlotKey>("inner_top")
const activeCategory = ref<string>("ALL")
const searchQuery = ref("")
const statusMsg = ref("")
const errorMsg = ref("")
const busy = ref(false)

// 缩略图与套装预设管理状态
const uploadingThumb = ref(false)
const drawerThumbInputRef = ref<HTMLInputElement | null>(null)
const outfitThumbInputRef = ref<HTMLInputElement | null>(null)
const outfitThumbTargetId = ref<string>("")
const renamingOutfitId = ref<string | null>(null)
const renameOutfitInput = ref("")
const confirmDeleteOutfitId = ref<string | null>(null)

// 分类内联管理状态
const newCatName = ref("")
const renamingCat = ref<string | null>(null)
const renameCatInput = ref("")
const confirmDeleteCat = ref<string | null>(null)

// 批量管理状态
const batchMode = ref(false)
const selectedIds = ref<string[]>([])
const bulkCategoryTarget = ref("")
const bulkMoveSlotTarget = ref<WardrobeSlotKey>("outerwear")
const confirmBulkDelete = ref(false)
const confirmDeleteItemId = ref<string | null>(null)

// 右侧编辑/新建抽屉状态
const drawerOpen = ref(false)
const drawerMode = ref<"create" | "edit">("create")
const editingOriginalId = ref("")
const editingOriginalSlot = ref<WardrobeSlotKey>("inner_top")
const draft = reactive<{
  target_slot: WardrobeSlotKey
  label: string
  value: string
  peek: string
  category: string
  newCategoryInput: string
  tagsText: string
  favorite: boolean
  thumb: string
  meta: Record<string, any>
}>({
  target_slot: "inner_top",
  label: "",
  value: "",
  peek: "",
  category: "",
  newCategoryInput: "",
  tagsText: "",
  favorite: false,
  thumb: "",
  meta: defaultMetaForSlot("inner_top"),
})

watch(
  () => props.open,
  val => {
    if (val) {
      activeDomain.value = props.initialDomain || "wardrobe"
      viewMode.value = "slot"
      activeSlot.value = props.initialSlot || "inner_top"
      activeCategory.value = "ALL"
      searchQuery.value = ""
      batchMode.value = false
      selectedIds.value = []
      drawerOpen.value = false
      errorMsg.value = ""
      statusMsg.value = ""
      confirmDeleteItemId.value = null
      confirmBulkDelete.value = false
      confirmDeleteCat.value = null
      renamingCat.value = null
    }
  },
  { immediate: true }
)

watch(activeSlot, newSlot => {
  activeCategory.value = "ALL"
  selectedIds.value = []
  confirmDeleteItemId.value = null
  confirmBulkDelete.value = false
  confirmDeleteCat.value = null
  renamingCat.value = null
  const other = SLOT_TABS.find(s => s.key !== newSlot)
  if (other) bulkMoveSlotTarget.value = other.key
})

const flashStatus = (msg: string) => {
  statusMsg.value = msg
  errorMsg.value = ""
  setTimeout(() => {
    if (statusMsg.value === msg) statusMsg.value = ""
  }, 3200)
}

const slotItems = computed<WardrobeItem[]>(() => props.catalog.slots[activeSlot.value] || [])

const slotCategories = computed<string[]>(() => {
  const fromCatalog = props.catalog.categories?.[activeSlot.value] || []
  const set = new Set<string>(fromCatalog.filter(Boolean))
  for (const it of slotItems.value) {
    if (it.category) set.add(it.category)
  }
  return Array.from(set)
})

const draftTargetCategories = computed<string[]>(() => {
  const s = draft.target_slot
  const fromCatalog = props.catalog.categories?.[s] || []
  const set = new Set<string>(fromCatalog.filter(Boolean))
  for (const it of props.catalog.slots[s] || []) {
    if (it.category) set.add(it.category)
  }
  return Array.from(set)
})

const favCount = computed(() => slotItems.value.filter(x => x.favorite).length)
const uncatCount = computed(() => slotItems.value.filter(x => !x.category).length)

const getCategoryCount = (cat: string) =>
  slotItems.value.filter(x => x.category === cat).length

const visibleItems = computed<WardrobeItem[]>(() => {
  let list = slotItems.value.slice()
  if (activeCategory.value === "__FAV__") {
    list = list.filter(x => x.favorite)
  } else if (activeCategory.value === "__UNCAT__") {
    list = list.filter(x => !x.category)
  } else if (activeCategory.value !== "ALL") {
    list = list.filter(x => x.category === activeCategory.value)
  }

  const q = searchQuery.value.trim().toLowerCase()
  if (q) {
    list = list.filter(it => {
      const hay = [
        it.label,
        it.value,
        it.category || "",
        ...(it.tags || []),
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(q)
    })
  }

  // 星标单品置顶（保持其余相对顺序）
  return list.sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)))
})

const isWorn = (id: string) => (props.wornIdMap[activeSlot.value] || []).includes(id)
const isChecked = (id: string) => selectedIds.value.includes(id)

const toggleCheck = (id: string) => {
  const idx = selectedIds.value.indexOf(id)
  if (idx >= 0) selectedIds.value.splice(idx, 1)
  else selectedIds.value.push(id)
}

const toggleSelectAllVisible = () => {
  const ids = visibleItems.value.map(x => x.id)
  if (ids.length > 0 && ids.every(id => selectedIds.value.includes(id))) {
    selectedIds.value = []
  } else {
    selectedIds.value = ids
  }
}

const formatMetaSummary = (item: WardrobeItem): string[] => {
  const m = item.meta || {}
  const tags: string[] = []
  if (m.fit) tags.push(String(m.fit))
  if (m.thickness) tags.push(String(m.thickness))
  if (m.opacity && m.opacity !== "opaque") tags.push(String(m.opacity))
  if (m.neckline) tags.push(String(m.neckline))
  if (m.closedNeckline) tags.push(String(m.closedNeckline))
  if (m.kind) tags.push(String(m.kind))
  if (m.coverage) tags.push(String(m.coverage))
  if (m.denier) tags.push(String(m.denier))
  if (m.style) tags.push(String(m.style))
  if (m.zone) tags.push(`zone:${m.zone}`)
  return tags.slice(0, 4)
}

// --- 打开新建 / 编辑抽屉 ---
const openCreateDrawer = () => {
  drawerMode.value = "create"
  editingOriginalId.value = ""
  editingOriginalSlot.value = activeSlot.value
  draft.target_slot = activeSlot.value
  draft.label = ""
  draft.value = ""
  draft.peek = ""
  draft.category =
    activeCategory.value !== "ALL" &&
      activeCategory.value !== "__FAV__" &&
      activeCategory.value !== "__UNCAT__"
      ? activeCategory.value
      : ""
  draft.newCategoryInput = ""
  draft.tagsText = ""
  draft.favorite = false
  draft.thumb = ""
  draft.meta = defaultMetaForSlot(activeSlot.value)
  errorMsg.value = ""
  drawerOpen.value = true
}

const openEditDrawer = (item: WardrobeItem) => {
  drawerMode.value = "edit"
  editingOriginalId.value = item.id
  editingOriginalSlot.value = activeSlot.value
  draft.target_slot = activeSlot.value
  draft.label = item.label
  draft.value = item.value
  draft.peek = item.peek || ""
  draft.category = item.category || ""
  draft.newCategoryInput = ""
  draft.tagsText = (item.tags || []).join(", ")
  draft.favorite = Boolean(item.favorite)
  draft.thumb = item.thumb || ""
  draft.meta = defaultMetaForSlot(activeSlot.value, item.meta || {})
  errorMsg.value = ""
  drawerOpen.value = true
}

const onDraftSlotChange = () => {
  draft.meta = defaultMetaForSlot(draft.target_slot, draft.meta)
}

// --- API 操作封装 ---
const syncCatalogResponse = (data: any) => {
  if (data?.slots || data?.outfits) {
    emit("catalog-updated", {
      slots: data.slots || props.catalog.slots,
      categories: data.categories || props.catalog.categories || {
        inner_top: [],
        outerwear: [],
        bottom: [],
        hosiery: [],
        footwear: [],
        accessories: [],
      },
      outfits: Array.isArray(data.outfits) ? data.outfits : props.catalog.outfits || [],
    })
  }
}

const submitDrawer = async () => {
  if (busy.value) return
  const label = draft.label.trim()
  const value = draft.value.trim()
  if (!label || !value) {
    errorMsg.value = "请填写单品中文名称和英文视觉描述。"
    return
  }

  const finalCategory =
    draft.category === "__NEW__"
      ? draft.newCategoryInput.trim()
      : draft.category.trim()

  const tags = draft.tagsText
    .split(/[,，\s]+/)
    .map(s => s.trim())
    .filter(Boolean)

  const itemPayload: Record<string, any> = {
    label,
    value,
    category: finalCategory,
    tags,
    favorite: draft.favorite,
    thumb: draft.thumb || "",
    meta: { ...draft.meta },
  }
  if (draft.target_slot === "inner_top" && draft.peek.trim()) {
    itemPayload.peek = draft.peek.trim()
  }

  busy.value = true
  errorMsg.value = ""
  try {
    let res: Response
    if (drawerMode.value === "create") {
      res = await fetch(`${props.apiBase}/api/wardrobe/${props.styleId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slot: draft.target_slot,
          item: itemPayload,
        }),
      })
    } else {
      res = await fetch(
        `${props.apiBase}/api/wardrobe/${props.styleId}/items/${editingOriginalSlot.value}/${encodeURIComponent(editingOriginalId.value)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            item: itemPayload,
            target_slot: draft.target_slot,
          }),
        }
      )
    }
    const data = await res.json()
    if (!res.ok || data?.status !== "success") {
      errorMsg.value = data?.detail || data?.message || "保存失败"
      return
    }
    syncCatalogResponse(data)
    activeSlot.value = draft.target_slot
    drawerOpen.value = false
    flashStatus(drawerMode.value === "create" ? "✅ 新单品已入库" : "✅ 单品已保存更新")
  } catch (e: any) {
    errorMsg.value = `网络异常：${e?.message || e}`
  } finally {
    busy.value = false
  }
}

const toggleFavoriteQuick = async (item: WardrobeItem) => {
  if (busy.value) return
  busy.value = true
  try {
    const res = await fetch(
      `${props.apiBase}/api/wardrobe/${props.styleId}/items/${activeSlot.value}/${encodeURIComponent(item.id)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item: { ...item, favorite: !item.favorite },
          target_slot: activeSlot.value,
        }),
      }
    )
    const data = await res.json()
    if (res.ok && data?.status === "success") {
      syncCatalogResponse(data)
    }
  } finally {
    busy.value = false
  }
}

/** Phase 3B 返工 P1-1：级联删除统一入口（包内单品 / 套组 / 场景） */
const deleteTarget = ref<{ assetType: "item" | "scene" | "set"; assetId: string; label: string; slot?: string } | null>(
  null
)

const onCascadeDeleted = (payload: {
  assetType: "item" | "scene" | "set"
  assetId: string
  slot?: string
  cleanedSets: any[]
  cleanedOutfits: any[]
  removedThumbFile: string | null
  switchedDefaultSetId: string | null
}) => {
  const label = deleteTarget.value?.label || payload.assetId
  deleteTarget.value = null
  const bits: string[] = []
  if (payload.cleanedSets.length) bits.push(`清理套组引用 ${payload.cleanedSets.length} 处`)
  if (payload.cleanedOutfits.length) bits.push(`清理穿搭引用 ${payload.cleanedOutfits.length} 处`)
  if (payload.removedThumbFile) bits.push("缩略图已同步清理")
  if (payload.switchedDefaultSetId) bits.push(`默认套组已切到 ${payload.switchedDefaultSetId}`)
  flashStatus(`🗑️ 已删除「${label}」${bits.length ? `（${bits.join("、")}）` : ""}`)
  emit("packs-changed")
  emit("asset-deleted", payload)
}

const deleteSingleItem = async (item: WardrobeItem) => {
  // 包内资产删除统一走 packsApi 两阶段级联删除（409 → force → 摘要）
  if (props.activePackId) {
    deleteTarget.value = {
      assetType: "item",
      assetId: item.id,
      label: item.label,
      slot: activeSlot.value,
    }
    return
  }
  if (confirmDeleteItemId.value !== item.id) {
    confirmDeleteItemId.value = item.id
    return
  }
  if (busy.value) return
  busy.value = true
  try {
    const res = await fetch(
      `${props.apiBase}/api/wardrobe/${props.styleId}/items/${activeSlot.value}/${encodeURIComponent(item.id)}`,
      { method: "DELETE" }
    )
    const data = await res.json()
    if (!res.ok || data?.status !== "success") {
      errorMsg.value = data?.detail || "删除失败"
      return
    }
    confirmDeleteItemId.value = null
    if (drawerOpen.value && editingOriginalId.value === item.id) {
      drawerOpen.value = false
    }
    syncCatalogResponse(data)
    flashStatus(`🗑️ 已删除「${item.label}」`)
  } catch (e: any) {
    errorMsg.value = `删除异常：${e?.message || e}`
  } finally {
    busy.value = false
  }
}

// --- 分类侧边栏 CRUD ---
const addCategory = async () => {
  const name = newCatName.value.trim()
  if (!name || busy.value) return
  busy.value = true
  try {
    const res = await fetch(`${props.apiBase}/api/wardrobe/${props.styleId}/categories`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slot: activeSlot.value, action: "add", name }),
    })
    const data = await res.json()
    if (res.ok && data?.status === "success") {
      newCatName.value = ""
      syncCatalogResponse(data)
      activeCategory.value = name
      flashStatus(`✅ 已新建分类「${name}」`)
    }
  } finally {
    busy.value = false
  }
}

const startRenameCat = (cat: string) => {
  renamingCat.value = cat
  renameCatInput.value = cat
  confirmDeleteCat.value = null
}

const submitRenameCat = async (oldName: string) => {
  const nextName = renameCatInput.value.trim()
  if (!nextName || nextName === oldName || busy.value) {
    renamingCat.value = null
    return
  }
  busy.value = true
  try {
    const res = await fetch(`${props.apiBase}/api/wardrobe/${props.styleId}/categories`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slot: activeSlot.value,
        action: "rename",
        name: oldName,
        new_name: nextName,
      }),
    })
    const data = await res.json()
    if (res.ok && data?.status === "success") {
      if (activeCategory.value === oldName) activeCategory.value = nextName
      renamingCat.value = null
      syncCatalogResponse(data)
      flashStatus(`✅ 已重命名为「${nextName}」`)
    }
  } finally {
    busy.value = false
  }
}

const deleteCategory = async (cat: string) => {
  if (confirmDeleteCat.value !== cat) {
    confirmDeleteCat.value = cat
    return
  }
  if (busy.value) return
  busy.value = true
  try {
    const res = await fetch(`${props.apiBase}/api/wardrobe/${props.styleId}/categories`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slot: activeSlot.value, action: "delete", name: cat }),
    })
    const data = await res.json()
    if (res.ok && data?.status === "success") {
      if (activeCategory.value === cat) activeCategory.value = "ALL"
      confirmDeleteCat.value = null
      syncCatalogResponse(data)
      flashStatus(`已移除分类「${cat}」（原单品保留在未分类中）`)
    }
  } finally {
    busy.value = false
  }
}

// --- 批量操作 ---
const runBulkAction = async (
  action: "set_category" | "move_slot" | "set_favorite" | "delete",
  favVal?: boolean
) => {
  if (selectedIds.value.length === 0 || busy.value) return
  if (action === "delete" && !confirmBulkDelete.value) {
    confirmBulkDelete.value = true
    return
  }
  busy.value = true
  errorMsg.value = ""
  try {
    const res = await fetch(`${props.apiBase}/api/wardrobe/${props.styleId}/items/bulk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slot: activeSlot.value,
        item_ids: selectedIds.value,
        action,
        category: action === "set_category" ? bulkCategoryTarget.value : undefined,
        target_slot: action === "move_slot" ? bulkMoveSlotTarget.value : undefined,
        favorite: action === "set_favorite" ? Boolean(favVal) : undefined,
      }),
    })
    const data = await res.json()
    if (!res.ok || data?.status !== "success") {
      errorMsg.value = data?.detail || "批量操作失败"
      return
    }
    syncCatalogResponse(data)
    selectedIds.value = []
    confirmBulkDelete.value = false
    const msgMap = {
      set_category: `✅ 已批量归类 ${data.affected} 件单品`,
      move_slot: `✅ 已迁移 ${data.affected} 件单品至目标槽位`,
      set_favorite: favVal ? `⭐ 已批量星标 ${data.affected} 件` : `☆ 已取消星标 ${data.affected} 件`,
      delete: `🗑️ 已批量删除 ${data.affected} 件单品`,
    }
    flashStatus(msgMap[action])
  } catch (e: any) {
    errorMsg.value = `批量操作异常：${e?.message || e}`
  } finally {
    busy.value = false
  }
}
// --- 缩略图压缩、上传与 URL 解析 ---
const getThumbUrl = (thumb?: string) =>
  thumb
    ? `${props.apiBase}/api/wardrobe/${props.styleId}/thumbs/${encodeURIComponent(thumb)}`
    : ""

const compressFileToThumb = (file: File, maxEdge = 360): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error("读取图片失败"))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error("图片解码失败"))
      img.onload = () => {
        let w = img.naturalWidth || img.width
        let h = img.naturalHeight || img.height
        if (w > maxEdge || h > maxEdge) {
          const ratio = Math.min(maxEdge / w, maxEdge / h)
          w = Math.max(1, Math.round(w * ratio))
          h = Math.max(1, Math.round(h * ratio))
        }
        const canvas = document.createElement("canvas")
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext("2d")
        if (!ctx) {
          resolve(String(reader.result || ""))
          return
        }
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL("image/jpeg", 0.84))
      }
      img.src = String(reader.result || "")
    }
    reader.readAsDataURL(file)
  })

const uploadThumbFile = async (file: File): Promise<string | null> => {
  if (!file.type.startsWith("image/")) {
    errorMsg.value = "请选择 JPG / PNG / WebP 图片文件"
    return null
  }
  uploadingThumb.value = true
  errorMsg.value = ""
  try {
    const dataUrl = await compressFileToThumb(file, 360)
    const res = await fetch(`${props.apiBase}/api/wardrobe/${props.styleId}/thumbs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image_data_url: dataUrl }),
    })
    const data = await res.json()
    if (!res.ok || data?.status !== "success" || !data?.thumb) {
      errorMsg.value = data?.detail || "缩略图上传失败"
      return null
    }
    return String(data.thumb)
  } catch (e: any) {
    errorMsg.value = `上传失败：${e?.message || e}`
    return null
  } finally {
    uploadingThumb.value = false
  }
}

const onDrawerThumbChange = async (e: Event) => {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file) return
  const thumb = await uploadThumbFile(file)
  if (thumb) draft.thumb = thumb
}

// --- 套装预设列表与操作 ---
const outfitPresets = computed<WardrobeOutfitPreset[]>(() => {
  let list = (props.catalog.outfits || []).slice()
  const q = searchQuery.value.trim().toLowerCase()
  if (q) {
    list = list.filter(o =>
      [o.label, o.category || "", ...resolveOutfitItemLabels(o)]
        .join(" ")
        .toLowerCase()
        .includes(q)
    )
  }
  return list.sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)))
})

const resolveOutfitItemLabels = (outfit: WardrobeOutfitPreset): string[] => {
  const s = props.catalog.slots
  const labels: string[] = []
  const pick = (slot: WardrobeSlotKey, id: string | null) => {
    if (!id) return
    const found = (s[slot] || []).find(x => x.id === id)
    if (found?.label) labels.push(found.label)
  }
  pick("inner_top", outfit.inner_top_id)
  pick("outerwear", outfit.outerwear_id)
  pick("bottom", outfit.bottom_id)
  pick("hosiery", outfit.hosiery_id)
  pick("footwear", outfit.footwear_id)
  for (const aid of outfit.accessory_ids || []) {
    pick("accessories", aid)
  }
  return labels
}

const updateOutfitField = async (outfitId: string, payload: Record<string, any>, toastText?: string) => {
  if (busy.value) return
  busy.value = true
  try {
    const res = await fetch(
      `${props.apiBase}/api/wardrobe/${props.styleId}/outfits/${encodeURIComponent(outfitId)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    )
    const data = await res.json()
    if (res.ok && data?.status === "success") {
      syncCatalogResponse(data)
      if (toastText) flashStatus(toastText)
    }
  } finally {
    busy.value = false
  }
}

const submitRenameOutfit = async (outfit: WardrobeOutfitPreset) => {
  const next = renameOutfitInput.value.trim()
  renamingOutfitId.value = null
  if (!next || next === outfit.label) return
  await updateOutfitField(outfit.id, { label: next }, `✅ 套装已改名为「${next}」`)
}

const triggerOutfitThumbUpload = (outfitId: string) => {
  outfitThumbTargetId.value = outfitId
  outfitThumbInputRef.value?.click()
}

const onOutfitThumbChange = async (e: Event) => {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file || !outfitThumbTargetId.value) return
  const thumb = await uploadThumbFile(file)
  if (thumb) {
    await updateOutfitField(outfitThumbTargetId.value, { thumb }, "✅ 套装封面已更新")
  }
}

const deleteOutfitPreset = async (outfit: WardrobeOutfitPreset) => {
  if (confirmDeleteOutfitId.value !== outfit.id) {
    confirmDeleteOutfitId.value = outfit.id
    return
  }
  if (busy.value) return
  busy.value = true
  try {
    const res = await fetch(
      `${props.apiBase}/api/wardrobe/${props.styleId}/outfits/${encodeURIComponent(outfit.id)}`,
      { method: "DELETE" }
    )
    const data = await res.json()
    if (res.ok && data?.status === "success") {
      confirmDeleteOutfitId.value = null
      syncCatalogResponse(data)
      flashStatus(`🗑️ 已删除套装「${outfit.label}」`)
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Transition name="canvas-fade">
    <div v-if="open" :class="displayMode === 'workspace' ? 'am-workspace' : 'am-backdrop'"
      @click.self="onBackdropClick">
      <div class="am-modal" :class="{ 'is-workspace': displayMode === 'workspace' }" @click.stop>
        <!-- 顶部栏（四作用域 + 包内 6 域切换） -->
        <header class="am-header">
          <div class="am-title-group">
            <span class="am-title">📁 全域视觉资产库</span>
            <span v-if="activePackName" class="am-scope-pack" :title="activePackName">📦 {{ activePackName }}</span>
            <div class="am-scope-pills">
              <button v-for="s in SCOPE_TABS" :key="s.key" type="button"
                :class="['am-scope-pill', { active: activeScope === s.key }]" @click="activeScope = s.key">
                {{ s.label }}
              </button>
            </div>
            <div v-if="activeScope === 'pack'" class="am-domain-pills">
              <button v-for="d in DOMAIN_TABS" :key="d.key" type="button"
                :class="['am-domain-pill', { active: activeDomain === d.key }]" @click="activeDomain = d.key">
                {{ d.label }}
              </button>
            </div>
          </div>
          <div class="am-hd-actions">
            <template v-if="activeScope === 'pack' && activeDomain === 'wardrobe'">
              <button v-if="viewMode === 'slot'" type="button" class="am-btn ghost" :class="{ active: batchMode }"
                @click="batchMode = !batchMode; selectedIds = []; confirmBulkDelete = false">
                ☑ {{ batchMode ? "退出批量" : "批量管理" }}
              </button>
              <button v-if="viewMode === 'outfits'" type="button" class="am-btn primary"
                @click="emit('open-save-outfit')">
                ＋ 收藏当前穿搭
              </button>
              <template v-else>
                <button type="button" class="am-btn accent" @click="emit('open-ai-deconstruct', { slot: activeSlot })">
                  ✨ AI 添新衣
                </button>
                <button type="button" class="am-btn primary" @click="openCreateDrawer">
                  ＋ 手动新建
                </button>
              </template>
            </template>
            <button type="button" class="am-close-x" @click="emit('close')" title="关闭 (ESC)">×</button>
          </div>
        </header>

        <!-- 作用域 1：DLC 风格包管理 -->
        <DlcManagerView v-if="activeScope === 'dlc'" :api-base="apiBase" :active-pack-id="activePackId"
          @request-return-lobby="onDlcReturnLobby" @packs-changed="emit('packs-changed')" />

        <!-- 作用域 2：全局 Vault 仓库 -->
        <VaultRepoView v-else-if="activeScope === 'vault'" :api-base="apiBase" :active-pack-id="activePackId"
          @packs-changed="emit('packs-changed')" />

        <!-- 作用域 3：Core 底座（全局面人设 + 反差母版，不随包切换） -->
        <template v-else-if="activeScope === 'core'">
          <div class="am-core-tabs">
            <button type="button" :class="['am-slot-tab', { active: coreTab === 'face' }]"
              @click="coreTab = 'face'">👤 脸模人设</button>
            <button type="button" :class="['am-slot-tab', { active: coreTab === 'contrast' }]"
              @click="coreTab = 'contrast'">⚡️ 反差母版</button>
          </div>
          <FaceVaultView v-if="coreTab === 'face'" :api-base="apiBase" :faces="faces"
            :active-face-id="activeFaceId" :face-action-error="faceActionError"
            @faces-updated="emit('faces-updated', $event)" @load-face="emit('load-face', $event)"
            @clear-face-action-error="emit('clear-face-action-error')" />
          <ContrastPresetView v-else :api-base="apiBase" @contrast-updated="emit('contrast-updated')" />
        </template>

        <!-- 作用域 4：当前风格包资产（沿用既有 6 域分派） -->
        <template v-else>

        <!-- 分支 0：脸模人设库（自带抽屉与 CRUD） -->
        <FaceVaultView v-if="activeDomain === 'face'" :api-base="apiBase" :faces="faces"
          :active-face-id="activeFaceId" :face-action-error="faceActionError"
          @faces-updated="emit('faces-updated', $event)" @load-face="emit('load-face', $event)"
          @clear-face-action-error="emit('clear-face-action-error')" />

        <!-- 分支 0'：反差母版库（自带抽屉与 CRUD） -->
        <ContrastPresetView v-else-if="activeDomain === 'contrast'" :api-base="apiBase"
          @contrast-updated="emit('contrast-updated')" />

        <!-- 分支 1：全域分组资产（主题套装 / 姿态动作 / 环境场景） -->
        <GroupedAssetView v-else-if="isGroupedDomain" :api-base="apiBase" :pack-id="activePackId || ''"
          :slot-key="activeGroupedSlot" :groups="groupedSlots[activeGroupedSlot] || []"
          :scene-groups="groupedSlots.scene || []"
          :selected-value="selectedGroupedValues[activeGroupedSlot] || ''" @groups-updated="emit('grouped-updated', $event)"
          @select-item="emit('select-grouped-item', $event)" @open-ai-scene="emit('open-ai-scene')"
          @packs-changed="emit('packs-changed')" @asset-deleted="emit('asset-deleted', $event)" />

        <!-- 分支 2：原有纸娃娃衣柜与套装预设 -->
        <template v-else>
          <!-- 6 槽位 + 套装预设切换 + 搜索栏 -->
          <div class="am-toolbar">
            <div class="am-slot-tabs">
              <button v-for="tab in SLOT_TABS" :key="tab.key" type="button"
                :class="['am-slot-tab', { active: viewMode === 'slot' && activeSlot === tab.key }]"
                @click="viewMode = 'slot'; activeSlot = tab.key">
                <span>{{ tab.label }}</span>
                <span class="am-tab-cnt">{{ (catalog.slots[tab.key] || []).length }}</span>
              </button>
              <button type="button" :class="['am-slot-tab outfit-tab', { active: viewMode === 'outfits' }]"
                @click="viewMode = 'outfits'; batchMode = false; drawerOpen = false">
                <span>👗 套装预设</span>
                <span class="am-tab-cnt">{{ (catalog.outfits || []).length }}</span>
              </button>
            </div>

            <div class="am-search-box">
              <span>🔍</span>
              <input v-model="searchQuery" type="text" class="am-search-input" placeholder="搜索中文名 / 英文描述 / 分类 / 标签…" />
              <button v-if="searchQuery" type="button" class="am-clear-x" @click="searchQuery = ''">×</button>
            </div>
          </div>

          <!-- 状态/错误提示条 -->
          <div v-if="statusMsg || errorMsg" class="am-toast-bar" :class="{ err: !!errorMsg }">
            <span>{{ errorMsg ? `⚠️ ${errorMsg}` : statusMsg }}</span>
          </div>

          <!-- 批量操作浮动条 -->
          <div v-if="viewMode === 'slot' && batchMode" class="am-bulk-bar">
            <div class="am-bulk-left">
              <button type="button" class="am-mini-btn" @click="toggleSelectAllVisible">
                {{visibleItems.length > 0 && visibleItems.every(x => isChecked(x.id)) ? "取消全选" : "全选当前"}}
              </button>
              <span class="am-bulk-cnt">已选 <strong>{{ selectedIds.length }}</strong> 件</span>
            </div>

            <div class="am-bulk-right">
              <select v-model="bulkCategoryTarget" class="am-mini-select">
                <option value="">归入：未分类</option>
                <option v-for="c in slotCategories" :key="c" :value="c">归入：{{ c }}</option>
              </select>
              <button type="button" class="am-mini-btn" :disabled="selectedIds.length === 0 || busy"
                @click="runBulkAction('set_category')">
                应用分类
              </button>

              <select v-model="bulkMoveSlotTarget" class="am-mini-select">
                <option v-for="t in SLOT_TABS.filter(s => s.key !== activeSlot)" :key="t.key" :value="t.key">
                  移至：{{ t.label }}
                </option>
              </select>
              <button type="button" class="am-mini-btn" :disabled="selectedIds.length === 0 || busy"
                @click="runBulkAction('move_slot')">
                跨槽位移动
              </button>

              <button type="button" class="am-mini-btn" :disabled="selectedIds.length === 0 || busy"
                @click="runBulkAction('set_favorite', true)">
                ⭐ 标星
              </button>
              <button type="button" class="am-mini-btn danger" :disabled="selectedIds.length === 0 || busy"
                @click="runBulkAction('delete')">
                {{ confirmBulkDelete ? "确认删除所选？" : "🗑️ 批量删除" }}
              </button>
            </div>
          </div>

          <!-- 主工作区：套装预设视图 或 单品分类管理视图 -->
          <div v-if="viewMode === 'outfits'" class="am-body">
            <input ref="outfitThumbInputRef" type="file" accept="image/jpeg,image/png,image/webp" style="display: none"
              @change="onOutfitThumbChange" />
            <section class="am-grid-wrap">
              <div v-if="outfitPresets.length === 0" class="am-empty-grid">
                还没有收藏的套装预设，可在主界面配好衣服后点击「＋ 存为套装」或右上角「＋ 收藏当前穿搭」。
              </div>
              <div v-else class="am-outfit-grid">
                <div v-for="outfit in outfitPresets" :key="outfit.id" class="am-outfit-card">
                  <div class="am-of-head">
                    <div class="am-of-thumb-box" @click="triggerOutfitThumbUpload(outfit.id)" title="点击更换套装封面图">
                      <img v-if="outfit.thumb" :src="getThumbUrl(outfit.thumb)" class="am-of-thumb" alt=""
                        loading="lazy" />
                      <span v-else class="am-of-thumb-ph">👗</span>
                    </div>
                    <div class="am-of-info">
                      <div class="am-ic-top">
                        <button type="button" class="am-star-btn" :class="{ on: outfit.favorite }"
                          @click="updateOutfitField(outfit.id, { favorite: !outfit.favorite })">
                          {{ outfit.favorite ? "⭐" : "☆" }}
                        </button>
                        <template v-if="renamingOutfitId === outfit.id">
                          <input v-model="renameOutfitInput" type="text" class="am-cat-inline-input"
                            @keydown.enter="submitRenameOutfit(outfit)" @keydown.esc="renamingOutfitId = null" />
                          <button type="button" class="am-ic-btn ok" @click="submitRenameOutfit(outfit)">✓</button>
                        </template>
                        <span v-else class="am-item-title" :title="outfit.label">{{ outfit.label }}</span>
                      </div>
                      <div class="am-meta-chips" style="margin-top: 5px">
                        <span v-for="lbl in resolveOutfitItemLabels(outfit)" :key="lbl" class="am-cat-chip">{{ lbl
                        }}</span>
                      </div>
                    </div>
                  </div>
                  <div class="am-card-actions">
                    <button type="button" class="am-card-act equip"
                      @click="emit('apply-outfit', outfit); emit('close')">
                      👗 一键穿上
                    </button>
                    <button type="button" class="am-card-act" @click="triggerOutfitThumbUpload(outfit.id)">📷
                      封面</button>
                    <button type="button" class="am-card-act"
                      @click="renamingOutfitId = outfit.id; renameOutfitInput = outfit.label">改名</button>
                    <button type="button" class="am-card-act danger" @click="deleteOutfitPreset(outfit)">
                      {{ confirmDeleteOutfitId === outfit.id ? "确认删?" : "删除" }}
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <div v-else class="am-body">
            <!-- 左侧分类管理侧边栏 -->
            <aside class="am-sidebar">
              <div class="am-sb-sec-title">快速视图</div>
              <button type="button" :class="['am-cat-row', { active: activeCategory === 'ALL' }]"
                @click="activeCategory = 'ALL'">
                <span class="am-cat-name">全部单品</span>
                <span class="am-cat-cnt">{{ slotItems.length }}</span>
              </button>
              <button type="button" :class="['am-cat-row', { active: activeCategory === '__FAV__' }]"
                @click="activeCategory = '__FAV__'">
                <span class="am-cat-name">⭐ 常用星标</span>
                <span class="am-cat-cnt">{{ favCount }}</span>
              </button>
              <button type="button" :class="['am-cat-row', { active: activeCategory === '__UNCAT__' }]"
                @click="activeCategory = '__UNCAT__'">
                <span class="am-cat-name">未分类</span>
                <span class="am-cat-cnt">{{ uncatCount }}</span>
              </button>

              <div class="am-sb-sec-title" style="margin-top: 12px">自定义分类</div>
              <div class="am-cat-list">
                <div v-for="cat in slotCategories" :key="cat"
                  :class="['am-cat-row', { active: activeCategory === cat }]"
                  @click="renamingCat !== cat && (activeCategory = cat)">
                  <template v-if="renamingCat === cat">
                    <input v-model="renameCatInput" type="text" class="am-cat-inline-input" @click.stop
                      @keydown.enter="submitRenameCat(cat)" @keydown.esc="renamingCat = null" />
                    <button type="button" class="am-ic-btn ok" @click.stop="submitRenameCat(cat)" title="保存">✓</button>
                    <button type="button" class="am-ic-btn" @click.stop="renamingCat = null" title="取消">×</button>
                  </template>
                  <template v-else>
                    <span class="am-cat-name" :title="cat">{{ cat }}</span>
                    <span class="am-cat-cnt">{{ getCategoryCount(cat) }}</span>
                    <div class="am-cat-ops" @click.stop>
                      <button type="button" class="am-ic-btn" @click="startRenameCat(cat)" title="重命名">✏️</button>
                      <button type="button" class="am-ic-btn danger" @click="deleteCategory(cat)"
                        :title="confirmDeleteCat === cat ? '再次点击确认移除分类（不删单品）' : '移除分类'">
                        {{ confirmDeleteCat === cat ? "✓" : "×" }}
                      </button>
                    </div>
                  </template>
                </div>
                <div v-if="slotCategories.length === 0" class="am-sb-empty">
                  暂无自定义分类，下方可随时新建
                </div>
              </div>

              <div class="am-add-cat-box">
                <input v-model="newCatName" type="text" class="am-add-cat-input" placeholder="新建分类名…"
                  @keydown.enter="addCategory" />
                <button type="button" class="am-add-cat-btn" :disabled="!newCatName.trim() || busy"
                  @click="addCategory">
                  ＋
                </button>
              </div>
            </aside>

            <!-- 中间单品卡片网格 -->
            <section class="am-grid-wrap">
              <div v-if="visibleItems.length === 0" class="am-empty-grid">
                当前筛选条件下暂无单品，可点击右上「＋ 手动新建」或「✨ AI 添新衣」。
              </div>
              <div v-else class="am-card-grid">
                <div v-for="item in visibleItems" :key="item.id"
                  :class="['am-item-card', { worn: isWorn(item.id), checked: batchMode && isChecked(item.id) }]"
                  @click="batchMode ? toggleCheck(item.id) : openEditDrawer(item)">
                  <div class="am-card-media-row">
                    <img v-if="item.thumb" :src="getThumbUrl(item.thumb)" class="am-card-thumb" alt="" loading="lazy" />
                    <div class="am-card-main-col">
                      <div class="am-ic-top">
                        <input v-if="batchMode" type="checkbox" :checked="isChecked(item.id)" class="am-card-chk"
                          @click.stop="toggleCheck(item.id)" />
                        <button v-else type="button" class="am-star-btn" :class="{ on: item.favorite }"
                          @click.stop="toggleFavoriteQuick(item)" :title="item.favorite ? '取消星标' : '设为常用星标'">
                          {{ item.favorite ? "⭐" : "☆" }}
                        </button>
                        <span class="am-item-title" :title="item.label">{{ item.label }}</span>
                        <span v-if="isWorn(item.id)" class="am-worn-pill">已穿</span>
                      </div>
                      <p class="am-item-val" :title="item.value">{{ item.value }}</p>
                    </div>
                  </div>

                  <div class="am-meta-chips">
                    <span class="am-cat-chip" :class="{ uncat: !item.category }">
                      {{ item.category || "未分类" }}
                    </span>
                    <span v-for="mt in formatMetaSummary(item)" :key="mt" class="am-meta-chip">{{ mt }}</span>
                  </div>

                  <div class="am-card-actions" @click.stop>
                    <button type="button" class="am-card-act equip"
                      @click="emit('equip-item', { slot: activeSlot, item })">
                      {{ isWorn(item.id) ? "卸下" : "穿上" }}
                    </button>
                    <button type="button" class="am-card-act" @click="openEditDrawer(item)">编辑</button>
                    <button type="button" class="am-card-act danger" @click="deleteSingleItem(item)">
                      {{ confirmDeleteItemId === item.id ? "确认删?" : "删除" }}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <!-- 右侧滑出：新建/编辑抽屉 -->
            <aside v-if="drawerOpen" class="am-drawer">
              <div class="am-drawer-hd">
                <span>{{ drawerMode === "create" ? "＋ 手动新建单品" : "✏️ 编辑单品属性" }}</span>
                <button type="button" class="am-clear-x" @click="drawerOpen = false">×</button>
              </div>

              <div class="am-drawer-body">
                <div class="am-f-row-2">
                  <div class="am-field">
                    <label>所属槽位（可跨槽位纠错）</label>
                    <select v-model="draft.target_slot" class="am-input" @change="onDraftSlotChange">
                      <option v-for="t in SLOT_TABS" :key="t.key" :value="t.key">{{ t.label }}</option>
                    </select>
                  </div>

                  <div class="am-field">
                    <label>自定义分类</label>
                    <select v-model="draft.category" class="am-input">
                      <option value="">未分类</option>
                      <option v-for="c in draftTargetCategories" :key="c" :value="c">{{ c }}</option>
                      <option value="__NEW__">＋ 直接输入新分类…</option>
                    </select>
                  </div>
                </div>

                <div v-if="draft.category === '__NEW__'" class="am-field">
                  <label>新分类名称</label>
                  <input v-model="draft.newCategoryInput" type="text" class="am-input" placeholder="例如：法式温柔 / 日常通勤" />
                </div>

                <div class="am-field">
                  <label>中文展示名称 *</label>
                  <input v-model="draft.label" type="text" class="am-input" placeholder="例如：米白细针织方领短袖" />
                </div>

                <div class="am-field">
                  <label>英文面料与剪裁描述 (value) *</label>
                  <textarea v-model="draft.value" rows="3" class="am-input am-ta"
                    placeholder="例如：fitted cream fine-ribbed knit square-neck short-sleeve top"></textarea>
                </div>

                <div v-if="draft.target_slot === 'inner_top'" class="am-field">
                  <label>闭合外套时的领口露边简写 (peek)</label>
                  <input v-model="draft.peek" type="text" class="am-input"
                    placeholder="例如：cream ribbed square neckline edge" />
                </div>

                <div class="am-field">
                  <label>辅助标签（逗号或空格分隔，可选）</label>
                  <input v-model="draft.tagsText" type="text" class="am-input" placeholder="春秋, 修身, 浅色" />
                </div>

                <label class="am-chk-line">
                  <input v-model="draft.favorite" type="checkbox" />
                  <span>⭐ 设为常用星标（自动排在列表最前面）</span>
                </label>
                <!-- 单品缩略图封面上传 -->
                <div class="am-field">
                  <label>视觉封面缩略图（可选）</label>
                  <div class="am-thumb-uploader">
                    <input ref="drawerThumbInputRef" type="file" accept="image/jpeg,image/png,image/webp"
                      style="display: none" @change="onDrawerThumbChange" />
                    <img v-if="draft.thumb" :src="getThumbUrl(draft.thumb)" class="am-drawer-thumb" alt="" />
                    <div class="am-thumb-up-ops">
                      <button type="button" class="am-mini-btn" :disabled="uploadingThumb"
                        @click="drawerThumbInputRef?.click()">
                        {{ uploadingThumb ? "上传中…" : draft.thumb ? "📷 更换封面" : "📷 上传封面图" }}
                      </button>
                      <button v-if="draft.thumb" type="button" class="am-mini-btn danger" @click="draft.thumb = ''">
                        移除封面
                      </button>
                    </div>
                  </div>
                </div>
                <!-- 物理遮挡元数据区 -->
                <div class="am-meta-box">
                  <div class="am-meta-box-title">物理遮挡元数据 (meta)</div>

                  <template v-if="draft.target_slot === 'inner_top'">
                    <div class="am-f-row-2">
                      <div class="am-field">
                        <label>版型 (fit)</label>
                        <select v-model="draft.meta.fit" class="am-input">
                          <option v-for="o in META_OPTIONS.fit" :key="o.value" :value="o.value">{{ o.label }}</option>
                        </select>
                      </div>
                      <div class="am-field">
                        <label>厚薄 (thickness)</label>
                        <select v-model="draft.meta.thickness" class="am-input">
                          <option v-for="o in META_OPTIONS.thickness" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                    </div>
                    <div class="am-f-row-2">
                      <div class="am-field">
                        <label>透明度 (opacity)</label>
                        <select v-model="draft.meta.opacity" class="am-input">
                          <option v-for="o in META_OPTIONS.opacity" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                      <div class="am-field">
                        <label>领口 (neckline)</label>
                        <select v-model="draft.meta.neckline" class="am-input">
                          <option v-for="o in META_OPTIONS.neckline" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                    </div>
                    <div class="am-f-row-2">
                      <div class="am-field">
                        <label>衣长 (length)</label>
                        <select v-model="draft.meta.length" class="am-input">
                          <option v-for="o in META_OPTIONS.topLength" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                      <div class="am-field">
                        <label>材质 (material)</label>
                        <input v-model="draft.meta.material" type="text" class="am-input"
                          placeholder="cotton / knit / silk" />
                      </div>
                    </div>
                    <label class="am-chk-line">
                      <input v-model="draft.meta.hasStrap" type="checkbox" />
                      <span>带细肩带/吊带 (hasStrap)</span>
                    </label>
                  </template>

                  <template v-else-if="draft.target_slot === 'outerwear'">
                    <div class="am-f-row-2">
                      <div class="am-field">
                        <label>厚薄 (thickness)</label>
                        <select v-model="draft.meta.thickness" class="am-input">
                          <option v-for="o in META_OPTIONS.thickness" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                      <div class="am-field">
                        <label>衣长 (length)</label>
                        <select v-model="draft.meta.length" class="am-input">
                          <option v-for="o in META_OPTIONS.outerLength" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                    </div>
                    <div class="am-f-row-2">
                      <div class="am-field">
                        <label>闭合领型 (closedNeckline)</label>
                        <select v-model="draft.meta.closedNeckline" class="am-input">
                          <option v-for="o in META_OPTIONS.closedNeckline" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                      <div class="am-field">
                        <label>材质 (material)</label>
                        <input v-model="draft.meta.material" type="text" class="am-input"
                          placeholder="wool / leather / denim" />
                      </div>
                    </div>
                  </template>

                  <template v-else-if="draft.target_slot === 'bottom'">
                    <div class="am-f-row-2">
                      <div class="am-field">
                        <label>品类 (kind)</label>
                        <select v-model="draft.meta.kind" class="am-input">
                          <option v-for="o in META_OPTIONS.bottomKind" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                      <div class="am-field">
                        <label>腰位 (waistRise)</label>
                        <select v-model="draft.meta.waistRise" class="am-input">
                          <option v-for="o in META_OPTIONS.waistRise" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                    </div>
                    <div class="am-field">
                      <label>材质 (material)</label>
                      <input v-model="draft.meta.material" type="text" class="am-input"
                        placeholder="wool / denim / silk" />
                    </div>
                    <label class="am-chk-line">
                      <input v-model="draft.meta.hasSlit" type="checkbox" />
                      <span>带开叉 (hasSlit)</span>
                    </label>
                  </template>

                  <template v-else-if="draft.target_slot === 'hosiery'">
                    <div class="am-f-row-2">
                      <div class="am-field">
                        <label>覆盖长度 (coverage)</label>
                        <select v-model="draft.meta.coverage" class="am-input">
                          <option v-for="o in META_OPTIONS.coverage" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                      <div class="am-field">
                        <label>透度 (denier)</label>
                        <select v-model="draft.meta.denier" class="am-input">
                          <option v-for="o in META_OPTIONS.denier" :key="o.value" :value="o.value">{{ o.label }}
                          </option>
                        </select>
                      </div>
                    </div>
                  </template>

                  <template v-else-if="draft.target_slot === 'footwear'">
                    <div class="am-field">
                      <label>鞋履风格 (style)</label>
                      <select v-model="draft.meta.style" class="am-input">
                        <option v-for="o in META_OPTIONS.footStyle" :key="o.value" :value="o.value">{{ o.label }}
                        </option>
                      </select>
                    </div>
                  </template>

                  <template v-else>
                    <div class="am-field">
                      <label>佩戴区域 (zone · 同区域互斥)</label>
                      <select v-model="draft.meta.zone" class="am-input">
                        <option v-for="o in META_OPTIONS.zone" :key="o.value" :value="o.value">{{ o.label }}</option>
                      </select>
                    </div>
                  </template>
                </div>
              </div>

              <div class="am-drawer-ft">
                <button type="button" class="am-btn ghost" @click="drawerOpen = false">取消</button>
                <button type="button" class="am-btn primary" :disabled="busy" @click="submitDrawer">
                  {{ busy ? "保存中…" : "💾 保存更改" }}
                </button>
              </div>
            </aside>
          </div>
        </template>
        </template>
      </div>

      <!-- Phase 3B 返工 P1-1：包内资产级联删除（409 → force → 摘要） -->
      <CascadeDeleteModal v-if="deleteTarget" :open="true" :api-base="apiBase" :pack-id="activePackId || ''"
        :asset-type="deleteTarget.assetType" :asset-id="deleteTarget.assetId" :asset-label="deleteTarget.label"
        :slot="deleteTarget.slot" @deleted="onCascadeDeleted" @close="deleteTarget = null" />
    </div>
  </Transition>
</template>

<style scoped>
.am-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9990;
  background: rgba(15, 21, 34, 0.82);
  backdrop-filter: blur(14px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
}

.am-modal {
  width: min(1160px, 95vw);
  height: min(840px, 88vh);
  background: rgba(34, 43, 62, 0.98);
  border: 1px solid rgba(129, 140, 248, 0.45);
  border-radius: 18px;
  box-shadow: 0 28px 72px rgba(7, 11, 20, 0.7);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--text-main);
}

/* ==================== 全屏视图模式（LibraryView 复用） ==================== */
.am-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  width: 100%;
}

.am-modal.is-workspace {
  width: 100%;
  max-width: none;
  height: 100%;
  border: none;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.am-modal.is-workspace .am-header {
  height: 56px;
  padding: 0 18px;
  box-sizing: border-box;
}

.am-header {
  padding: 12px 18px;
  border-bottom: 1px solid var(--border-subtle);
  background: rgba(28, 36, 54, 0.9);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
}

.am-title-group {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.am-title {
  font-size: 0.95rem;
  font-weight: 800;
  color: #ffffff;
}

/* Phase 3B 四作用域胶囊 */
.am-scope-pack {
  max-width: 160px;
  font-size: 0.68rem;
  font-weight: 700;
  color: #c7d2fe;
  background: rgba(99, 102, 241, 0.18);
  border: 1px solid rgba(129, 140, 248, 0.4);
  border-radius: 6px;
  padding: 2px 7px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.am-scope-pills {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.am-scope-pill {
  padding: 4px 10px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.14);
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-sec);
  font-size: 0.72rem;
  font-weight: 700;
  cursor: pointer;
  transition: background 150ms ease-out, border-color 150ms ease-out, color 150ms ease-out;
}

.am-scope-pill:hover {
  background: rgba(99, 102, 241, 0.18);
  color: #fff;
}

.am-scope-pill.active {
  background: rgba(99, 102, 241, 0.32);
  border-color: rgba(129, 140, 248, 0.72);
  color: #fff;
}

.am-scope-pill:focus-visible {
  outline: 2px solid rgba(129, 140, 248, 0.9);
  outline-offset: 2px;
}

.am-core-tabs {
  display: flex;
  gap: 6px;
  padding: 10px 18px 0;
}

@media (prefers-reduced-motion: reduce) {
  .am-scope-pill {
    transition-duration: 0.01ms;
  }
}

.am-sub {
  font-size: 0.72rem;
  color: var(--text-muted);
}

.am-hd-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  /* 6 个域胶囊 + 右侧操作，防止挤压标题 */
  min-width: 320px;
  justify-content: flex-end;
}

.am-btn {
  padding: 5px 11px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.74rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.14s ease;
}

.am-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec);
}

.am-btn.ghost.active,
.am-btn.ghost:hover {
  background: rgba(99, 102, 241, 0.25);
  border-color: rgba(129, 140, 248, 0.55);
  color: #ffffff;
}

.am-btn.accent {
  background: rgba(56, 189, 248, 0.16);
  border-color: rgba(56, 189, 248, 0.42);
  color: #bae6fd;
}

.am-btn.primary {
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  border-color: rgba(129, 140, 248, 0.65);
  color: #ffffff;
}

.am-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.am-close-x {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 1.4rem;
  line-height: 1;
  cursor: pointer;
  padding: 0 4px;
}

.am-close-x:hover {
  color: #ffffff;
}

.am-toolbar {
  padding: 10px 18px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
}

.am-slot-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.am-slot-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 9px;
  border: 1px solid rgba(226, 232, 240, 0.14);
  background: rgba(35, 44, 64, 0.8);
  color: var(--text-sec);
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
}

.am-slot-tab.active {
  background: linear-gradient(135deg, rgba(99, 102, 241, 0.48), rgba(56, 189, 248, 0.28));
  border-color: #818cf8;
  color: #ffffff;
}

.am-tab-cnt {
  font-size: 0.65rem;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.45);
  color: #cbd5e1;
}

.am-search-box {
  width: 260px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 9px;
  background: var(--bg-input);
  border: 1px solid rgba(226, 232, 240, 0.16);
}

.am-search-input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  color: #ffffff;
  font-size: 0.74rem;
  outline: none;
}

.am-clear-x {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 1rem;
  cursor: pointer;
}

.am-toast-bar {
  padding: 6px 18px;
  background: rgba(16, 185, 129, 0.16);
  border-bottom: 1px solid rgba(16, 185, 129, 0.32);
  color: #d1fae5;
  font-size: 0.75rem;
  flex-shrink: 0;
}

.am-toast-bar.err {
  background: rgba(244, 63, 94, 0.18);
  border-bottom-color: rgba(244, 63, 94, 0.4);
  color: #fecdd3;
}

.am-bulk-bar {
  padding: 7px 18px;
  background: rgba(99, 102, 241, 0.16);
  border-bottom: 1px solid rgba(129, 140, 248, 0.32);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  flex-shrink: 0;
}

.am-bulk-left,
.am-bulk-right {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.am-bulk-cnt {
  font-size: 0.73rem;
  color: #e0e7ff;
}

.am-mini-select {
  padding: 4px 8px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.2);
  background: #1c2436;
  color: #f8fafc;
  font-size: 0.72rem;
}

.am-mini-btn {
  padding: 4px 9px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.2);
  background: rgba(255, 255, 255, 0.09);
  color: #ffffff;
  font-size: 0.71rem;
  font-weight: 600;
  cursor: pointer;
}

.am-mini-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.am-mini-btn.danger {
  border-color: rgba(244, 63, 94, 0.45);
  background: rgba(244, 63, 94, 0.2);
  color: #fecdd3;
}

.am-body {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

/* 左侧分类树 */
.am-sidebar {
  width: 210px;
  flex-shrink: 0;
  border-right: 1px solid var(--border-subtle);
  background: rgba(26, 34, 50, 0.7);
  padding: 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
}

.am-sb-sec-title {
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--text-muted);
  padding: 2px 6px 4px;
  letter-spacing: 0.3px;
}

.am-cat-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  scrollbar-width: none;
}

.am-cat-list::-webkit-scrollbar {
  display: none;
}

.am-cat-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-sec);
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}

.am-cat-row:hover {
  background: rgba(255, 255, 255, 0.07);
  color: #ffffff;
}

.am-cat-row.active {
  background: rgba(99, 102, 241, 0.32);
  border-color: rgba(129, 140, 248, 0.55);
  color: #ffffff;
}

.am-cat-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.am-cat-cnt {
  font-size: 0.66rem;
  color: var(--text-muted);
  font-family: ui-monospace, SFMono-Regular, monospace;
}

.am-cat-ops {
  display: none;
  align-items: center;
  gap: 2px;
}

.am-cat-row:hover .am-cat-ops {
  display: inline-flex;
}

.am-ic-btn {
  background: rgba(255, 255, 255, 0.08);
  border: none;
  color: var(--text-sec);
  border-radius: 5px;
  min-width: 24px;
  min-height: 24px;
  padding: 4px 6px;
  font-size: 0.75rem;
  line-height: 1;
  cursor: pointer;
}

.am-ic-btn.ok {
  color: #6ee7b7;
}

.am-ic-btn.danger:hover {
  background: rgba(244, 63, 94, 0.35);
  color: #ffffff;
}

.am-cat-inline-input {
  flex: 1;
  min-width: 0;
  padding: 2px 6px;
  border-radius: 5px;
  border: 1px solid #818cf8;
  background: #171f30;
  color: #ffffff;
  font-size: 0.72rem;
  outline: none;
}

.am-sb-empty {
  font-size: 0.7rem;
  color: var(--text-muted);
  padding: 8px 6px;
  line-height: 1.45;
}

.am-add-cat-box {
  margin-top: 8px;
  display: flex;
  gap: 5px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
}

.am-add-cat-input {
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.16);
  background: var(--bg-input);
  color: #ffffff;
  font-size: 0.72rem;
  outline: none;
}

.am-add-cat-btn {
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid rgba(129, 140, 248, 0.5);
  background: rgba(99, 102, 241, 0.32);
  color: #ffffff;
  font-weight: 700;
  cursor: pointer;
}

.am-add-cat-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* 中间单品卡片网格 */
.am-grid-wrap {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 14px;
}

.am-empty-grid {
  padding: 48px 20px;
  text-align: center;
  color: var(--text-muted);
  font-size: 0.8rem;
}

.am-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(228px, 1fr));
  gap: 10px;
}

.am-item-card {
  padding: 10px 11px;
  border-radius: 11px;
  border: 1px solid rgba(226, 232, 240, 0.14);
  background: rgba(44, 55, 79, 0.78);
  display: flex;
  flex-direction: column;
  gap: 6px;
  cursor: pointer;
  transition: all 0.14s ease;
}

.am-item-card:hover {
  border-color: rgba(129, 140, 248, 0.55);
  background: rgba(54, 67, 96, 0.92);
}

.am-item-card.worn {
  border-color: rgba(16, 185, 129, 0.58);
  box-shadow: 0 0 0 1px rgba(16, 185, 129, 0.22) inset;
}

.am-item-card.checked {
  border-color: #818cf8;
  background: rgba(99, 102, 241, 0.22);
}

.am-ic-top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.am-star-btn {
  background: none;
  border: none;
  padding: 0;
  font-size: 0.82rem;
  color: var(--text-muted);
  cursor: pointer;
  line-height: 1;
}

.am-star-btn.on {
  color: #fbbf24;
}

.am-card-chk {
  accent-color: #818cf8;
  cursor: pointer;
}

.am-item-title {
  flex: 1;
  min-width: 0;
  font-size: 0.78rem;
  font-weight: 700;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.am-worn-pill {
  font-size: 0.72rem;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.22);
  color: #6ee7b7;
  flex-shrink: 0;
}

.am-item-val {
  margin: 0;
  font-size: 0.69rem;
  color: var(--text-sec);
  line-height: 1.38;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 2.75em;
}

.am-meta-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.am-cat-chip {
  font-size: 0.72rem;
  padding: 1px 6px;
  border-radius: 5px;
  background: rgba(99, 102, 241, 0.28);
  color: #c7d2fe;
  font-weight: 600;
}

.am-cat-chip.uncat {
  background: rgba(148, 163, 184, 0.16);
  color: var(--text-muted);
}

.am-meta-chip {
  font-size: 0.63rem;
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.45);
  color: #94a3b8;
  font-family: ui-monospace, SFMono-Regular, monospace;
}

.am-card-actions {
  margin-top: auto;
  padding-top: 4px;
  border-top: 1px dashed rgba(255, 255, 255, 0.08);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
}

.am-card-act {
  padding: 3px 9px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-sec);
  font-size: 0.75rem;
  min-height: 28px;
  font-weight: 600;
  cursor: pointer;
}

.am-card-act:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.15);
}

.am-card-act.equip {
  border-color: rgba(56, 189, 248, 0.4);
  background: rgba(56, 189, 248, 0.14);
  color: #bae6fd;
}

.am-card-act.danger:hover {
  border-color: rgba(244, 63, 94, 0.5);
  background: rgba(244, 63, 94, 0.28);
  color: #ffffff;
}

/* 右侧滑出编辑抽屉 */
.am-drawer {
  width: 340px;
  flex-shrink: 0;
  border-left: 1px solid var(--border-subtle);
  background: rgba(25, 33, 49, 0.96);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.am-drawer-hd {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.82rem;
  font-weight: 700;
  color: #ffffff;
  flex-shrink: 0;
}

.am-drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.am-f-row-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.am-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.am-field label {
  font-size: 0.69rem;
  color: var(--text-sec);
  font-weight: 600;
}

.am-input {
  width: 100%;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input);
  color: #ffffff;
  font-family: inherit;
  font-size: 0.74rem;
  outline: none;
}

.am-input:focus {
  border-color: var(--accent-bright);
}

.am-ta {
  resize: vertical;
  line-height: 1.42;
}

.am-chk-line {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 0.72rem;
  color: var(--text-sec);
  cursor: pointer;
}

.am-chk-line input {
  accent-color: #818cf8;
}

.am-meta-box {
  padding: 10px;
  border-radius: 10px;
  background: rgba(35, 44, 64, 0.7);
  border: 1px solid rgba(226, 232, 240, 0.12);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.am-meta-box-title {
  font-size: 0.71rem;
  font-weight: 700;
  color: #93c5fd;
}

.am-drawer-ft {
  padding: 10px 14px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-shrink: 0;
}

.am-slot-tab.outfit-tab {
  border-color: rgba(16, 185, 129, 0.35);
}

.am-slot-tab.outfit-tab.active {
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.42), rgba(56, 189, 248, 0.25));
  border-color: #34d399;
}

.am-card-media-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.am-card-thumb {
  width: 46px;
  height: 58px;
  object-fit: cover;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  flex-shrink: 0;
  background: #171f30;
}

.am-card-main-col {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.am-thumb-uploader {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border-radius: 8px;
  border: 1px dashed rgba(148, 163, 184, 0.35);
  background: rgba(25, 32, 48, 0.65);
}

.am-drawer-thumb {
  width: 48px;
  height: 60px;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.2);
}

.am-thumb-up-ops {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.am-outfit-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 12px;
}

.am-outfit-card {
  padding: 11px 12px;
  border-radius: 12px;
  border: 1px solid rgba(226, 232, 240, 0.15);
  background: rgba(44, 55, 79, 0.8);
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.am-of-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.am-of-thumb-box {
  width: 58px;
  height: 74px;
  border-radius: 8px;
  border: 1px dashed rgba(148, 163, 184, 0.4);
  background: rgba(23, 31, 48, 0.85);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  cursor: pointer;
  flex-shrink: 0;
}

.am-of-thumb {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.am-of-thumb-ph {
  font-size: 1.35rem;
}

.am-of-info {
  flex: 1;
  min-width: 0;
}

.am-domain-pills {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 10px;
  background: rgba(18, 24, 38, 0.85);
  border: 1px solid rgba(226, 232, 240, 0.12);
  flex-wrap: nowrap;
  /* 6 个域必须一行放下，不允许滚动截断 */
  overflow: visible;
  flex-shrink: 0;
}

.am-domain-pill {
  padding: 4px 8px;
  border-radius: 7px;
  border: none;
  background: transparent;
  color: var(--text-sec);
  font-size: 0.70rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: all 0.14s ease;
}

.am-domain-pill:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.08);
}

.am-domain-pill.active {
  background: linear-gradient(135deg, rgba(99, 102, 241, 0.55), rgba(56, 189, 248, 0.35));
  color: #ffffff;
}

@media (max-width: 1280px) {
  .am-domain-pill {
    padding: 4px 6px;
    font-size: 0.66rem;
  }

  .am-hd-actions {
    min-width: 0;
  }
}

</style>

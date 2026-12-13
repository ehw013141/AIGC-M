<script setup lang="ts">
/**
 * 全屏作品库（Gallery）：父原图 + 子衍生图谱系闭环。
 * 只读：仅列表 / 侧车元数据 / 原图回源三个 GET，绝不提供删除、移动、改写 output/ 的能力。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"
import {
  canStartLineageDrag,
  exceedsLineageDragThreshold,
  resolveLineageOverflow,
  shouldConvertWheelToHorizontal,
} from "../utils/lineageScroll"

export interface GalleryItem {
  filename: string
  date_folder: string
  image_path: string
  media_url: string
  /** 作品库缩略图（WebP，长边 ≤480）；旧后端无此字段时回退到 media_url */
  thumb_url?: string
  created_at: string
  model: string
  aspect_ratio: string
  resolved_size: string
  realism_mode: string
  clothing: string
  pose: string
  scene: string
  derivative_type: string
  parent_filename: string
}

export interface GalleryGroup {
  group_id: string
  latest_at: string
  root: GalleryItem
  children: GalleryItem[]
}

interface GalleryStats {
  total_groups: number
  total_images: number
  contrast_b_count: number
  pixel_bead_count: number
}

type FilterType =
  | "all"
  | "has_derivatives"
  | "contrast_b"
  | "pixel_bead"
  | "hd2d_diorama"
  | "hd2d_turnaround"

const props = withDefaults(
  defineProps<{
    apiBase: string
    refreshKey?: number
    actionError?: string
    actionBusy?: boolean
    /** 作品库当前是否可见（v-show 常驻）；隐藏时收到 refreshKey 只记账不请求 */
    active?: boolean
  }>(),
  { refreshKey: 0, actionError: "", actionBusy: false, active: true }
)

const emit = defineEmits<{
  (e: "close"): void
  (e: "preview", url: string, filename: string): void
  (e: "apply-params", item: GalleryItem, record: any): void
  (e: "load-to-canvas", item: GalleryItem, record: any): void
  /** 切换选中作品时清空上一条操作反馈（actionError 由 App.vue 托管，只能请父级置空） */
  (e: "clear-action-error"): void
  /** Phase 3B：设为风格包封面（仅内部坐标 {date_folder, filename}） */
  (e: "set-cover", item: GalleryItem): void
  /** Phase 3E：以该历史作品图为源打开创意中心 */
  (e: "open-creative", item: GalleryItem): void
}>()

const FILTERS: Array<{ key: FilterType; label: string }> = [
  { key: "all", label: "全部" },
  { key: "has_derivatives", label: "含衍生组" },
  { key: "contrast_b", label: "⚡️AB反差" },
  { key: "pixel_bead", label: "🧩2D拼豆" },
  { key: "hd2d_diorama", label: "🏰箱庭" },
  { key: "hd2d_turnaround", label: "🧍三视图" },
]

const groups = ref<GalleryGroup[]>([])
const loading = ref(false)
const listError = ref("")
const page = ref(1)
const pageSize = 25
const totalGroups = ref(0)
const totalPages = ref(0)
const availableDates = ref<string[]>([])
const stats = ref<GalleryStats>({
  total_groups: 0,
  total_images: 0,
  contrast_b_count: 0,
  pixel_bead_count: 0,
})
const filterType = ref<FilterType>("all")
const dateFilter = ref("")
const searchInput = ref("")
const searchKeyword = ref("")

const selectedGroupId = ref("")
const selectedFilename = ref("")

const metaLoading = ref(false)
const metaRecord = ref<any>(null)
const metaError = ref("")
const promptOpen = ref(false)
const copyOk = ref(false)

const gridScrollRef = ref<HTMLElement | null>(null)
const lineageRef = ref<HTMLElement | null>(null)

// 衍生组切换条：拖拽 / 横滚 / 边缘渐隐状态
const lineageDragging = ref(false)
const lineageScrollable = ref(false)
const lineageOverflowLeft = ref(false)
const lineageOverflowRight = ref(false)
let lineageDragActive = false
let lineageDragMoved = false
let lineageDragStartX = 0
let lineageDragStartY = 0
let lineageDragStartScrollLeft = 0
let lineageSuppressClick = false
let lineageSuppressTimer: ReturnType<typeof setTimeout> | null = null
let lineageWheelEl: HTMLElement | null = null

let listAbort: AbortController | null = null
let listSeq = 0
let metaAbort: AbortController | null = null
let metaSeq = 0
let searchTimer: ReturnType<typeof setTimeout> | null = null
let copyTimer: ReturnType<typeof setTimeout> | null = null

const activeGroup = computed<GalleryGroup | null>(
  () => groups.value.find((g) => g.group_id === selectedGroupId.value) || groups.value[0] || null
)

const selectedItem = computed<GalleryItem | null>(() => {
  const group = activeGroup.value
  if (!group) return null
  const target = group.children.find((c) => c.filename === selectedFilename.value)
  if (target) return target
  if (selectedFilename.value === group.root.filename) return group.root
  return group.root
})

const lineageMembers = computed<GalleryItem[]>(() =>
  activeGroup.value ? [activeGroup.value.root, ...activeGroup.value.children] : []
)

const hasActiveFilter = computed(
  () => filterType.value !== "all" || Boolean(dateFilter.value) || Boolean(searchKeyword.value)
)

const statsSummary = computed(
  () =>
    `共 ${stats.value.total_groups} 组 · ${stats.value.total_images} 张 · ⚡${stats.value.contrast_b_count} 🧩${stats.value.pixel_bead_count}`
)

const isPristine = computed(
  () => !hasActiveFilter.value && totalGroups.value === 0 && !loading.value && groups.value.length === 0
)

const metaClothing = computed(() => selectedItem.value?.clothing || "—")
const metaPose = computed(() => selectedItem.value?.pose || "—")
const metaScene = computed(() => selectedItem.value?.scene || "—")
const finalPrompt = computed(() => {
  const record = metaRecord.value
  const prompt = record && typeof record === "object" ? record.final_prompt : ""
  return typeof prompt === "string" ? prompt : ""
})

const derivativeBadge = (group: GalleryGroup) => {
  const ab = group.children.filter((c) => c.derivative_type === "contrast_b").length
  const bead = group.children.filter((c) => c.derivative_type === "pixel_bead").length
  const diorama = group.children.filter((c) => c.derivative_type === "hd2d_diorama").length
  const turnaround = group.children.filter((c) => c.derivative_type === "hd2d_turnaround").length
  const parts: string[] = []
  if (ab) parts.push(`⚡${ab}`)
  if (bead) parts.push(`🧩${bead}`)
  if (diorama) parts.push(`🏰${diorama}`)
  if (turnaround) parts.push(`🧍${turnaround}`)
  return parts.join(" ")
}

const memberLabel = (item: GalleryItem, group: GalleryGroup) => {
  if (item.filename === group.root.filename) return "原图"
  if (item.derivative_type === "pixel_bead") return "🧩 拼豆"
  if (item.derivative_type === "contrast_b") return "⚡️ B面"
  if (item.derivative_type === "hd2d_diorama") return "🏰 箱庭"
  if (item.derivative_type === "hd2d_turnaround") return "🧍 三视图"
  return "衍生"
}

const formatTime = (value: string) => {
  if (!value) return "—"
  const normalized = value.includes("T") ? value : value.replace(" ", "T")
  const parsed = new Date(normalized)
  if (Number.isNaN(parsed.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(
    parsed.getHours()
  )}:${pad(parsed.getMinutes())}`
}

const mediaUrl = (url: string) => `${props.apiBase}${url}`
/** 网格 / 小图 / 检视区一律走缩略图（灯箱、下载、载入画布仍用原图 media_url） */
const thumb = (item: GalleryItem) => item.thumb_url || item.media_url

// 作品库隐藏时收到的刷新信号（避免切入时重复双请求）
let pendingRefresh = false

// ==================== 衍生组切换条（拖拽 / 横滚 / 边缘渐隐） ====================
const refreshLineageOverflow = () => {
  const el = lineageRef.value
  if (!el) {
    lineageScrollable.value = false
    lineageOverflowLeft.value = false
    lineageOverflowRight.value = false
    return
  }
  const state = resolveLineageOverflow(el)
  lineageScrollable.value = state.scrollable
  lineageOverflowLeft.value = state.left
  lineageOverflowRight.value = state.right
}

/** 选中项（点击 / 键盘切换）自动滚入切换条可视区 */
const scrollSelectedChipIntoView = async () => {
  await nextTick()
  const el = lineageRef.value
  if (!el) return
  const chip = el.querySelector<HTMLElement>('[aria-current="true"]')
  if (!chip) return
  chip.scrollIntoView({ block: "nearest", inline: "nearest" })
  refreshLineageOverflow()
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(refreshLineageOverflow)
}

const removeLineageDragListeners = () => {
  window.removeEventListener("pointermove", onLineagePointerMove)
  window.removeEventListener("pointerup", onLineagePointerUp)
  window.removeEventListener("pointercancel", onLineagePointerCancel)
}

const endLineageDrag = (suppressClick: boolean) => {
  if (!lineageDragActive) return
  const moved = lineageDragMoved
  lineageDragActive = false
  lineageDragMoved = false
  lineageDragging.value = false
  removeLineageDragListeners()
  if (moved && suppressClick) {
    // 松手紧随其后的 click 在捕获阶段拦掉，避免误切作品
    lineageSuppressClick = true
    if (lineageSuppressTimer) clearTimeout(lineageSuppressTimer)
    lineageSuppressTimer = setTimeout(() => {
      lineageSuppressClick = false
      lineageSuppressTimer = null
    }, 400)
  }
  refreshLineageOverflow()
}

const onLineagePointerDown = (e: PointerEvent) => {
  // 仅鼠标左键；触屏/触控笔保留原生横向滑动
  if (e.pointerType && e.pointerType !== "mouse") return
  const el = lineageRef.value
  if (!el || !canStartLineageDrag(e.button, el)) return
  lineageDragActive = true
  lineageDragMoved = false
  lineageDragStartX = e.clientX
  lineageDragStartY = e.clientY
  lineageDragStartScrollLeft = el.scrollLeft
  // 监听挂到 window，拖出容器边界仍能继续
  window.addEventListener("pointermove", onLineagePointerMove, { passive: true })
  window.addEventListener("pointerup", onLineagePointerUp)
  window.addEventListener("pointercancel", onLineagePointerCancel)
}

const onLineagePointerMove = (e: PointerEvent) => {
  const el = lineageRef.value
  if (!lineageDragActive || !el) return
  const dx = e.clientX - lineageDragStartX
  const dy = e.clientY - lineageDragStartY
  if (!lineageDragMoved) {
    if (!exceedsLineageDragThreshold(dx, dy)) return
    // 越过 5px 阈值才进入拖拽态；重设基准避免内容瞬间跳动
    lineageDragMoved = true
    lineageDragging.value = true
    lineageDragStartX = e.clientX
    lineageDragStartY = e.clientY
    lineageDragStartScrollLeft = el.scrollLeft
  }
  el.scrollLeft = lineageDragStartScrollLeft - (e.clientX - lineageDragStartX)
  refreshLineageOverflow()
}

const onLineagePointerUp = () => endLineageDrag(true)
const onLineagePointerCancel = () => endLineageDrag(false)

/** 拖拽松手后的 click 拦截（挂在切换条外层捕获阶段） */
const onLineageClickCapture = (e: MouseEvent) => {
  if (!lineageSuppressClick) return
  lineageSuppressClick = false
  if (lineageSuppressTimer) {
    clearTimeout(lineageSuppressTimer)
    lineageSuppressTimer = null
  }
  e.preventDefault()
  e.stopPropagation()
}

/** 竖向滚轮转横滚；滚轮监听以 passive: false 显式挂载（见 watch(lineageRef)） */
const onLineageWheel = (e: WheelEvent) => {
  const el = lineageRef.value
  if (!el) return
  if (!shouldConvertWheelToHorizontal(e.deltaX, e.deltaY, el)) return
  e.preventDefault()
  el.scrollLeft += e.deltaY
  refreshLineageOverflow()
}

const onWindowResize = () => refreshLineageOverflow()

// ==================== 列表加载 ====================
const loadGallery = async () => {
  if (listAbort) listAbort.abort()
  listAbort = new AbortController()
  const seq = ++listSeq
  const controller = listAbort
  loading.value = true
  listError.value = ""

  const params = new URLSearchParams({
    page: String(page.value),
    page_size: String(pageSize),
    filter_type: filterType.value,
    date: dateFilter.value,
    q: searchKeyword.value,
  })

  try {
    const res = await fetch(`${props.apiBase}/api/gallery?${params.toString()}`, {
      signal: controller.signal,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (seq !== listSeq) return

    const nextGroups: GalleryGroup[] = Array.isArray(data?.groups) ? data.groups : []
    const nextTotal = Number(data?.total_groups) || 0
    const nextPages = Number(data?.total_pages) || 0

    // 页码越界时回落到最后一页（避免停在空页）
    if (nextPages > 0 && page.value > nextPages) {
      page.value = nextPages
      loading.value = false
      await loadGallery()
      return
    }

    groups.value = nextGroups
    totalGroups.value = nextTotal
    totalPages.value = nextPages
    availableDates.value = Array.isArray(data?.available_dates) ? data.available_dates : []
    stats.value = {
      total_groups: Number(data?.stats?.total_groups) || 0,
      total_images: Number(data?.stats?.total_images) || 0,
      contrast_b_count: Number(data?.stats?.contrast_b_count) || 0,
      pixel_bead_count: Number(data?.stats?.pixel_bead_count) || 0,
    }

    // 保持选中态；选中项不在当前页时回落到首个组的 root
    const stillVisible = nextGroups.some((g) => g.group_id === selectedGroupId.value)
    if (!stillVisible) {
      const first = nextGroups[0]
      selectedGroupId.value = first ? first.group_id : ""
      selectedFilename.value = first ? first.root.filename : ""
    }
  } catch (err: any) {
    if (err?.name === "AbortError") return
    if (seq !== listSeq) return
    groups.value = []
    totalGroups.value = 0
    totalPages.value = 0
    listError.value = `作品库加载失败：${err?.message || err}`
  } finally {
    if (seq === listSeq) loading.value = false
  }
}

// ==================== 侧车元数据懒加载 ====================
const loadMeta = async (item: GalleryItem | null) => {
  if (metaAbort) metaAbort.abort()
  metaAbort = null
  const seq = ++metaSeq
  metaRecord.value = null
  metaError.value = ""
  promptOpen.value = false
  if (!item) {
    metaLoading.value = false
    return
  }

  metaAbort = new AbortController()
  const controller = metaAbort
  metaLoading.value = true
  try {
    const res = await fetch(
      `${props.apiBase}/api/gallery/meta/${item.date_folder}/${item.filename}`,
      { signal: controller.signal }
    )
    if (seq !== metaSeq) return
    if (!res.ok) {
      metaError.value = res.status === 404 ? "该图没有归档侧车（旧图或已手动清理）" : `元数据读取失败：HTTP ${res.status}`
      return
    }
    const data = await res.json()
    if (seq !== metaSeq) return
    metaRecord.value = data?.record || null
  } catch (err: any) {
    if (err?.name === "AbortError" || seq !== metaSeq) return
    metaError.value = `元数据读取失败：${err?.message || err}`
  } finally {
    if (seq === metaSeq) metaLoading.value = false
  }
}

// ==================== 交互 ====================
const selectGroupRoot = (group: GalleryGroup) => {
  selectedGroupId.value = group.group_id
  selectedFilename.value = group.root.filename
  emit("clear-action-error")
}

const selectMember = (group: GalleryGroup, item: GalleryItem) => {
  selectedGroupId.value = group.group_id
  selectedFilename.value = item.filename
  emit("clear-action-error")
}

const changePage = async (next: number) => {
  const clamped = Math.max(1, Math.min(totalPages.value || 1, next))
  if (clamped === page.value) return
  page.value = clamped
  await nextTick()
  if (gridScrollRef.value) gridScrollRef.value.scrollTop = 0
  loadGallery()
}

const setFilter = (key: FilterType) => {
  if (filterType.value === key) return
  filterType.value = key
  page.value = 1
  selectedGroupId.value = ""
  selectedFilename.value = ""
  groups.value = []
  loadGallery()
}

const clearFilters = () => {
  filterType.value = "all"
  dateFilter.value = ""
  searchInput.value = ""
  searchKeyword.value = ""
  page.value = 1
  selectedGroupId.value = ""
  selectedFilename.value = ""
  groups.value = []
  loadGallery()
}

const copyPrompt = async () => {
  if (!finalPrompt.value) return
  try {
    await navigator.clipboard.writeText(finalPrompt.value)
    copyOk.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copyOk.value = false
    }, 1600)
  } catch {
    copyOk.value = false
  }
}

const downloadSelected = async () => {
  const item = selectedItem.value
  if (!item) return
  try {
    const res = await fetch(mediaUrl(item.media_url))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    const objectUrl = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = objectUrl
    anchor.download = item.filename
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
    setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)
  } catch (err: any) {
    metaError.value = `下载失败：${err?.message || err}`
  }
}

const emitApplyParams = () => {
  const item = selectedItem.value
  if (!item) return
  emit("apply-params", item, metaRecord.value)
}

const emitLoadToCanvas = () => {
  const item = selectedItem.value
  if (!item) return
  emit("load-to-canvas", item, metaRecord.value)
}

const previewSelected = () => {
  const item = selectedItem.value
  if (!item) return
  emit("preview", item.media_url, item.filename)
}

// Phase 3B：设为风格包封面（作品卡 / 检视栏共用）
const emitSetCover = (item: GalleryItem | null) => {
  if (!item) return
  emit("set-cover", item)
}

// Phase 3E：以该作品图为源打开创意中心
const emitOpenCreative = (item: GalleryItem | null) => {
  if (!item) return
  emit("open-creative", item)
}

// ==================== 侦听 ====================
watch(searchInput, (value) => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    const next = value.trim()
    if (next === searchKeyword.value) return
    searchKeyword.value = next
    page.value = 1
    loadGallery()
  }, 300)
})

watch(dateFilter, () => {
  page.value = 1
  loadGallery()
})

watch(
  () => selectedItem.value?.filename,
  () => {
    loadMeta(selectedItem.value)
  }
)

// 选中项变化（点击 / 键盘切换）后，把对应 chip 滚入可视区
watch(
  () => selectedItem.value?.filename,
  () => {
    scrollSelectedChipIntoView()
  },
  { flush: "post" }
)

// 切换作品组 / 成员列表刷新后重算溢出提示
watch(
  lineageMembers,
  () => {
    scrollSelectedChipIntoView()
  },
  { flush: "post" }
)

// 切换条按需渲染（v-else）：出现/消失时挂载或清理非被动 wheel 监听
watch(
  lineageRef,
  (el) => {
    if (lineageWheelEl) {
      lineageWheelEl.removeEventListener("wheel", onLineageWheel)
      lineageWheelEl = null
    }
    if (el) {
      el.addEventListener("wheel", onLineageWheel, { passive: false })
      lineageWheelEl = el
      refreshLineageOverflow()
    }
  },
  { flush: "post" }
)

watch(
  () => props.refreshKey,
  () => {
    // 隐藏期不请求，只记账；切回 visible 时静默补一次
    if (!props.active) {
      pendingRefresh = true
      return
    }
    loadGallery()
  }
)

watch(
  () => props.active,
  (isActive) => {
    if (!isActive || !pendingRefresh) return
    pendingRefresh = false
    // 静默刷新：不清空 groups，新数据返回后整体替换
    loadGallery()
  }
)

onMounted(() => {
  loadGallery()
  window.addEventListener("resize", onWindowResize)
})

onBeforeUnmount(() => {
  if (listAbort) listAbort.abort()
  if (metaAbort) metaAbort.abort()
  if (searchTimer) clearTimeout(searchTimer)
  if (copyTimer) clearTimeout(copyTimer)
  removeLineageDragListeners()
  window.removeEventListener("resize", onWindowResize)
  if (lineageWheelEl) {
    lineageWheelEl.removeEventListener("wheel", onLineageWheel)
    lineageWheelEl = null
  }
  if (lineageSuppressTimer) clearTimeout(lineageSuppressTimer)
})
</script>

<template>
  <section class="gallery-workspace" aria-label="作品库">
    <!-- 顶栏 56px -->
    <header class="gallery-top">
      <div class="top-title">
        <span class="top-ic" aria-hidden="true">🖼</span>
        <span class="top-name">作品库</span>
        <span class="top-sub">父原图 + 衍生谱系归档</span>
      </div>
      <button type="button" class="top-close" aria-label="返回创作台" @click="emit('close')">✕</button>
    </header>

    <!-- 筛选条 48px 单行不换行 -->
    <div class="gallery-filter">
      <div class="filter-pills" role="group" aria-label="作品类型筛选">
        <button v-for="f in FILTERS" :key="f.key" type="button" class="filter-pill"
          :class="{ active: filterType === f.key }" :aria-pressed="filterType === f.key"
          @click="setFilter(f.key)">
          {{ f.label }}
        </button>
      </div>

      <select v-model="dateFilter" class="filter-date" aria-label="按日期筛选">
        <option value="">全部日期</option>
        <option v-for="day in availableDates" :key="day" :value="day">{{ day }}</option>
      </select>

      <input v-model="searchInput" type="search" class="filter-search" placeholder="搜索穿搭 / 姿态 / 场景 / 文件名"
        aria-label="搜索作品" />

      <span class="filter-stats" :title="statsSummary">{{ statsSummary }}</span>

      <button type="button" class="filter-refresh" :disabled="loading" aria-label="刷新作品库"
        @click="loadGallery">
        🔄 刷新
      </button>
    </div>

    <p v-if="listError" class="gallery-error">{{ listError }}</p>

    <!-- 空态 -->
    <div v-if="isPristine" class="gallery-empty">
      <p class="empty-title">作品库还没有内容</p>
      <p class="empty-sub">在创作台生成或生成衍生图后会自动归档到这里</p>
      <button type="button" class="ghost-btn" @click="emit('close')">🎨 去创作台</button>
    </div>
    <div v-else-if="!loading && groups.length === 0" class="gallery-empty">
      <p class="empty-title">没有符合当前筛选的作品</p>
      <button type="button" class="link-btn" @click="clearFilters">清除筛选</button>
    </div>

    <!-- 内容区：左网格 + 右检视 360 -->
    <div v-else class="gallery-content">
      <div class="gallery-grid-col">
        <div ref="gridScrollRef" class="gallery-grid-scroll">
          <div class="gallery-grid">
            <article v-for="group in groups" :key="group.group_id" class="gallery-card"
              :class="{ selected: group.group_id === (activeGroup ? activeGroup.group_id : '') }">
              <button type="button" class="card-main" :aria-label="`查看 ${group.root.filename}`"
                @click="selectGroupRoot(group)">
                <img :src="mediaUrl(thumb(group.root))" :alt="group.root.clothing || group.root.filename"
                  loading="lazy" decoding="async" />
                <span v-if="group.children.length" class="card-badge">{{ derivativeBadge(group) }}</span>
              </button>
              <button type="button" class="card-cover-btn" title="设为风格包封面"
                :aria-label="`将 ${group.root.filename} 设为风格包封面`" @click.stop="emitSetCover(group.root)">
                🖼️
              </button>
              <button type="button" class="card-creative-btn" title="✨ 用此图打开创意中心"
                :aria-label="`用 ${group.root.filename} 打开创意中心`" @click.stop="emitOpenCreative(group.root)">
                ✨
              </button>

              <div class="card-thumbs">
                <button v-for="child in group.children.slice(0, 4)" :key="child.filename" type="button"
                  class="thumb-btn" :class="{ selected: child.filename === selectedFilename && group.group_id === (activeGroup ? activeGroup.group_id : '') }"
                  :aria-label="`查看衍生图 ${child.filename}`" @click="selectMember(group, child)">
                  <img :src="mediaUrl(thumb(child))" alt="" loading="lazy" decoding="async" />
                </button>
                <button v-if="group.children.length > 4" type="button" class="thumb-more"
                  :aria-label="`还有 ${group.children.length - 4} 张衍生图`"
                  @click="selectGroupRoot(group)">
                  +{{ group.children.length - 4 }}
                </button>
                <span v-if="!group.children.length" class="thumbs-empty">无衍生</span>
              </div>
            </article>
          </div>
        </div>

        <div class="gallery-pager">
          <button type="button" class="pager-btn" :disabled="page <= 1" @click="changePage(page - 1)">
            上一页
          </button>
          <span class="pager-text">第 {{ page }} / {{ totalPages || 1 }} 页 · {{ totalGroups }} 组</span>
          <button type="button" class="pager-btn" :disabled="page >= (totalPages || 1)"
            @click="changePage(page + 1)">
            下一页
          </button>
        </div>
      </div>

      <!-- 右检视面板 -->
      <aside class="gallery-inspector" aria-label="作品检视">
        <div class="insp-head">
          <span class="insp-filename" :title="selectedItem ? selectedItem.filename : ''">
            {{ selectedItem ? selectedItem.filename : '未选择' }}
          </span>
        </div>

        <div class="insp-lineage-wrap" :class="{
          'is-scrollable': lineageScrollable,
          'is-dragging': lineageDragging,
          'fade-left': lineageOverflowLeft,
          'fade-right': lineageOverflowRight,
        }" @click.capture="onLineageClickCapture">
          <div ref="lineageRef" class="insp-lineage" role="group" aria-label="谱系切换"
            @pointerdown="onLineagePointerDown" @scroll="refreshLineageOverflow">
            <button v-for="member in lineageMembers" :key="member.filename" type="button" class="lineage-chip"
              :aria-current="member.filename === (selectedItem ? selectedItem.filename : '') ? 'true' : undefined"
              :class="[
                member.filename === (selectedItem ? selectedItem.filename : '')
                  ? (member.derivative_type === 'contrast_b'
                    ? 'on-ab'
                    : member.derivative_type === 'pixel_bead'
                      ? 'on-bead'
                      : member.derivative_type === 'hd2d_diorama' || member.derivative_type === 'hd2d_turnaround'
                        ? 'on-hd2d'
                        : 'on-root')
                  : ''
              ]" @click="activeGroup && selectMember(activeGroup, member)">
              {{ activeGroup ? memberLabel(member, activeGroup) : '原图' }}
            </button>
          </div>
          <span class="lineage-fade left" aria-hidden="true"></span>
          <span class="lineage-fade right" aria-hidden="true"></span>
        </div>

        <div v-if="selectedItem" class="insp-body">
          <button type="button" class="insp-preview" @click="previewSelected">
            <img :src="mediaUrl(thumb(selectedItem))" alt="选中作品预览" loading="lazy" decoding="async" />
          </button>

          <dl class="insp-props">
            <div class="prop-row">
              <dt>时间</dt>
              <dd>{{ formatTime(selectedItem.created_at) }}</dd>
            </div>
            <div class="prop-row">
              <dt>模型</dt>
              <dd :title="selectedItem.model">{{ selectedItem.model || '—' }}</dd>
            </div>
            <div class="prop-row">
              <dt>分辨率</dt>
              <dd>{{ selectedItem.resolved_size || '—' }}</dd>
            </div>
            <div class="prop-row">
              <dt>画幅</dt>
              <dd>{{ selectedItem.aspect_ratio || '—' }}</dd>
            </div>
            <div class="prop-row">
              <dt>穿搭</dt>
              <dd :title="metaClothing">{{ metaClothing }}</dd>
            </div>
            <div class="prop-row">
              <dt>姿态</dt>
              <dd :title="metaPose">{{ metaPose }}</dd>
            </div>
            <div class="prop-row">
              <dt>场景</dt>
              <dd :title="metaScene">{{ metaScene }}</dd>
            </div>
          </dl>

          <div class="prompt-block">
            <div class="prompt-head">
              <button type="button" class="prompt-toggle" :aria-expanded="promptOpen" @click="promptOpen = !promptOpen">
                <span aria-hidden="true">{{ promptOpen ? '▾' : '▸' }}</span> final_prompt
              </button>
              <button type="button" class="prompt-copy" :disabled="!finalPrompt" @click="copyPrompt">
                {{ copyOk ? '已复制' : '复制' }}
              </button>
            </div>
            <pre v-if="promptOpen && finalPrompt" class="prompt-body">{{ finalPrompt }}</pre>
            <p v-else-if="promptOpen" class="prompt-empty">
              {{ metaLoading ? '读取中…' : '该作品没有锁存 final_prompt' }}
            </p>
          </div>

          <p v-if="metaError" class="insp-soft-error">{{ metaError }}</p>
          <p v-if="actionError" class="insp-soft-error action-error">{{ actionError }}</p>
        </div>
        <div v-else class="insp-body insp-body-empty">选择左侧任意作品查看详情</div>

        <div class="insp-actions">
          <button type="button" class="act-primary"
            :disabled="!selectedItem || metaLoading || !metaRecord || actionBusy"
            :title="actionBusy ? '正在处理上一个请求' : metaLoading ? '正在读取作品参数' : !metaRecord ? '该作品缺少归档侧车，无法复现参数' : ''"
            @click="emitApplyParams">
            ↩️ 复现参数到创作台
          </button>
          <button type="button" class="act-sub" :disabled="!selectedItem || actionBusy"
            :title="actionBusy ? '正在处理上一个请求' : ''" @click="emitLoadToCanvas">
            ✨ 载入画布去衍生
          </button>
          <button type="button" class="act-ghost" :disabled="!selectedItem" @click="downloadSelected">
            ⬇️ 下载原图
          </button>
          <button type="button" class="act-ghost" :disabled="!selectedItem" @click="emitSetCover(selectedItem)">
            🖼️ 设为封面
          </button>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
/* 顶栏 56px */
.gallery-top {
  height: 56px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 14px;
  border-bottom: 1px solid var(--border-subtle);
}

.top-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.top-ic {
  font-size: 16px;
  line-height: 1;
}

.top-name {
  font-size: 0.9rem;
  font-weight: 700;
  color: #ffffff;
}

.top-sub {
  font-size: 0.7rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.top-close {
  margin-left: auto;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-sec);
  font-size: 0.8rem;
  cursor: pointer;
}

.top-close:hover {
  color: #ffffff;
  border-color: var(--accent-bright);
}

/* 筛选条 48px 单行 */
.gallery-filter {
  height: 48px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 14px;
  border-bottom: 1px solid var(--border-subtle);
  overflow: hidden;
  white-space: nowrap;
}

.filter-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.filter-pill {
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-sec);
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background 140ms ease-out, border-color 140ms ease-out;
}

.filter-pill.active {
  background: rgba(99, 102, 241, 0.42);
  border-color: #818cf8;
  color: #ffffff;
}

.filter-date {
  height: 28px;
  flex-shrink: 0;
  padding: 0 8px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input);
  color: var(--text-main);
  font-size: 0.72rem;
  font-weight: 600;
  color-scheme: dark;
  outline: none;
}

.filter-search {
  height: 28px;
  width: 260px;
  flex-shrink: 0;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input);
  color: var(--text-main);
  font-size: 0.72rem;
  font-weight: 600;
  outline: none;
}

.filter-search:focus,
.filter-date:focus {
  border-color: var(--accent-bright);
}

.filter-stats {
  margin-left: auto;
  font-size: 0.7rem;
  font-weight: 600;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.filter-refresh {
  height: 28px;
  flex-shrink: 0;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-sec);
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
}

.filter-refresh:hover:not(:disabled) {
  color: #ffffff;
  border-color: var(--accent-bright);
}

.filter-refresh:disabled {
  opacity: 0.55;
  cursor: default;
}

/* 内容区 */
.gallery-content {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: flex;
  gap: 14px;
  padding: 14px;
  overflow: hidden;
}

.gallery-grid-col {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.gallery-grid-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.gallery-grid-scroll::-webkit-scrollbar,
.insp-body::-webkit-scrollbar,
.insp-lineage::-webkit-scrollbar {
  width: 0 !important;
  height: 0 !important;
  display: none !important;
}

.gallery-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
  align-content: start;
}

@media (max-width: 1280px) {
  .gallery-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

/* 卡片 */
.gallery-card {
  position: relative;
  padding: 10px;
  border-radius: 11px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-card);
  min-width: 0;
}

.gallery-card.selected {
  border-color: #818cf8;
  background: rgba(99, 102, 241, 0.2);
}

.card-main {
  position: relative;
  display: block;
  width: 100%;
  padding: 0;
  border: none;
  border-radius: 8px;
  overflow: hidden;
  background: rgba(15, 23, 42, 0.4);
  cursor: pointer;
}

.card-main img {
  display: block;
  width: 100%;
  aspect-ratio: 4 / 3;
  object-fit: cover;
}

.card-badge {
  position: absolute;
  top: 34px;
  right: 6px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
  color: #e0e7ff;
  background: rgba(15, 23, 42, 0.78);
  border: 1px solid rgba(129, 140, 248, 0.6);
}

/* Phase 3B：作品卡快捷「设为封面」（避开右上角衍生角标） */
.card-cover-btn {
  position: absolute;
  top: 6px;
  left: 6px;
  z-index: 2;
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 7px;
  font-size: 0.72rem;
  line-height: 1;
  cursor: pointer;
  color: #e0e7ff;
  background: rgba(15, 23, 42, 0.78);
  border: 1px solid rgba(129, 140, 248, 0.5);
  opacity: 0;
  transition: opacity 150ms ease-out, border-color 150ms ease-out;
}

.gallery-card:hover .card-cover-btn,
.card-cover-btn:focus-visible {
  opacity: 1;
}

.card-cover-btn:hover {
  border-color: #818cf8;
  background: rgba(99, 102, 241, 0.35);
}

/* Phase 3E：作品卡快捷「✨ 创意中心」（右上角，hover 显示） */
.card-creative-btn {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 3;
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 6px;
  font-size: 0.74rem;
  line-height: 1;
  cursor: pointer;
  color: #e0e7ff;
  background: rgba(15, 21, 34, 0.75);
  border: 1px solid var(--border-highlight);
  opacity: 0;
  transition: opacity 150ms ease-out, border-color 150ms ease-out;
}

.gallery-card:hover .card-creative-btn,
.card-creative-btn:focus-visible {
  opacity: 1;
}

.card-creative-btn:hover {
  border-color: #818cf8;
  background: rgba(99, 102, 241, 0.4);
}

/* 衍生缩略条 52px */
.card-thumbs {
  height: 52px;
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  overflow: hidden;
}

.thumb-btn {
  width: 44px;
  height: 33px;
  flex-shrink: 0;
  padding: 0;
  border-radius: 5px;
  border: 1px solid transparent;
  overflow: hidden;
  background: rgba(15, 23, 42, 0.4);
  cursor: pointer;
}

.thumb-btn img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.thumb-btn.selected {
  border-color: #818cf8;
}

.thumb-more {
  height: 24px;
  padding: 0 8px;
  flex-shrink: 0;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-sec);
  font-size: 0.68rem;
  font-weight: 700;
  cursor: pointer;
}

.thumbs-empty {
  font-size: 0.72rem;
  color: var(--text-muted);
}

/* 分页器 */
.gallery-pager {
  height: 44px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding-top: 10px;
}

.pager-btn {
  height: 28px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-sec);
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
}

.pager-btn:hover:not(:disabled) {
  color: #ffffff;
  border-color: var(--accent-bright);
}

.pager-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.pager-text {
  font-size: 0.71rem;
  font-weight: 600;
  color: var(--text-muted);
}

/* 右检视 360 */
.gallery-inspector {
  width: 360px;
  flex-shrink: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-card);
  overflow: hidden;
}

.insp-head {
  height: 48px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  padding: 0 12px;
  border-bottom: 1px solid var(--border-subtle);
}

.insp-filename {
  font-size: 0.74rem;
  font-weight: 700;
  color: var(--text-main);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.insp-lineage-wrap {
  position: relative;
  height: 32px;
  flex-shrink: 0;
}

.insp-lineage {
  height: 32px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.insp-lineage-wrap.is-scrollable .insp-lineage {
  cursor: grab;
}

.insp-lineage-wrap.is-dragging,
.insp-lineage-wrap.is-dragging .insp-lineage,
.insp-lineage-wrap.is-dragging .lineage-chip {
  cursor: grabbing;
}

.insp-lineage-wrap.is-dragging {
  user-select: none;
  -webkit-user-select: none;
}

/* 左右边缘克制的渐隐提示（不占高、不挡点击） */
.lineage-fade {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 20px;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.lineage-fade.left {
  left: 0;
  background: linear-gradient(to right, var(--bg-card) 25%, transparent);
}

.lineage-fade.right {
  right: 0;
  background: linear-gradient(to left, var(--bg-card) 25%, transparent);
}

.insp-lineage-wrap.fade-left .lineage-fade.left,
.insp-lineage-wrap.fade-right .lineage-fade.right {
  opacity: 1;
}

.lineage-chip {
  height: 22px;
  padding: 0 8px;
  flex-shrink: 0;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-sec);
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.lineage-chip.on-root {
  background: rgba(56, 189, 248, 0.28);
  border-color: #38bdf8;
  color: #e0f2fe;
}

.lineage-chip.on-bead {
  background: rgba(109, 40, 217, 0.5);
  border-color: #8b5cf6;
  color: #ede9fe;
}

.lineage-chip.on-ab {
  background: rgba(99, 102, 241, 0.42);
  border-color: #818cf8;
  color: #e0e7ff;
}

.lineage-chip.on-hd2d {
  background: rgba(56, 189, 248, 0.24);
  border-color: #38bdf8;
  color: #e0f2fe;
}

.insp-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 12px;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.insp-body-empty {
  font-size: 0.72rem;
  color: var(--text-muted);
}

.insp-preview {
  display: block;
  width: 100%;
  padding: 0;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  overflow: hidden;
  background: rgba(15, 23, 42, 0.45);
  cursor: zoom-in;
}

.insp-preview img {
  display: block;
  width: 100%;
  aspect-ratio: 4 / 3;
  object-fit: cover;
}

.insp-props {
  margin: 10px 0 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.prop-row {
  display: flex;
  gap: 8px;
  align-items: baseline;
  min-width: 0;
}

.prop-row dt {
  width: 46px;
  flex-shrink: 0;
  font-size: 0.7rem;
  color: var(--text-muted);
  font-weight: 600;
}

.prop-row dd {
  margin: 0;
  min-width: 0;
  font-size: 0.72rem;
  color: var(--text-sec);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* final_prompt 折叠区 */
.prompt-block {
  margin-top: 12px;
}

.prompt-head {
  height: 32px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 8px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
}

.prompt-toggle {
  flex: 1;
  min-width: 0;
  text-align: left;
  border: none;
  background: transparent;
  color: var(--text-sec);
  font-size: 0.71rem;
  font-weight: 700;
  cursor: pointer;
}

.prompt-copy {
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-sec);
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
}

.prompt-copy:disabled {
  opacity: 0.5;
  cursor: default;
}

.prompt-body {
  margin: 8px 0 0;
  max-height: 240px;
  overflow-y: auto;
  overflow-wrap: anywhere;
  padding: 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.45);
  color: var(--text-sec);
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.7rem;
  line-height: 1.55;
  white-space: pre-wrap;
  scrollbar-width: thin;
}

.prompt-empty {
  margin: 8px 0 0;
  font-size: 0.7rem;
  color: var(--text-muted);
}

.insp-soft-error {
  margin: 10px 0 0;
  font-size: 0.7rem;
  color: #fca5a5;
}

.action-error {
  margin: 4px 0 0;
}

/* 底部操作行：主钮跨整行 + 三枚次钮各占 1 列（A9-A10） */
.insp-actions {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  row-gap: 8px;
  column-gap: 6px;
  padding: 8px 10px;
  border-top: 1px solid var(--border-subtle);
}

.act-primary,
.act-sub,
.act-ghost {
  min-width: 0;
  padding: 0 9px;
  border-radius: 8px;
  font-size: 0.7rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.act-primary {
  grid-column: 1 / -1;
  height: 32px;
  border: 1px solid rgba(129, 140, 248, 0.65);
  background: rgba(99, 102, 241, 0.42);
  color: #ffffff;
}

.act-sub,
.act-ghost {
  height: 30px;
}

.act-sub {
  border: 1px solid rgba(56, 189, 248, 0.5);
  background: rgba(56, 189, 248, 0.16);
  color: #e0f2fe;
}

.act-ghost {
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-sec);
}

.act-primary:disabled,
.act-sub:disabled,
.act-ghost:disabled {
  opacity: 0.5;
  cursor: default;
}

/* 空态 */
.gallery-empty {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 14px;
  overflow: hidden;
}

.empty-title {
  margin: 0;
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--text-main);
}

.empty-sub {
  margin: 0;
  font-size: 0.72rem;
  color: var(--text-muted);
}

.ghost-btn {
  height: 28px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid rgba(129, 140, 248, 0.5);
  background: rgba(99, 102, 241, 0.2);
  color: #e0e7ff;
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
}

.link-btn {
  border: none;
  background: transparent;
  color: var(--accent-bright);
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  text-decoration: underline;
}

.gallery-error {
  margin: 0;
  padding: 6px 14px 0;
  font-size: 0.72rem;
  color: #fca5a5;
}

/* 窄屏压缩：不换行，先收窄搜索框，再隐藏统计摘要 */
@media (max-width: 1600px) {
  .filter-search {
    width: 200px;
  }
}

@media (max-width: 1440px) {
  .filter-stats {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .filter-pill {
    transition: none;
  }
}
</style>

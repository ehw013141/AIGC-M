import { computed, ref } from "vue"

/* ==========================================================================
 * 创意中心（Phase 3E 子单②）
 *
 * 统一承载「AI 解构 / AB 反差双拍 / 2D 拼豆 / 看图说话」四种创意行为：
 * - 图源分段：当前画布成片 vs 历史作品库；
 * - 历史作品库唯一数据入口 /api/gallery（不建影子缓存）；
 * - 选历史图 → 同步 pipeline 的 setHistorySource；生成 / 看图说话回落既有链路。
 *
 * 状态与守卫全部内聚于此，便于在无 @vue/test-utils 的 node 环境下按方法层测试。
 * ========================================================================== */

export type CreativeTab = "deconstruct" | "contrast" | "pixel" | "copy"
export type CreativeSourceSegment = "canvas" | "history"

export interface CreativeGalleryItem {
  date_folder: string
  filename: string
  thumb_url?: string
  media_url?: string
  derivative_type?: string
  created_at?: string
  clothing?: string
  pose?: string
  scene?: string
}

/** 传给 pipeline 的历史图坐标（可携带已缓存 dataUrl） */
export interface CreativeHistoryRef {
  date_folder: string
  filename: string
  dataUrl?: string
}

export interface CreativeGalleryGroup {
  date: string
  items: CreativeGalleryItem[]
}

export interface GalleryGroupLike {
  root?: CreativeGalleryItem
  children?: CreativeGalleryItem[]
}

type ContrastMasterLike = { id: string; label: string; desc?: string; value?: string } | null

export interface CreativeCenterDeps {
  apiBase: string
  /** 当前画布是否有成片（App.vue 中由 generatedImage 派生） */
  hasCanvasImage: () => boolean
  /** DeepSeek 是否已连通（看图说话依赖） */
  deepseekReady?: () => boolean
  /** 同步 pipeline 历史图源；null 表示清除 */
  setHistorySource: (ref: CreativeHistoryRef | null) => void
  getContrastMaster: () => ContrastMasterLike
  getContrastCustom: () => string
  runContrastB: (master: ContrastMasterLike, custom: string) => void
  runPixelBead: (source: "canvas" | "history") => void
  openCopywriting: (ref: CreativeHistoryRef | null) => void
  openDeconstruct: () => void
}

/** /api/gallery 的 groups[] → 扁平条目（父原图 + 子衍生图） */
export function flattenGalleryGroups(groups: GalleryGroupLike[]): CreativeGalleryItem[] {
  const out: CreativeGalleryItem[] = []
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!group) continue
    if (group.root && group.root.filename) out.push(group.root)
    for (const child of Array.isArray(group.children) ? group.children : []) {
      if (child && child.filename) out.push(child)
    }
  }
  return out
}

/** 按 date_folder 分组并按日期倒序（新版在前） */
export function groupGalleryByDate(items: CreativeGalleryItem[]): CreativeGalleryGroup[] {
  const map = new Map<string, CreativeGalleryItem[]>()
  for (const item of Array.isArray(items) ? items : []) {
    const date = String(item?.date_folder || "").trim()
    if (!date) continue
    if (!map.has(date)) map.set(date, [])
    map.get(date)!.push(item)
  }
  return Array.from(map.entries())
    .map(([date, list]) => ({ date, items: list }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
}

export function useCreativeCenter(deps: CreativeCenterDeps) {
  const hasCanvas = () => Boolean(deps.hasCanvasImage())
  const canvasAvailable = computed(() => hasCanvas())

  const activeTab = ref<CreativeTab>("deconstruct")
  // 无当前成图时默认历史作品库，避免死锁在不可用的画布源
  const sourceSegment = ref<CreativeSourceSegment>(hasCanvas() ? "canvas" : "history")
  const selectedHistory = ref<CreativeHistoryRef | null>(null)
  const localError = ref("")

  const galleryItems = ref<CreativeGalleryItem[]>([])
  const galleryLoading = ref(false)
  const galleryError = ref("")
  const galleryGroups = computed(() => groupGalleryByDate(galleryItems.value))

  let galleryAbort: AbortController | null = null
  let gallerySeq = 0

  /** 画布成片消失时，若仍停在画布源则强制回落历史库 */
  const syncDefaultSegment = () => {
    if (!hasCanvas() && sourceSegment.value === "canvas") {
      sourceSegment.value = "history"
    }
  }

  const selectSegment = (segment: CreativeSourceSegment) => {
    localError.value = ""
    if (segment === "canvas") {
      if (!hasCanvas()) {
        // 无成图时「当前画布作品」禁用并回落历史库（任何状态都不死锁）
        sourceSegment.value = "history"
        return
      }
      sourceSegment.value = "canvas"
      selectedHistory.value = null
      deps.setHistorySource(null)
      return
    }
    sourceSegment.value = "history"
  }

  const clearHistory = () => {
    selectedHistory.value = null
    deps.setHistorySource(null)
  }

  const selectHistory = (item: CreativeGalleryItem | CreativeHistoryRef | null) => {
    localError.value = ""
    if (!item) {
      clearHistory()
      return null
    }
    const dateFolder = String(item.date_folder || "").trim()
    const filename = String(item.filename || "").trim()
    if (!dateFolder || !filename) {
      clearHistory()
      return null
    }
    const cached = String((item as CreativeHistoryRef).dataUrl || "").trim()
    const next: CreativeHistoryRef = {
      date_folder: dateFolder,
      filename,
      ...(cached ? { dataUrl: cached } : {}),
    }
    selectedHistory.value = next
    sourceSegment.value = "history"
    deps.setHistorySource(next)
    return next
  }

  const setTab = (tab: CreativeTab) => {
    activeTab.value = tab
    localError.value = ""
  }

  /** 作品库 / 灯箱的 ✨ 快捷入口：预选历史图并直达「看图说话」 */
  const openWithHistory = (item: CreativeGalleryItem | CreativeHistoryRef | null) => {
    const ref = selectHistory(item)
    if (ref) activeTab.value = "copy"
    return ref
  }

  const loadGallery = async () => {
    if (galleryAbort) galleryAbort.abort()
    galleryAbort = new AbortController()
    const controller = galleryAbort
    const seq = ++gallerySeq
    galleryLoading.value = true
    galleryError.value = ""
    try {
      const res = await fetch(
        `${deps.apiBase}/api/gallery?page=1&page_size=60&filter_type=all`,
        { signal: controller.signal }
      )
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (seq !== gallerySeq) return
      galleryItems.value = flattenGalleryGroups(Array.isArray(data?.groups) ? data.groups : [])
    } catch (err: any) {
      if (err?.name === "AbortError") return
      if (seq !== gallerySeq) return
      galleryItems.value = []
      galleryError.value = `历史作品加载失败：${err?.message || err}`
    } finally {
      if (seq === gallerySeq) galleryLoading.value = false
    }
  }

  const ensureHistoryReady = (): boolean => {
    if (selectedHistory.value) return true
    localError.value = "请先从历史作品库选择一张图"
    return false
  }

  const generateContrast = () => {
    localError.value = ""
    if (sourceSegment.value === "history" && !ensureHistoryReady()) return false
    deps.runContrastB(deps.getContrastMaster(), deps.getContrastCustom())
    return true
  }

  const generatePixel = () => {
    localError.value = ""
    const source: "canvas" | "history" = sourceSegment.value === "history" ? "history" : "canvas"
    if (source === "history" && !ensureHistoryReady()) return false
    deps.runPixelBead(source)
    return true
  }

  const canCopy = computed(() =>
    sourceSegment.value === "history" ? Boolean(selectedHistory.value) : hasCanvas()
  )

  const startCopywriting = () => {
    localError.value = ""
    if (deps.deepseekReady && !deps.deepseekReady()) {
      localError.value = "请先配置 DeepSeek 网关后再使用看图说话"
      return false
    }
    if (sourceSegment.value === "history") {
      if (!ensureHistoryReady()) return false
      deps.openCopywriting({ ...selectedHistory.value! })
      return true
    }
    if (!hasCanvas()) {
      localError.value = "画布还没有成图，先去生成一张吧～"
      return false
    }
    deps.openCopywriting(null)
    return true
  }

  const openDeconstruct = () => {
    localError.value = ""
    deps.openDeconstruct()
  }

  return {
    // 状态
    activeTab,
    sourceSegment,
    selectedHistory,
    localError,
    galleryItems,
    galleryLoading,
    galleryError,
    galleryGroups,
    canvasAvailable,
    canCopy,
    // 行为
    syncDefaultSegment,
    selectSegment,
    selectHistory,
    clearHistory,
    setTab,
    openWithHistory,
    loadGallery,
    generateContrast,
    generatePixel,
    startCopywriting,
    openDeconstruct,
  }
}

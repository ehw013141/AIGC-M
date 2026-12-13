/* ==========================================================================
 * Phase 3A 单包会话态（COM-1）
 *
 * 职责边界：
 * - 只承载「当前插件包」的资产与选择态：manifest / sets / wardrobe / scenes / stats、
 *   套装-模块选择、场景选择、deepseek 覆盖、编译草稿与分类/搜索筛选词；
 * - 经 GET /api/packs/{pack_id} 加载；切包时彻底卸载重建（旧缓存清零、对象换新）；
 * - 绝不读写 Core 底座（01–05 与人脸/垫图），Core 由 useCoreState 常驻；
 * - 并发竞态：AbortController + 自增 requestSeq 双保险，过期响应一律丢弃。
 *
 * 类型真源：src/types/packs.ts（镜像 api/packs_api.py::_pack_payload）。
 * ========================================================================== */

import { computed, reactive, ref } from "vue"
import type {
  PackManifest,
  PackPayload,
  PackPosesDoc,
  PackScene,
  PackScenesDoc,
  PackSet,
  PackSetsDoc,
  PackStats,
  PackWardrobeDoc,
  PackWardrobeItem,
  WardrobeSlotName,
} from "../types/packs"
import {
  resolveAtomicSuppression,
  type ModularWardrobeSelection,
  type OuterwearState,
  type SupportMode,
  type TuckState,
  type WardrobeItem,
} from "../prompt/builders/photography/wardrobe"
import type { WardrobeColorOverrides } from "../prompt/builders/photography/colorDye"
import { resolveApiBase } from "./apiBase"

export type WardrobeMode = "set" | "modular"
export type PackTabKey = "set" | "scene" | "wardrobe"

/** 原子套装抑制挂点：本轮只定义结构与类型，互斥逻辑由 ENG-1 接入 */
export interface AtomicSuppressedState {
  active: boolean
  /** 被原子套装接管的槽位 */
  slots: WardrobeSlotName[]
  /** 抑制原因（供 UI 提示） */
  reason: string
}

export const WARDROBE_SLOT_KEYS: WardrobeSlotName[] = [
  "inner_top",
  "outerwear",
  "bottom",
  "hosiery",
  "footwear",
  "accessories",
]

const SUPPORT_MODES: SupportMode[] = ["default", "structured_lift", "unstructured_drape"]
const OUTERWEAR_STATES: OuterwearState[] = ["none", "open", "draped", "closed"]
const TUCK_STATES: TuckState[] = ["auto", "tucked", "untucked"]

export const createEmptyModularWardrobe = (): ModularWardrobeSelection => ({
  support_mode: "default",
  inner_top: null,
  outerwear: null,
  outerwear_state: "open",
  tuck_state: "auto",
  bottom: null,
  hosiery: null,
  footwear: null,
  accessories: [],
  color_overrides: {},
})

const createEmptyAtomicSuppressed = (): AtomicSuppressedState => ({
  active: false,
  slots: [],
  reason: "",
})

const asRecord = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, any>) : {}

const toWardrobeItem = (item: PackWardrobeItem | null | undefined): WardrobeItem | null => {
  if (!item || !item.id) return null
  const next: WardrobeItem = {
    id: item.id,
    label: item.label,
    value: item.value,
  }
  if (item.category) next.category = item.category
  if (item.thumb) next.thumb = item.thumb
  if (item.meta) next.meta = { ...item.meta }
  // 一体件互斥元数据透传：承载槽单品命中 atomic_set + replaces_slots 才能驱动引擎休眠独立单品
  if (typeof item.atomic_set === "boolean") next.atomic_set = item.atomic_set
  if (Array.isArray(item.replaces_slots)) next.replaces_slots = [...item.replaces_slots]
  return next
}

export interface PackSessionOptions {
  /** 后端基地址；不传则按 Vite 环境推导 */
  apiBase?: string
}

export function usePackSession(options: PackSessionOptions = {}) {
  const apiBase = resolveApiBase(options.apiBase)

  // -------------------- 包资产（切换即整体换新） --------------------
  const activePackId = ref("")
  const manifest = ref<PackManifest | null>(null)
  const coverUrl = ref<string | null>(null)
  const setsData = ref<PackSetsDoc | null>(null)
  const wardrobeData = ref<PackWardrobeDoc | null>(null)
  const scenesData = ref<PackScenesDoc | null>(null)
  /** 片场姿态文档（仅 cinema_set 等带 poses.json 的包返回；旧包保持 null） */
  const posesData = ref<PackPosesDoc | null>(null)
  const stats = ref<PackStats | null>(null)

  // -------------------- 包内选择态 --------------------
  const wardrobe_mode = ref<WardrobeMode>("set")
  const selectedSetId = ref("")
  const selectedSceneId = ref("")
  const modular_wardrobe = ref<ModularWardrobeSelection>(createEmptyModularWardrobe())
  const deepseek_prior_override = ref<any>(null)
  const compiledDraft = ref("")

  // 分类筛选（套装 / 场景 / 单品）与统一搜索词
  const categoryFilters = reactive<Record<PackTabKey, string>>({
    set: "ALL",
    scene: "ALL",
    wardrobe: "ALL",
  })
  const searchQuery = ref("")

  /** 原子套装抑制挂点（结构占位，ENG-1 实现互斥逻辑） */
  const _atomicSuppressed = ref<AtomicSuppressedState>(createEmptyAtomicSuppressed())

  // -------------------- 加载态与竞态 --------------------
  const loading = ref(false)
  const error = ref("")
  let requestSeq = 0
  let abortController: AbortController | null = null

  // -------------------- 只读派生 --------------------
  const setGroups = computed(() => setsData.value?.groups || [])
  const setList = computed<PackSet[]>(() => setsData.value?.sets || [])
  const sceneGroups = computed(() => scenesData.value?.groups || [])
  const sceneList = computed<PackScene[]>(() => scenesData.value?.scenes || [])
  const wardrobeSlots = computed<Record<string, PackWardrobeItem[]>>(
    () => wardrobeData.value?.slots || {}
  )

  const selectedSet = computed<PackSet | null>(
    () => setList.value.find(item => item.id === selectedSetId.value) || null
  )
  const selectedScene = computed<PackScene | null>(
    () => sceneList.value.find(item => item.id === selectedSceneId.value) || null
  )

  const findSet = (setId: string): PackSet | null =>
    setList.value.find(item => item.id === String(setId || "")) || null

  const findScene = (sceneId: string): PackScene | null =>
    sceneList.value.find(item => item.id === String(sceneId || "")) || null

  const findWardrobeItem = (slot: WardrobeSlotName, itemId: string): PackWardrobeItem | null =>
    (wardrobeData.value?.slots?.[slot] || []).find(item => item.id === String(itemId || "")) ||
    null

  const pickSlotItem = (slot: WardrobeSlotName, itemId: unknown): WardrobeItem | null => {
    if (itemId === null || itemId === undefined || itemId === "") return null
    return toWardrobeItem(findWardrobeItem(slot, String(itemId)))
  }

  /** recipe 六槽 + 配饰 -> ModularWardrobeSelection（引用本包 wardrobe，不复制无关字段） */
  const buildModularFromRecipe = (recipe: Record<string, any> | undefined): ModularWardrobeSelection => {
    const r = asRecord(recipe)
    const next = createEmptyModularWardrobe()
    next.inner_top = pickSlotItem("inner_top", r.inner_top_id)
    next.outerwear = pickSlotItem("outerwear", r.outerwear_id)
    next.bottom = pickSlotItem("bottom", r.bottom_id)
    next.hosiery = pickSlotItem("hosiery", r.hosiery_id)
    next.footwear = pickSlotItem("footwear", r.footwear_id)

    const accessoryIds = Array.isArray(r.accessory_ids) ? r.accessory_ids : []
    const seen = new Set<string>()
    const accessories: WardrobeItem[] = []
    for (const rawId of accessoryIds) {
      const id = String(rawId || "").trim()
      if (!id || seen.has(id)) continue
      const item = toWardrobeItem(findWardrobeItem("accessories", id))
      if (!item) continue
      seen.add(id)
      accessories.push(item)
    }
    next.accessories = accessories

    if (SUPPORT_MODES.includes(r.support_mode)) next.support_mode = r.support_mode
    if (OUTERWEAR_STATES.includes(r.outerwear_state)) next.outerwear_state = r.outerwear_state
    if (TUCK_STATES.includes(r.tuck_state)) next.tuck_state = r.tuck_state
    if (r.color_overrides && typeof r.color_overrides === "object") {
      next.color_overrides = { ...(r.color_overrides as WardrobeColorOverrides) }
    }
    return next
  }

  const resetFilters = () => {
    categoryFilters.set = "ALL"
    categoryFilters.scene = "ALL"
    categoryFilters.wardrobe = "ALL"
    searchQuery.value = ""
  }

  /** 只清包内状态，不动 activePackId / loading / 请求代次 */
  const resetPackState = () => {
    manifest.value = null
    coverUrl.value = null
    setsData.value = null
    wardrobeData.value = null
    scenesData.value = null
    posesData.value = null
    stats.value = null
    wardrobe_mode.value = "set"
    selectedSetId.value = ""
    selectedSceneId.value = ""
    modular_wardrobe.value = createEmptyModularWardrobe()
    deepseek_prior_override.value = null
    compiledDraft.value = ""
    _atomicSuppressed.value = createEmptyAtomicSuppressed()
    resetFilters()
  }

  const abortInFlight = () => {
    if (abortController) {
      abortController.abort()
      abortController = null
    }
  }

  /** 彻底卸载当前包：中断在途请求、清零缓存、换新选择态对象 */
  const unloadPack = () => {
    requestSeq += 1
    abortInFlight()
    activePackId.value = ""
    resetPackState()
    loading.value = false
    error.value = ""
  }

  const applyPackPayload = (payload: PackPayload) => {
    manifest.value = payload.manifest
    coverUrl.value = payload.cover_url ?? null
    setsData.value = payload.sets
    wardrobeData.value = payload.wardrobe
    scenesData.value = payload.scenes
    // 旧包 payload 无 poses 键 → null，cinema 包装载真实姿态文档
    posesData.value = payload.poses ?? null
    stats.value = payload.stats ?? null

    const defaultSetId = String(payload.manifest?.default_set_id || "")
    const defaultSet =
      (defaultSetId && (payload.sets?.sets || []).find(item => item.id === defaultSetId)) ||
      (payload.sets?.sets || [])[0] ||
      null
    selectedSetId.value = defaultSet?.id || ""

    const mainScene = (payload.scenes?.scenes || []).find(item => item.main) || null
    selectedSceneId.value =
      mainScene?.id || (payload.scenes?.scenes || [])[0]?.id || ""
  }

  /**
   * 加载/切换插件包。
   * 立即卸载旧包并标记新 packId；旧请求被 abort，过期响应由 requestSeq 丢弃。
   * 成功返回 PackPayload，失败返回 null（错误写入 error）。
   */
  const loadPack = async (packId: string): Promise<PackPayload | null> => {
    const pid = String(packId || "").trim()
    if (!pid) {
      unloadPack()
      error.value = "pack_id 不能为空"
      return null
    }

    abortInFlight()
    const seq = ++requestSeq
    resetPackState()
    activePackId.value = pid
    loading.value = true
    error.value = ""

    const controller = new AbortController()
    abortController = controller

    try {
      const res = await fetch(`${apiBase}/api/packs/${encodeURIComponent(pid)}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      })
      const raw = await res.text()
      let data: any = null
      try {
        data = raw ? JSON.parse(raw) : null
      } catch {
        data = null
      }
      // 双保险之一：慢响应晚到，代次已过期 -> 丢弃
      if (seq !== requestSeq) return null
      if (!res.ok) {
        const detail = data?.detail?.message || data?.detail || data?.message
        error.value =
          typeof detail === "string" ? detail : `插件包加载失败（HTTP ${res.status}）`
        activePackId.value = ""
        return null
      }
      if (!data || typeof data !== "object" || !data.manifest || !data.sets || !data.wardrobe) {
        error.value = "插件包返回结构异常：缺少 manifest / sets / wardrobe"
        activePackId.value = ""
        return null
      }

      applyPackPayload(data as PackPayload)
      return data as PackPayload
    } catch (e: any) {
      if (e?.name === "AbortError") return null
      if (seq !== requestSeq) return null
      error.value = e?.message ? String(e.message) : String(e)
      activePackId.value = ""
      return null
    } finally {
      if (seq === requestSeq) loading.value = false
      if (abortController === controller) abortController = null
    }
  }

  /** ARC-1 跨包回放入口：与切包共用同一竞态/卸载语义 */
  const loadPackForReplay = (packId: string): Promise<PackPayload | null> => loadPack(packId)

  /**
   * 按套装 recipe 水合模块化衣柜，并联动推荐场景（之后仍可手动改选场景）。
   * 同时写入套组态 set_value 与套组级 atomic 标记，并刷新 _atomicSuppressed 互斥态。
   * 返回是否命中本包套装。
   */
  const hydrateSet = (set: PackSet | string): boolean => {
    const target = typeof set === "string" ? findSet(set) : set
    if (!target || !wardrobeData.value) return false
    selectedSetId.value = target.id
    const next = buildModularFromRecipe(target.recipe)
    // 套组态整段描述 + 套组级 atomic 元数据（真实 sets.json 的套组级 atomic_set 必须到达引擎）
    next.set_value =
      typeof target.value === "string" && target.value.trim() ? target.value : null
    if (typeof target.atomic_set === "boolean") next.atomic_set = target.atomic_set
    if (Array.isArray(target.replaces_slots)) next.replaces_slots = [...target.replaces_slots]
    modular_wardrobe.value = next

    const suppression = resolveAtomicSuppression(next)
    _atomicSuppressed.value = {
      active: suppression.active,
      slots: suppression.lockedSlots,
      reason: suppression.reason,
    }

    if (target.recommended_scene_id && findScene(target.recommended_scene_id)) {
      selectedSceneId.value = target.recommended_scene_id
    }
    return true
  }

  return {
    // 包资产
    activePackId,
    manifest,
    coverUrl,
    setsData,
    wardrobeData,
    scenesData,
    posesData,
    stats,
    // 选择态
    wardrobe_mode,
    selectedSetId,
    selectedSceneId,
    modular_wardrobe,
    deepseek_prior_override,
    compiledDraft,
    categoryFilters,
    searchQuery,
    _atomicSuppressed,
    // 加载态
    loading,
    error,
    // 派生
    setGroups,
    setList,
    sceneGroups,
    sceneList,
    wardrobeSlots,
    selectedSet,
    selectedScene,
    // 方法
    loadPack,
    loadPackForReplay,
    unloadPack,
    hydrateSet,
    buildModularFromRecipe,
  }
}

export type PackSessionState = ReturnType<typeof usePackSession>

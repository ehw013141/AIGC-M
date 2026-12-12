/* ==========================================================================
 * Phase 3A / UI-1b：大厅 ↔ 工作台接线（纯函数 + 会话胶水）
 *
 * 职责边界：
 * - 只做「视图切换 / 进入插件包 / 返回大厅 / 原子锁映射 / Escape 归位」的决策逻辑，
 *   不持有任何 Vue 响应式状态，便于 App 与 node 测试共用；
 * - Pack 态一律经 usePackSession（loadPack / hydrateSet / unloadPack）流转；
 * - 绝不触碰 Core 底座（useCoreState）：返回大厅只卸载 Pack。
 *
 * 已拍板口径：
 *  - 影楼套组态映射为 formState.wardrobe_mode = "preset" + formState.clothing = set.value，
 *    同时把水合后的六槽 + set_value 镜像进 formState.modular_wardrobe，
 *    以便 photography/index.ts 的 isSetValueMirror 守卫跳过软化替换（vacuum-fitted 原词保真）。
 * ========================================================================== */

import type { PackSet } from "../types/packs"
import type { PackSessionState } from "../composables/usePackSession"
import {
  resolveAtomicSuppression,
  WARDROBE_SLOT_ORDER,
  type ModularWardrobeSelection,
  type WardrobeItem,
  type WardrobeSlotKey,
} from "../prompt/builders/photography/wardrobe"

/** 应用级视图键：大厅 / 创作台 / 资产中心 / 作品库 */
export type AppView = "lobby" | "studio" | "asset" | "gallery"

/** 单项原子锁判定（供右栏 .sub-locked 渲染） */
export interface AtomicLockEntry {
  locked: boolean
  reason: string
}

export type AtomicLockMap = Record<WardrobeSlotKey, AtomicLockEntry>

export interface EnterPackOutcome {
  /** 进入后落位/水合的套组；失败时为 null */
  set: PackSet | null
  /** 失败原因（成功为空串） */
  error: string
}

const asString = (value: unknown): string => String(value ?? "").trim()

/** 入口套组：default_set_id 命中优先，否则首套；空列表返回 "" */
export function resolveEntrySetId(
  sets: PackSet[] | null | undefined,
  defaultSetId?: string | null
): string {
  const list = Array.isArray(sets) ? sets : []
  const wanted = asString(defaultSetId)
  if (wanted && list.some(item => item.id === wanted)) return wanted
  return asString(list[0]?.id)
}

const copyItem = (item: WardrobeItem | null | undefined): WardrobeItem | null => {
  if (!item) return null
  const next: WardrobeItem = { ...item }
  if (item.meta) next.meta = { ...item.meta }
  if (Array.isArray(item.replaces_slots)) next.replaces_slots = [...item.replaces_slots]
  return next
}

/**
 * 复制包会话的六槽选择态到工作台表单：只做浅层对象换新 + 配件/染色深拷贝，
 * 避免后续在大厅重新切包（resetPackState）时把旧对象带进表单或反向污染包会话。
 */
export function copyPackWardrobe(
  source: ModularWardrobeSelection | null | undefined
): ModularWardrobeSelection {
  const sel = source || null
  const next: ModularWardrobeSelection = {
    support_mode: sel?.support_mode || "default",
    inner_top: copyItem(sel?.inner_top),
    outerwear: copyItem(sel?.outerwear),
    outerwear_state: sel?.outerwear_state || "open",
    tuck_state: sel?.tuck_state || "auto",
    bottom: copyItem(sel?.bottom),
    hosiery: copyItem(sel?.hosiery),
    footwear: copyItem(sel?.footwear),
    accessories: (sel?.accessories || []).map(item => copyItem(item)).filter(
      (item): item is WardrobeItem => Boolean(item)
    ),
    color_overrides: { ...(sel?.color_overrides || {}) },
  }
  // 套组态整段描述与套组级 atomic 元数据必须透传，否则 preset 镜像守卫与一体件互斥同时失效
  const setValue = asString(sel?.set_value)
  if (setValue) next.set_value = setValue
  if (typeof sel?.atomic_set === "boolean") next.atomic_set = sel.atomic_set
  if (Array.isArray(sel?.replaces_slots)) next.replaces_slots = [...sel.replaces_slots]
  return next
}

/**
 * 把水合后的影楼套组写回工作台表单（影楼套组态 = preset + clothing = set.value）。
 * 返回写入的 modular_wardrobe 副本；set 为空时不改表单并返回 null。
 */
export function applyPackSelectionToForm(
  form: Record<string, any>,
  set: PackSet | null | undefined,
  hydrated: ModularWardrobeSelection | null | undefined
): ModularWardrobeSelection | null {
  if (!set) return null
  const mirrored = copyPackWardrobe(hydrated)
  const setValue = asString(set.value)
  if (!mirrored.set_value && setValue) mirrored.set_value = setValue
  if (typeof set.atomic_set === "boolean") mirrored.atomic_set = set.atomic_set
  if (Array.isArray(set.replaces_slots)) mirrored.replaces_slots = [...set.replaces_slots]

  form.wardrobe_mode = "preset"
  // preset 路由下 clothing 必须镜像 set.value，才能命中 index.ts 的 isSetValueMirror 守卫
  form.clothing = set.value
  form.modular_wardrobe = mirrored
  return mirrored
}

/**
 * 进入插件包：加载 → 落位入口套组（default_set_id 或首套）→ 水合六槽/场景。
 * 失败返回 { set: null, error }，由调用方留在大厅提示，绝不半进入工作台。
 */
export async function enterPackSession(
  session: PackSessionState,
  packId: string
): Promise<EnterPackOutcome> {
  const payload = await session.loadPack(packId)
  if (!payload) return { set: null, error: session.error.value || "插件包加载失败" }

  const entrySetId = resolveEntrySetId(session.setList.value, payload.manifest?.default_set_id)
  if (!entrySetId) return { set: null, error: "该插件包暂无可用影楼套组" }
  if (!session.hydrateSet(entrySetId)) {
    return { set: null, error: "影楼套组水合失败，请检查包资产是否完整" }
  }
  return { set: session.selectedSet.value, error: "" }
}

/** 返回大厅：只卸载 Pack（中断在途请求、清空包缓存），Core 底座与表单不动 */
export function leavePackSession(session: PackSessionState): void {
  session.unloadPack()
}

/**
 * 派生原子锁映射：实时按 resolveAtomicSuppression 计算（比只读 _atomicSuppressed 覆盖
 * 「工作台内改选承载槽」的场景）；承载槽 inner_top 永不入锁。
 */
export function buildAtomicLockMap(
  modular: ModularWardrobeSelection | null | undefined
): AtomicLockMap {
  const suppression = resolveAtomicSuppression(modular)
  const locked = new Set<WardrobeSlotKey>(
    suppression.active ? suppression.lockedSlots : []
  )
  const map = {} as AtomicLockMap
  for (const slot of WARDROBE_SLOT_ORDER) {
    const isLocked = locked.has(slot)
    map[slot] = { locked: isLocked, reason: isLocked ? suppression.reason : "" }
  }
  return map
}

/**
 * Escape 归位：资产中心 / 作品库回创作台；创作台由灵动岛自处理；大厅不响应（返回 null）。
 */
export function resolveEscapeView(view: AppView): AppView | null {
  if (view === "asset" || view === "gallery") return "studio"
  return null
}

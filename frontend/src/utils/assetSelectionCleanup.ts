/* ==========================================================================
 * Phase 3C：删除后的选中态清理（纯函数）
 *
 * 修复既有缺陷：旧 handleAssetDeleted 先 await 重载包，再用「重载后」的
 * packSession 选中态去比对被删 id —— 重载已重置 selectedSetId / selectedSceneId，
 * 比对必然失配，等于永远清不掉悬空选择。
 *
 * 新语义：
 *  1) 删除前用 captureSelectionSnapshot 抓「当前真正生效的」选中值快照
 *     （scene 取表单实际值，六槽取包会话 modular，clothing 取表单值）；
 *  2) 重载后用 planDeletionCleanup 按「快照值是否仍在存活集合中」判定清理，
 *     不再依赖重载后的 selectedXxxId。
 * ========================================================================== */

export const SELECTION_SLOTS = [
  "inner_top",
  "outerwear",
  "bottom",
  "hosiery",
  "footwear",
  "accessories",
] as const

export type SelectionSlot = (typeof SELECTION_SLOTS)[number]

export interface SelectionSnapshot {
  sceneValue: string
  clothingValue: string
  /** 六槽当前选中单品 id（accessories 可能多个） */
  slotIds: Record<string, string[]>
}

export interface SurvivingSelection {
  sceneValues: string[]
  clothingValues: string[]
  slotIds: Record<string, string[]>
}

export interface DeletionCleanupPlan {
  clearScene: boolean
  clearClothing: boolean
  clearedSlots: string[]
}

const slotIdList = (value: unknown): string[] => {
  const list = Array.isArray(value) ? value : value ? [value] : []
  return list.map((item: any) => String(item?.id || "")).filter(Boolean)
}

/** 删除前抓取选中快照（只读，不克隆实体） */
export function captureSelectionSnapshot(input: {
  sceneValue: string
  clothingValue: string
  modular: any
}): SelectionSnapshot {
  const modular = input.modular || {}
  const slotIds: Record<string, string[]> = {}
  for (const slot of SELECTION_SLOTS) slotIds[slot] = slotIdList(modular[slot])
  return {
    sceneValue: String(input.sceneValue || ""),
    clothingValue: String(input.clothingValue || ""),
    slotIds,
  }
}

/**
 * 重载后按存活集合判定：快照值仍在 → 保留；已消失 → 清理。
 * 与「删的是哪一个 id」解耦，因此对场景 / 套装 / 单品三类删除统一生效。
 */
export function planDeletionCleanup(
  snapshot: SelectionSnapshot,
  surviving: SurvivingSelection
): DeletionCleanupPlan {
  const sceneValues = new Set(surviving.sceneValues || [])
  const clothingValues = new Set(surviving.clothingValues || [])

  const clearScene = !!snapshot.sceneValue && !sceneValues.has(snapshot.sceneValue)
  const clearClothing = !!snapshot.clothingValue && !clothingValues.has(snapshot.clothingValue)

  const clearedSlots: string[] = []
  for (const slot of SELECTION_SLOTS) {
    const ids = snapshot.slotIds[slot] || []
    if (ids.length === 0) continue
    const remain = new Set(surviving.slotIds?.[slot] || [])
    if (ids.some(id => !remain.has(id))) clearedSlots.push(slot)
  }

  return { clearScene, clearClothing, clearedSlots }
}

/**
 * 应用清理计划到纸娃娃选区实参（就地修改）：
 * - 被清槽设空（accessories → []，其余 → null），消除悬空引用；
 * - 同步删除该槽 color_overrides，避免被删单品的旧染色继续污染提示词。
 */
export function applyDeletionCleanupToModular(modular: any, plan: DeletionCleanupPlan): void {
  if (!modular || typeof modular !== "object") return
  for (const slot of plan.clearedSlots) {
    modular[slot] = slot === "accessories" ? [] : null
    if (modular.color_overrides && modular.color_overrides[slot]) {
      delete modular.color_overrides[slot]
    }
  }
}

/* ==========================================================================
 * Phase 3B 返工 P1-1：级联删除状态机（纯逻辑，UI 与网络全部注入）
 *
 * 两阶段语义：
 *   1) force=false 首发 → 命中引用则后端返回 409 {code:"ASSET_IN_USE", ...}
 *      → 归一为 { status:"conflict", detail }，由弹窗列出引用；
 *   2) 用户确认后 force=true 重发 → { status:"deleted", summary }，
 *      set 型额外携带 switched_default_set_id 供上层刷新 manifest/default_set_id。
 * Vault 侧无 409（后端直删），只产出 removed_thumb_file 摘要。
 * ========================================================================== */
import { createPacksApi, extractAssetInUse } from "../api/packsApi"
import { createVaultApi } from "../api/vaultApi"
import type { AssetInUseDetail, DeleteAssetResult, DeleteSetResult } from "../types/packs"

export type CascadeAssetType = "item" | "scene" | "set"

export interface CascadeDeleteTarget {
  assetType: CascadeAssetType
  assetId: string
  /** item 型必填：所属槽位 */
  slot?: string
}

export interface CascadeSummary {
  cleanedSets: any[]
  cleanedOutfits: any[]
  removedThumbFile: string | null
  switchedDefaultSetId: string | null
}

export type CascadeOutcome =
  | { status: "conflict"; detail: AssetInUseDetail }
  | { status: "deleted"; summary: CascadeSummary }
  | { status: "error"; message: string }

/** pack 侧删除接口（可注入，便于单测） */
export interface CascadeDeleteApi {
  deleteItem(packId: string, slot: string, itemId: string, force?: boolean): Promise<DeleteAssetResult>
  deleteScene(packId: string, sceneId: string, force?: boolean): Promise<DeleteAssetResult>
  deleteSet(packId: string, setId: string, force?: boolean): Promise<DeleteSetResult>
}

export const emptySummary = (): CascadeSummary => ({
  cleanedSets: [],
  cleanedOutfits: [],
  removedThumbFile: null,
  switchedDefaultSetId: null,
})

const fromAssetResult = (res: DeleteAssetResult): CascadeSummary => ({
  cleanedSets: res?.cleaned_sets || [],
  cleanedOutfits: res?.cleaned_outfits || [],
  removedThumbFile: res?.removed_thumb_file ?? null,
  switchedDefaultSetId: null,
})

/**
 * 执行一次删除尝试。force=false 时 409 会被归一为 conflict（不抛错）；
 * 其它异常一律 error，绝不让调用方拿到“假成功”。
 */
export async function runCascadeDelete(
  packId: string,
  target: CascadeDeleteTarget,
  api: CascadeDeleteApi,
  force = false
): Promise<CascadeOutcome> {
  try {
    if (target.assetType === "item") {
      const res = await api.deleteItem(packId, target.slot || "", target.assetId, force)
      return { status: "deleted", summary: fromAssetResult(res) }
    }
    if (target.assetType === "scene") {
      const res = await api.deleteScene(packId, target.assetId, force)
      return { status: "deleted", summary: fromAssetResult(res) }
    }
    const res = await api.deleteSet(packId, target.assetId, force)
    return {
      status: "deleted",
      summary: { ...emptySummary(), switchedDefaultSetId: res?.switched_default_set_id ?? null },
    }
  } catch (e: any) {
    const inUse = extractAssetInUse(e)
    if (inUse) return { status: "conflict", detail: inUse }
    return { status: "error", message: e?.message || String(e) }
  }
}

export const cascadeApiFromBase = (apiBase: string): CascadeDeleteApi => createPacksApi(apiBase)

/** Vault 侧统一删除：无 409 分支，只有成功/失败 */
export async function runVaultDelete(
  apiBase: string,
  assetType: "item" | "scene",
  assetId: string
): Promise<CascadeOutcome> {
  try {
    const api = createVaultApi(apiBase)
    const res = assetType === "item" ? await api.deleteItem(assetId) : await api.deleteScene(assetId)
    return { status: "deleted", summary: { ...emptySummary(), removedThumbFile: res?.removed_thumb_file ?? null } }
  } catch (e: any) {
    return { status: "error", message: e?.message || String(e) }
  }
}

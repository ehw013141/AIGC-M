import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/http"
import {
  runCascadeDelete,
  runVaultDelete,
  emptySummary,
  type CascadeDeleteApi,
} from "../src/utils/cascadeDelete"
import type { DeleteAssetResult, DeleteSetResult } from "../src/types/packs"

/* ==========================================================================
 * Phase 3B 返工 P1-1：级联删除状态机（纯逻辑，零网络 / 零 SFC 挂载）
 *
 * 覆盖：set 409 → conflict → force → switchedDefaultSetId
 *       item 409（referenced_by_sets/outfits）→ conflict → force → cleaned_* 摘要
 *       scene 摘要 removed_thumb_file
 *       非 409 异常 → error（绝不假成功）
 *       Vault 直删 removedThumbFile 透传 / 失败兜底 error
 * ========================================================================== */

const PACK = "pack-night-atelier"

const makeApi = (over: Partial<CascadeDeleteApi> = {}): CascadeDeleteApi => ({
  deleteItem: vi.fn(async () => {
    throw new Error("deleteItem 未按预期被调用")
  }),
  deleteScene: vi.fn(async () => {
    throw new Error("deleteScene 未按预期被调用")
  }),
  deleteSet: vi.fn(async () => {
    throw new Error("deleteSet 未按预期被调用")
  }),
  ...over,
})

describe("runCascadeDelete（pack 两阶段）", () => {
  it("set：首次 409 ASSET_IN_USE/is_default_set → conflict；force=true → switchedDefaultSetId", async () => {
    const api = makeApi({
      deleteSet: vi.fn(async (_p: string, _s: string, force = false) => {
        if (!force) {
          throw new ApiError(409, {
            code: "ASSET_IN_USE",
            message: "套组正被输出图引用",
            is_default_set: true,
          })
        }
        return {
          status: "success",
          deleted_id: "set-1",
          switched_default_set_id: "set-2",
        } as DeleteSetResult
      }),
    })

    const first = await runCascadeDelete(
      PACK,
      { assetType: "set", assetId: "set-1" },
      api,
      false
    )
    expect(first.status).toBe("conflict")
    expect(first.status === "conflict" && first.detail.code).toBe("ASSET_IN_USE")
    expect(first.status === "conflict" && first.detail.is_default_set).toBe(true)
    expect(first.status === "conflict" && first.detail.message).toBe("套组正被输出图引用")

    const second = await runCascadeDelete(
      PACK,
      { assetType: "set", assetId: "set-1" },
      api,
      true
    )
    expect(second.status).toBe("deleted")
    expect(second.status === "deleted" && second.summary.switchedDefaultSetId).toBe("set-2")
    expect(second.status === "deleted" && second.summary.cleanedSets).toEqual([])

    // 两次调用 force 参数与 packId/assetId 均需正确透传
    const calls = (api.deleteSet as any).mock.calls
    expect(calls[0]).toEqual([PACK, "set-1", false])
    expect(calls[1]).toEqual([PACK, "set-1", true])
  })

  it("set：409 但非 ASSET_IN_USE（如文件占用）→ error 而非 conflict", async () => {
    const api = makeApi({
      deleteSet: vi.fn(async () => {
        throw new ApiError(409, { code: "THUMB_LOCKED", message: "文件被占用" })
      }),
    })
    const out = await runCascadeDelete(PACK, { assetType: "set", assetId: "set-1" }, api, false)
    expect(out.status).toBe("error")
    expect(out.status === "error" && out.message).toContain("文件被占用")
  })

  it("item：409 带 referenced_by_sets/outfits → conflict；force 后 cleaned_* / removedThumbFile 摘要", async () => {
    const sets = [{ id: "set-1", label: "黑金夜宴" }, { id: "set-2", label: "银白晨雾" }]
    const outfits = [{ id: "outfit-a", label: "我的穿搭 A" }]
    const api = makeApi({
      deleteItem: vi.fn(async (_p: string, _slot: string, _id: string, force = false) => {
        if (!force) {
          throw new ApiError(409, {
            code: "ASSET_IN_USE",
            message: "单品被套组引用",
            referenced_by_sets: sets,
            referenced_by_outfits: outfits,
          })
        }
        return {
          status: "success",
          deleted_id: "item-9",
          slot: "inner_top",
          cleaned_sets: sets,
          cleaned_outfits: outfits,
          removed_thumb_file: "thumbs/item-9.webp",
        } as DeleteAssetResult
      }),
    })

    const first = await runCascadeDelete(
      PACK,
      { assetType: "item", assetId: "item-9", slot: "inner_top" },
      api,
      false
    )
    expect(first.status).toBe("conflict")
    expect(first.status === "conflict" && first.detail.referenced_by_sets).toHaveLength(2)
    expect(first.status === "conflict" && first.detail.referenced_by_outfits).toHaveLength(1)
    expect(first.status === "conflict" && first.detail.is_default_set).toBeUndefined()

    const second = await runCascadeDelete(
      PACK,
      { assetType: "item", assetId: "item-9", slot: "inner_top" },
      api,
      true
    )
    expect(second.status).toBe("deleted")
    if (second.status === "deleted") {
      expect(second.summary.cleanedSets).toHaveLength(2)
      expect(second.summary.cleanedOutfits).toHaveLength(1)
      expect(second.summary.removedThumbFile).toBe("thumbs/item-9.webp")
      expect(second.summary.switchedDefaultSetId).toBeNull()
    }

    // item 必须带 slot 透传，缺失 slot 时以空串兜底（不静默跳过）
    const calls = (api.deleteItem as any).mock.calls
    expect(calls[0]).toEqual([PACK, "inner_top", "item-9", false])
    expect(calls[1]).toEqual([PACK, "inner_top", "item-9", true])
  })

  it("scene：force 后 cleaned_sets/cleaned_outfits 为空、removedThumbFile 透传", async () => {
    const api = makeApi({
      deleteScene: vi.fn(async () => ({
        status: "success",
        deleted_id: "scene-3",
        cleaned_sets: [],
        cleaned_outfits: [],
        removed_thumb_file: "thumbs/scene-3.webp",
      })) as any,
    })
    const out = await runCascadeDelete(
      PACK,
      { assetType: "scene", assetId: "scene-3" },
      api,
      false
    )
    expect(out.status).toBe("deleted")
    if (out.status === "deleted") {
      expect(out.summary.cleanedSets).toEqual([])
      expect(out.summary.cleanedOutfits).toEqual([])
      expect(out.summary.removedThumbFile).toBe("thumbs/scene-3.webp")
    }
  })

  it("非 409 异常（网络/500）→ error，且不产生 deleted 结果", async () => {
    const api = makeApi({
      deleteItem: vi.fn(async () => {
        throw new Error("network down")
      }),
    })
    const out = await runCascadeDelete(
      PACK,
      { assetType: "item", assetId: "item-9", slot: "inner_top" },
      api,
      true
    )
    expect(out.status).toBe("error")
    expect(out.status === "error" && out.message).toContain("network down")
  })
})

describe("runVaultDelete（无两阶段）", () => {
  const jsonResponse = (data: any, status = 200) =>
    ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data) }) as any

  let queue: any[] = []
  let calls: { url: string; init: any }[] = []

  beforeEach(() => {
    queue = []
    calls = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: any, init?: any) => {
        calls.push({ url: String(url), init: init || {} })
        if (queue.length === 0) throw new Error(`unmocked fetch: ${url}`)
        return queue.shift()
      })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("item 直删成功 → removedThumbFile 透传，走 DELETE /api/vault/items/{id}", async () => {
    queue.push(jsonResponse({ status: "success", deleted_id: "v1", removed_thumb_file: "thumbs/v1.webp" }))
    const out = await runVaultDelete("http://127.0.0.1:8000", "item", "v1")
    expect(out.status).toBe("deleted")
    expect(out.status === "deleted" && out.summary.removedThumbFile).toBe("thumbs/v1.webp")
    expect(calls[0].url).toContain("/api/vault/items/v1")
    expect(calls[0].init.method).toBe("DELETE")
  })

  it("scene 直删成功但无缩略图 → removedThumbFile 为 null", async () => {
    queue.push(jsonResponse({ status: "success", deleted_id: "s1", removed_thumb_file: null }))
    const out = await runVaultDelete("http://127.0.0.1:8000", "scene", "s1")
    expect(out.status).toBe("deleted")
    expect(out.status === "deleted" && out.summary.removedThumbFile).toBeNull()
    expect(calls[0].url).toContain("/api/vault/scenes/s1")
  })

  it("资产不存在（404）→ error，不假报成功", async () => {
    queue.push(jsonResponse({ detail: { message: "资产不存在" } }, 404))
    const out = await runVaultDelete("http://127.0.0.1:8000", "item", "gone")
    expect(out.status).toBe("error")
    expect(out.status === "error" && out.message).toContain("资产不存在")
  })
})

describe("emptySummary", () => {
  it("每次返回全新对象，避免多处共享引用", () => {
    const a = emptySummary()
    const b = emptySummary()
    expect(a).not.toBe(b)
    expect(a).toEqual({
      cleanedSets: [],
      cleanedOutfits: [],
      removedThumbFile: null,
      switchedDefaultSetId: null,
    })
  })
})

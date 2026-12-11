import { afterEach, describe, expect, it, vi } from "vitest"
import { createPacksApi } from "../src/api/packsApi"
import { runCascadeDelete } from "../src/utils/cascadeDelete"
import { ApiError } from "../src/api/http"

/* ==========================================================================
 * Phase 3C：scene 域两阶段级联删除
 *  - force=false 命中引用 → 409 ASSET_IN_USE → conflict（可展示引用清单）
 *  - force=true  → 成功 → deleted + cleaned_sets 摘要
 * 全程 mock fetch，绝不触达真实后端。
 * ========================================================================== */

type Call = { url: string; init: any }

const jsonResponse = (data: any, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(data),
  }) as any

let calls: Call[] = []

const mockFetchSequence = (responses: any[]) => {
  let idx = 0
  const fn = vi.fn(async (url: string, init: any) => {
    calls.push({ url: String(url), init })
    const res = responses[Math.min(idx, responses.length - 1)]
    idx += 1
    return res
  })
  vi.stubGlobal("fetch", fn)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
  calls = []
})

describe("scene 域 409 两阶段删除", () => {
  it("首发 409 归一为 conflict，强制重发返回 deleted 摘要", async () => {
    mockFetchSequence([
      jsonResponse(
        {
          detail: {
            code: "ASSET_IN_USE",
            message: "场景仍被套组引用",
            referenced_by_sets: [{ id: "set-1", label: "套装一" }],
            referenced_by_outfits: [],
          },
        },
        409
      ),
      jsonResponse({
        status: "success",
        deleted_id: "scene-1",
        cleaned_sets: [{ id: "set-1", label: "套装一" }],
        cleaned_outfits: [],
        removed_thumb_file: null,
      }),
    ])

    const api = createPacksApi("http://127.0.0.1:8000")
    const target = { assetType: "scene" as const, assetId: "scene-1" }

    const first = await runCascadeDelete("urban_chic", target, api, false)
    expect(first.status).toBe("conflict")
    if (first.status === "conflict") {
      expect(first.detail.code).toBe("ASSET_IN_USE")
      expect(first.detail.referenced_by_sets).toHaveLength(1)
    }
    expect(calls[0].url).toContain("force=false")

    const second = await runCascadeDelete("urban_chic", target, api, true)
    expect(second.status).toBe("deleted")
    if (second.status === "deleted") {
      expect(second.summary.cleanedSets).toHaveLength(1)
      expect(second.summary.cleanedOutfits).toEqual([])
    }
    expect(calls[1].url).toContain("force=true")
  })

  it("非 409 网络错误归一为 error，不伪造成功", async () => {
    mockFetchSequence([
      {
        ok: false,
        status: 500,
        text: async () => JSON.stringify({ detail: "服务端异常" }),
      },
    ])
    const api = createPacksApi("http://127.0.0.1:8000")
    const outcome = await runCascadeDelete(
      "urban_chic",
      { assetType: "scene" as const, assetId: "scene-x" },
      api,
      false
    )
    expect(outcome.status).toBe("error")
    if (outcome.status === "error") expect(outcome.message).toContain("服务端异常")
  })

  it("ApiError 409 识别为 ASSET_IN_USE", () => {
    const err = new ApiError(409, {
      code: "ASSET_IN_USE",
      message: "引用中",
      referenced_by_sets: [],
      referenced_by_outfits: [],
    })
    expect(err.isAssetInUse).toBe(true)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { requestJson, setAdminUnlockHandler, ApiError } from "../src/api/http"
import { clearLocalKeys } from "../src/composables/useGatewayConfig"

/* ==========================================================================
 * Phase 3D Batch 3：403 ADMIN_AUTH_REQUIRED → 解锁 → 自动重试
 * ========================================================================== */

const jsonResponse = (status: number, payload: any) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(payload),
})

beforeEach(() => {
  clearLocalKeys()
})

afterEach(() => {
  setAdminUnlockHandler(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("requestJson 管理员口令拦截", () => {
  it("命中 403 ADMIN_AUTH_REQUIRED → 解锁取口令 → 自动重试成功", async () => {
    const calls: Array<{ url: string; headers: any }> = []
    const fetchMock = vi.fn(async (url: string, init: any) => {
      calls.push({ url: String(url), headers: init?.headers || {} })
      if (calls.length === 1) {
        return jsonResponse(403, {
          detail: { code: "ADMIN_AUTH_REQUIRED", message: "需要管理员口令以解锁资产编辑" },
        })
      }
      return jsonResponse(200, { status: "success" })
    })
    vi.stubGlobal("fetch", fetchMock)

    const unlock = vi.fn(async () => "admin-token-xyz")
    setAdminUnlockHandler(unlock)

    const result = await requestJson<any>("", "/api/packs/demo/items", {
      method: "POST",
      body: { slot: "inner_top" },
    })

    expect(result).toEqual({ status: "success" })
    expect(unlock).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(2)
    // 第二次请求必须带上解锁后的口令
    expect(calls[1].headers["X-Admin-Token"]).toBe("admin-token-xyz")
  })

  it("用户取消解锁（handler 返回 null）→ 原样抛 ApiError，不重试", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(403, { detail: { code: "ADMIN_AUTH_REQUIRED", message: "需要口令" } })
    )
    vi.stubGlobal("fetch", fetchMock)
    setAdminUnlockHandler(async () => null)

    await expect(
      requestJson("", "/api/packs/demo/items", { method: "DELETE" })
    ).rejects.toBeInstanceOf(ApiError)

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

/* ==========================================================================
 * Phase 3D Batch 3：网关配置存储 / Header 注入 / 连通判定
 *
 * vitest 全局 environment=node（不引入 jsdom）：这里用 vi.hoisted 装一个
 * 内存版 localStorage / sessionStorage 垫片，必须在 useGatewayConfig 导入前
 * 生效（模块加载时会探测 window 是否存在）。
 *
 * 安全断言：Key 只落浏览器存储，清除逻辑必须真正移除（不残留明文）。
 * ========================================================================== */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const store = vi.hoisted(() => {
  const make = () => {
    const map = new Map<string, string>()
    return {
      getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
      setItem: (k: string, v: string) => {
        map.set(k, String(v))
      },
      removeItem: (k: string) => {
        map.delete(k)
      },
      clear: () => {
        map.clear()
      },
      key: (i: number) => Array.from(map.keys())[i] ?? null,
      get length() {
        return map.size
      },
    }
  }
  const local = make()
  const session = make()
  const g = globalThis as any
  g.localStorage = local
  g.sessionStorage = session
  g.window = { localStorage: local, sessionStorage: session }
  return { local, session }
})

import {
  clearLocalKeys,
  fetchGatewayOverview,
  gatewayConfig,
  gatewayHeaders,
  resolveDeepseekConnected,
  resolveImageConnected,
  saveGatewayConfig,
  setAdminToken,
} from "../src/composables/useGatewayConfig"

beforeEach(() => {
  store.local.clear()
  store.session.clear()
  clearLocalKeys()
  saveGatewayConfig({ providerId: "", imageApiKey: "", deepseekApiKey: "" })
})

describe("saveGatewayConfig / clearLocalKeys", () => {
  it("保存 provider 与 Key 后写入 localStorage 并可拼装 Header", () => {
    saveGatewayConfig({
      providerId: "seedream_5_5",
      imageApiKey: "sk-image-123",
      deepseekApiKey: "sk-ds-456",
    })

    expect(store.local.getItem("aigcm.providerId")).toBe("seedream_5_5")
    expect(store.local.getItem("aigcm.imageApiKey")).toBe("sk-image-123")
    expect(store.local.getItem("aigcm.deepseekApiKey")).toBe("sk-ds-456")

    const headers = gatewayHeaders()
    expect(headers["X-Image-Provider"]).toBe("seedream_5_5")
    expect(headers["X-Image-Api-Key"]).toBe("sk-image-123")
    expect(headers["X-Deepseek-Api-Key"]).toBe("sk-ds-456")
  })

  it("clearLocalKeys 真正移除所有 Key 与口令（无残留明文），保留 provider 选择", () => {
    saveGatewayConfig({ providerId: "gpt_image", imageApiKey: "sk-image-123", deepseekApiKey: "sk-ds-456" })
    setAdminToken("admin-secret")

    clearLocalKeys()

    expect(store.local.getItem("aigcm.imageApiKey")).toBeNull()
    expect(store.local.getItem("aigcm.deepseekApiKey")).toBeNull()
    expect(store.session.getItem("aigcm.adminToken")).toBeNull()
    // provider 选择保留，便于下次继续用同一模型
    expect(store.local.getItem("aigcm.providerId")).toBe("gpt_image")
    expect(gatewayHeaders()["X-Admin-Token"]).toBeUndefined()
  })

  it("管理员口令仅进 sessionStorage，不进 localStorage", () => {
    setAdminToken("admin-secret")
    expect(store.session.getItem("aigcm.adminToken")).toBe("admin-secret")
    expect(store.local.getItem("aigcm.adminToken")).toBeNull()
    expect(gatewayConfig.adminToken).toBe("admin-secret")
  })
})

describe("resolveImageConnected / resolveDeepseekConnected", () => {
  it("overview 已连通 → true", () => {
    expect(resolveImageConnected({ image_connected: true }, "")).toBe(true)
    expect(resolveDeepseekConnected({ deepseek_connected: true }, "")).toBe(true)
  })

  it("overview 未连通但有本地 Key → true", () => {
    expect(resolveImageConnected({ image_connected: false }, "sk-local")).toBe(true)
    expect(resolveDeepseekConnected({ deepseek_connected: false }, "sk-local")).toBe(true)
  })

  it("overview 未连通且无本地 Key → false", () => {
    expect(resolveImageConnected(null, "")).toBe(false)
    expect(resolveDeepseekConnected(undefined, "   ")).toBe(false)
  })
})

describe("gatewayHeaders 空 / 纯空白 Key 不发送空头", () => {
  it("空白 Key 不注入对应 Header，保留 provider", () => {
    gatewayConfig.providerId = "seedream_5_5"
    gatewayConfig.imageApiKey = "   "
    gatewayConfig.deepseekApiKey = "\t "
    gatewayConfig.adminToken = "  "
    const headers = gatewayHeaders()
    expect(headers["X-Image-Provider"]).toBe("seedream_5_5")
    expect(headers["X-Image-Api-Key"]).toBeUndefined()
    expect(headers["X-Deepseek-Api-Key"]).toBeUndefined()
    expect(headers["X-Admin-Token"]).toBeUndefined()
  })
})

describe("fetchGatewayOverview", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("拼接 /api/gateway/overview 并返回 JSON", async () => {
    const calls: Array<{ url: string; init: any }> = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: any) => {
        calls.push({ url: String(url), init })
        return { ok: true, json: async () => ({ status: "success", providers: [] }) }
      })
    )
    const data = await fetchGatewayOverview("http://127.0.0.1:8000/", {})
    expect(calls[0].url).toBe("http://127.0.0.1:8000/api/gateway/overview")
    expect(calls[0].init.headers).toEqual({})
    expect(data.status).toBe("success")
  })

  it("非 2xx / 网络异常均返回 null（不抛）", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })))
    expect(await fetchGatewayOverview("", {})).toBeNull()

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down")
      })
    )
    expect(await fetchGatewayOverview("", {})).toBeNull()
  })
})

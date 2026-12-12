import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { requestJson } from "../src/api/http"
import { gatewayConfig, gatewayHeaders } from "../src/composables/useGatewayConfig"

/* ==========================================================================
 * Phase 3D Batch 3：requestJson 自动附带网关 Header，且 Key 绝不进入请求体
 *
 * 安全红线：Key 只经请求头外发，请求体（JSON）序列化结果中不得出现 Key 明文。
 * ========================================================================== */

const jsonResponse = (status: number, payload: any) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(payload),
})

let captured: { url: string; init: any } | null = null

const installFetch = () => {
  captured = null
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      captured = { url: String(url), init }
      return jsonResponse(200, { status: "success" })
    })
  )
}

beforeEach(() => {
  gatewayConfig.providerId = "seedream_5_5"
  gatewayConfig.imageApiKey = "sk-image-SECRET"
  gatewayConfig.deepseekApiKey = "sk-ds-SECRET"
  gatewayConfig.adminToken = ""
  installFetch()
})

afterEach(() => {
  gatewayConfig.providerId = ""
  gatewayConfig.imageApiKey = ""
  gatewayConfig.deepseekApiKey = ""
  gatewayConfig.adminToken = ""
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("requestJson 网关 Header 透传", () => {
  it("携带 X-Image-Provider / X-Image-Api-Key / X-Deepseek-Api-Key", async () => {
    await requestJson("", "/api/packs/demo/items", {
      method: "POST",
      body: { slot: "inner_top" },
    })

    const headers = captured?.init?.headers || {}
    expect(headers["X-Image-Provider"]).toBe("seedream_5_5")
    expect(headers["X-Image-Api-Key"]).toBe("sk-image-SECRET")
    expect(headers["X-Deepseek-Api-Key"]).toBe("sk-ds-SECRET")
  })

  it("Key 只进请求头，绝不进入请求体 JSON 序列化结果", async () => {
    await requestJson("", "/api/packs/demo/items", {
      method: "POST",
      body: { slot: "inner_top", note: "正常业务字段" },
    })

    const body = String(captured?.init?.body ?? "")
    expect(body).toContain("inner_top")
    expect(body).not.toContain("sk-image-SECRET")
    expect(body).not.toContain("sk-ds-SECRET")
    // 请求体就是纯粹的业务字段，没有任何 key 字段混入
    expect(JSON.parse(body)).toEqual({ slot: "inner_top", note: "正常业务字段" })
  })

  it("显式 headers 优先于自动注入（调用方可覆盖 provider）", async () => {
    await requestJson("", "/api/x", {
      method: "GET",
      headers: { "X-Image-Provider": "gpt_image" },
    })
    const headers = captured?.init?.headers || {}
    expect(headers["X-Image-Provider"]).toBe("gpt_image")
    // 其余 Key 仍按本地配置注入
    expect(headers["X-Image-Api-Key"]).toBe("sk-image-SECRET")
  })

  it("GET 无请求体时不误设 Content-Type（无 body）", async () => {
    await requestJson("", "/api/gateway/overview", { method: "GET" })
    expect(captured?.init?.body).toBeUndefined()
    expect((captured?.init?.headers || {})["Content-Type"]).toBeUndefined()
  })

  it("主生图请求头 = Content-Type + 网关 Header（App.vue /api/generate 组装）", () => {
    // 与 App.vue 主生图 fetch 的 headers 组装保持同一契约
    const headers = { "Content-Type": "application/json", ...gatewayHeaders() }
    expect(headers["Content-Type"]).toBe("application/json")
    expect(headers["X-Image-Provider"]).toBe("seedream_5_5")
    expect(headers["X-Image-Api-Key"]).toBe("sk-image-SECRET")
    expect(headers["X-Deepseek-Api-Key"]).toBe("sk-ds-SECRET")
    // Key 绝不被 Content-Type 覆盖掉，也不误带 admin
    expect(headers["X-Admin-Token"]).toBeUndefined()
  })
})

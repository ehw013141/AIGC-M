import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useDerivativePipeline } from "../src/composables/useDerivativePipeline"
import { gatewayConfig } from "../src/composables/useGatewayConfig"

/* ==========================================================================
 * Phase 3E 子单①：历史图源（作品库历史图）驱动衍生链路
 *
 * 覆盖任务单行为：
 * - 历史图坐标 → /api/gallery/media 回源 blob → data URL，注入 AB / 拼豆生图体；
 * - 衍生 compile / generate 请求携带网关 Header；
 * - 回源失败时 derivativeError 落到可展示错误，不静默吞错、不继续发起生图。
 * 全部走 Mock fetch，绝不触达真实后端 / 外部接口。
 * ========================================================================== */

const API_BASE = "http://127.0.0.1:8000"
const MEDIA_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const MEDIA_DATA_URL = `data:image/png;base64,${Buffer.from(MEDIA_BYTES).toString("base64")}`

type Captured = { url: string; init: any }

let captured: Captured[] = []

const jsonResponse = (status: number, payload: any) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => payload,
  text: async () => JSON.stringify(payload),
})

const mediaResponse = (status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  blob: async () => new Blob([MEDIA_BYTES], { type: "image/png" }),
  json: async () => ({}),
  text: async () => "",
})

const makeDeps = () => ({
  apiBase: API_BASE,
  formState: { model: "seedream-5.5", aspect_ratio: "3:4", image_size: "1.5K" },
  refImages: () => [],
  // 历史图源优先：即使画布没有成片也应能跑通
  generatedImage: () => null,
  lastArchivedFilename: () => "",
  lastArchivedPath: () => "",
  currentManifest: () => ({ controller: {} }),
  resolvePrompt: () => "A PROMPT",
  buildRenderMetadata: () => ({ clothing_label: "测试上衣" }),
  onGatewayRefresh: () => {},
  isPrimaryLoading: () => false,
  getShortLabel: () => "label",
})

const defaultMedia = () => mediaResponse()
const defaultCompile = () => jsonResponse(200, { status: "success", prompt: "B PROMPT" })
const defaultGenerate = () =>
  jsonResponse(200, {
    status: "success",
    url: "data:image/png;base64,RESULT",
    filename: "b.png",
    archived_path: "output/2026-01-01/b.png",
  })

const installFetch = (handlers: {
  media?: () => any
  compile?: () => any
  generate?: () => any
}) => {
  captured = []
  const media = handlers.media || defaultMedia
  const compile = handlers.compile || defaultCompile
  const generate = handlers.generate || defaultGenerate
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      const target = String(url)
      captured.push({ url: target, init })
      if (target.includes("/api/gallery/media/")) return media()
      if (target.includes("/api/prior/compile-contrast-b")) return compile()
      if (target.includes("/api/generate")) return generate()
      return jsonResponse(200, { status: "success" })
    })
  )
}

const findCall = (fragment: string) => captured.find(c => c.url.includes(fragment))

beforeEach(() => {
  gatewayConfig.providerId = "seedream_5_5"
  gatewayConfig.imageApiKey = "sk-image-SECRET"
  gatewayConfig.deepseekApiKey = "sk-ds-SECRET"
  gatewayConfig.adminToken = ""
  // onUnmounted 在 node 测试环境无组件实例，Vue 仅告警不报错，这里静默噪音
  vi.spyOn(console, "warn").mockImplementation(() => {})
  installFetch({})
})

afterEach(() => {
  gatewayConfig.providerId = ""
  gatewayConfig.imageApiKey = ""
  gatewayConfig.deepseekApiKey = ""
  gatewayConfig.adminToken = ""
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("历史图源驱动 AB 反差", () => {
  it("回源 blob 转 data URL 注入生图体，并携带网关 Header 与 parent_filename", async () => {
    const pipeline = useDerivativePipeline(makeDeps())
    pipeline.setHistorySource({ date_folder: "2026-01-01", filename: "a.png" })

    await pipeline.runContrastB({ id: "master-1", label: "母版", value: "v" }, "")

    // 1) 媒体回源
    expect(findCall("/api/gallery/media/2026-01-01/a.png")).toBeTruthy()

    // 2) 编译请求携带网关 Header
    const compile = findCall("/api/prior/compile-contrast-b")
    expect(compile?.init?.headers?.["X-Image-Provider"]).toBe("seedream_5_5")
    expect(compile?.init?.headers?.["X-Deepseek-Api-Key"]).toBe("sk-ds-SECRET")
    expect(compile?.init?.headers?.["Content-Type"]).toBe("application/json")

    // 3) 生图请求携带 data URL、Header 与 parent_filename
    const generate = findCall("/api/generate")
    expect(generate?.init?.headers?.["X-Image-Api-Key"]).toBe("sk-image-SECRET")
    const body = JSON.parse(String(generate?.init?.body))
    expect(body.images).toContain(MEDIA_DATA_URL)
    expect(body.metadata.parent_filename).toBe("a.png")
    expect(body.metadata.paired_a_filename).toBe("a.png")

    // 4) 源图与结果状态正确
    expect(pipeline.sourceArchivedPath.value).toBe("output/2026-01-01/a.png")
    expect(pipeline.derivativeImage.value).toBe("data:image/png;base64,RESULT")
    expect(pipeline.derivativeError.value).toBe("")
  })

  it("回源失败时 derivativeError 可展示且不发起编译/生图", async () => {
    installFetch({ media: () => mediaResponse(404) })
    const pipeline = useDerivativePipeline(makeDeps())
    pipeline.setHistorySource({ date_folder: "2026-01-01", filename: "missing.png" })

    await pipeline.runContrastB({ id: "master-1", label: "母版", value: "v" }, "")

    expect(pipeline.derivativeError.value).toContain("历史图读取失败")
    expect(findCall("/api/prior/compile-contrast-b")).toBeUndefined()
    expect(findCall("/api/generate")).toBeUndefined()
    expect(pipeline.derivativeLoading.value).toBe(false)
  })
})

describe("历史图源驱动 2D 拼豆", () => {
  it("以历史图为源执行，生图体携带 data URL 与 parent_filename", async () => {
    const pipeline = useDerivativePipeline(makeDeps())
    pipeline.setHistorySource({ date_folder: "2026-02-02", filename: "hist.png" })

    await pipeline.runPixelBead("history")

    expect(findCall("/api/gallery/media/2026-02-02/hist.png")).toBeTruthy()
    const generate = findCall("/api/generate")
    expect(generate?.init?.headers?.["X-Image-Provider"]).toBe("seedream_5_5")
    const body = JSON.parse(String(generate?.init?.body))
    expect(body.images).toEqual([MEDIA_DATA_URL])
    expect(body.metadata.derivative_type).toBe("pixel_bead")
    expect(body.metadata.parent_filename).toBe("hist.png")
    expect(pipeline.derivativeError.value).toBe("")
  })

  it("已缓存 dataUrl 时不再回源（省一次请求）", async () => {
    const pipeline = useDerivativePipeline(makeDeps())
    pipeline.setHistorySource({
      date_folder: "2026-02-02",
      filename: "hist.png",
      dataUrl: "data:image/png;base64,CACHED",
    })

    await pipeline.runPixelBead("history")

    expect(findCall("/api/gallery/media/")).toBeUndefined()
    const body = JSON.parse(String(findCall("/api/generate")?.init?.body))
    expect(body.images).toEqual(["data:image/png;base64,CACHED"])
  })
})

describe("historyGalleryRef 看图说话坐标", () => {
  it("设置历史图源后暴露内部坐标，清除后为 null", () => {
    const pipeline = useDerivativePipeline(makeDeps())
    expect(pipeline.historyGalleryRef.value).toBeNull()

    pipeline.setHistorySource({ date_folder: "2026-03-03", filename: "copy.png" })
    expect(pipeline.historyGalleryRef.value).toEqual({
      date_folder: "2026-03-03",
      filename: "copy.png",
    })

    pipeline.setHistorySource(null)
    expect(pipeline.historyGalleryRef.value).toBeNull()
  })

  it("非法坐标被丢弃，不保留脏状态", () => {
    const pipeline = useDerivativePipeline(makeDeps())
    pipeline.setHistorySource({ date_folder: "", filename: "x.png" })
    expect(pipeline.historyGalleryRef.value).toBeNull()
  })
})

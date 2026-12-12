import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { nextTick, watch } from "vue"
import { mapSourceAspectToLegalRatio, useHd2dPipeline } from "../src/composables/useHd2dPipeline"

/* ==========================================================================
 * HD-2D 箱庭双路管线（M2）
 *
 * 全部 Mock fetch，不打真实接口、不产生计费：
 * - 双路并发契约（skip_archive / transparent / 小人路自动 clean-sprite single）；
 * - 单路失败隔离与独立重试；
 * - Abort 取消不串台；
 * - 三视图前置依赖（小人资产就绪）与 fallback 轻提示；
 * - 403 / 429 错误文案透传。
 * ========================================================================== */

const API_BASE = "http://127.0.0.1:8000"

const SRC_DATA_URL = "data:image/png;base64,SRC"
const DIORAMA_DATA_URL = "data:image/png;base64,DIORAMA"
const SPRITE_RAW_URL = "data:image/png;base64,SPRITE_RAW"
const SPRITE_CLEAN_URL = "data:image/png;base64,SPRITE_CLEAN"
const TURN_RAW_URL = "data:image/png;base64,TURN_RAW"

type Captured = { url: string; init: any; body: any }
let captured: Captured[] = []

const jsonRes = (status: number, payload: any) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(payload),
})

const defaultExtract = () =>
  jsonRes(200, {
    status: "success",
    diorama_prompt: "DIORAMA P",
    sprite_prompt: "SPRITE P",
    turnaround_prompt: "TURNAROUND P",
    lighting_hint: {
      light_angle_deg: 90,
      ambient_hex: "#112233",
      rim_hex: "#f8fafc",
      shadow_opacity: 0.4,
    },
  })

const defaultGenerate = (body: any) => {
  if (body.prompt === "TURNAROUND P") {
    return jsonRes(200, { status: "success", url: TURN_RAW_URL })
  }
  if (body.background === "transparent") {
    return jsonRes(200, { status: "success", url: SPRITE_RAW_URL })
  }
  return jsonRes(200, { status: "success", url: DIORAMA_DATA_URL })
}

const singleClean = () =>
  jsonRes(200, {
    status: "success",
    mode: "single",
    image_url: SPRITE_CLEAN_URL,
    palette_hex: ["#111111", "#222222"],
    logical_size: { width: 64, height: 96 },
    size: { width: 128, height: 192 },
  })

const turnaroundClean = (confidence: "auto" | "fallback" = "auto") =>
  jsonRes(200, {
    status: "success",
    mode: "turnaround",
    frames: { front: "F", side: "S", back: "B" },
    sheet_3x1_url: "sheet3",
    sheet_4x1_url: "sheet4",
    cell_size: { width: 64, height: 96 },
    palette_hex: ["#111111"],
    split_confidence: confidence,
  })

const defaultClean = (body: any) =>
  body.mode === "single" ? singleClean() : turnaroundClean("auto")

interface HandlerOverrides {
  extract?: (body: any) => any
  generate?: (body: any, signal?: AbortSignal) => any
  clean?: (body: any, signal?: AbortSignal) => any
}

const installFetch = (overrides: HandlerOverrides = {}) => {
  captured = []
  const extract = overrides.extract || (() => defaultExtract())
  const generate = overrides.generate || ((body: any) => defaultGenerate(body))
  const clean = overrides.clean || ((body: any) => defaultClean(body))
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      const target = String(url)
      const body = init?.body ? JSON.parse(String(init.body)) : null
      captured.push({ url: target, init, body })
      if (target.includes("/api/hd2d/extract")) return extract(body)
      if (target.includes("/api/generate")) return generate(body, init?.signal)
      if (target.includes("/api/hd2d/clean-sprite")) return clean(body, init?.signal)
      throw new Error(`unexpected fetch: ${target}`)
    })
  )
}

const makePipeline = (resolveSource?: () => Promise<any>) =>
  useHd2dPipeline({
    apiBase: API_BASE,
    resolveSource:
      resolveSource || (async () => ({ image_data_url: SRC_DATA_URL, filename: "src.png" })),
    onGatewayRefresh: () => {},
  })

const callsTo = (fragment: string) => captured.filter(c => c.url.includes(fragment))

beforeEach(() => {
  installFetch()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("双路并发契约", () => {
  it("双路均 skip_archive:true；小人路 transparent 且成功后自动 clean-sprite(single)", async () => {
    const pipeline = makePipeline()
    expect(await pipeline.extractPrompts()).toBe(true)
    expect(pipeline.extractStatus.value).toBe("ready")
    expect(pipeline.lightingHint.value.light_angle_deg).toBe(90)

    const [okDiorama, okSprite] = await Promise.all([
      pipeline.generateDiorama(),
      pipeline.generateSprite(),
    ])
    expect(okDiorama).toBe(true)
    expect(okSprite).toBe(true)

    const gens = callsTo("/api/generate")
    expect(gens).toHaveLength(2)
    for (const call of gens) {
      expect(call.body.skip_archive).toBe(true)
      expect(call.body.images).toEqual([SRC_DATA_URL])
    }

    const dioramaGen = gens.find(c => c.body.prompt === "DIORAMA P")
    const spriteGen = gens.find(c => c.body.prompt === "SPRITE P")
    expect(dioramaGen?.body.background).toBe("opaque")
    expect(spriteGen?.body.background).toBe("transparent")

    const cleans = callsTo("/api/hd2d/clean-sprite")
    expect(cleans).toHaveLength(1)
    expect(cleans[0].body.mode).toBe("single")
    expect(cleans[0].body.image_data_url).toBe(SPRITE_RAW_URL)

    expect(pipeline.diorama.status).toBe("ready")
    expect(pipeline.diorama.imageUrl).toBe(DIORAMA_DATA_URL)
    expect(pipeline.sprite.status).toBe("ready")
    expect(pipeline.sprite.imageUrl).toBe(SPRITE_CLEAN_URL)
    expect(pipeline.sprite.palette).toEqual(["#111111", "#222222"])
    expect(pipeline.sprite.logicalSize).toEqual({ width: 64, height: 96 })
  })
})

describe("单路失败隔离", () => {
  it("箱庭路失败保留小人路结果，且失败路可独立重试", async () => {
    let dioramaFails = true
    installFetch({
      generate: (body: any) => {
        if (body.prompt === "DIORAMA P" && dioramaFails) {
          return jsonRes(500, { detail: { message: "箱庭渲染失败", code: "GEN_FAIL" } })
        }
        return defaultGenerate(body)
      },
    })
    const pipeline = makePipeline()
    await pipeline.extractPrompts()

    const [okDiorama, okSprite] = await Promise.all([
      pipeline.generateDiorama(),
      pipeline.generateSprite(),
    ])
    expect(okDiorama).toBe(false)
    expect(pipeline.diorama.status).toBe("error")
    expect(pipeline.diorama.error).toContain("箱庭渲染失败")
    expect(okSprite).toBe(true)
    expect(pipeline.sprite.status).toBe("ready")
    expect(pipeline.sprite.imageUrl).toBe(SPRITE_CLEAN_URL)

    dioramaFails = false
    expect(await pipeline.retryDiorama()).toBe(true)
    expect(pipeline.diorama.status).toBe("ready")
    expect(pipeline.diorama.imageUrl).toBe(DIORAMA_DATA_URL)
  })
})

describe("Abort 取消不串台", () => {
  it("取消箱庭在途请求不影响小人路结果", async () => {
    installFetch({
      generate: (body: any, signal?: AbortSignal) => {
        if (body.prompt === "DIORAMA P") {
          return new Promise((_resolve, reject) => {
            const rejectAbort = () =>
              reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
            if (signal?.aborted) rejectAbort()
            else signal?.addEventListener("abort", rejectAbort)
          })
        }
        return defaultGenerate(body)
      },
    })
    const pipeline = makePipeline()
    await pipeline.extractPrompts()

    const dioramaRun = pipeline.generateDiorama()
    const spriteRun = pipeline.generateSprite()

    expect(await spriteRun).toBe(true)
    pipeline.cancelRoute("diorama")
    expect(await dioramaRun).toBe(false)

    expect(pipeline.diorama.status).toBe("idle")
    expect(pipeline.diorama.error).toBe("")
    expect(pipeline.sprite.status).toBe("ready")
    expect(pipeline.sprite.imageUrl).toBe(SPRITE_CLEAN_URL)
  })
})

describe("三视图前置依赖与 fallback", () => {
  it("小人资产未就绪时拒绝三视图，就绪后允许并串接 clean-sprite(turnaround)", async () => {
    const pipeline = makePipeline()
    await pipeline.extractPrompts()

    expect(pipeline.canGenerateTurnaround.value).toBe(false)
    expect(await pipeline.generateTurnaround()).toBe(false)
    expect(pipeline.turnaround.status).toBe("error")
    expect(pipeline.turnaround.error).toContain("请先完成小人路生成")

    expect(await pipeline.generateSprite()).toBe(true)
    expect(pipeline.canGenerateTurnaround.value).toBe(true)
    expect(await pipeline.generateTurnaround()).toBe(true)

    const turnGen = callsTo("/api/generate").find(c => c.body.prompt === "TURNAROUND P")
    expect(turnGen?.body.images).toEqual([SPRITE_CLEAN_URL])
    expect(turnGen?.body.skip_archive).toBe(true)

    const clean = callsTo("/api/hd2d/clean-sprite").find(c => c.body.mode === "turnaround")
    expect(clean?.body.image_data_url).toBe(TURN_RAW_URL)

    expect(pipeline.turnaround.status).toBe("ready")
    expect(pipeline.turnaround.splitConfidence).toBe("auto")
    expect(pipeline.turnaround.fallbackHint).toBe("")
    expect(pipeline.turnaround.frames).toEqual({ front: "F", side: "S", back: "B" })
    expect(pipeline.turnaround.sheet3x1).toBe("sheet3")
    expect(pipeline.turnaround.sheet4x1).toBe("sheet4")
  })

  it("split_confidence=fallback 时产生轻提示但不阻断", async () => {
    installFetch({
      clean: (body: any) =>
        body.mode === "single" ? singleClean() : turnaroundClean("fallback"),
    })
    const pipeline = makePipeline()
    await pipeline.extractPrompts()
    await pipeline.generateSprite()

    expect(await pipeline.generateTurnaround()).toBe(true)
    expect(pipeline.turnaround.status).toBe("ready")
    expect(pipeline.turnaround.splitConfidence).toBe("fallback")
    expect(pipeline.turnaround.fallbackHint).toContain("置信度较低")
    expect(pipeline.turnaround.frames).toEqual({ front: "F", side: "S", back: "B" })
  })
})

describe("403 / 429 文案透传", () => {
  it("403 透传权限/鉴权/额度关键字", async () => {
    installFetch({
      generate: () => jsonRes(403, { detail: { message: "网关鉴权失败", code: "FORBIDDEN" } }),
    })
    const pipeline = makePipeline()
    await pipeline.extractPrompts()

    expect(await pipeline.generateDiorama()).toBe(false)
    expect(pipeline.diorama.status).toBe("error")
    expect(pipeline.diorama.error).toContain("权限/鉴权未通过或额度不足")
    expect(pipeline.diorama.error).toContain("网关鉴权失败")
  })

  it("429 透传频繁/限流关键字与 Retry-After", async () => {
    installFetch({
      generate: () => jsonRes(429, { detail: { message: "请求过快", retry_after: 12 } }),
    })
    const pipeline = makePipeline()
    await pipeline.extractPrompts()

    expect(await pipeline.generateDiorama()).toBe(false)
    expect(pipeline.diorama.status).toBe("error")
    expect(pipeline.diorama.error).toContain("请求过于频繁")
    expect(pipeline.diorama.error).toContain("限流")
    expect(pipeline.diorama.error).toContain("Retry-After 12s")
    expect(pipeline.diorama.error).toContain("请求过快")
  })
})

describe("mapSourceAspectToLegalRatio 源图画幅映射", () => {
  it("竖图落到最近的 3:4 / 2:3 / 4:5", () => {
    expect(mapSourceAspectToLegalRatio(1080, 1440)).toBe("3:4")
    expect(mapSourceAspectToLegalRatio(1000, 1500)).toBe("2:3")
    expect(mapSourceAspectToLegalRatio(800, 1000)).toBe("4:5")
  })

  it("方图落到 1:1", () => {
    expect(mapSourceAspectToLegalRatio(1024, 1024)).toBe("1:1")
    expect(mapSourceAspectToLegalRatio(800, 800)).toBe("1:1")
  })

  it("横图落到最近的 16:9 / 3:2 / 4:3", () => {
    expect(mapSourceAspectToLegalRatio(1920, 1080)).toBe("16:9")
    expect(mapSourceAspectToLegalRatio(1500, 1000)).toBe("3:2")
    expect(mapSourceAspectToLegalRatio(1600, 1200)).toBe("4:3")
  })

  it("非法 / 缺失尺寸回落 16:9", () => {
    expect(mapSourceAspectToLegalRatio(0, 1080)).toBe("16:9")
    expect(mapSourceAspectToLegalRatio(1920, -1)).toBe("16:9")
    expect(mapSourceAspectToLegalRatio("abc", 1080)).toBe("16:9")
    expect(mapSourceAspectToLegalRatio(undefined, undefined)).toBe("16:9")
  })
})

describe("三视图完成 → 预览态数据契约", () => {
  it("生成中 frames 为空；完成后 frames 落库并触发 watch 一次，3×1 / 4×1 可用", async () => {
    let releaseTurnaround: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseTurnaround = resolve
    })
    installFetch({
      clean: (body: any) => {
        if (body.mode === "single") return singleClean()
        return gate.then(() => turnaroundClean("auto"))
      },
    })
    const pipeline = makePipeline()
    await pipeline.extractPrompts()
    await pipeline.generateSprite()

    // 面板用 watch(() => turnaround.frames) 驱动内嵌预览刷新，这里复现同一 watch 源
    const seen: unknown[] = []
    const stop = watch(
      () => pipeline.turnaround.frames,
      (frames) => {
        seen.push(frames)
      }
    )

    const run = pipeline.generateTurnaround()
    await nextTick()
    expect(pipeline.turnaround.status).toBe("loading")
    expect(pipeline.turnaround.frames).toBeNull()
    expect(seen).toHaveLength(0)

    releaseTurnaround?.()
    expect(await run).toBe(true)
    await nextTick()
    expect(pipeline.turnaround.status).toBe("ready")
    expect(pipeline.turnaround.frames).toEqual({ front: "F", side: "S", back: "B" })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual({ front: "F", side: "S", back: "B" })
    expect(pipeline.turnaround.sheet3x1).toBe("sheet3")
    expect(pipeline.turnaround.sheet4x1).toBe("sheet4")
    stop()
  })
})

describe("pose_mode 双态透传", () => {
  it("默认 standing；切换 preserve 后正确透传至 /api/hd2d/extract", async () => {
    const pipeline = makePipeline()
    await pipeline.extractPrompts()
    expect(pipeline.poseMode.value).toBe("standing")
    expect(callsTo("/api/hd2d/extract")[0].body.pose_mode).toBe("standing")

    pipeline.poseMode.value = "preserve"
    await pipeline.extractPrompts()
    expect(callsTo("/api/hd2d/extract")[1].body.pose_mode).toBe("preserve")
  })
})

describe("源图画幅透传到箱庭生图请求", () => {
  it("3:4 竖图源应携带 aspect_ratio=3:4", async () => {
    class StubImage {
      naturalWidth = 1080
      naturalHeight = 1440
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      crossOrigin = ""
      set src(_value: string) {
        Promise.resolve().then(() => this.onload && this.onload())
      }
    }
    vi.stubGlobal("Image", StubImage as any)
    const pipeline = makePipeline()
    await pipeline.extractPrompts()
    expect(await pipeline.generateDiorama()).toBe(true)
    const gen = callsTo("/api/generate").find(c => c.body.prompt === "DIORAMA P")
    expect(gen?.body.aspect_ratio).toBe("3:4")
    expect(pipeline.dioramaAspectRatio.value).toBe("3:4")
  })
})

describe("pose_mode 切换联动重新提取", () => {
  it("切换姿态后一键直跑按新姿态自动重提取，不复用过期 Prompt", async () => {
    installFetch({
      extract: (body: any) => {
        const pose = body?.pose_mode
        return jsonRes(200, {
          status: "success",
          diorama_prompt: pose === "preserve" ? "DIORAMA_P" : "DIORAMA_S",
          sprite_prompt: pose === "preserve" ? "SPRITE_P" : "SPRITE_S",
          turnaround_prompt: "TURNAROUND P",
          lighting_hint: {
            light_angle_deg: 90,
            ambient_hex: "#112233",
            rim_hex: "#f8fafc",
            shadow_opacity: 0.4,
          },
        })
      },
    })
    const pipeline = makePipeline()
    expect(await pipeline.extractPrompts()).toBe(true)
    expect(pipeline.poseChangedSinceExtract.value).toBe(false)
    expect(callsTo("/api/hd2d/extract")).toHaveLength(1)
    expect(pipeline.prompts.sprite).toBe("SPRITE_S")

    pipeline.poseMode.value = "preserve"
    expect(pipeline.poseChangedSinceExtract.value).toBe(true)

    expect(await pipeline.runAll()).toBe(true)

    // 先按新姿态重新提取，再按新 Prompt 生图（禁止静默复用旧姿态过期 Prompt）
    const extractCalls = callsTo("/api/hd2d/extract")
    expect(extractCalls).toHaveLength(2)
    expect(extractCalls[1].body.pose_mode).toBe("preserve")

    const gens = callsTo("/api/generate")
    expect(gens.find(c => c.body.background === "opaque")?.body.prompt).toBe("DIORAMA_P")
    expect(gens.find(c => c.body.background === "transparent")?.body.prompt).toBe("SPRITE_P")
    expect(pipeline.poseChangedSinceExtract.value).toBe(false)
  })

  it("姿态未切换时一键直跑不重复提取", async () => {
    const pipeline = makePipeline()
    expect(await pipeline.extractPrompts()).toBe(true)
    expect(callsTo("/api/hd2d/extract")).toHaveLength(1)
    expect(await pipeline.runAll()).toBe(true)
    expect(callsTo("/api/hd2d/extract")).toHaveLength(1)
  })

  it("切换姿态后单路重试先按新姿态重新提取，不复用过期 Prompt", async () => {
    installFetch({
      extract: (body: any) => {
        const pose = body?.pose_mode
        return jsonRes(200, {
          status: "success",
          diorama_prompt: pose === "preserve" ? "DIORAMA_P" : "DIORAMA_S",
          sprite_prompt: pose === "preserve" ? "SPRITE_P" : "SPRITE_S",
          turnaround_prompt: "TURNAROUND P",
          lighting_hint: {
            light_angle_deg: 90,
            ambient_hex: "#112233",
            rim_hex: "#f8fafc",
            shadow_opacity: 0.4,
          },
        })
      },
    })
    const pipeline = makePipeline()
    expect(await pipeline.extractPrompts()).toBe(true)
    expect(await pipeline.generateDiorama()).toBe(true)
    expect(await pipeline.generateSprite()).toBe(true)
    expect(callsTo("/api/hd2d/extract")).toHaveLength(1)
    expect(pipeline.prompts.sprite).toBe("SPRITE_S")

    pipeline.poseMode.value = "preserve"
    expect(pipeline.poseChangedSinceExtract.value).toBe(true)

    // 重试入口必须先用新姿态重新提取，再以新 Prompt 生成
    expect(await pipeline.retrySprite()).toBe(true)
    const extractCalls = callsTo("/api/hd2d/extract")
    expect(extractCalls).toHaveLength(2)
    expect(extractCalls[1].body.pose_mode).toBe("preserve")
    const spriteGens = callsTo("/api/generate").filter(c => c.body.background === "transparent")
    expect(spriteGens[spriteGens.length - 1]?.body.prompt).toBe("SPRITE_P")
    expect(pipeline.poseChangedSinceExtract.value).toBe(false)
    expect(pipeline.sprite.status).toBe("ready")

    // 姿态快照已收敛：继续重试箱庭不再触发重复提取
    expect(await pipeline.retryDiorama()).toBe(true)
    expect(callsTo("/api/hd2d/extract")).toHaveLength(2)
    const dioramaGens = callsTo("/api/generate").filter(c => c.body.background === "opaque")
    expect(dioramaGens[dioramaGens.length - 1]?.body.prompt).toBe("DIORAMA_P")
  })

  it("姿态切换后三视图拒绝复用旧姿态小人资产", async () => {
    const pipeline = makePipeline()
    await pipeline.extractPrompts()
    await pipeline.generateSprite()
    pipeline.poseMode.value = "preserve"

    expect(await pipeline.generateTurnaround()).toBe(false)
    expect(pipeline.turnaround.status).toBe("error")
    expect(pipeline.turnaround.error).toContain("姿态已切换")
    expect(callsTo("/api/generate").some(c => c.body.prompt === "TURNAROUND P")).toBe(false)
  })

  it("三视图生图请求携带清洗后单人小人作为参考图锚点", async () => {
    const pipeline = makePipeline()
    await pipeline.extractPrompts()
    await pipeline.generateSprite()
    await pipeline.generateTurnaround()
    const turnGen = callsTo("/api/generate").find(c => c.body.prompt === "TURNAROUND P")
    expect(turnGen?.body.images).toEqual([SPRITE_CLEAN_URL])
    expect(turnGen?.body.background).toBe("transparent")
    expect(turnGen?.body.skip_archive).toBe(true)
  })
})

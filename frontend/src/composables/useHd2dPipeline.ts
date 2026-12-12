/* ==========================================================================
 * HD-2D 箱庭 M2 独立双路管线
 *
 * 与 useDerivativePipeline 的单例锁彻底隔离：
 * - extract（DeepSeek 60s）→ Prompt 三段可编辑；
 * - 箱庭路 / 小人路各自独立 idle/loading/ready/error + AbortController，
 *   单路失败不取消另一路，可单独重试；
 * - 双路 generate 均 skip_archive:true，小人路 background:"transparent"；
 * - 小人路成功后自动串接 clean-sprite(mode:"single")；
 * - 阶段3 三视图仅在 cleaned 小人资产就绪后允许，1 次 generate 后串接
 *   clean-sprite(mode:"turnaround")，split_confidence=fallback 仅轻提示。
 *
 * Prompt 不静默改写：extract 返回什么就保存什么，用户编辑什么就发什么。
 * ========================================================================== */

import { computed, reactive, ref } from "vue"
import {
  requestHd2dCleanSprite,
  requestHd2dExtract,
  requestHd2dGenerate,
  type Hd2dCleanSpriteResponse,
  type Hd2dExtractResponse,
  type Hd2dLightingHint,
  type Hd2dTurnaroundFrames,
} from "../api/hd2d"
import { ApiError } from "../api/http"
import {
  DEFAULT_LIGHTING_HINT,
  normalizeLightingHint,
  type Hd2dLightingHintInput,
} from "../utils/hd2dRenderer"

export type Hd2dPhase = "idle" | "loading" | "ready" | "error"
export type Hd2dRouteKey = "diorama" | "sprite" | "turnaround"

/**
 * 源图画幅 → Seedream 合法画幅集合的最接近映射。
 * 竖图优先落到 3:4 / 2:3、方图 1:1、横图 3:2 / 16:9（对数距离最近）。
 */
const LEGAL_ASPECT_RATIOS: Array<{ ratio: string; value: number }> = [
  { ratio: "1:1", value: 1 },
  { ratio: "4:5", value: 0.8 },
  { ratio: "3:4", value: 0.75 },
  { ratio: "2:3", value: 2 / 3 },
  { ratio: "4:3", value: 4 / 3 },
  { ratio: "3:2", value: 1.5 },
  { ratio: "16:9", value: 16 / 9 },
]

export function mapSourceAspectToLegalRatio(width: unknown, height: unknown): string {
  const w = Number(width)
  const h = Number(height)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return "16:9"
  const target = Math.log(w / h)
  let best = "16:9"
  let bestDist = Number.POSITIVE_INFINITY
  for (const candidate of LEGAL_ASPECT_RATIOS) {
    const dist = Math.abs(Math.log(candidate.value) - target)
    if (dist < bestDist) {
      bestDist = dist
      best = candidate.ratio
    }
  }
  return best
}

/** 读取源图真实宽高并映射到合法画幅；环境不支持 / 加载失败时回落 16:9。 */
const loadSourceAspectRatio = (src: string): Promise<string> =>
  new Promise((resolve) => {
    if (typeof Image === "undefined") {
      resolve("16:9")
      return
    }
    try {
      const img = new Image()
      img.onload = () =>
        resolve(
          mapSourceAspectToLegalRatio(
            img.naturalWidth || img.width,
            img.naturalHeight || img.height
          )
        )
      img.onerror = () => resolve("16:9")
      img.src = src
    } catch {
      resolve("16:9")
    }
  })

export interface Hd2dRouteState {
  status: Hd2dPhase
  error: string
  imageUrl: string
}

export interface Hd2dSpriteState extends Hd2dRouteState {
  palette: string[]
  logicalSize: { width: number; height: number } | null
}

export interface Hd2dTurnaroundState extends Hd2dRouteState {
  frames: Hd2dTurnaroundFrames | null
  sheet3x1: string
  sheet4x1: string
  cellSize: { width: number; height: number } | null
  palette: string[]
  splitConfidence: "" | "auto" | "fallback"
  fallbackHint: string
}

export interface Hd2dSourcePayload {
  image_data_url: string
  filename: string
  sidecar_context?: Record<string, any> | null
}

export interface Hd2dPipelineDeps {
  apiBase: string
  /** 解析当前图源为 Data URL（画布 + 历史作品库统一入口） */
  resolveSource: () => Promise<Hd2dSourcePayload>
  /** 用量刷新（可选，不阻塞主链路） */
  onGatewayRefresh?: () => void
  /** 模型名（可选；缺省由后端默认 Seedream 5.5） */
  model?: () => string
}

const createRoute = (): Hd2dRouteState => ({ status: "idle", error: "", imageUrl: "" })

const createSpriteRoute = (): Hd2dSpriteState => ({
  ...createRoute(),
  palette: [],
  logicalSize: null,
})

const createTurnaroundRoute = (): Hd2dTurnaroundState => ({
  ...createRoute(),
  frames: null,
  sheet3x1: "",
  sheet4x1: "",
  cellSize: null,
  palette: [],
  splitConfidence: "",
  fallbackHint: "",
})

/** 403/429 中文提示透传：保留原 message 与 retry_after 参数 */
export function formatHd2dError(error: unknown): string {
  if (error instanceof ApiError) {
    const raw = error.message || "请求失败"
    if (error.status === 403) {
      return `权限/鉴权未通过或额度不足：${raw}（请检查管理员口令、网关 Key 或套餐额度）`
    }
    if (error.status === 429) {
      const detail = error.detail || {}
      const retryAfter =
        detail.retry_after ?? detail.retryAfter ?? detail["Retry-After"] ?? detail.retry_after_seconds
      const suffix = retryAfter !== undefined && retryAfter !== null ? `（Retry-After ${retryAfter}s）` : ""
      return `请求过于频繁，已触发限流，请稍后重试${suffix}：${raw}`
    }
    if (error.status === 0) {
      return `网络异常或请求超时：${raw}`
    }
    return raw
  }
  const message = (error as any)?.message
  return message ? String(message) : String(error)
}

const isAbortError = (error: any): boolean =>
  !!error && (error.name === "AbortError" || error.code === "ABORT_ERR")

export function useHd2dPipeline(deps: Hd2dPipelineDeps) {
  // ==================== 阶段 1：Prompt 复核 ====================
  const extractStatus = ref<Hd2dPhase>("idle")
  const extractError = ref("")
  const prompts = reactive({
    diorama: "",
    sprite: "",
    turnaround: "",
  })
  const originalPrompts = reactive({
    diorama: "",
    sprite: "",
    turnaround: "",
  })
  const lightingHint = ref<Hd2dLightingHint>({ ...DEFAULT_LIGHTING_HINT })
  const sourceFilename = ref("")
  const sourceReady = ref(false)
  /** 跟随源图画幅（默认开）；关闭则固定 16:9 宽屏箱庭 */
  const followSourceAspect = ref(true)
  /** 姿态模式（默认自动站立）；preserve 保留原图姿态供 M3 深度遮挡预留 */
  const poseMode = ref<"standing" | "preserve">("standing")
  /** 最近一次成功提取 Prompt 时所用的 pose_mode 快照；用于检测姿态切换后复用过期 Prompt */
  const extractedPoseMode = ref<"" | "standing" | "preserve">("")
  /** 箱庭路实际生效画幅（跟随源图映射结果 / 固定 16:9），供 UI 展示 */
  const dioramaAspectRatio = ref("16:9")

  // ==================== 阶段 2：双路 ====================
  const diorama = reactive<Hd2dRouteState>(createRoute())
  const sprite = reactive<Hd2dSpriteState>(createSpriteRoute())
  const turnaround = reactive<Hd2dTurnaroundState>(createTurnaroundRoute())

  let extractAbort: AbortController | null = null
  let dioramaAbort: AbortController | null = null
  let spriteAbort: AbortController | null = null
  let turnaroundAbort: AbortController | null = null
  let extractSeq = 0
  let dioramaSeq = 0
  let spriteSeq = 0
  let turnaroundSeq = 0

  let sourceCache: Hd2dSourcePayload | null = null

  const canGenerateDiorama = computed(
    () => extractStatus.value === "ready" && prompts.diorama.trim().length > 0
  )
  const canGenerateSprite = computed(
    () => extractStatus.value === "ready" && prompts.sprite.trim().length > 0
  )
  const canGenerateTurnaround = computed(
    () => sprite.status === "ready" && Boolean(sprite.imageUrl) && prompts.turnaround.trim().length > 0
  )
  const canRunAll = computed(
    () =>
      extractStatus.value !== "loading" &&
      diorama.status !== "loading" &&
      sprite.status !== "loading"
  )
  /** 已提取过 Prompt 但当前 pose_mode 已偏离提取快照 → 需重新提取，禁止静默复用过期 Prompt */
  const poseChangedSinceExtract = computed(
    () =>
      extractStatus.value === "ready" &&
      extractedPoseMode.value !== "" &&
      extractedPoseMode.value !== poseMode.value
  )

  const ensureSource = async (signal: AbortSignal): Promise<Hd2dSourcePayload> => {
    if (sourceCache) return sourceCache
    const resolved = await deps.resolveSource()
    if (!resolved?.image_data_url) throw new Error("当前图源不可用，请先选择画布成片或历史作品")
    if (!resolved.image_data_url.startsWith("data:")) {
      throw new Error("图源不是 Data URL，无法提交给 HD-2D 链路")
    }
    sourceCache = resolved
    sourceFilename.value = resolved.filename || ""
    sourceReady.value = true
    return resolved
  }

  const applyExtract = (data: Hd2dExtractResponse) => {
    // 原样保存：不 trim、不替换、不过滤
    prompts.diorama = String(data.diorama_prompt ?? "")
    prompts.sprite = String(data.sprite_prompt ?? "")
    prompts.turnaround = String(data.turnaround_prompt ?? "")
    originalPrompts.diorama = prompts.diorama
    originalPrompts.sprite = prompts.sprite
    originalPrompts.turnaround = prompts.turnaround
    lightingHint.value = normalizeLightingHint(data.lighting_hint as Hd2dLightingHintInput)
  }

  const cancelExtract = () => {
    extractSeq += 1
    extractAbort?.abort()
    extractAbort = null
    if (extractStatus.value === "loading") extractStatus.value = "idle"
  }

  /** 阶段 1：提取三段 Prompt（可重复调用，旧请求自动作废） */
  const extractPrompts = async (): Promise<boolean> => {
    if (extractStatus.value === "loading") return false
    cancelExtract()
    extractStatus.value = "loading"
    extractError.value = ""
    const controller = new AbortController()
    extractAbort = controller
    const seq = ++extractSeq
    try {
      const source = await ensureSource(controller.signal)
      if (seq !== extractSeq) return false
      const requestedPose = poseMode.value
      const data = await requestHd2dExtract(
        deps.apiBase,
        source.image_data_url,
        source.sidecar_context || null,
        { signal: controller.signal, poseMode: requestedPose }
      )
      if (seq !== extractSeq) return false
      applyExtract(data)
      extractedPoseMode.value = requestedPose
      extractStatus.value = "ready"
      return true
    } catch (error: any) {
      if (seq !== extractSeq) return false
      if (isAbortError(error) || controller.signal.aborted) {
        extractStatus.value = "idle"
        extractError.value = ""
        return false
      }
      extractStatus.value = "error"
      extractError.value = formatHd2dError(error)
      return false
    } finally {
      if (extractAbort === controller) extractAbort = null
    }
  }

  const cancelRoute = (route: Hd2dRouteKey) => {
    if (route === "diorama") {
      dioramaSeq += 1
      dioramaAbort?.abort()
      dioramaAbort = null
      if (diorama.status === "loading") {
        diorama.status = "idle"
        diorama.error = ""
      }
      return
    }
    if (route === "sprite") {
      spriteSeq += 1
      spriteAbort?.abort()
      spriteAbort = null
      if (sprite.status === "loading") {
        sprite.status = "idle"
        sprite.error = ""
      }
      return
    }
    turnaroundSeq += 1
    turnaroundAbort?.abort()
    turnaroundAbort = null
    if (turnaround.status === "loading") {
      turnaround.status = "idle"
      turnaround.error = ""
    }
  }

  const resetRouteError = (route: Hd2dRouteKey) => {
    if (route === "diorama") diorama.error = ""
    else if (route === "sprite") sprite.error = ""
    else turnaround.error = ""
  }

  /**
   * 姿态切换后先按当前 pose_mode 重新提取，再走原生成逻辑。
   * 单路生成 / 重试与一键直跑共用同一守卫，禁止静默复用过期姿态 Prompt。
   * 成功提取会刷新 extractedPoseMode 快照，不会重复触发。
   */
  const ensurePromptsFreshForPose = async (): Promise<"ok" | "aborted" | "failed"> => {
    if (!poseChangedSinceExtract.value) return "ok"
    if (await extractPrompts()) return "ok"
    return extractStatus.value === "error" ? "failed" : "aborted"
  }

  const generateDiorama = async (): Promise<boolean> => {
    if (diorama.status === "loading") return false
    const poseGuard = await ensurePromptsFreshForPose()
    if (poseGuard !== "ok") {
      if (poseGuard === "failed") {
        diorama.status = "error"
        diorama.error = extractError.value || "姿态已切换，重新提取 Prompt 失败，请重试"
      }
      return false
    }
    if (!canGenerateDiorama.value) {
      diorama.status = "error"
      diorama.error = extractStatus.value !== "ready" ? "请先提取 Prompt" : "箱庭 Prompt 为空"
      return false
    }
    resetRouteError("diorama")
    diorama.status = "loading"
    diorama.imageUrl = ""
    const controller = new AbortController()
    dioramaAbort = controller
    const seq = ++dioramaSeq
    try {
      const source = await ensureSource(controller.signal)
      if (seq !== dioramaSeq) return false
      let aspect = "16:9"
      if (followSourceAspect.value) {
        aspect = await loadSourceAspectRatio(source.image_data_url)
        if (seq !== dioramaSeq) return false
      }
      dioramaAspectRatio.value = aspect
      const data = await requestHd2dGenerate(
        deps.apiBase,
        {
          prompt: prompts.diorama,
          images: [source.image_data_url],
          aspect_ratio: aspect,
          image_size: "1.5K",
          ...(deps.model ? { model: deps.model() } : {}),
          background: "opaque",
          skip_archive: true,
        },
        { signal: controller.signal }
      )
      if (seq !== dioramaSeq) return false
      if (data.status !== "success" || !data.url) {
        throw new Error(data.message || data.error_code || "箱庭生成失败")
      }
      diorama.imageUrl = data.url
      diorama.status = "ready"
      deps.onGatewayRefresh?.()
      return true
    } catch (error: any) {
      if (seq !== dioramaSeq) return false
      if (isAbortError(error) || controller.signal.aborted) {
        diorama.status = "idle"
        diorama.error = ""
        return false
      }
      diorama.status = "error"
      diorama.error = formatHd2dError(error)
      return false
    } finally {
      if (dioramaAbort === controller) dioramaAbort = null
    }
  }

  const generateSprite = async (): Promise<boolean> => {
    if (sprite.status === "loading") return false
    const poseGuard = await ensurePromptsFreshForPose()
    if (poseGuard !== "ok") {
      if (poseGuard === "failed") {
        sprite.status = "error"
        sprite.error = extractError.value || "姿态已切换，重新提取 Prompt 失败，请重试"
      }
      return false
    }
    if (!canGenerateSprite.value) {
      sprite.status = "error"
      sprite.error = extractStatus.value !== "ready" ? "请先提取 Prompt" : "小人 Prompt 为空"
      return false
    }
    resetRouteError("sprite")
    sprite.status = "loading"
    sprite.imageUrl = ""
    sprite.palette = []
    sprite.logicalSize = null
    const controller = new AbortController()
    spriteAbort = controller
    const seq = ++spriteSeq
    try {
      const source = await ensureSource(controller.signal)
      if (seq !== spriteSeq) return false
      const generated = await requestHd2dGenerate(
        deps.apiBase,
        {
          prompt: prompts.sprite,
          images: [source.image_data_url],
          aspect_ratio: "3:4",
          image_size: "1.5K",
          ...(deps.model ? { model: deps.model() } : {}),
          background: "transparent",
          skip_archive: true,
        },
        { signal: controller.signal }
      )
      if (seq !== spriteSeq) return false
      if (generated.status !== "success" || !generated.url) {
        throw new Error(generated.message || generated.error_code || "小人资产生成失败")
      }
      const cleaned = await requestHd2dCleanSprite(
        deps.apiBase,
        { image_data_url: generated.url, mode: "single" },
        { signal: controller.signal }
      )
      if (seq !== spriteSeq) return false
      if (cleaned.mode !== "single" || !cleaned.image_url) {
        throw new Error("小人资产清洗失败")
      }
      sprite.imageUrl = cleaned.image_url
      sprite.palette = Array.isArray(cleaned.palette_hex) ? cleaned.palette_hex : []
      sprite.logicalSize = cleaned.logical_size || null
      sprite.status = "ready"
      deps.onGatewayRefresh?.()
      return true
    } catch (error: any) {
      if (seq !== spriteSeq) return false
      if (isAbortError(error) || controller.signal.aborted) {
        sprite.status = "idle"
        sprite.error = ""
        return false
      }
      sprite.status = "error"
      sprite.error = formatHd2dError(error)
      return false
    } finally {
      if (spriteAbort === controller) spriteAbort = null
    }
  }

  const generateTurnaround = async (): Promise<boolean> => {
    if (turnaround.status === "loading") return false
    if (poseChangedSinceExtract.value) {
      // 小人路资产仍是旧姿态产物，三视图不得拿过期 sprite 锚点静默出图
      turnaround.status = "error"
      turnaround.error = "姿态已切换，请先按新姿态重新生成小人资产，再生成角色三视图"
      return false
    }
    if (!sprite.status || sprite.status !== "ready" || !sprite.imageUrl) {
      turnaround.status = "error"
      turnaround.error = "请先完成小人路生成，再生成角色三视图"
      return false
    }
    if (!prompts.turnaround.trim()) {
      turnaround.status = "error"
      turnaround.error = "三视图 Prompt 为空"
      return false
    }
    resetRouteError("turnaround")
    turnaround.status = "loading"
    turnaround.frames = null
    turnaround.sheet3x1 = ""
    turnaround.sheet4x1 = ""
    turnaround.fallbackHint = ""
    const controller = new AbortController()
    turnaroundAbort = controller
    const seq = ++turnaroundSeq
    try {
      const generated = await requestHd2dGenerate(
        deps.apiBase,
        {
          prompt: prompts.turnaround,
          images: [sprite.imageUrl],
          aspect_ratio: "16:9",
          image_size: "1.5K",
          ...(deps.model ? { model: deps.model() } : {}),
          background: "transparent",
          skip_archive: true,
        },
        { signal: controller.signal }
      )
      if (seq !== turnaroundSeq) return false
      if (generated.status !== "success" || !generated.url) {
        throw new Error(generated.message || generated.error_code || "三视图生成失败")
      }
      const cleaned: Hd2dCleanSpriteResponse = await requestHd2dCleanSprite(
        deps.apiBase,
        { image_data_url: generated.url, mode: "turnaround" },
        { signal: controller.signal }
      )
      if (seq !== turnaroundSeq) return false
      if (cleaned.mode !== "turnaround") throw new Error("三视图清洗模式异常")
      turnaround.frames = cleaned.frames
      turnaround.sheet3x1 = cleaned.sheet_3x1_url
      turnaround.sheet4x1 = cleaned.sheet_4x1_url
      turnaround.cellSize = cleaned.cell_size || null
      turnaround.palette = Array.isArray(cleaned.palette_hex) ? cleaned.palette_hex : []
      turnaround.splitConfidence = cleaned.split_confidence === "fallback" ? "fallback" : "auto"
      turnaround.fallbackHint =
        cleaned.split_confidence === "fallback"
          ? "三视图自动分帧置信度较低，已按兜底切分；如结果不理想可重新生成"
          : ""
      turnaround.status = "ready"
      deps.onGatewayRefresh?.()
      return true
    } catch (error: any) {
      if (seq !== turnaroundSeq) return false
      if (isAbortError(error) || controller.signal.aborted) {
        turnaround.status = "idle"
        turnaround.error = ""
        return false
      }
      turnaround.status = "error"
      turnaround.error = formatHd2dError(error)
      return false
    } finally {
      if (turnaroundAbort === controller) turnaroundAbort = null
    }
  }

  const retryDiorama = async (): Promise<boolean> => {
    if (diorama.status !== "error" && diorama.status !== "ready") return false
    return generateDiorama()
  }

  const retrySprite = async (): Promise<boolean> => {
    if (sprite.status !== "error" && sprite.status !== "ready") return false
    return generateSprite()
  }

  /** 一键直跑：Prompt 未提取或姿态已切换导致过期时先 extract；已提取则按当前可编辑文本直接双路 */
  const runAll = async (): Promise<boolean> => {
    if (extractStatus.value !== "ready" || poseChangedSinceExtract.value) {
      const ok = await extractPrompts()
      if (!ok) return false
    }
    if (!canGenerateDiorama.value && !canGenerateSprite.value) return false
    await Promise.all([generateDiorama(), generateSprite()])
    return diorama.status === "ready" || sprite.status === "ready"
  }

  const restoreOriginalPrompts = () => {
    prompts.diorama = originalPrompts.diorama
    prompts.sprite = originalPrompts.sprite
    prompts.turnaround = originalPrompts.turnaround
  }

  const resetSource = () => {
    sourceCache = null
    sourceReady.value = false
    sourceFilename.value = ""
  }

  /** 图源变化时清空整条 HD-2D 状态，避免旧 Prompt / 旧成片串台 */
  const resetForSource = () => {
    cancelExtract()
    cancelRoute("diorama")
    cancelRoute("sprite")
    cancelRoute("turnaround")
    resetSource()
    extractStatus.value = "idle"
    extractError.value = ""
    extractedPoseMode.value = ""
    prompts.diorama = ""
    prompts.sprite = ""
    prompts.turnaround = ""
    originalPrompts.diorama = ""
    originalPrompts.sprite = ""
    originalPrompts.turnaround = ""
    Object.assign(diorama, createRoute())
    Object.assign(sprite, createSpriteRoute())
    Object.assign(turnaround, createTurnaroundRoute())
  }

  const dispose = () => {
    cancelExtract()
    cancelRoute("diorama")
    cancelRoute("sprite")
    cancelRoute("turnaround")
    resetSource()
  }

  return {
    // 状态
    extractStatus,
    extractError,
    prompts,
    originalPrompts,
    lightingHint,
    sourceFilename,
    sourceReady,
    followSourceAspect,
    poseMode,
    extractedPoseMode,
    dioramaAspectRatio,
    diorama,
    sprite,
    turnaround,
    // 计算态
    canGenerateDiorama,
    canGenerateSprite,
    canGenerateTurnaround,
    canRunAll,
    poseChangedSinceExtract,
    // 方法
    extractPrompts,
    generateDiorama,
    generateSprite,
    generateTurnaround,
    retryDiorama,
    retrySprite,
    runAll,
    restoreOriginalPrompts,
    cancelExtract,
    cancelRoute,
    resetSource,
    resetForSource,
    dispose,
  }
}

export type Hd2dPipelineApi = ReturnType<typeof useHd2dPipeline>

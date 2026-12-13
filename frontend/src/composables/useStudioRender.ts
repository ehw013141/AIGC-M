/* ==========================================================================
 * 正向生图渲染链路 composable（Batch B / 域②）
 *
 * 承载：/api/generate 请求、loading 互斥、AbortController 取消、计时器、
 *       渲染阶段进度文案、成片 / 归档结果状态。
 *
 * 边界：不直接持有衍生管线；「A 面重绘自动清残留衍生图」不变量通过
 *       setDerivativeHooks 注入（isBusy / resetOnSuccess）保持 100% 原语义。
 * ========================================================================== */

import { computed, onUnmounted, ref, type Ref } from "vue"
import { buildRenderError, type RenderErrorState } from "../utils/renderErrors"
import { gatewayHeaders } from "./useGatewayConfig"
import type { PromptStage, StudioFormState } from "./useStudioForm"

export interface ModelMeta {
  protocolLabel: string
  estSeconds: number
  speedTag: string
}

export interface LoadingStageInfo {
  step: number
  title: string
  sub: string
}

/** 衍生管线互斥 / 成功钩子（避免与 useDerivativePipeline 形成循环依赖） */
export interface DerivativeHooks {
  isBusy: () => boolean
  resetOnSuccess: () => void
}

export interface StudioRenderDeps {
  apiBase: string
  formState: StudioFormState
  globalConfig: Ref<any>
  refImages: Ref<string[]>
  currentManifest: Ref<any>
  /** 当前生效的草稿提示词 */
  draftPrompt: Ref<string>
  activeStage: Ref<PromptStage>
  compiledBlueprint: Ref<string>
  resolvedPixelBadge: Ref<string>
  galleryRefreshKey: Ref<number>
  buildRenderMetadata: () => Record<string, any>
  fetchGatewayOverview: () => Promise<void>
}

export interface StudioRenderApi {
  loading: Ref<boolean>
  generatedImage: Ref<string | null>
  renderError: Ref<RenderErrorState | null>
  elapsedSeconds: Ref<number>
  lastRenderDuration: Ref<string>
  lastRenderedModel: Ref<string>
  lastArchivedPath: Ref<string>
  lastArchivedFilename: Ref<string>
  currentModelMeta: Ref<ModelMeta>
  modelShortBadge: Ref<string>
  providerBrand: Ref<string>
  loadingProgressPercent: Ref<number>
  loadingStageInfo: Ref<LoadingStageInfo>
  startTimer: () => void
  stopTimer: () => void
  handleGenerate: () => Promise<void>
  cancelGeneration: () => void
  switchModelAndRetry: (targetModelId: string) => void
  setDerivativeHooks: (hooks: DerivativeHooks) => void
}

export function useStudioRender(deps: StudioRenderDeps): StudioRenderApi {
  const { apiBase, formState } = deps

  // 画布与生图状态
  const loading = ref(false)
  const generatedImage = ref<string | null>(null)
  const lastRenderDuration = ref<string>("")
  const lastRenderedModel = ref<string>("")
  const lastArchivedPath = ref<string>("")
  const lastArchivedFilename = ref<string>("")

  // 计时器与中止控制器
  const elapsedSeconds = ref<number>(0)
  let timerInterval: ReturnType<typeof setInterval> | null = null
  let activeAbortController: AbortController | null = null

  // 衍生管线钩子：默认空实现，由 App 在管线创建后注入（handleGenerate 前必定完成）
  let derivativeHooks: DerivativeHooks = {
    isBusy: () => false,
    resetOnSuccess: () => {},
  }
  const setDerivativeHooks = (hooks: DerivativeHooks) => {
    derivativeHooks = hooks
  }

  // 全方位错误诊断系统
  const renderError = ref<RenderErrorState | null>(null)

  const startTimer = () => {
    stopTimer()
    elapsedSeconds.value = 0
    timerInterval = setInterval(() => {
      elapsedSeconds.value = Number((elapsedSeconds.value + 0.1).toFixed(1))
    }, 100)
  }

  const stopTimer = () => {
    if (timerInterval) {
      clearInterval(timerInterval)
      timerInterval = null
    }
  }

  const currentModelMeta = computed<ModelMeta>(() => {
    const m = String(formState.model || "").toLowerCase()
    if (m.startsWith("minimax")) {
      return {
        protocolLabel: "MiniMax 开放平台 · /v1/images",
        estSeconds: 15,
        speedTag: "H3 Image",
      }
    }
    // Doubao Seedream 5.5（Agent Plan 专属端点）及自定义方舟接入点
    return {
      protocolLabel: "Volcengine Ark Agent Plan · /api/plan/v3",
      estSeconds: 35,
      speedTag: "旗舰精修 (~30s)",
    }
  })

  const modelShortBadge = computed(() => {
    const m = String(formState.model || "").toLowerCase()
    if (m.startsWith("minimax")) return "H3 Image"
    if (m.includes("5-0-pro") || m.includes("5.0-pro")) return "5.0 Pro"
    if (m.includes("5-0-flash") || m.includes("5.0-flash")) return "5.0 Flash"
    if (m.includes("5-5") || m.includes("5.5")) return "5.5"
    return "Ark"
  })

  // 顶栏 / 加载文案用的引擎品牌名（不改变任何请求参数）
  const providerBrand = computed(() =>
    String(formState.model || "").toLowerCase().startsWith("minimax") ? "MiniMax" : "火山方舟 Agent Plan"
  )

  const loadingProgressPercent = computed(() => {
    const est = currentModelMeta.value.estSeconds || 30
    const ratio = (elapsedSeconds.value / est) * 100
    if (ratio < 85) return Math.min(85, Math.max(6, Math.round(ratio)))
    // 超过预估时间后缓慢逼近 98%
    return Math.min(98, Math.round(85 + (ratio - 85) * 0.15))
  })

  const loadingStageInfo = computed<LoadingStageInfo>(() => {
    const s = elapsedSeconds.value
    if (s < 2.5) {
      return {
        step: 1,
        title: "正在编译三维人体几何与光影物理蓝图…",
        sub: "注入景别裁切锁 (Crop Lock)、面料张力与真实皮肤微纹理约束",
      }
    }
    if (s < 6.5) {
      return {
        step: 2,
        title: `正在连接${providerBrand.value}生图网关 (${currentModelMeta.value.protocolLabel})…`,
        sub: `目标模型：${formState.model} · ${formState.aspect_ratio} (${deps.resolvedPixelBadge.value})`,
      }
    }
    if (loadingProgressPercent.value < 88) {
      return {
        step: 3,
        title: "上游扩散与深度视觉推理渲染中…",
        sub: `${providerBrand.value} ${providerBrand.value === "MiniMax" ? formState.model.replace(/^MiniMax-?/i, "MiniMax ") : "Doubao Seedream"} 正在合成主体光影、材质纹理与景深细节`,
      }
    }
    return {
      step: 4,
      title: "正在拉取高清原图并注入永久 Base64 数据流…",
      sub: "消除 24 小时临时链接过期风险，即将呈现最终成片",
    }
  })

  // 中止当前生图等待
  const cancelGeneration = () => {
    if (activeAbortController) {
      activeAbortController.abort()
      activeAbortController = null
    }
    loading.value = false
    stopTimer()
  }

  // --- 核心动作 2: 生成图片 (Generate) ---
  const handleGenerate = async () => {
    if (loading.value || derivativeHooks.isBusy()) return
    loading.value = true
    renderError.value = null
    startTimer()

    activeAbortController = new AbortController()

    try {
      // 归档导入可能带回已下架的旧模型 ID：不在当前清单内则回落到首个模型，避免后端 400
      const availableModels = deps.globalConfig.value?.models || []
      if (
        availableModels.length > 0 &&
        !availableModels.some((m: any) => m.id === formState.model)
      ) {
        formState.model = availableModels[0].id
      }

      const promptToSend =
        deps.activeStage.value === "compiled" && deps.compiledBlueprint.value
          ? deps.compiledBlueprint.value
          : deps.draftPrompt.value

      const res = await fetch(`${apiBase}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...gatewayHeaders() },
        signal: activeAbortController.signal,
        body: JSON.stringify({
          prompt: promptToSend,
          model: formState.model,
          aspect_ratio: formState.aspect_ratio,
          image_size: formState.image_size,
          images: deps.refImages.value,
          style_config: deps.currentManifest.value?.controller,
          disable_backend_physics: true,
          metadata: deps.buildRenderMetadata(),
        }),
      })

      let data: any = null
      const rawText = await res.text()
      try {
        data = rawText ? JSON.parse(rawText) : null
      } catch {
        data = null
      }

      if (!res.ok) {
        renderError.value = buildRenderError(
          data?.error_code,
          data?.message || `上游或后端返回 HTTP ${res.status} 错误`,
          data?.detail || rawText,
          res.status
        )
        return
      }

      if (data?.status === "success" && data?.url) {
        // A 面重新生成后无条件清理残留 B 面与文案，避免错配
        derivativeHooks.resetOnSuccess()
        generatedImage.value = data.url
        lastRenderDuration.value = `${elapsedSeconds.value.toFixed(1)}s`
        lastRenderedModel.value = formState.model
        lastArchivedPath.value = data.archived_path || ""
        lastArchivedFilename.value = data.filename || ""
        // 新成品已归档：通知作品库下次打开时重新拉取
        deps.galleryRefreshKey.value++
        if (data.final_prompt) {
          deps.compiledBlueprint.value = data.final_prompt
        }
        void deps.fetchGatewayOverview()
        return
      }

      renderError.value = buildRenderError(
        data?.error_code,
        data?.message || "未返回有效图片数据",
        data?.detail || rawText,
        data?.http_status
      )
    } catch (e: any) {
      if (e?.name === "AbortError") {
        return
      }
      const msg = e?.message ? String(e.message) : String(e)
      renderError.value = buildRenderError("NETWORK_ERROR", undefined, msg)
    } finally {
      loading.value = false
      stopTimer()
      activeAbortController = null
    }
  }

  // 一键切换模型并立即重试（供错误诊断卡片快捷调用）
  const switchModelAndRetry = (targetModelId: string) => {
    formState.model = targetModelId
    void handleGenerate()
  }

  onUnmounted(() => {
    stopTimer()
    activeAbortController?.abort()
    activeAbortController = null
  })

  return {
    loading,
    generatedImage,
    renderError,
    elapsedSeconds,
    lastRenderDuration,
    lastRenderedModel,
    lastArchivedPath,
    lastArchivedFilename,
    currentModelMeta,
    modelShortBadge,
    providerBrand,
    loadingProgressPercent,
    loadingStageInfo,
    startTimer,
    stopTimer,
    handleGenerate,
    cancelGeneration,
    switchModelAndRetry,
    setDerivativeHooks,
  }
}

/* ==========================================================================
 * 衍生管线（AB 反差 / 2D 拼豆 / 小红书文案）
 *
 * 设计约束：
 * - 入参一律经 getter 注入，本管线对 formState / refImages 只读，绝不回写正向字段；
 * - 衍生请求与正向生图互斥（derivativeLoading ↔ isPrimaryLoading）；
 * - AbortController + requestSeq 代次，防止在途响应脏写新一轮状态；
 * - 源图（A 面 / 上传图）在开跑前锁存，跑完不再读实时 generatedImage。
 * ========================================================================== */

import { computed, onUnmounted, ref } from "vue"
import { findPromptEffect } from "../config/promptEffects"
import {
  downloadImageUri,
  getDownloadFilename as buildDownloadFilename,
} from "../utils/imageUtils"
import { gatewayHeaders } from "./useGatewayConfig"
import { resolveGalleryMediaDataUrl } from "../utils/galleryMedia"

export type DerivativeType = "contrast_b" | "pixel_bead" | ""
export type DerivativeSource = "canvas" | "upload" | "history"

/** 历史图源（作品库内部坐标；dataUrl 可选，缺省时运行期按坐标回源解析） */
export interface DerivativeHistorySource {
  date_folder: string
  filename: string
  dataUrl?: string
}

export type DerivativePresetOption = {
  id: string
  label: string
  desc?: string
  value?: string
}
export type DerivativePresetTab = {
  tab: string
  label: string
  options: DerivativePresetOption[]
}

const PIXEL_BEAD_EFFECT_ID = "pixel-bead"

export interface DerivativePipelineDeps {
  /** 后端基地址 */
  apiBase: string
  /** 正向表单状态（只读） */
  formState: Record<string, any>
  /** 左栏参考垫图（只读） */
  refImages: () => string[]
  /** 当前画布成片 */
  generatedImage: () => string | null
  /** 成片归档文件名 */
  lastArchivedFilename: () => string
  /** 成片归档路径 */
  lastArchivedPath: () => string
  /** 当前风格 manifest */
  currentManifest: () => any
  /** 当前 A 面提示词 */
  resolvePrompt: () => string
  /** 正向归档元数据构建器（A/B 共用） */
  buildRenderMetadata: () => Record<string, any>
  /** 网关用量刷新 */
  onGatewayRefresh: () => void
  /** 正向 loading getter（互斥判定） */
  isPrimaryLoading: () => boolean
  /** 短标签（scene / clothing / pose / shot_type） */
  getShortLabel: (slotKey: string) => string
}

/** 在 buildDownloadFilename("") 的扩展名之前插入后缀 */
const withSuffix = (filename: string, suffix: string): string => {
  const base = filename || buildDownloadFilename("")
  const dot = base.lastIndexOf(".")
  if (dot <= 0) return `${base}${suffix}`
  return `${base.slice(0, dot)}${suffix}${base.slice(dot)}`
}

const loadImageElement = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error("图片加载失败"))
    img.src = src
  })

export function useDerivativePipeline(deps: DerivativePipelineDeps) {
  // ==================== 衍生任务通用状态 ====================
  const derivativeLoading = ref(false)
  const derivativeType = ref<DerivativeType>("")
  const derivativeImage = ref<string | null>(null)
  const derivativeFilename = ref("")
  const derivativeArchivedPath = ref("")
  const derivativeLabel = ref("")
  const derivativeStage = ref("")
  const derivativeElapsed = ref(0)
  const derivativeError = ref("")
  /** B 面 / 拼豆的最终提示词（xhs 复用） */
  const derivativePrompt = ref("")

  // ==================== 锁存的源图（对比态左图） ====================
  const sourceImage = ref<string | null>(null)
  const sourceFilename = ref("")
  const sourceArchivedPath = ref("")
  const sourcePrompt = ref("")
  const sourceSceneLabel = ref("")
  const sourceClothingLabel = ref("")
  const sourcePoseLabel = ref("")

  // ==================== 浮层配方与源图选择 ====================
  const activeRecipe = ref<"contrast_b" | "pixel_bead">("contrast_b")
  /** -1 表示「当前成片」，>=0 表示左栏第 N 张上传图 */
  const uploadSourceIndex = ref<number>(-1)

  // ==================== 历史图源覆盖（作品库历史图） ====================
  /** 设置后 AB 反差 / 2D 拼豆 / 看图说话优先以该历史作品图为源；null 回落当前画布 */
  const historySource = ref<DerivativeHistorySource | null>(null)

  /** 设置 / 清除历史图源；非法坐标一律回落 null，不保留脏状态 */
  const setHistorySource = (source: DerivativeHistorySource | null): void => {
    if (!source) {
      historySource.value = null
      return
    }
    const dateFolder = String(source.date_folder || "").trim()
    const filename = String(source.filename || "").trim()
    if (!dateFolder || !filename) {
      historySource.value = null
      return
    }
    const dataUrl = String(source.dataUrl || "").trim()
    historySource.value = { date_folder: dateFolder, filename, ...(dataUrl ? { dataUrl } : {}) }
  }

  /** 供看图说话（CopywritingPanel）使用的内部坐标 */
  const historyGalleryRef = computed<{ date_folder: string; filename: string } | null>(() =>
    historySource.value
      ? { date_folder: historySource.value.date_folder, filename: historySource.value.filename }
      : null
  )

  // ==================== AB 母版预设 ====================
  const contrastPresetTabs = ref<DerivativePresetTab[]>([])
  const contrastPresetTab = ref<string>("eat")
  const contrastSelectedId = ref<string>("")
  const contrastCustomText = ref<string>("")

  const selectedContrastMaster = computed<DerivativePresetOption | null>(() => {
    const tab = contrastPresetTabs.value.find(t => t.tab === contrastPresetTab.value)
    const options = Array.isArray(tab?.options) ? tab!.options : []
    return options.find((o: DerivativePresetOption) => o.id === contrastSelectedId.value) || null
  })

  // ==================== 看图说话就绪态（AB 反差双拍归档完成） ====================
  const xhsReady = computed(
    () =>
      derivativeType.value === "contrast_b" &&
      Boolean(sourceArchivedPath.value) &&
      Boolean(derivativeArchivedPath.value)
  )

  // ==================== 计时器 / 中止 / 代次 ====================
  let derivativeTimer: ReturnType<typeof setInterval> | null = null
  let derivativeAbortController: AbortController | null = null
  let requestSeq = 0

  const startDerivativeTimer = () => {
    stopDerivativeTimer()
    derivativeElapsed.value = 0
    derivativeTimer = setInterval(() => {
      derivativeElapsed.value = Number((derivativeElapsed.value + 0.1).toFixed(1))
    }, 100)
  }

  const stopDerivativeTimer = () => {
    if (derivativeTimer) {
      clearInterval(derivativeTimer)
      derivativeTimer = null
    }
  }

  /** 进入衍生请求前的统一互斥判定 */
  const canStartDerivative = (): boolean => {
    if (derivativeLoading.value) return false
    if (deps.isPrimaryLoading()) {
      derivativeError.value = "正向成片生成中，请稍候再试"
      return false
    }
    return true
  }

  /** 解析衍生源图：历史图（已缓存 dataUrl / 坐标回源）优先，否则回落当前画布 */
  const resolveSourceImage = async (
    history: DerivativeHistorySource | null,
    signal?: AbortSignal
  ): Promise<{ image: string; filename: string; archivedPath: string }> => {
    if (history) {
      const image =
        history.dataUrl || (await resolveGalleryMediaDataUrl(history, deps.apiBase, { signal }))
      return {
        image,
        filename: history.filename,
        archivedPath: `output/${history.date_folder}/${history.filename}`,
      }
    }
    return {
      image: deps.generatedImage() || "",
      filename: deps.lastArchivedFilename(),
      archivedPath: deps.lastArchivedPath(),
    }
  }

  // ==================== AB 母版预设拉取 ====================
  const fetchContrastBPresets = async () => {
    try {
      const res = await fetch(`${deps.apiBase}/api/contrast-b/presets`)
      const data = await res.json()
      if (data?.status === "success" && Array.isArray(data.tabs) && data.tabs.length > 0) {
        contrastPresetTabs.value = data.tabs
        if (!data.tabs.some((t: DerivativePresetTab) => t.tab === contrastPresetTab.value)) {
          contrastPresetTab.value = data.tabs[0].tab
        }
      }
    } catch (e) {
      console.warn("contrast-B presets unavailable", e)
    }
  }

  // ==================== AB 反差双拍（两段式静默链路） ====================
  const runContrastB = async (master: DerivativePresetOption | null, customZh: string) => {
    if (!canStartDerivative()) return
    const history = historySource.value
    const custom = String(customZh || "").trim()
    if (!master && !custom) {
      derivativeError.value = "请先选择一个母版，或输入一句话描述"
      return
    }

    const lockedAPrompt = deps.resolvePrompt()

    derivativeType.value = "contrast_b"
    derivativeLoading.value = true
    derivativeError.value = ""
    derivativeImage.value = null
    derivativeFilename.value = ""
    derivativeArchivedPath.value = ""
    derivativeLabel.value = master?.label || custom || "B 面"
    derivativePrompt.value = ""
    derivativeStage.value = history ? "读取历史图源" : "编译 B 面提示词"
    startDerivativeTimer()

    const controller = new AbortController()
    derivativeAbortController = controller
    const seq = ++requestSeq

    try {
      // 源图解析：历史图优先（坐标 → data URL），否则回落当前画布
      const resolved = await resolveSourceImage(history, controller.signal)
      if (seq !== requestSeq) return
      if (!resolved.image) {
        derivativeError.value = history ? "历史图源读取失败，请重新选择" : "请先生成 A 面图片"
        return
      }
      const lockedAImage = resolved.image
      const lockedAFilename = resolved.filename

      // 开跑前锁存源图（跑完不得再读实时 generatedImage）
      sourceImage.value = lockedAImage
      sourceFilename.value = lockedAFilename
      sourceArchivedPath.value = resolved.archivedPath
      sourcePrompt.value = lockedAPrompt
      sourceSceneLabel.value = deps.getShortLabel("scene")
      sourceClothingLabel.value = deps.getShortLabel("clothing")
      sourcePoseLabel.value = deps.getShortLabel("pose")
      derivativeStage.value = "编译 B 面提示词"

      const compileRes = await fetch(`${deps.apiBase}/api/prior/compile-contrast-b`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...gatewayHeaders() },
        signal: controller.signal,
        body: JSON.stringify({
          a_prompt: lockedAPrompt,
          preset_id: master?.id || "",
          preset_value: master?.value || "",
          preset_label: master?.label || "",
          custom_zh: custom,
          shot_type: deps.getShortLabel("shot_type"),
          scene: deps.getShortLabel("scene"),
          wardrobe: deps.getShortLabel("clothing"),
        }),
      })
      const compileData = await compileRes.json().catch(() => null)
      if (seq !== requestSeq) return
      if (compileData?.status !== "success" || !compileData?.prompt) {
        derivativeError.value =
          compileData?.reason || compileData?.message || "B 面提示词编译失败，请重试"
        return
      }

      derivativePrompt.value = compileData.prompt
      derivativeStage.value = "生成 B 面图像"

      const genRes = await fetch(`${deps.apiBase}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...gatewayHeaders() },
        signal: controller.signal,
        body: JSON.stringify({
          // 正向链路已取消特效拼装，B 面同样直传编译结果
          prompt: compileData.prompt,
          model: deps.formState.model,
          aspect_ratio: deps.formState.aspect_ratio,
          image_size: deps.formState.image_size,
          images: [...deps.refImages().slice(0, 9), lockedAImage],
          style_config: deps.currentManifest()?.controller,
          disable_backend_physics: true,
          metadata: {
            ...deps.buildRenderMetadata(),
            paired_a_filename: lockedAFilename,
            contrast_b: {
              preset_id: master?.id || "",
              preset_label: master?.label || custom,
              mode: custom ? "custom" : "preset",
            },
            derivative_type: "contrast_b",
            parent_filename: lockedAFilename || "",
          },
        }),
      })

      let genData: any = null
      const genText = await genRes.text()
      try {
        genData = genText ? JSON.parse(genText) : null
      } catch {
        genData = null
      }
      if (seq !== requestSeq) return

      if (!genRes.ok || genData?.status !== "success" || !genData?.url) {
        derivativeError.value =
          genData?.message || genData?.detail || `B 面生成失败（HTTP ${genRes.status}）`
        return
      }

      derivativeImage.value = genData.url
      derivativeFilename.value = genData.filename || ""
      derivativeArchivedPath.value = genData.archived_path || ""
      derivativeStage.value = "已生成"
      deps.onGatewayRefresh()
    } catch (e: any) {
      if (seq !== requestSeq) return
      if (e?.name === "AbortError") {
        derivativeError.value = "已取消本次衍生生成"
        return
      }
      derivativeError.value = e?.message ? String(e.message) : String(e)
    } finally {
      if (seq === requestSeq) {
        derivativeLoading.value = false
        stopDerivativeTimer()
      }
      if (derivativeAbortController === controller) derivativeAbortController = null
    }
  }

  // ==================== 2D 拼豆（单图源，独立提示词） ====================
  const runPixelBead = async (source: DerivativeSource) => {
    if (!canStartDerivative()) return
    const fx = findPromptEffect(PIXEL_BEAD_EFFECT_ID)
    if (!fx) {
      derivativeError.value = "拼豆预设缺失，无法生成"
      return
    }
    const history = source === "history" ? historySource.value : null
    if (source === "history" && !history) {
      derivativeError.value = "请先选择一张历史图"
      return
    }

    derivativeType.value = "pixel_bead"
    derivativeLoading.value = true
    derivativeError.value = ""
    derivativeImage.value = null
    derivativeFilename.value = ""
    derivativeArchivedPath.value = ""
    derivativeLabel.value = "2D 拼豆"
    derivativePrompt.value = fx.promptBlock
    derivativeStage.value = source === "history" ? "读取历史图源" : "生成 2D 拼豆图像"
    startDerivativeTimer()

    const controller = new AbortController()
    derivativeAbortController = controller
    const seq = ++requestSeq

    // 分辨率回落只作用于本次请求参数，不回写 formState
    const requestedSize =
      deps.formState.image_size === "2K" ? fx.preferredImageSize : deps.formState.image_size

    try {
      let lockedSource = ""
      let lockedFilename = ""
      let lockedPath = ""
      if (source === "history" && history) {
        lockedSource =
          history.dataUrl ||
          (await resolveGalleryMediaDataUrl(history, deps.apiBase, { signal: controller.signal }))
        lockedFilename = history.filename
        lockedPath = `output/${history.date_folder}/${history.filename}`
      } else if (source === "canvas") {
        lockedSource = deps.generatedImage() || ""
        lockedFilename = deps.lastArchivedFilename()
        lockedPath = deps.lastArchivedPath()
        if (!lockedSource) {
          derivativeError.value = "请先生成画布成片，或选择一张上传图"
          return
        }
      } else {
        const pool = deps.refImages()
        const idx = uploadSourceIndex.value
        lockedSource = pool[idx] || ""
        if (!lockedSource) {
          derivativeError.value = "请先选择一张上传图"
          return
        }
      }
      if (seq !== requestSeq) return

      // 锁存源图，供对比态左图使用
      sourceImage.value = lockedSource
      sourceFilename.value = lockedFilename
      sourceArchivedPath.value = lockedPath
      sourcePrompt.value = deps.resolvePrompt()
      sourceSceneLabel.value = deps.getShortLabel("scene")
      sourceClothingLabel.value = deps.getShortLabel("clothing")
      sourcePoseLabel.value = deps.getShortLabel("pose")
      derivativeStage.value = "生成 2D 拼豆图像"

      const res = await fetch(`${deps.apiBase}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...gatewayHeaders() },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: fx.promptBlock,
          model: deps.formState.model,
          aspect_ratio: deps.formState.aspect_ratio,
          image_size: requestedSize,
          images: [lockedSource],
          style_config: deps.currentManifest()?.controller,
          disable_backend_physics: true,
          metadata: {
            ...deps.buildRenderMetadata(),
            derivative_type: "pixel_bead",
            // 与 AB 一致的锁存语义：用开跑前锁存的文件名，不读实时归档字段
            parent_filename: source === "upload" ? "" : lockedFilename,
          },
        }),
      })

      let data: any = null
      const rawText = await res.text()
      try {
        data = rawText ? JSON.parse(rawText) : null
      } catch {
        data = null
      }
      if (seq !== requestSeq) return

      if (!res.ok || data?.status !== "success" || !data?.url) {
        derivativeError.value =
          data?.message || data?.detail || `拼豆生成失败（HTTP ${res.status}）`
        return
      }

      derivativeImage.value = data.url
      derivativeFilename.value = data.filename || ""
      derivativeArchivedPath.value = data.archived_path || ""
      derivativeStage.value = "已生成"
      deps.onGatewayRefresh()
    } catch (e: any) {
      if (seq !== requestSeq) return
      if (e?.name === "AbortError") {
        derivativeError.value = "已取消本次衍生生成"
        return
      }
      derivativeError.value = e?.message ? String(e.message) : String(e)
    } finally {
      if (seq === requestSeq) {
        derivativeLoading.value = false
        stopDerivativeTimer()
      }
      if (derivativeAbortController === controller) derivativeAbortController = null
    }
  }

  const cancelDerivative = () => {
    requestSeq += 1
    if (derivativeAbortController) {
      derivativeAbortController.abort()
      derivativeAbortController = null
    }
    derivativeLoading.value = false
    stopDerivativeTimer()
    derivativeError.value = "已取消本次衍生生成"
  }

  // ==================== 回退单图 / 通用导出 ====================
  const backToSingle = () => {
    derivativeType.value = ""
    derivativeImage.value = null
    derivativeFilename.value = ""
    derivativeArchivedPath.value = ""
    derivativeError.value = ""
    derivativeLabel.value = ""
    derivativePrompt.value = ""
    derivativeStage.value = ""
    derivativeElapsed.value = 0
    sourceImage.value = null
    sourceFilename.value = ""
    sourceArchivedPath.value = ""
    sourcePrompt.value = ""
    sourceSceneLabel.value = ""
    sourceClothingLabel.value = ""
    sourcePoseLabel.value = ""
  }

  /** 拼图导出（左右并排合成为一张）后缀 */
  const collageSuffix = () =>
    derivativeType.value === "pixel_bead" ? "_pixel_collage" : "_AB_collage"

  /** 单图下载（衍生侧那一张）后缀，不带 collage 语义 */
  const singleDownloadSuffix = () =>
    derivativeType.value === "pixel_bead" ? "_pixel" : "_AB_B"

  const downloadBoth = async () => {
    const left = sourceImage.value || deps.generatedImage()
    if (!left || !derivativeImage.value) return
    await downloadImageUri(
      left,
      sourceFilename.value || buildDownloadFilename("")
    )
    await new Promise(r => setTimeout(r, 180))
    await downloadImageUri(
      derivativeImage.value,
      derivativeFilename.value || withSuffix(buildDownloadFilename(""), singleDownloadSuffix())
    )
  }

  const exportCollage = async () => {
    const left = sourceImage.value || deps.generatedImage()
    const right = derivativeImage.value
    if (!left || !right) {
      derivativeError.value = "源图或衍生图缺失，无法导出拼图"
      return
    }
    derivativeError.value = ""
    try {
      const [imgA, imgB] = await Promise.all([
        loadImageElement(left),
        loadImageElement(right),
      ])
      const gap = 24
      const w1 = imgA.naturalWidth || imgA.width
      const h1 = imgA.naturalHeight || imgA.height
      const w2 = imgB.naturalWidth || imgB.width
      const h2 = imgB.naturalHeight || imgB.height
      if (!w1 || !h1 || !w2 || !h2) throw new Error("图片尺寸无效")

      const canvas = document.createElement("canvas")
      canvas.width = w1 + w2 + gap
      canvas.height = Math.max(h1, h2)
      const ctx = canvas.getContext("2d")
      if (!ctx) throw new Error("画布不可用")

      ctx.fillStyle = "#f8fafc"
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(imgA, 0, Math.round((canvas.height - h1) / 2), w1, h1)
      ctx.drawImage(imgB, w1 + gap, Math.round((canvas.height - h2) / 2), w2, h2)

      await downloadImageUri(
        canvas.toDataURL("image/png"),
        withSuffix(buildDownloadFilename(""), collageSuffix())
      )
    } catch (e: any) {
      derivativeError.value = `拼图导出失败：${e?.message ? String(e.message) : String(e)}`
    }
  }

  // ==================== 看图说话 ====================
  // 文案生成已整体迁至 CopywritingPanel（/api/prior/image-story），
  // 此处仅保留 xhsReady 供画布底栏入口可用性判断，不再发起 xhs-copy 请求。

  onUnmounted(() => {
    requestSeq += 1
    if (derivativeAbortController) {
      derivativeAbortController.abort()
      derivativeAbortController = null
    }
    stopDerivativeTimer()
  })

  return {
    // 衍生任务
    derivativeLoading,
    derivativeType,
    derivativeImage,
    derivativeFilename,
    derivativeArchivedPath,
    derivativeLabel,
    derivativeStage,
    derivativeElapsed,
    derivativeError,
    derivativePrompt,
    // 锁存源图
    sourceImage,
    sourceFilename,
    sourceArchivedPath,
    sourcePrompt,
    sourceSceneLabel,
    sourceClothingLabel,
    sourcePoseLabel,
    // 浮层配方与源图选择
    activeRecipe,
    uploadSourceIndex,
    // 历史图源（作品库历史图）
    historySource,
    setHistorySource,
    historyGalleryRef,
    // AB 母版预设
    contrastPresetTabs,
    contrastPresetTab,
    contrastSelectedId,
    contrastCustomText,
    selectedContrastMaster,
    // 看图说话就绪态
    xhsReady,
    // 方法
    fetchContrastBPresets,
    runContrastB,
    runPixelBead,
    cancelDerivative,
    backToSingle,
    downloadBoth,
    exportCollage,
  }
}

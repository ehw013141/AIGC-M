/* ==========================================================================
 * Phase 3A Core 常驻底座态（COM-1）
 *
 * 职责边界：
 * - 只承载「跨插件包共用」的底座状态：01 拟真/抓拍、02 摄影参数、03 妆造/光影/镜头词库、
 *   04 垫图与人脸人设、05 痕迹/特效/姿态词库，以及 model / story_tones / contrast_b 配置；
 * - 经 GET /api/core 初始化一次（幂等），切包时绝不重置、绝不重建本层对象；
 * - 不持有任何包内资产（sets / wardrobe / scenes / selectedSetId 等），那些属于 usePackSession。
 *
 * 字段真源：api/packs_api.py::get_core 返回 {global, core, faces, story_tones}，
 * 类型见 src/types/packs.ts::CorePayload。
 * ========================================================================== */

import { reactive, ref } from "vue"
import type { CorePayload } from "../types/packs"
import {
  createEmptyTraces,
  type EnvironmentalTracesSelection,
} from "../prompt/builders/photography/traces"
import type { CaptureMode } from "../prompt/builders/photography/engine"
import { DEFAULT_COMPOSITIONS, EXPRESSION_OPTIONS } from "../config/studioOptions"
import { NO_EFFECT_ID } from "../config/promptEffects"
import { resolveApiBase } from "./apiBase"

export interface CoreFormState {
  /** 基础配置：生图模型 */
  model: string
  /** 01 拟真档位 */
  realism_mode: "candid" | "raw" | "editorial"
  /** 01 抓拍视角 */
  capture_mode: CaptureMode
  /** 02 画面比例 */
  aspect_ratio: string
  /** 02 分辨率档位 */
  image_size: string
  /** 02 景别 */
  shot_type: string
  /** 02 构图法则 */
  composition: string
  /** 02 体型 */
  body_type: string
  /** 02 罩杯档位 */
  cup_size: string
  /** 02 机位高度 */
  camera_height: string
  /** 02 机位方向 */
  camera_direction: string
  /** 02 神态 */
  expression: string
  /** 02 发型解锁 */
  unlock_hairstyle: boolean
  /** 02 镜头策略（受控建议 / 自定义） */
  lens_policy: string
  /** 05 风格特效 id */
  prompt_effect: string
  /** 05 外界物理干扰与拟真痕迹 */
  environmental_traces: EnvironmentalTracesSelection
}

export interface CoreLibraries {
  /** 05 姿态词库 */
  pose: any[]
  /** 03 妆容词库 */
  makeup: any[]
  /** 03 光影词库 */
  lighting: any[]
  /** 03 镜头词库 */
  camera: any[]
  /** 基础配置：AB 反差 B 面母版 */
  contrast_b: any[]
}

export const createCoreFormState = (): CoreFormState => ({
  model: "doubao-seedream-5-5-261028",
  realism_mode: "candid",
  capture_mode: "third_person",
  aspect_ratio: "3:4",
  image_size: "1.5K",
  shot_type: "",
  composition: DEFAULT_COMPOSITIONS[0].value,
  body_type: "",
  cup_size: "",
  camera_height: "Eye-Level",
  camera_direction: "Three-Quarter",
  expression: EXPRESSION_OPTIONS[1].value,
  unlock_hairstyle: false,
  lens_policy: "suggest",
  prompt_effect: NO_EFFECT_ID,
  environmental_traces: createEmptyTraces(),
})

export interface CoreStateOptions {
  /** 后端基地址；不传则按 Vite 环境推导 */
  apiBase?: string
}

const asArray = (value: unknown): any[] => (Array.isArray(value) ? [...value] : [])

export function useCoreState(options: CoreStateOptions = {}) {
  const apiBase = resolveApiBase(options.apiBase)

  // -------------------- 原始载荷（CorePayload 结构） --------------------
  const globalConfig = ref<Record<string, any> | null>(null)
  const coreLibraries = reactive<CoreLibraries>({
    pose: [],
    makeup: [],
    lighting: [],
    camera: [],
    contrast_b: [],
  })
  const facePersonas = ref<any[]>([])
  const storyTones = ref<any[]>([])

  // -------------------- 01 / 02 / 05 表单底座 --------------------
  const coreForm = reactive<CoreFormState>(createCoreFormState())

  // -------------------- 04 垫图与人脸人设 --------------------
  const refImages = ref<string[]>([])
  const activeFaceId = ref("")
  const activeFaceName = ref("")

  // -------------------- 加载态 --------------------
  const loading = ref(false)
  const initialized = ref(false)
  const error = ref("")

  // 幂等：并发调用复用同一在途 Promise
  let inflight: Promise<CorePayload | null> | null = null

  const syncActiveFace = () => {
    if (!activeFaceId.value) {
      activeFaceName.value = ""
      return
    }
    const matched = facePersonas.value.find((f: any) => f?.id === activeFaceId.value)
    if (!matched) {
      activeFaceId.value = ""
      activeFaceName.value = ""
      return
    }
    activeFaceName.value = String(matched.name || "")
  }

  /** 选中人脸人设（id 不存在时清空，避免悬挂引用） */
  const setActiveFace = (faceId: string): any | null => {
    const target = facePersonas.value.find((f: any) => f?.id === String(faceId || "")) || null
    activeFaceId.value = target ? String(target.id) : ""
    activeFaceName.value = target ? String(target.name || "") : ""
    return target
  }

  const clearActiveFace = () => {
    activeFaceId.value = ""
    activeFaceName.value = ""
  }

  const applyCorePayload = (data: CorePayload) => {
    globalConfig.value = data.global && typeof data.global === "object" ? data.global : {}
    const core = data.core && typeof data.core === "object" ? data.core : {}
    coreLibraries.pose = asArray(core.pose)
    coreLibraries.makeup = asArray(core.makeup)
    coreLibraries.lighting = asArray(core.lighting)
    coreLibraries.camera = asArray(core.camera)
    coreLibraries.contrast_b = asArray(core.contrast_b)
    facePersonas.value = asArray(data.faces)
    storyTones.value = asArray(data.story_tones)
    // 人脸选择只在仍存在时保留，否则清空（不触碰垫图）
    syncActiveFace()
  }

  /** 当前状态的只读快照（已初始化时 loadCore 直接返回它） */
  const snapshotPayload = (): CorePayload => ({
    global: (globalConfig.value || {}) as Record<string, any>,
    core: {
      pose: [...coreLibraries.pose],
      makeup: [...coreLibraries.makeup],
      lighting: [...coreLibraries.lighting],
      camera: [...coreLibraries.camera],
      contrast_b: [...coreLibraries.contrast_b],
    },
    faces: [...facePersonas.value],
    story_tones: [...storyTones.value],
  })

  /**
   * 初始化底座（幂等）：已初始化且非 force 时直接返回；在途请求复用同一 Promise。
   * 失败时返回 null 并写入 error，不抛异常（调用方可按 error 渲染兜底）。
   */
  const loadCore = (force = false): Promise<CorePayload | null> => {
    if (initialized.value && !force) return Promise.resolve(snapshotPayload())
    if (inflight) return inflight

    inflight = (async () => {
      loading.value = true
      error.value = ""
      try {
        const res = await fetch(`${apiBase}/api/core`, {
          headers: { Accept: "application/json" },
        })
        const raw = await res.text()
        let data: any = null
        try {
          data = raw ? JSON.parse(raw) : null
        } catch {
          data = null
        }
        if (!res.ok) {
          const detail = data?.detail?.message || data?.detail || data?.message
          throw new Error(
            typeof detail === "string" ? detail : `Core 加载失败（HTTP ${res.status}）`
          )
        }
        if (!data || typeof data !== "object" || !data.core || typeof data.core !== "object") {
          throw new Error("Core 返回结构异常：缺少 core 字段")
        }
        applyCorePayload(data as CorePayload)
        initialized.value = true
        return data as CorePayload
      } catch (e: any) {
        error.value = e?.message ? String(e.message) : String(e)
        return null
      } finally {
        loading.value = false
        inflight = null
      }
    })()

    return inflight
  }

  return {
    // 原始载荷
    globalConfig,
    coreLibraries,
    facePersonas,
    storyTones,
    // 表单底座（01 / 02 / 05）
    coreForm,
    // 04 垫图与人脸
    refImages,
    activeFaceId,
    activeFaceName,
    // 加载态
    loading,
    initialized,
    error,
    // 方法
    loadCore,
    snapshotPayload,
    setActiveFace,
    clearActiveFace,
  }
}

export type CoreState = ReturnType<typeof useCoreState>

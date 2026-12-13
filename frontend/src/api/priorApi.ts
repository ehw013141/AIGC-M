/* ==========================================================================
 * Phase 3B Prior API 封装：解构（写 Vault 前置）+ 全局看图说话
 *
 * 端点真源：api/index.py::prior_*（解析端点路径保持不变）
 *           api/packs_api.py::prior_image_story（/api/prior/image-story）
 * 硬边界：看图说话只接受内部 {date_folder, filename}，无任何本地上传/外部 URL 入口。
 * ========================================================================== */

import { requestJson, type RequestOptions } from "./http"
import type {
  DeconstructImagePayload,
  DeconstructImageResult,
  DeconstructItemPayload,
  DeconstructItemResult,
  DeconstructScenePayload,
  DeconstructSceneResult,
  ImageStoryRequest,
  ImageStoryResult,
} from "../types/packs"

/** LLM 端点放宽超时：解构 60s，看图说话 120s */
export const DECONSTRUCT_TIMEOUT_MS = 60000
export const IMAGE_STORY_TIMEOUT_MS = 120000

export function createPriorApi(apiBase: string) {
  /** POST /api/prior/deconstruct-item —— 文字解构单品（结果仅回显，不入库） */
  const deconstructItem = (payload: DeconstructItemPayload, options?: RequestOptions) =>
    requestJson<DeconstructItemResult>(apiBase, "/api/prior/deconstruct-item", {
      ...options,
      method: "POST",
      body: payload,
      timeoutMs: options?.timeoutMs ?? DECONSTRUCT_TIMEOUT_MS,
    })

  /** POST /api/prior/deconstruct-image —— 看图拆衣（批量，结果仅回显） */
  const deconstructImage = (payload: DeconstructImagePayload, options?: RequestOptions) =>
    requestJson<DeconstructImageResult>(apiBase, "/api/prior/deconstruct-image", {
      ...options,
      method: "POST",
      body: payload,
      timeoutMs: options?.timeoutMs ?? DECONSTRUCT_TIMEOUT_MS,
    })

  /** POST /api/prior/deconstruct-scene —— 场景解析（图/文双模式） */
  const deconstructScene = (payload: DeconstructScenePayload, options?: RequestOptions) =>
    requestJson<DeconstructSceneResult>(apiBase, "/api/prior/deconstruct-scene", {
      ...options,
      method: "POST",
      body: {
        ...payload,
        mode: payload.mode || (payload.image_data_url ? "image" : "text"),
        // 场景图像来源透传（text 模式为 undefined，JSON 序列化时自动省略；后端默认 photo）
        source_type: payload.source_type,
      },
      timeoutMs: options?.timeoutMs ?? DECONSTRUCT_TIMEOUT_MS,
    })

  /**
   * POST /api/prior/image-story —— 全局看图说话。
   * 失败时后端仍返回 200 + {status:"fallback"|"error"}，由调用方渲染空态/重试。
   */
  const imageStory = (payload: ImageStoryRequest, options?: RequestOptions) =>
    requestJson<ImageStoryResult>(apiBase, "/api/prior/image-story", {
      ...options,
      method: "POST",
      body: {
        ...payload,
        use_metadata_context: payload.use_metadata_context !== false,
        custom_instruction: payload.custom_instruction || "",
      },
      timeoutMs: options?.timeoutMs ?? IMAGE_STORY_TIMEOUT_MS,
    })

  return { deconstructItem, deconstructImage, deconstructScene, imageStory }
}

export type PriorApi = ReturnType<typeof createPriorApi>

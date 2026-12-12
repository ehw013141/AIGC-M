/* ==========================================================================
 * HD-2D 箱庭 M2 前端 API 封装
 *
 * 只做四件事：强类型请求体 / 响应体、超时口径、复用统一 http 层、可取消。
 * - extract 走 DeepSeek，约 60s，timeout 放大到 90s；
 * - generate 为生图链路，timeout 180s；
 * - clean-sprite / save-composite 为本地图像处理，timeout 120s / 30s。
 * 错误统一由 http.ts 抛 ApiError（403/429 由调用方映射中文提示）。
 * ========================================================================== */

import { requestJson, type RequestOptions } from "./http"

export interface Hd2dLightingHint {
  light_angle_deg: number
  ambient_hex: string
  rim_hex: string
  shadow_opacity: number
}

export interface Hd2dExtractResponse {
  status: "success"
  diorama_prompt: string
  sprite_prompt: string
  turnaround_prompt: string
  lighting_hint: Hd2dLightingHint
  usage?: any
}

export interface Hd2dExtractError {
  status: "error"
  error_code: string
  message: string
}

export type GenerateBackground = "auto" | "opaque" | "transparent"

export interface GenerateRequestPayload {
  prompt: string
  model?: string
  images?: string[]
  aspect_ratio?: string
  image_size?: string
  style_config?: Record<string, any>
  disable_backend_physics?: boolean
  background?: GenerateBackground
  skip_archive?: boolean
  metadata?: Record<string, any>
}

export interface GenerateResponse {
  status: "success" | "error"
  url?: string
  filename?: string
  archived_path?: string
  archived_meta_path?: string
  final_prompt?: string
  model?: string
  usage?: any
  error_code?: string
  message?: string
  detail?: any
}

export interface Hd2dCleanSpriteRequest {
  image_data_url: string
  mode: "single" | "turnaround"
  logical_height?: number
  alpha_threshold?: number
  palette_colors?: number
  upscale_factor?: number
  erode_px?: number
}

export interface Hd2dSingleSpriteResponse {
  status: "success"
  mode: "single"
  image_url: string
  palette_hex: string[]
  logical_size: { width: number; height: number }
  size: { width: number; height: number }
  logical_height?: number
  upscale_factor?: number
}

export interface Hd2dTurnaroundFrames {
  front: string
  side: string
  back: string
}

export interface Hd2dTurnaroundResponse {
  status: "success"
  mode: "turnaround"
  frames: Hd2dTurnaroundFrames
  sheet_3x1_url: string
  sheet_4x1_url: string
  cell_size: { width: number; height: number }
  palette_hex: string[]
  split_confidence: "auto" | "fallback"
  logical_height?: number
  upscale_factor?: number
}

export type Hd2dCleanSpriteResponse = Hd2dSingleSpriteResponse | Hd2dTurnaroundResponse

export interface Hd2dSaveCompositeRequest {
  image_data_url: string
  derivative_type: "hd2d_diorama" | "hd2d_turnaround"
  source_filename?: string
  metadata?: Record<string, any>
}

export interface Hd2dSaveCompositeResponse {
  status: "success"
  url: string
  filename?: string
  archived_path?: string
  archived_meta_path?: string
}

export const HD2D_EXTRACT_TIMEOUT_MS = 90000
export const HD2D_GENERATE_TIMEOUT_MS = 180000
export const HD2D_CLEAN_TIMEOUT_MS = 120000
export const HD2D_SAVE_TIMEOUT_MS = 30000

type SignalOption = Pick<RequestOptions, "signal">

/** extract 可选姿态模式：缺省 "standing"（后端同名缺省回落一致） */
export interface Hd2dExtractOptions extends SignalOption {
  poseMode?: "standing" | "preserve"
}

export function requestHd2dExtract(
  apiBase: string,
  image_data_url: string,
  sidecar_context?: Record<string, any> | null,
  options: Hd2dExtractOptions = {}
): Promise<Hd2dExtractResponse> {
  const body: Record<string, any> = {
    image_data_url,
    pose_mode: options.poseMode ?? "standing",
  }
  if (sidecar_context) body.sidecar_context = sidecar_context
  return requestJson<Hd2dExtractResponse>(apiBase, "/api/hd2d/extract", {
    method: "POST",
    body,
    signal: options.signal,
    timeoutMs: HD2D_EXTRACT_TIMEOUT_MS,
  })
}

export function requestHd2dGenerate(
  apiBase: string,
  payload: GenerateRequestPayload,
  options: SignalOption = {}
): Promise<GenerateResponse> {
  return requestJson<GenerateResponse>(apiBase, "/api/generate", {
    method: "POST",
    body: payload,
    signal: options.signal,
    timeoutMs: HD2D_GENERATE_TIMEOUT_MS,
  })
}

export function requestHd2dCleanSprite(
  apiBase: string,
  payload: Hd2dCleanSpriteRequest,
  options: SignalOption = {}
): Promise<Hd2dCleanSpriteResponse> {
  return requestJson<Hd2dCleanSpriteResponse>(apiBase, "/api/hd2d/clean-sprite", {
    method: "POST",
    body: payload,
    signal: options.signal,
    timeoutMs: HD2D_CLEAN_TIMEOUT_MS,
  })
}

export function requestHd2dSaveComposite(
  apiBase: string,
  payload: Hd2dSaveCompositeRequest,
  options: SignalOption = {}
): Promise<Hd2dSaveCompositeResponse> {
  return requestJson<Hd2dSaveCompositeResponse>(apiBase, "/api/hd2d/save-composite", {
    method: "POST",
    body: payload,
    signal: options.signal,
    timeoutMs: HD2D_SAVE_TIMEOUT_MS,
  })
}

/* ==========================================================================
 * Phase 3B 统一 HTTP 层
 *
 * - 只做三件事：URL 拼接、超时/取消、错误归一化（含 409 ASSET_IN_USE 结构化 detail）；
 * - 不吞异常、不静默降级：非 2xx 一律抛 ApiError，由调用方决定 UI 兜底；
 * - 错误 detail 真源：api/packs_api.py::_http -> HTTPException(detail={message, code, ...})；
 * - Phase 3D Batch 3：自动附带网关 Header；写操作命中 403 ADMIN_AUTH_REQUIRED 时
 *   经注册的解锁处理器取口令后自动重试一次（__adminRetried 防死循环）。
 * ========================================================================== */

import { gatewayHeaders } from "../composables/useGatewayConfig"

export interface ApiErrorDetail {
  message?: string
  code?: string
  detail?: any
  referenced_by_sets?: any[]
  referenced_by_outfits?: any[]
  [key: string]: any
}

export class ApiError extends Error {
  readonly status: number
  readonly detail: ApiErrorDetail
  readonly code: string

  constructor(status: number, detail: ApiErrorDetail | string) {
    const normalized: ApiErrorDetail =
      typeof detail === "string" ? { message: detail } : detail && typeof detail === "object" ? detail : {}
    const message =
      typeof normalized.message === "string" && normalized.message
        ? normalized.message
        : typeof normalized.detail === "string" && normalized.detail
          ? normalized.detail
          : `请求失败（HTTP ${status}）`
    super(message)
    this.name = "ApiError"
    this.status = status
    this.detail = normalized
    this.code = typeof normalized.code === "string" ? normalized.code : ""
  }

  /** 409 且 code=ASSET_IN_USE：删除被引用资产 */
  get isAssetInUse(): boolean {
    return this.status === 409 && this.code === "ASSET_IN_USE"
  }

  /** 409 但非 ASSET_IN_USE（如 Windows 封面占用可重试） */
  get isRetryableConflict(): boolean {
    return this.status === 409 && !this.isAssetInUse
  }
}

export interface RequestOptions {
  method?: string
  body?: any
  headers?: Record<string, string>
  signal?: AbortSignal
  /** 毫秒；默认 30s，LLM 类端点请显式放大 */
  timeoutMs?: number
  /** 传 FormData 时不设置 Content-Type，交由浏览器生成 boundary */
  rawBody?: BodyInit
  /** 内部：管理员口令解锁后已重试过一次，防止 403 死循环 */
  __adminRetried?: boolean
}

export const DEFAULT_TIMEOUT_MS = 30000

/** 管理员口令解锁处理器：返回解锁后的口令；取消返回 null */
type AdminUnlockHandler = () => Promise<string | null>

let adminUnlockHandler: AdminUnlockHandler | null = null

/** App.vue 注册：403 ADMIN_AUTH_REQUIRED 时弹出解锁弹窗并解析口令 */
export function setAdminUnlockHandler(handler: AdminUnlockHandler | null): void {
  adminUnlockHandler = handler
}

const parseJsonLoose = (raw: string): any => {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

const isAbortError = (e: any): boolean =>
  !!e && (e.name === "AbortError" || e.code === "ABORT_ERR")

export function buildUrl(apiBase: string, path: string): string {
  const base = String(apiBase || "").replace(/\/+$/, "")
  const suffix = path.startsWith("/") ? path : `/${path}`
  return `${base}${suffix}`
}

/**
 * 发起 JSON 请求并返回解析后的载荷。
 * 非 2xx 抛 ApiError；网络/超时统一转为 ApiError(status=0)。
 */
export async function requestJson<T>(apiBase: string, path: string, options: RequestOptions = {}): Promise<T> {
  const {
    method = "GET",
    body,
    headers = {},
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    rawBody,
  } = options

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onExternalAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener("abort", onExternalAbort)
  }

  const init: RequestInit = {
    method,
    signal: controller.signal,
    headers: {
      ...gatewayHeaders(),
      Accept: "application/json",
      ...(rawBody ? {} : body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
  }
  if (rawBody !== undefined) init.body = rawBody
  else if (body !== undefined) init.body = JSON.stringify(body)

  try {
    const res = await fetch(buildUrl(apiBase, path), init)
    const raw = await res.text()
    const data = parseJsonLoose(raw)
    if (!res.ok) {
      const detail =
        data && typeof data === "object" && "detail" in data ? (data as any).detail : data ?? `HTTP ${res.status}`
      throw new ApiError(res.status, detail)
    }
    return data as T
  } catch (e: any) {
    if (e instanceof ApiError) {
      // 管理员口令锁：弹解锁 → 拿到口令后自动重试原操作（仅一次）
      if (
        e.code === "ADMIN_AUTH_REQUIRED" &&
        adminUnlockHandler &&
        !options.__adminRetried
      ) {
        const token = await adminUnlockHandler()
        if (token) {
          return requestJson<T>(apiBase, path, {
            ...options,
            headers: { ...headers, "X-Admin-Token": token },
            __adminRetried: true,
          })
        }
      }
      throw e
    }
    if (isAbortError(e)) {
      const aborted = signal?.aborted === true
      throw new ApiError(0, { message: aborted ? "请求已取消" : `请求超时（${timeoutMs}ms）` })
    }
    throw new ApiError(0, { message: e?.message ? String(e.message) : String(e) })
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener("abort", onExternalAbort)
  }
}

/** multipart 上传（封面等二进制通道） */
export async function requestForm<T>(
  apiBase: string,
  path: string,
  form: FormData,
  options: Omit<RequestOptions, "body" | "rawBody"> = {}
): Promise<T> {
  return requestJson<T>(apiBase, path, { ...options, method: options.method || "POST", rawBody: form })
}

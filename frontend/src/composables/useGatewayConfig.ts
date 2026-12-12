/* ==========================================================================
 * Phase 3D Batch 3：网关配置（生图 provider / Key / 管理员口令）
 *
 * 存储约束（安全红线）：
 * - provider_id 与个人 Key 仅存浏览器 localStorage（用户本机，可一键清除）；
 * - 管理员口令仅存 sessionStorage（关标签即失效）；
 * - 本模块只读写浏览器存储并拼装请求头，绝不写日志、不进入任何响应。
 * ========================================================================== */

import { reactive } from "vue"

/** 任务单白名单：4 款预置生图模型（真实可选列表仍以 overview.providers[] 为准） */
export const PROVIDER_WHITELIST = [
  "seedream_5_5",
  "minimax_h3",
  "nanobanana_3",
  "gpt_image",
] as const

export interface GatewayConfigState {
  providerId: string
  imageApiKey: string
  deepseekApiKey: string
  adminToken: string
}

const LS_PROVIDER = "aigcm.providerId"
const LS_IMAGE_KEY = "aigcm.imageApiKey"
const LS_DEEPSEEK_KEY = "aigcm.deepseekApiKey"
const SS_ADMIN_TOKEN = "aigcm.adminToken"

const hasWindow = typeof window !== "undefined"

function storageFor(kind: "local" | "session"): Storage | null {
  if (!hasWindow) return null
  try {
    return kind === "session" ? window.sessionStorage : window.localStorage
  } catch {
    return null
  }
}

function safeGet(storage: Storage | null, key: string): string {
  try {
    return String(storage?.getItem(key) || "").trim()
  } catch {
    return ""
  }
}

function safeSet(storage: Storage | null, key: string, value: string): void {
  try {
    if (value) storage?.setItem(key, value)
    else storage?.removeItem(key)
  } catch {
    /* 存储不可用（隐私模式等）时静默降级，不影响内存态 */
  }
}

const local = () => storageFor("local")
const session = () => storageFor("session")

export const gatewayConfig = reactive<GatewayConfigState>({
  providerId: safeGet(local(), LS_PROVIDER),
  imageApiKey: safeGet(local(), LS_IMAGE_KEY),
  deepseekApiKey: safeGet(local(), LS_DEEPSEEK_KEY),
  adminToken: safeGet(session(), SS_ADMIN_TOKEN),
})

/** 保存局部配置（undefined 字段不动）；Key 落浏览器存储，绝不外发日志 */
export function saveGatewayConfig(partial: Partial<GatewayConfigState>): void {
  if (partial.providerId !== undefined) {
    const value = String(partial.providerId || "").trim()
    gatewayConfig.providerId = value
    safeSet(local(), LS_PROVIDER, value)
  }
  if (partial.imageApiKey !== undefined) {
    const value = String(partial.imageApiKey || "").trim()
    gatewayConfig.imageApiKey = value
    safeSet(local(), LS_IMAGE_KEY, value)
  }
  if (partial.deepseekApiKey !== undefined) {
    const value = String(partial.deepseekApiKey || "").trim()
    gatewayConfig.deepseekApiKey = value
    safeSet(local(), LS_DEEPSEEK_KEY, value)
  }
  if (partial.adminToken !== undefined) {
    setAdminToken(partial.adminToken)
  }
}

/** 管理员口令统一走 sessionStorage */
export function setAdminToken(token: string): void {
  const value = String(token || "").trim()
  gatewayConfig.adminToken = value
  safeSet(session(), SS_ADMIN_TOKEN, value)
}

/** 一键清除本机所有 Key 与口令（保留 provider_id 选择） */
export function clearLocalKeys(): void {
  gatewayConfig.imageApiKey = ""
  gatewayConfig.deepseekApiKey = ""
  gatewayConfig.adminToken = ""
  safeSet(local(), LS_IMAGE_KEY, "")
  safeSet(local(), LS_DEEPSEEK_KEY, "")
  safeSet(session(), SS_ADMIN_TOKEN, "")
}

/** 组装网关请求头：Key 走 Header（零落盘到后端，仅上游转发）；空/纯空白 Key 不发空头 */
export function gatewayHeaders(): Record<string, string> {
  const headers: Record<string, string> = {}
  const providerId = String(gatewayConfig.providerId || "").trim()
  const imageKey = String(gatewayConfig.imageApiKey || "").trim()
  const deepseekKey = String(gatewayConfig.deepseekApiKey || "").trim()
  const adminToken = String(gatewayConfig.adminToken || "").trim()
  if (providerId) headers["X-Image-Provider"] = providerId
  if (imageKey) headers["X-Image-Api-Key"] = imageKey
  if (deepseekKey) headers["X-Deepseek-Api-Key"] = deepseekKey
  if (adminToken) headers["X-Admin-Token"] = adminToken
  return headers
}

/** 拉取网关总览（GET /api/gateway/overview）；失败返回 null，不抛异常 */
export async function fetchGatewayOverview(
  apiBase: string,
  headers?: Record<string, string>
): Promise<any | null> {
  try {
    const base = String(apiBase || "").replace(/\/+$/, "")
    const res = await fetch(`${base}/api/gateway/overview`, {
      headers: headers ?? gatewayHeaders(),
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

/** 生图连通判定：服务端 .env 已配置 或 本地已填个人 Key */
export function resolveImageConnected(overview: any, localKey?: string): boolean {
  if (overview && overview.image_connected === true) return true
  const key = localKey !== undefined ? localKey : gatewayConfig.imageApiKey
  return Boolean(String(key || "").trim())
}

/** DeepSeek 连通判定：服务端已配置 或 本地已填个人 Key */
export function resolveDeepseekConnected(overview: any, localKey?: string): boolean {
  if (overview && overview.deepseek_connected === true) return true
  const key = localKey !== undefined ? localKey : gatewayConfig.deepseekApiKey
  return Boolean(String(key || "").trim())
}

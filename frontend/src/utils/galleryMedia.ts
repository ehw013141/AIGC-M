/* ==========================================================================
 * 历史作品图 → data URL（同源 /api/gallery/media 回源）
 *
 * 只读边界：仅接受内部作品库坐标 {date_folder, filename} 或内部 media_url；
 *           外部 URL / 协议路径一律拒绝（与作品库只读入口保持一致）。
 * 失败不静默：统一抛 Error，message 可直接展示给用户，由调用方决定 UI 兜底。
 * ========================================================================== */

export interface GalleryMediaInput {
  date_folder?: string
  filename?: string
  /** 内部回源路径，形如 /api/gallery/media/{date_folder}/{filename} */
  media_url?: string
}

const MEDIA_PREFIX = "/api/gallery/media/"

const trimBase = (apiBase: string): string => String(apiBase || "").replace(/\/+$/, "")

/** 组装同源回源 URL；坐标非法或外部 URL 返回 null（不猜测、不兜底） */
export function buildGalleryMediaUrl(input: GalleryMediaInput, apiBase: string): string | null {
  const base = trimBase(apiBase)
  const mediaUrl = String(input?.media_url || "").trim()
  if (mediaUrl) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(mediaUrl) || !mediaUrl.startsWith(MEDIA_PREFIX)) {
      return null
    }
    return `${base}${mediaUrl}`
  }
  const dateFolder = String(input?.date_folder || "").trim()
  const filename = String(input?.filename || "").trim()
  if (!dateFolder || !filename) return null
  return `${base}${MEDIA_PREFIX}${encodeURIComponent(dateFolder)}/${encodeURIComponent(filename)}`
}

/** Blob → base64 data URL（浏览器 Blob 与 Node 测试环境通用，不依赖 FileReader） */
export const blobToDataUrl = async (blob: Blob): Promise<string> => {
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  if (!bytes.length) throw new Error("历史图内容为空")
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)))
  }
  const mime = String(blob.type || "image/png")
  return `data:${mime};base64,${btoa(binary)}`
}

/** 历史图回源并转 data URL；失败抛可展示错误，绝不静默吞掉 */
export async function resolveGalleryMediaDataUrl(
  input: GalleryMediaInput,
  apiBase: string,
  options?: { signal?: AbortSignal }
): Promise<string> {
  const url = buildGalleryMediaUrl(input, apiBase)
  if (!url) throw new Error("历史图坐标无效，无法读取")
  let res: Response
  try {
    res = await fetch(url, { signal: options?.signal })
  } catch (e: any) {
    if (e?.name === "AbortError") throw e
    throw new Error(`历史图读取失败：${e?.message ? String(e.message) : String(e)}`)
  }
  if (!res.ok) throw new Error(`历史图读取失败（HTTP ${res.status}）`)
  const blob = await res.blob()
  return blobToDataUrl(blob)
}

/* ==========================================================================
 * Phase 3B：封面本地上传前置校验（纯函数，可单测）
 * 与 DLC 管理面 / 封面选择器共用同一套白名单与体积上限。
 * ========================================================================== */

export const COVER_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const
export const MAX_COVER_BYTES = 10 * 1024 * 1024

export interface CoverValidation {
  ok: boolean
  /** ok=false 时的用户提示；ok=true 时为空串 */
  message: string
}

/** 仅做前端预检：类型白名单 + 10MB 上限（后端仍二次校验） */
export function validateCoverFile(
  file: { type?: string; size?: number } | null | undefined
): CoverValidation {
  if (!file) return { ok: false, message: "请选择封面图片" }
  if (!COVER_MIME_TYPES.includes(String(file.type || "") as any)) {
    return { ok: false, message: "仅支持 JPG / PNG / WebP 封面" }
  }
  if (Number(file.size || 0) > MAX_COVER_BYTES) {
    return { ok: false, message: "封面体积超过 10MB 上限" }
  }
  return { ok: true, message: "" }
}

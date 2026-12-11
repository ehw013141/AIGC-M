/* ==========================================================================
 * Phase 3B：看图说话纯逻辑（可单测，无 DOM 依赖）
 *
 * 硬边界：只接受内部作品库坐标 {date_folder, filename}，绝不解析外部 URL。
 * ========================================================================== */

export interface GalleryRefLike {
  date_folder: string
  filename: string
}

const DATE_FOLDER_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * 解析归档相对路径（后端 `archived_path` 形如 "output/2026-12-11/xxx.png"）。
 * 非法路径 / 目录穿越 / 日期目录不合规一律返回 null（不猜测、不兜底）。
 */
export function parseArchivedPath(raw: string | null | undefined): GalleryRefLike | null {
  const path = String(raw || "").trim()
  if (!path) return null
  if (path.includes("..") || /^[a-zA-Z]+:\/\//.test(path)) return null
  const parts = path.split("/").filter(Boolean)
  if (parts.length < 3) return null
  const filename = parts[parts.length - 1]
  const dateFolder = parts[parts.length - 2]
  if (!DATE_FOLDER_RE.test(dateFolder)) return null
  if (!filename || !/\.(png|jpe?g|webp)$/i.test(filename)) return null
  return { date_folder: dateFolder, filename }
}

/** 标题为空 / null / 纯空白 → 隐藏标题区 */
export function shouldShowTitle(title: string | null | undefined): boolean {
  return typeof title === "string" && title.trim().length > 0
}

/** tags 为空 → 容器不占高 */
export function shouldShowTags(tags: string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.filter(t => String(t || "").trim()).length > 0
}

/**
 * 组装复制文本。
 * mode=body：仅正文；mode=all：标题 + 正文 + 话题标签。
 */
export function buildCopyText(
  title: string | null | undefined,
  content: string,
  tags: string[] | null | undefined,
  mode: "body" | "all" = "all"
): string {
  const body = String(content || "").trim()
  if (mode === "body") return body
  const blocks: string[] = []
  if (shouldShowTitle(title)) blocks.push(String(title).trim())
  if (body) blocks.push(body)
  const tagText = (Array.isArray(tags) ? tags : [])
    .map(t => String(t || "").trim())
    .filter(Boolean)
    .join(" ")
  if (tagText) blocks.push(tagText)
  return blocks.join("\n\n")
}

/** story_tones 兜底（后端 /api/core 返回前用于首屏占位；顺序与后端一致） */
export const FALLBACK_STORY_TONES = [
  { id: "xhs_lifestyle", label: "小红书生活", description: "轻生活种草口吻" },
  { id: "moments_casual", label: "朋友圈随笔", description: "随性日常分享" },
  { id: "sharp_contrarian", label: "锐利反差", description: "观点鲜明的对照叙事" },
  { id: "cinematic_story", label: "电影叙事", description: "画面感强的故事腔" },
  { id: "outfit_notes", label: "穿搭笔记", description: "面料与搭配解析" },
] as const

/** 规范化 story_tones：过滤非法项，非法时回退内置 5 档 */
export function normalizeStoryTones(raw: any): Array<{ id: string; label: string; description: string }> {
  const list = Array.isArray(raw) ? raw : []
  const cleaned = list
    .filter(t => t && typeof t.id === "string" && t.id.trim())
    .map(t => ({
      id: String(t.id).trim(),
      label: String(t.label || t.id).trim(),
      description: String(t.description || "").trim(),
    }))
  return cleaned.length ? cleaned : FALLBACK_STORY_TONES.map(t => ({ ...t }))
}

/* ==========================================================================
 * HD-2D 三视图设定卡（Canvas 2D）
 *
 * 形态 A：1080×1440 小红书风格设定卡
 * - 深色微网格底、三视图 object-contain 不裁切、imageSmoothingEnabled=false；
 * - 底部 palette_hex 色块（88×88）+ HEX；
 * - 角色名 / 副标题可编辑。
 * 纯 DOM Canvas，不引入任何第三方依赖。
 * ========================================================================== */

import type { Hd2dTurnaroundFrames } from "../api/hd2d"

export interface TurnaroundCardOptions {
  frames: Hd2dTurnaroundFrames
  paletteHex: string[]
  characterName?: string
  subtitle?: string
}

export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1440
export const CARD_GRID_SIZE = 48
export const CARD_PALETTE_SWATCH = 88
export const DEFAULT_CARD_TITLE = "HD-2D 角色设定"
export const DEFAULT_CARD_SUBTITLE = "角色三视图设定卡"
const HEX_RE = /^#[0-9a-f]{6}$/i
// 生成的原始文件名（如 AIGC-M_photo_2026...png）绝不允许作为角色主标题裸露
const RAW_FILENAME_RE = /(^aigc-m_photo_)/i
const FILE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i

/**
 * 设定卡主标题：空输入回落干净默认；即使误传入原始生成文件名也统一回落默认，
 * 绝不把 `AIGC-M_photo_...` 裸露在成片上。用户自定义名称原样保留。
 */
export function resolveCardName(characterName?: string): string {
  const trimmed = String(characterName ?? "").trim()
  if (!trimmed) return DEFAULT_CARD_TITLE
  if (RAW_FILENAME_RE.test(trimmed) || FILE_EXT_RE.test(trimmed)) return DEFAULT_CARD_TITLE
  return trimmed
}

/** 设定卡副标题：空输入回落精简默认。 */
export function resolveCardSubtitle(subtitle?: string): string {
  const trimmed = String(subtitle ?? "").trim()
  return trimmed || DEFAULT_CARD_SUBTITLE
}

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error("三视图帧加载失败"))
    img.src = src
  })

/** 调色板去重、合法性过滤、最多 6 色（缺省补中性灰） */
export function normalizePalette(hexes: unknown, limit = 6): string[] {
  const source = Array.isArray(hexes) ? hexes : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of source) {
    const value = String(raw ?? "").trim().toLowerCase()
    if (!HEX_RE.test(value) || seen.has(value)) continue
    seen.add(value)
    out.push(value)
    if (out.length >= limit) break
  }
  while (out.length < limit) out.push(["#111827", "#1f2937", "#374151", "#94a3b8", "#d1d5db", "#f8fafc"][out.length])
  return out
}

const drawContained = (
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  width: number,
  height: number
): void => {
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  if (!iw || !ih) return
  const scale = Math.min(width / iw, height / ih)
  const dw = iw * scale
  const dh = ih * scale
  const dx = x + (width - dw) / 2
  const dy = y + (height - dh) / 2
  const prev = ctx.imageSmoothingEnabled
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, dx, dy, dw, dh)
  ctx.imageSmoothingEnabled = prev
}

/**
 * 将三视图落盘到目标 canvas（目标必须为 1080×1440 或同比例画布）。
 * 调用后可直接 canvas.toDataURL("image/png") 导出。
 */
export async function renderTurnaroundCard(
  canvas: HTMLCanvasElement,
  options: TurnaroundCardOptions
): Promise<void> {
  canvas.width = CARD_WIDTH
  canvas.height = CARD_HEIGHT
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("Canvas 2D 不可用，无法合成设定卡")

  const palette = normalizePalette(options.paletteHex)
  const images = await Promise.all([
    loadImage(options.frames.front),
    loadImage(options.frames.side),
    loadImage(options.frames.back),
  ])

  ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  ctx.fillStyle = "#0d1322"
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)

  // 深色微网格
  ctx.strokeStyle = "rgba(148, 163, 184, 0.08)"
  ctx.lineWidth = 1
  for (let x = 0; x <= CARD_WIDTH; x += CARD_GRID_SIZE) {
    ctx.beginPath()
    ctx.moveTo(x + 0.5, 0)
    ctx.lineTo(x + 0.5, CARD_HEIGHT)
    ctx.stroke()
  }
  for (let y = 0; y <= CARD_HEIGHT; y += CARD_GRID_SIZE) {
    ctx.beginPath()
    ctx.moveTo(0, y + 0.5)
    ctx.lineTo(CARD_WIDTH, y + 0.5)
    ctx.stroke()
  }

  // 标题区
  ctx.fillStyle = "#f8fafc"
  ctx.font = "800 48px 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif"
  ctx.textBaseline = "top"
  ctx.fillText(resolveCardName(options.characterName), 72, 70)

  ctx.fillStyle = "#94a3b8"
  ctx.font = "500 22px 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif"
  ctx.fillText(resolveCardSubtitle(options.subtitle), 74, 136)

  ctx.strokeStyle = "rgba(129, 140, 248, 0.5)"
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(72, 190)
  ctx.lineTo(CARD_WIDTH - 72, 190)
  ctx.stroke()

  // 三视图：三列 object-contain，不裁切
  const frameTop = 238
  const frameHeight = 560
  const gap = 28
  const frameWidth = (CARD_WIDTH - 144 - gap * 2) / 3
  const labels = ["正面", "侧面", "背面"]
  images.forEach((img, index) => {
    const x = 72 + index * (frameWidth + gap)
    ctx.fillStyle = "rgba(30, 41, 59, 0.62)"
    ctx.fillRect(x, frameTop, frameWidth, frameHeight)
    ctx.strokeStyle = "rgba(148, 163, 184, 0.24)"
    ctx.lineWidth = 1
    ctx.strokeRect(x + 0.5, frameTop + 0.5, frameWidth, frameHeight)
    drawContained(ctx, img, x + 18, frameTop + 18, frameWidth - 36, frameHeight - 64)
    ctx.fillStyle = "#94a3b8"
    ctx.font = "700 20px 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif"
    ctx.textAlign = "center"
    ctx.fillText(labels[index], x + frameWidth / 2, frameTop + frameHeight - 38)
    ctx.textAlign = "left"
  })

  // 调色板
  const paletteTop = 900
  ctx.fillStyle = "#cbd5e1"
  ctx.font = "700 24px 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif"
  ctx.fillText("PALETTE", 72, paletteTop)
  const swatchGap = 24
  const swatchTop = paletteTop + 48
  palette.forEach((hex, index) => {
    const x = 72 + index * (CARD_PALETTE_SWATCH + swatchGap)
    ctx.fillStyle = hex
    ctx.fillRect(x, swatchTop, CARD_PALETTE_SWATCH, CARD_PALETTE_SWATCH)
    ctx.strokeStyle = "rgba(248, 250, 252, 0.2)"
    ctx.lineWidth = 1
    ctx.strokeRect(x + 0.5, swatchTop + 0.5, CARD_PALETTE_SWATCH, CARD_PALETTE_SWATCH)
    ctx.fillStyle = "#94a3b8"
    ctx.font = "600 14px 'Consolas', 'Segoe UI Mono', monospace"
    ctx.textAlign = "center"
    ctx.fillText(hex.toUpperCase(), x + CARD_PALETTE_SWATCH / 2, swatchTop + CARD_PALETTE_SWATCH + 18)
    ctx.textAlign = "left"
  })

  // 页脚
  ctx.fillStyle = "rgba(148, 163, 184, 0.75)"
  ctx.font = "500 18px 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif"
  ctx.fillText("AIGC-M · HD-2D DIORAMA STUDIO", 72, CARD_HEIGHT - 100)
}

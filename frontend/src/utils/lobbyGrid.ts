/* ==========================================================================
 * Phase 3A / UI-1a：大厅卡片流纯逻辑
 *
 * 只放可测的纯函数：无 DOM、无 fetch、无 Vue 依赖。
 * 消费方：src/components/LaunchLobby.vue + tests/lobbyGrid.test.ts
 *
 * 几何锚点（视觉方案 1-3 条）：
 * - offset 0      -> 居中焦点卡
 * - offset ±1     -> 330px / -110px / ∓16deg / .82 / .68 / brightness .72 / blur .4px
 * - offset ±2     -> 600px / -220px / ∓24deg / .66 / .34 / brightness .55
 * - offset ≥ 3    -> opacity 0 + pointer-events none
 * ========================================================================== */

import type { PackStats, PackSummary } from "../types/packs"

/** 占位封面渐变组数量（lobby.css 中 --lobby-duo-0..4） */
export const COVER_GRADIENT_GROUPS = 5

/** 滚轮节流窗口（ms） */
export const WHEEL_THROTTLE_MS = 220

export type CardPointerEvents = "auto" | "none"

export interface CardTransform {
  /** 水平位移（px，带符号） */
  translateX: number
  /** 纵深位移（px，带负号表示后退） */
  translateZ: number
  /** Y 轴旋转（deg，带符号） */
  rotateY: number
  scale: number
  opacity: number
  brightness: number
  /** 模糊半径（px） */
  blur: number
  zIndex: number
  pointerEvents: CardPointerEvents
  /** 是否完全离场（offset ≥ 3） */
  hidden: boolean
  /** 可直接绑定的 CSS 记录（transform / filter / opacity / z-index / pointer-events） */
  style: Record<string, string | number>
}

/** packs.size() 的稳定非负哈希，用于占位封面渐变分组 */
export function coverGradientIndex(packId: unknown): number {
  const raw = typeof packId === "string" ? packId : String(packId ?? "")
  let hash = 0
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash * 31 + raw.charCodeAt(i)) >>> 0
  }
  return hash % COVER_GRADIENT_GROUPS
}

/** 相对焦点卡的有符号偏移；0 即焦点 */
export function cardTransform(offset: number): CardTransform {
  const raw = Number.isFinite(offset) ? Math.trunc(offset) : 0
  const abs = Math.abs(raw)
  const sign = raw === 0 ? 0 : raw > 0 ? 1 : -1

  let translateX = 0
  let translateZ = 0
  let rotateY = 0
  let scale = 1
  let opacity = 1
  let brightness = 1
  let blur = 0
  let zIndex = 30

  if (abs === 0) {
    // 焦点卡：全部基准值
  } else if (abs === 1) {
    translateX = 330 * sign
    translateZ = -110
    rotateY = -16 * sign
    scale = 0.82
    opacity = 0.68
    brightness = 0.72
    blur = 0.4
    zIndex = 20
  } else if (abs === 2) {
    translateX = 600 * sign
    translateZ = -220
    rotateY = -24 * sign
    scale = 0.66
    opacity = 0.34
    brightness = 0.55
    // 锚点未规定 ±2 的 blur，这里补 1.2px 强化纵深（不改变任何已给定值）
    blur = 1.2
    zIndex = 10
  } else {
    // ≥3：彻底离场，保留极侧向堆叠位置避免回位时穿越焦点卡
    translateX = 900 * sign
    translateZ = -320
    rotateY = -30 * sign
    scale = 0.6
    opacity = 0
    brightness = 0.4
    blur = 2
    zIndex = 1
  }

  const hidden = abs >= 3
  const pointerEvents: CardPointerEvents = hidden ? "none" : "auto"

  return {
    translateX,
    translateZ,
    rotateY,
    scale,
    opacity,
    brightness,
    blur,
    zIndex,
    pointerEvents,
    hidden,
    style: {
      transform:
        `translate(-50%, -50%) translate3d(${translateX}px, 0, ${translateZ}px) ` +
        `rotateY(${rotateY}deg) scale(${scale})`,
      filter: `brightness(${brightness}) blur(${blur}px)`,
      opacity,
      zIndex,
      pointerEvents,
    },
  }
}

// ---------------------------------------------------------------------------
// 焦点索引：Home / End / 环绕
// ---------------------------------------------------------------------------

export type FocusEdge = "home" | "end"

/** 夹到 [0, count-1]；空列表返回 -1 */
export function clampFocus(index: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return -1
  const total = Math.trunc(count)
  if (!Number.isFinite(index)) return 0
  const i = Math.trunc(index)
  if (i < 0) return 0
  if (i > total - 1) return total - 1
  return i
}

/** 方向键移动：wrap 时首尾环绕，否则夹边 */
export function moveFocus(current: number, delta: number, count: number, wrap = true): number {
  if (!Number.isFinite(count) || count <= 0) return -1
  const total = Math.trunc(count)
  const base = clampFocus(current, total)
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0
  const next = base + step
  if (!wrap) return clampFocus(next, total)
  const wrapped = next % total
  return wrapped < 0 ? wrapped + total : wrapped
}

/** Home -> 0，End -> count-1 */
export function edgeFocus(edge: FocusEdge, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return -1
  const total = Math.trunc(count)
  return edge === "end" ? total - 1 : 0
}

// ---------------------------------------------------------------------------
// 滚轮节流 / 封面渲染判定
// ---------------------------------------------------------------------------

/** 距上次触发不足 windowMs 时应丢弃该次滚轮；首次（lastTs 为空）放行 */
export function shouldThrottleWheel(
  lastTs: number | null | undefined,
  ts: number,
  windowMs = WHEEL_THROTTLE_MS
): boolean {
  if (!Number.isFinite(ts)) return true
  if (lastTs === null || lastTs === undefined || !Number.isFinite(lastTs)) return false
  const gap = ts - (lastTs as number)
  // 时间戳回退（时钟重置）视为新会话，放行
  if (gap < 0) return false
  return gap < windowMs
}

/** cover_url 为 null / 空串 / 非字符串时严禁渲染 img（锚点 6） */
export function shouldRenderImg(coverUrl: unknown): boolean {
  if (typeof coverUrl !== "string") return false
  const trimmed = coverUrl.trim()
  if (!trimmed) return false
  // 明确拒绝假协议与占位串，避免裂图与无效请求
  if (trimmed === "#" || trimmed === "null" || trimmed === "undefined") return false
  return true
}

// ---------------------------------------------------------------------------
// 列表派生
// ---------------------------------------------------------------------------

/** manifest.order 升序，order 相同时按 id；缺 order 视为 0 */
export function sortPacks(packs: PackSummary[] | null | undefined): PackSummary[] {
  const list = Array.isArray(packs) ? packs.slice() : []
  return list.sort((a, b) => {
    const ao = Number(a?.manifest?.order ?? 0)
    const bo = Number(b?.manifest?.order ?? 0)
    const aOrder = Number.isFinite(ao) ? ao : 0
    const bOrder = Number.isFinite(bo) ? bo : 0
    if (aOrder !== bOrder) return aOrder - bOrder
    return String(a?.id ?? "").localeCompare(String(b?.id ?? ""))
  })
}

export interface LobbyBadge {
  key: "sets" | "items" | "scenes"
  label: string
}

/** 徽章行：套装 / 单品 / 场景（锚点 10） */
export function statsBadges(stats: PackStats | null | undefined): LobbyBadge[] {
  if (!stats) return []
  const toCount = (value: unknown): number => {
    const n = Number(value)
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0
  }
  return [
    { key: "sets", label: `${toCount(stats.sets)} 套装` },
    { key: "items", label: `${toCount(stats.items)} 单品` },
    { key: "scenes", label: `${toCount(stats.scenes)} 场景` },
  ]
}

/** 卡下标题：名称兜底 id */
export function packDisplayName(pack: PackSummary | null | undefined): string {
  const name = pack?.manifest?.name
  if (typeof name === "string" && name.trim()) return name.trim()
  const id = pack?.id || pack?.manifest?.id
  return typeof id === "string" && id.trim() ? id.trim() : "未命名插件包"
}

/** 卡下副标题：subtitle 优先，其次 description；空则 null（不渲染空行） */
export function packSubtitle(pack: PackSummary | null | undefined): string | null {
  const pick = (value: unknown): string | null =>
    typeof value === "string" && value.trim() ? value.trim() : null
  return pick(pack?.manifest?.subtitle) || pick(pack?.manifest?.description)
}

/** 占位封面 ghost 序号：01、02 …… */
export function ghostNumber(index: number): string {
  const n = Number.isFinite(index) ? Math.trunc(index) + 1 : 1
  const safe = n > 0 ? n : 1
  return safe < 10 ? `0${safe}` : String(safe)
}

export type LobbyStatus = "loading" | "error" | "empty" | "ready"

export interface LobbyStatusInput {
  count: number
  loading?: boolean
  error?: string | null
}

/** 大厅状态机：error > loading > empty > ready */
export function deriveLobbyStatus(input: LobbyStatusInput): LobbyStatus {
  const error = typeof input.error === "string" ? input.error.trim() : ""
  if (error) return "error"
  if (input.loading) return "loading"
  return Number(input.count) > 0 ? "ready" : "empty"
}

export interface LobbyEmptyCopy {
  title: string
  body: string
  hint: string
}

/** 空态文案（非敷衍：说明原因与下一步） */
export const LOBBY_EMPTY_COPY: LobbyEmptyCopy = {
  title: "还没有可用的插件包",
  body:
    "大厅只展示已启用的包。当前后端没有启用中的包，或该环境尚未导入任何包数据。",
  hint: "确认包目录与 manifest.enabled 后重新加载；离线预览可加 ?mockpacks=1 查看样例卡流。",
}

/** 无障碍朗读/aria-label 单行摘要 */
export function packAriaLabel(pack: PackSummary, index: number, total: number): string {
  const parts = [`第 ${index + 1} / ${total} 个插件包`, packDisplayName(pack)]
  const subtitle = packSubtitle(pack)
  if (subtitle) parts.push(subtitle)
  const badges = statsBadges(pack.stats)
  if (badges.length) parts.push(badges.map(item => item.label).join("，"))
  return parts.join("，")
}

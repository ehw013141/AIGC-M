/* ==========================================================================
 * 谱系切换条（.insp-lineage）桌面端滚动工具
 *
 * 纯函数，不触 DOM：拖拽阈值、左键可拖拽性、滚轮转横滚、左右溢出提示状态。
 * 供 GalleryView 使用，测试见 tests/lineageScroll.test.ts。
 * ========================================================================== */

/** 判定为拖拽的最小位移（px）；小于该值放行 click 正常切换 */
export const LINEAGE_DRAG_THRESHOLD = 5

/** 溢出判定容差（px）：亚像素布局误差不算可滚动 / 已到边缘 */
const OVERFLOW_EPSILON = 1

export interface LineageScrollMetrics {
  scrollLeft: number
  scrollWidth: number
  clientWidth: number
}

export interface LineageOverflowState {
  /** 内容宽度超过可视宽度，可横向滚动 */
  scrollable: boolean
  /** 左侧存在被隐藏内容 */
  left: boolean
  /** 右侧存在被隐藏内容 */
  right: boolean
}

/** 根据滚动位置计算左右渐隐提示与可滚动状态（不可滚动时两侧均不显示） */
export function resolveLineageOverflow(
  metrics: LineageScrollMetrics,
  epsilon: number = OVERFLOW_EPSILON
): LineageOverflowState {
  const scrollable = metrics.scrollWidth - metrics.clientWidth > epsilon
  if (!scrollable) return { scrollable: false, left: false, right: false }
  return {
    scrollable: true,
    left: metrics.scrollLeft > epsilon,
    right: metrics.scrollLeft + metrics.clientWidth < metrics.scrollWidth - epsilon,
  }
}

/** 仅鼠标左键且存在横向溢出时才允许拖拽 */
export function canStartLineageDrag(
  button: number,
  metrics: Pick<LineageScrollMetrics, "scrollWidth" | "clientWidth">,
  epsilon: number = OVERFLOW_EPSILON
): boolean {
  return button === 0 && metrics.scrollWidth - metrics.clientWidth > epsilon
}

/** 位移是否达到拖拽阈值（按总位移，严格低于阈值放行 click） */
export function exceedsLineageDragThreshold(
  dx: number,
  dy: number,
  threshold: number = LINEAGE_DRAG_THRESHOLD
): boolean {
  return Math.hypot(dx, dy) >= threshold
}

/** 竖向滚轮是否应转为横向滚动（存在横向溢出且纵向分量占主导；触控板原生横滚不拦截） */
export function shouldConvertWheelToHorizontal(
  deltaX: number,
  deltaY: number,
  metrics: Pick<LineageScrollMetrics, "scrollWidth" | "clientWidth">,
  epsilon: number = OVERFLOW_EPSILON
): boolean {
  if (metrics.scrollWidth - metrics.clientWidth <= epsilon) return false
  return Math.abs(deltaY) > Math.abs(deltaX)
}

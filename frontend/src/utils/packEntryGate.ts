/* ==========================================================================
 * Phase 3D Batch 3：大厅主题进入的启动连通门禁（纯函数，便于单测）
 *
 * 语义：
 * - 大厅浏览不拦截；
 * - 点主题卡进包前，若生图未连通（overview + 本地 Key），先弹网关配置弹窗；
 * - 弹窗「保存并测试」连通后，自动进入此前所选主题；
 * - 「暂不配置，仅预览进入」允许先浏览。
 *
 * 决策与副作用解耦：本模块只返回决策，弹窗 / 路由由 App.vue 执行。
 * ========================================================================== */

import { resolveImageConnected } from "../composables/useGatewayConfig"

export type PackEntryDecision =
  | { action: "enter"; packId: string }
  | { action: "gate"; packId: string }

/** 点主题卡时的门禁决策：连通→直接进包；未连通→弹窗并记住目标包 */
export function decidePackEntry(
  packId: string,
  overview: any,
  localKey?: string
): PackEntryDecision {
  return resolveImageConnected(overview, localKey)
    ? { action: "enter", packId }
    : { action: "gate", packId }
}

export type PendingEntryDecision =
  | { action: "enter"; packId: string }
  | { action: "stay" }

/** 弹窗保存连通 / 跳过预览后：若有 pending 目标包则进入，否则留在大厅 */
export function resolvePendingEntry(pendingPackId: string | null): PendingEntryDecision {
  return pendingPackId ? { action: "enter", packId: pendingPackId } : { action: "stay" }
}

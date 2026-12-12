import { afterEach, describe, expect, it } from "vitest"
import { decidePackEntry, resolvePendingEntry } from "../src/utils/packEntryGate"
import { gatewayConfig } from "../src/composables/useGatewayConfig"

/* ==========================================================================
 * Phase 3D Batch 3：大厅主题进入的启动连通门禁
 *
 * 覆盖任务单行为：
 * - 未连通 → 点主题卡：门禁弹窗（gate），记住目标 packId；
 * - 保存并测试连通 → 自动进入此前所选主题（gate → pending → enter）；
 * - 「暂不配置，仅预览进入」→ 有 pending 则允许先浏览；
 * - 无 pending 且取消/关闭 → 留在大厅。
 * ========================================================================== */

const OVERVIEW_CONNECTED = { image_connected: true, providers: [] }
const OVERVIEW_UNCONNECTED = { image_connected: false, providers: [] }

afterEach(() => {
  gatewayConfig.providerId = ""
  gatewayConfig.imageApiKey = ""
  gatewayConfig.deepseekApiKey = ""
  gatewayConfig.adminToken = ""
})

describe("decidePackEntry（点主题卡门禁）", () => {
  it("未连通且无本地 Key → gate 并记住目标主题", () => {
    gatewayConfig.imageApiKey = ""
    const decision = decidePackEntry("pack-cyber", OVERVIEW_UNCONNECTED, "")
    expect(decision).toEqual({ action: "gate", packId: "pack-cyber" })
  })

  it("服务端已连通（image_connected=true）→ 直接进入", () => {
    const decision = decidePackEntry("pack-cyber", OVERVIEW_CONNECTED, "")
    expect(decision).toEqual({ action: "enter", packId: "pack-cyber" })
  })

  it("本地已填个人 Key → 视为连通，直接进入", () => {
    const decision = decidePackEntry("pack-cyber", OVERVIEW_UNCONNECTED, "sk-local-key")
    expect(decision).toEqual({ action: "enter", packId: "pack-cyber" })
  })
})

describe("gate → 保存连通 → 自动进入刚才所选主题", () => {
  it("门禁记住 pending，保存连通后 resolvePendingEntry 自动进入同一主题", () => {
    // 1) 未连通点主题卡 → 弹门禁，记住目标
    const decision = decidePackEntry("pack-cyber", OVERVIEW_UNCONNECTED, "")
    expect(decision).toEqual({ action: "gate", packId: "pack-cyber" })
    const pendingPackId = decision.action === "gate" ? decision.packId : null
    expect(pendingPackId).toBe("pack-cyber")

    // 2) 弹窗「保存并测试」连通后（GatewayConfigModal 仅在 /api/gateway/test ok 时 emit saved）
    //    App 调 resolvePendingEntry(pending) → 自动进入同一主题
    expect(resolvePendingEntry(pendingPackId)).toEqual({ action: "enter", packId: "pack-cyber" })
  })

  it("「暂不配置，仅预览进入」：有 pending 仍允许先浏览目标主题", () => {
    expect(resolvePendingEntry("pack-cyber")).toEqual({ action: "enter", packId: "pack-cyber" })
  })

  it("无 pending（直接点顶栏开弹窗后关闭）→ 留在大厅，不误入包", () => {
    expect(resolvePendingEntry(null)).toEqual({ action: "stay" })
  })
})

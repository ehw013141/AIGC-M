<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed } from "vue"
import ActivityRail from "./components/ActivityRail.vue"
import LaunchLobby from "./components/LaunchLobby.vue"
import TopbarGatewayHeader from "./components/TopbarGatewayHeader.vue"
import PhotographyWorkbenchView from "./components/PhotographyWorkbenchView.vue"
import GatewayConfigModal from "./components/GatewayConfigModal.vue"
import AdminUnlockModal from "./components/AdminUnlockModal.vue"
import { usePackSession } from "./composables/usePackSession"
import { enterPackSession, leavePackSession, type AppView } from "./utils/lobbyWiring"
import {
  gatewayConfig,
  gatewayHeaders,
  resolveDeepseekConnected,
  setAdminToken,
} from "./composables/useGatewayConfig"
import { decidePackEntry, resolvePendingEntry } from "./utils/packEntryGate"
import { setAdminUnlockHandler } from "./api/http"

/* ==========================================================================
 * 壳层 App.vue：全局导航 / 网关配置与连通门禁 / 大厅 / 管理员解锁
 * 创作台（含资产中心 / 作品库 / 灯箱 / 创意中心 / 解构）全部下沉到
 * PhotographyWorkbenchView.vue，壳层只持有跨视图共享的包会话与网关状态。
 * ========================================================================== */

// 兼容开发模式 (Vite 5173 -> 8000) 与生产单端口托管模式
const API_BASE =
  (import.meta as any).env?.VITE_API_BASE ||
  ((import.meta as any).env?.DEV ? "http://127.0.0.1:8000" : "")

// ARC-1：包会话由壳层持有（Topbar 包名 / 大厅进包 / 工作台读写同一实例）
const packSession = usePackSession({ apiBase: API_BASE })

// ==================== 全屏视图（大厅 / 创作台 / 资产中心 / 作品库） ====================
const activeView = ref<AppView>("lobby")
// 大厅入口失败提示（进入插件包失败时留在大厅，不半进入工作台）
const lobbyEntryError = ref("")

// 工作台视图实例：Topbar 读其只读状态，进包后调用其套组态写回入口
const workbenchRef = ref<InstanceType<typeof PhotographyWorkbenchView> | null>(null)

// 视图切换统一走 openView（作品库常驻挂载由工作台视图内部接管）
const openView = (view: AppView) => {
  activeView.value = view
}

const openCreativeCenter = () => {
  workbenchRef.value?.openCreativeCenter()
}

// ==================== 网关配置 / 连通门禁 / 管理员解锁 ====================
const gatewayOverview = ref<any>(null)
const checkingGateway = ref(false)
const gatewayPopoverOpen = ref(false)

const gatewayConfigOpen = ref(false)
// 未连通时点击主题：记住目标包，保存连通后自动进入
const pendingPackId = ref<string | null>(null)
const adminUnlockOpen = ref(false)
let adminUnlockResolve: ((token: string | null) => void) | null = null

// 注册 403 ADMIN_AUTH_REQUIRED 解锁处理器：弹窗 → 解析口令 → http.ts 自动重试
setAdminUnlockHandler(
  () =>
    new Promise<string | null>(resolve => {
      adminUnlockResolve = resolve
      adminUnlockOpen.value = true
    })
)

const handleAdminUnlocked = (token: string) => {
  adminUnlockOpen.value = false
  setAdminToken(token)
  adminUnlockResolve?.(token)
  adminUnlockResolve = null
}

const handleAdminCancel = () => {
  adminUnlockOpen.value = false
  adminUnlockResolve?.(null)
  adminUnlockResolve = null
}

/** DeepSeek 依赖动作守卫：未连通时友好引导开网关配置弹窗，不白屏不报错 */
function ensureDeepseekReady(): boolean {
  if (resolveDeepseekConnected(gatewayOverview.value, gatewayConfig.deepseekApiKey)) return true
  gatewayConfigOpen.value = true
  return false
}

/** 传给工作台视图：看图说话 / AB 反差面板开启前的 DeepSeek 连通态 */
const deepseekReady = computed(() =>
  resolveDeepseekConnected(gatewayOverview.value, gatewayConfig.deepseekApiKey)
)

// --- 查询全网关（Agent Plan + DeepSeek）配置状态、DeepSeek 余额与本会话用量 ---
async function fetchGatewayOverview() {
  checkingGateway.value = true
  try {
    const res = await fetch(`${API_BASE}/api/gateway/overview`, { headers: gatewayHeaders() })
    if (!res.ok) return
    gatewayOverview.value = await res.json()
  } catch {
    gatewayOverview.value = null
  } finally {
    checkingGateway.value = false
  }
}

// 壳层只保留网关胶囊的点击外部收起（keydown 与工作台 clickoutside 已下沉视图）
const handleGlobalClickOutside = (e: MouseEvent) => {
  const target = e.target as HTMLElement | null
  if (gatewayPopoverOpen.value && target && !target.closest(".topbar-gateway-wrap")) {
    gatewayPopoverOpen.value = false
  }
}

onMounted(() => {
  window.addEventListener("mousedown", handleGlobalClickOutside)
})

onUnmounted(() => {
  window.removeEventListener("mousedown", handleGlobalClickOutside)
})

// ==================== 大厅 ↔ 工作台接线 ====================
// 进入插件包：加载 → 入口套组水合 → 工作台写回套组态表单，随后切创作台
const enterPackNow = async (packId: string) => {
  lobbyEntryError.value = ""
  const outcome = await enterPackSession(packSession, packId)
  if (!outcome.set) {
    lobbyEntryError.value = outcome.error || "插件包加载失败"
    return
  }
  workbenchRef.value?.applyEnteredPack(outcome.set)
  activeView.value = "studio"
}

// 启动连通门禁：大厅浏览不拦截；点主题卡进包前查 image_connected（overview + 本地 Key）
const enterPack = async (packId: string) => {
  const decision = decidePackEntry(packId, gatewayOverview.value, gatewayConfig.imageApiKey)
  if (decision.action === "gate") {
    pendingPackId.value = decision.packId
    gatewayConfigOpen.value = true
    return
  }
  await enterPackNow(decision.packId)
}

// DEV-ONLY：工作台 ?mockpacks=1&enterpack=<packId> 挂载后上抛，仅供本地截图
const handleDevEnterPack = async (packId: string) => {
  await enterPack(packId)
}

// 网关配置弹窗回调：保存并测试连通 → 自动进入刚才所选主题
const handleGatewaySaved = async () => {
  gatewayConfigOpen.value = false
  await fetchGatewayOverview()
  const decision = resolvePendingEntry(pendingPackId.value)
  pendingPackId.value = null
  if (decision.action === "enter") await enterPackNow(decision.packId)
}

// 「暂不配置，仅预览进入」：允许先浏览目标主题
const handleGatewaySkip = async () => {
  gatewayConfigOpen.value = false
  const decision = resolvePendingEntry(pendingPackId.value)
  pendingPackId.value = null
  if (decision.action === "enter") await enterPackNow(decision.packId)
}

const handleGatewayClose = () => {
  gatewayConfigOpen.value = false
  pendingPackId.value = null
}

// 返回大厅：只卸载 Pack 会话（Core 底座与工作台表单原样保留）
const returnToLobby = () => {
  leavePackSession(packSession)
  lobbyEntryError.value = ""
  activeView.value = "lobby"
}
</script>

<template>
  <!-- 外层画布：柔和明亮的星雾岩灰蓝背景，四周留白 -->
  <div class="viewport-backdrop">
    <!-- 悬浮居中三栏工作台 (Floating 3-Column Workbench) -->
    <div class="floating-workbench">
      <!-- 顶部全局导航栏 -->
      <TopbarGatewayHeader
        :gateway-overview="gatewayOverview"
        :checking-gateway="checkingGateway"
        :popover-open="gatewayPopoverOpen"
        :loading="workbenchRef?.loading ?? false"
        :arbitrating-prior="workbenchRef?.arbitratingPrior ?? false"
        :has-error="!!workbenchRef?.renderError"
        :elapsed-seconds="workbenchRef?.elapsedSeconds ?? 0"
        :mode="activeView === 'lobby' ? 'lobby' : 'studio'"
        :active-pack="packSession.manifest.value?.name || packSession.activePackId.value || ''"
        @toggle-popover="gatewayPopoverOpen = !gatewayPopoverOpen"
        @refresh="fetchGatewayOverview"
        @return-lobby="returnToLobby"
        @open-view="openView($event)"
        @open-gateway-config="gatewayConfigOpen = true"
      />

      <!-- 主体区：左侧 Activity Rail + 大厅 / 创作台视图（含资产中心 / 作品库） -->
      <div class="workbench-main">
        <ActivityRail v-if="activeView !== 'lobby'" :active-view="activeView" @update:active-view="openView($event)"
          @open-creative-center="openCreativeCenter" />

        <!-- 大厅：插件包卡片流（进入后切创作台） -->
        <div v-if="activeView === 'lobby'" class="lobby-host">
          <p v-if="lobbyEntryError" class="lobby-entry-error" role="alert">{{ lobbyEntryError }}</p>
          <LaunchLobby :api-base="API_BASE" @enter-pack="enterPack" />
        </div>

        <!-- 创作台视图：三栏主体 + 资产中心 + 作品库（内部 v-show 保住表单 / 参考图 / 成片 DOM 状态） -->
        <PhotographyWorkbenchView
          ref="workbenchRef"
          :active-view="activeView"
          :pack-session="packSession"
          :api-base="API_BASE"
          :deepseek-ready="deepseekReady"
          :ensure-deepseek-ready="ensureDeepseekReady"
          :fetch-gateway-overview="fetchGatewayOverview"
          @change-view="openView"
          @return-lobby="returnToLobby"
          @need-gateway="gatewayConfigOpen = true"
          @dev-enter-pack="handleDevEnterPack"
        />
      </div>
    </div>

    <!-- Phase 3D Batch 3：网关配置弹窗（大厅网关监控胶囊 / 连通门禁 / DeepSeek 降级引导） -->
    <GatewayConfigModal
      :open="gatewayConfigOpen"
      :api-base="API_BASE"
      :overview="gatewayOverview"
      @close="handleGatewayClose"
      @saved="handleGatewaySaved"
      @skip="handleGatewaySkip"
    />

    <!-- Phase 3D Batch 3：管理员口令解锁小弹窗（403 ADMIN_AUTH_REQUIRED 触发） -->
    <AdminUnlockModal
      :open="adminUnlockOpen"
      :api-base="API_BASE"
      @unlocked="handleAdminUnlocked"
      @cancel="handleAdminCancel"
    />
  </div>
</template>

<style scoped>
/* UI-1b：大厅宿主（LaunchLobby 根为 height:100%，需 flex:1 撑满 workbench-main 剩余宽度） */
.lobby-host {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
}

.lobby-entry-error {
  margin: 0;
  padding: 8px 16px;
  font-size: 0.78rem;
  color: #fecdd3;
  background: rgba(244, 63, 94, 0.16);
  border-bottom: 1px solid rgba(244, 63, 94, 0.4);
}
</style>

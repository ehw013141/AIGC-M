<script setup lang="ts">
import { computed } from "vue"
import { formatTokenCount } from "../config/studioOptions"

const props = defineProps<{
  gatewayOverview: any
  checkingGateway: boolean
  popoverOpen: boolean
  loading: boolean
  arbitratingPrior: boolean
  hasError: boolean
  elapsedSeconds: number
  /** UI-1b 契约：大厅 / 工作台双态（缺省 = 旧版工作台行为） */
  mode?: "lobby" | "studio"
  /** 当前插件包显示名（工作台态包徽章） */
  activePack?: string
}>()

const emit = defineEmits<{
  (e: "toggle-popover"): void
  (e: "refresh"): void
  (e: "return-lobby"): void
  (e: "open-view", view: "gallery" | "asset"): void
  (e: "open-gateway-config"): void
}>()

const isLobby = computed(() => props.mode === "lobby")

/** 大厅胶囊：当前激活生图模型的简称徽章（overview.providers[].active） */
const activeProviderLabel = computed(() => {
  const list = Array.isArray(props.gatewayOverview?.providers) ? props.gatewayOverview.providers : []
  const active = list.find((p: any) => p && p.active) || list[0]
  return String(active?.label || "未配置")
})

/** 大厅胶囊状态灯：image_connected=true 为绿，否则红（#f43f5e） */
const imageConnected = computed(() => props.gatewayOverview?.image_connected === true)
</script>

<template>
  <header class="topbar">
    <div class="brand">
      <div class="logo-dot"></div>
      <div class="brand-text">
        <span class="brand-title">AIGC-M Studio</span>
        <span class="brand-divider">/</span>
        <span class="brand-sub">火山方舟 Agent Plan · Seedream视觉工作台</span>
      </div>

      <!-- 工作台态：当前插件包徽章 + 返回大厅 / 切换主题 -->
      <template v-if="!isLobby">
        <span class="pack-badge" :title="activePack ? `当前插件包：${activePack}` : '尚未进入插件包'">
          <span class="pack-dot" aria-hidden="true"></span>
          <span class="pack-name" :title="activePack || '未入包'">{{ activePack || "未入包" }}</span>
        </span>
        <button type="button" class="topbar-btn" @click="emit('return-lobby')">返回大厅</button>
      </template>
    </div>

    <!-- 顶栏中央：大厅态单一网关监控胶囊 / 工作台态全网关状态与用量中心 -->
    <div class="topbar-gateway-wrap">
      <!-- 大厅态（A3）：单一「网关监控」胶囊，点击打开网关配置弹窗 -->
      <button v-if="isLobby" type="button" class="gw-monitor-pill" @click="emit('open-gateway-config')"
        title="点击打开网关配置">
        <span class="gw-status-dot" :class="imageConnected ? 'ok' : 'bad'"></span>
        <span class="gw-monitor-label">网关监控</span>
        <span class="gw-model-badge">{{ activeProviderLabel }}</span>
      </button>

      <template v-else>
      <button type="button" class="gw-pill" @click="emit('toggle-popover')"
        title="点击展开查看 Agent Plan 与 DeepSeek 网关详情">
        <span class="gw-dot" :class="gatewayOverview?.ark?.status === 'ready' ? 'ok' : 'warn'"></span>
        <span class="gw-name">Agent Plan</span>
        <span class="gw-metric">
          {{ gatewayOverview?.ark?.status === 'ready' ? `已出 ${gatewayOverview.ark.usage?.images || 0} 张` : 'Key 未配置' }}
        </span>
      </button>

      <button type="button" class="gw-pill" @click="emit('toggle-popover')"
        title="点击展开查看 DeepSeek 实时余额与 Token 用量">
        <span class="gw-dot" :class="gatewayOverview?.deepseek?.status === 'ready' ? 'ok' : 'warn'"></span>
        <span class="gw-name">DeepSeek</span>
        <span class="gw-metric">
          {{
            gatewayOverview?.deepseek?.balance
              ? `¥${gatewayOverview.deepseek.balance.total_balance}`
              : gatewayOverview?.deepseek?.status === 'unconfigured'
                ? '未配置'
                : '检测中…'
          }}
          <template v-if="gatewayOverview?.deepseek?.usage?.total_tokens">
            · {{ formatTokenCount(gatewayOverview.deepseek.usage.total_tokens) }} tok
          </template>
        </span>
      </button>

      <button type="button" class="gw-refresh-btn" :disabled="checkingGateway" @click="emit('refresh')"
        title="立即刷新所有网关配置状态与会话用量">
        {{ checkingGateway ? "⏳" : "🔄" }}
      </button>

      <!-- 展开浮层：全网关详细诊断、额度与会话用量 -->
      <Transition name="dropdown-fade">
        <div v-if="popoverOpen" class="gateway-popover" @click.stop>
          <div class="gwp-hd">
            <span>🌐 全网关状态、额度与会话用量</span>
            <button type="button" class="ws-pill" :disabled="checkingGateway" @click="emit('refresh')">
              {{ checkingGateway ? "刷新中…" : "🔄 刷新" }}
            </button>
          </div>

          <div class="gwp-item">
            <div class="gwp-row">
              <strong>Agent Plan（火山方舟 · Seedream 5.5）</strong>
              <span class="protocol-tag">{{ gatewayOverview?.ark?.status === 'ready' ? 'Key 已配置' : 'Key 未配置' }}</span>
            </div>
            <div class="gwp-sub">
              本次会话：请求 {{ gatewayOverview?.ark?.usage?.requests || 0 }} 次 · 成片
              <strong>{{ gatewayOverview?.ark?.usage?.images || 0 }}</strong> 张
            </div>
            <div class="gwp-note">{{ gatewayOverview?.ark?.balance_note || 'Agent Plan 套餐额度抵扣，额度见火山引擎控制台' }}</div>
          </div>

          <div class="gwp-item">
            <div class="gwp-row">
              <strong>DeepSeek ({{ gatewayOverview?.deepseek?.model || 'deepseek-chat' }} / {{
                gatewayOverview?.deepseek?.vision_model || 'deepseek-flash' }})</strong>
              <span class="protocol-tag">{{ gatewayOverview?.deepseek?.status === 'ready' ? '在线' :
                (gatewayOverview?.deepseek?.error || '未配置') }}</span>
            </div>
            <div v-if="gatewayOverview?.deepseek?.balance" class="gwp-sub">
              总余额：<strong>{{ gatewayOverview.deepseek.balance.currency }} {{
                gatewayOverview.deepseek.balance.total_balance
                }}</strong>
              （充值 {{ gatewayOverview.deepseek.balance.topped_up_balance }} · 赠送 {{
                gatewayOverview.deepseek.balance.granted_balance }}）
            </div>
            <div class="gwp-sub">
              本次会话：{{ gatewayOverview?.deepseek?.usage?.requests || 0 }} 次调用 ·
              {{ formatTokenCount(gatewayOverview?.deepseek?.usage?.total_tokens || 0) }} tokens
              （缓存命中 {{ formatTokenCount(gatewayOverview?.deepseek?.usage?.cached_tokens || 0) }}）
            </div>
          </div>
        </div>
      </Transition>
      </template>
    </div>

    <div class="topbar-actions">
      <template v-if="!isLobby">
        <div class="status-pill">
          <span class="status-dot" :class="{
            busy: loading || arbitratingPrior,
            err: hasError && !loading,
          }"></span>
          <span>{{
            loading
              ? `渲染中 ${elapsedSeconds.toFixed(1)}s`
              : arbitratingPrior
                ? "物理仲裁中…"
                : hasError
                  ? "渲染异常"
                  : "就绪 Ready"
          }}</span>
        </div>
        <div class="ver-pill">v1.0 preview</div>
      </template>
    </div>
  </header>
</template>

<style scoped>
/* 顶部栏（三段等权网格，确保中央网关胶囊严格位于整条顶栏正中） */
.topbar {
  height: 54px;
  padding: 0 22px;
  border-bottom: 1px solid var(--border-subtle);
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  background: rgba(34, 43, 62, 0.72);
  flex-shrink: 0;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  overflow: hidden;
}

.logo-dot {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: linear-gradient(135deg, #818cf8, #38bdf8);
  box-shadow: 0 0 12px rgba(56, 189, 248, 0.75);
  flex-shrink: 0;
}

.brand-text {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
}

.brand-title {
  font-size: 1rem;
  font-weight: 800;
  letter-spacing: 0.4px;
  color: #ffffff;
  white-space: nowrap;
}

.brand-divider {
  color: var(--text-muted);
}

.brand-sub {
  font-size: 0.78rem;
  color: var(--text-sec);
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ==================== UI-1b：工作台态包徽章 + 顶栏小按钮 ==================== */
.pack-badge {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 24px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 700;
  color: #e0e7ff;
  background: rgba(99, 102, 241, 0.22);
  border: 1px solid rgba(129, 140, 248, 0.5);
  white-space: nowrap;
}

.pack-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--accent-bright);
  box-shadow: 0 0 8px rgba(99, 102, 241, 0.8);
}

.pack-name {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.topbar-btn {
  flex-shrink: 0;
  height: 28px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: rgba(30, 39, 56, 0.75);
  color: var(--text-sec);
  font-size: 0.74rem;
  font-weight: 600;
  line-height: 26px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s, background 0.15s;
}

.topbar-btn:hover {
  border-color: rgba(129, 140, 248, 0.55);
  color: #ffffff;
  background: rgba(45, 58, 84, 0.92);
}

.topbar-btn:focus-visible {
  outline: none;
  border-color: rgba(129, 140, 248, 0.85);
  color: #ffffff;
}

.topbar-actions {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 10px;
  justify-self: end;
}

.status-pill {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 4px 11px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid var(--border-subtle);
  font-size: 0.74rem;
  color: var(--text-main);
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent-emerald);
  box-shadow: 0 0 8px rgba(16, 185, 129, 0.8);
}

.status-dot.busy {
  background: #f59e0b;
  box-shadow: 0 0 10px rgba(245, 158, 11, 0.9);
  animation: pulseDot 1s infinite ease-in-out;
}

.status-dot.err {
  background: #f43f5e;
  box-shadow: 0 0 10px rgba(244, 63, 94, 0.9);
}

.ver-pill {
  font-size: 0.72rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #e0e7ff;
  background: rgba(99, 102, 241, 0.28);
  border: 1px solid rgba(129, 140, 248, 0.45);
  padding: 3px 9px;
  border-radius: 6px;
  font-weight: 700;
  white-space: nowrap;
  flex-shrink: 0;
}

/* 响应式窄屏适配 */

/* ==================== 顶栏全网关状态与额度中心 ==================== */
.topbar-gateway-wrap {
  position: relative;
  display: flex;
  align-items: center;
  gap: 7px;
  justify-self: center;
}

.gw-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgba(226, 232, 240, 0.16);
  background: rgba(30, 39, 56, 0.82);
  color: var(--text-main);
  font-size: 0.72rem;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.15s, background 0.15s;
}

.gw-pill:hover {
  border-color: rgba(129, 140, 248, 0.55);
  background: rgba(45, 58, 84, 0.92);
}

.gw-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.gw-dot.ok {
  background: #10b981;
  box-shadow: 0 0 8px rgba(16, 185, 129, 0.8);
}

.gw-dot.warn {
  background: #f59e0b;
}

.gw-name {
  font-weight: 700;
  color: #e2e8f0;
}

.gw-metric {
  color: #bae6fd;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.7rem;
}

.gw-refresh-btn {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 1px solid rgba(226, 232, 240, 0.16);
  background: rgba(30, 39, 56, 0.75);
  color: var(--text-sec);
  font-size: 0.72rem;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.gw-refresh-btn:hover:not(:disabled) {
  border-color: #38bdf8;
  color: #ffffff;
}

/* 大厅态单一「网关监控」胶囊（A3）：高 30px、radius 999、字号 0.74rem */
.gw-monitor-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid rgba(226, 232, 240, 0.16);
  background: rgba(30, 39, 56, 0.82);
  color: var(--text-main);
  font-size: 0.74rem;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.15s, background 0.15s;
}
.gw-monitor-pill:hover {
  border-color: rgba(129, 140, 248, 0.55);
  background: rgba(45, 58, 84, 0.92);
}
.gw-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.gw-status-dot.ok {
  background: var(--accent-emerald);
  box-shadow: 0 0 8px rgba(16, 185, 129, 0.8);
}
.gw-status-dot.bad {
  background: #f43f5e;
  box-shadow: 0 0 8px rgba(244, 63, 94, 0.8);
}
.gw-monitor-label {
  font-weight: 700;
  color: #e2e8f0;
}
.gw-model-badge {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 0.68rem;
  font-weight: 700;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.35);
}

.gateway-popover {
  position: absolute;
  top: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  width: 390px;
  padding: 12px 14px;
  border-radius: 14px;
  background: #1e273b;
  border: 1px solid rgba(129, 140, 248, 0.5);
  box-shadow: 0 18px 46px rgba(7, 11, 20, 0.78);
  z-index: 200;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.gwp-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.78rem;
  font-weight: 700;
  color: #ffffff;
  padding-bottom: 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.gwp-item {
  padding: 8px 10px;
  border-radius: 9px;
  background: rgba(35, 44, 64, 0.78);
  border: 1px solid rgba(255, 255, 255, 0.08);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.gwp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.76rem;
}

.gwp-sub {
  font-size: 0.71rem;
  color: #cbd5e1;
}

.gwp-note {
  font-size: 0.67rem;
  color: #94a3b8;
}

@media (max-width: 1360px) {
  

  .brand-divider,
  .brand-sub {
    display: none;
  }
  

  .gw-pill {
    padding: 3px 8px;
    font-size: 0.69rem;
  }

  /* Phase 3B 锚点 14：窄屏紧凑化 */
  .pack-name {
    max-width: 108px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .topbar-btn {
    height: 26px;
    padding: 0 8px;
    font-size: 0.70rem;
  }
}
</style>

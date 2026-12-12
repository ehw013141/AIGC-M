<script setup lang="ts">
/* ==========================================================================
 * Phase 3D Batch 3：网关配置弹窗（A11-A13）
 *
 * - 生图区：4 款预置 provider 单选 pill（以 overview.providers[] 动态渲染）
 *   + password 型 Key（显隐切换）+「测试连通」；
 * - .env 已配置时显示 cyan 信息条；
 * - DeepSeek 可选区 + 灰字降级说明；
 * - 底部「保存并测试」/「暂不配置，仅预览进入」。
 * 安全：Key 仅写浏览器存储并经请求头外发，绝不回显进 DOM 明文或日志。
 * ========================================================================== */
import { computed, ref, watch } from "vue"
import {
  PROVIDER_WHITELIST,
  clearLocalKeys,
  fetchGatewayOverview,
  gatewayConfig,
  saveGatewayConfig,
} from "../composables/useGatewayConfig"

const props = defineProps<{
  open: boolean
  apiBase: string
  overview?: any
}>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "saved", payload: { connected: boolean }): void
  (e: "skip"): void
}>()

interface ProviderOption {
  id: string
  label: string
  env_configured: boolean
}

const FALLBACK_PROVIDERS: ProviderOption[] = [
  { id: "seedream_5_5", label: "Seedream 5.5", env_configured: false },
  { id: "minimax_h3", label: "minimax-H3 Image", env_configured: false },
  { id: "nanobanana_3", label: "nanobanana 3", env_configured: false },
  { id: "gpt_image", label: "GPT-Image", env_configured: false },
]

// 清除本地 Key 后本地重新拉取总览覆盖父组件传入值，回落显示 .env 状态
const localOverview = ref<any>(null)
const effectiveOverview = computed<any>(() => localOverview.value ?? props.overview)

const providerOptions = computed<ProviderOption[]>(() => {
  const list: any[] = Array.isArray(effectiveOverview.value?.providers) ? effectiveOverview.value.providers : []
  const whitelisted = list
    .filter(item => item && (PROVIDER_WHITELIST as readonly string[]).includes(String(item.id)))
    .map(item => ({
      id: String(item.id),
      label: String(item.label || item.id),
      env_configured: item.env_configured === true,
    }))
  return whitelisted.length ? whitelisted : FALLBACK_PROVIDERS
})

const providerId = ref("")
const imageKey = ref("")
const dsKey = ref("")
const showImageKey = ref(false)
const showDsKey = ref(false)
const testingImage = ref(false)
const testingDs = ref(false)
const saving = ref(false)
const clearing = ref(false)
const errorText = ref("")
const imageTest = ref<{ ok: boolean; message: string; supported?: boolean } | null>(null)
const dsTest = ref<{ ok: boolean; message: string } | null>(null)

const activeEnvConfigured = computed(() => {
  const cur = providerOptions.value.find(p => p.id === providerId.value)
  return Boolean(cur?.env_configured)
})

watch(
  () => props.open,
  open => {
    if (!open) return
    const options = providerOptions.value
    const saved = String(gatewayConfig.providerId || "")
    const fromOverview = String(props.overview?.active_provider || "")
    const pick = (PROVIDER_WHITELIST as readonly string[]).includes(saved)
      ? saved
      : (PROVIDER_WHITELIST as readonly string[]).includes(fromOverview)
        ? fromOverview
        : options[0]?.id || "seedream_5_5"
    providerId.value = pick
    imageKey.value = gatewayConfig.imageApiKey
    dsKey.value = gatewayConfig.deepseekApiKey
    showImageKey.value = false
    showDsKey.value = false
    localOverview.value = null
    testingImage.value = false
    testingDs.value = false
    saving.value = false
    clearing.value = false
    errorText.value = ""
    imageTest.value = null
    dsTest.value = null
  }
)

const buildHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (providerId.value) headers["X-Image-Provider"] = providerId.value
  if (imageKey.value.trim()) headers["X-Image-Api-Key"] = imageKey.value.trim()
  if (dsKey.value.trim()) headers["X-Deepseek-Api-Key"] = dsKey.value.trim()
  return headers
}

const callTest = async (
  target: "image" | "deepseek"
): Promise<{ ok: boolean; message: string; supported?: boolean }> => {
  try {
    const res = await fetch(`${props.apiBase}/api/gateway/test`, {
      method: "POST",
      headers: buildHeaders(),
      body: JSON.stringify({
        target,
        provider_id: target === "image" ? providerId.value : undefined,
      }),
    })
    const data = await res.json().catch(() => ({} as any))
    return {
      ok: res.ok && data?.ok === true,
      supported: data?.probe_supported !== false,
      message: String(data?.message || (data?.ok ? "连通" : `HTTP ${res.status}`)),
    }
  } catch (e: any) {
    return { ok: false, message: e?.message ? String(e.message) : "网络异常" }
  }
}

const testImage = async () => {
  if (testingImage.value) return
  testingImage.value = true
  imageTest.value = null
  try {
    imageTest.value = await callTest("image")
  } finally {
    testingImage.value = false
  }
}

const testDeepseek = async () => {
  if (testingDs.value) return
  testingDs.value = true
  dsTest.value = null
  try {
    dsTest.value = await callTest("deepseek")
  } finally {
    testingDs.value = false
  }
}

const saveAndTest = async () => {
  if (saving.value) return
  saving.value = true
  errorText.value = ""
  try {
    // 先测试再落盘：连通通过（或 provider 本身不支持探针）才保存，避免失败仍持久化 Key
    const result = await callTest("image")
    imageTest.value = result
    const canPersist = result.ok || result.supported === false
    if (!canPersist) {
      errorText.value = "连通未通过，未保存本地 Key；请检查 Key 或改用服务端默认配置后重试"
      return
    }
    saveGatewayConfig({
      providerId: providerId.value,
      imageApiKey: imageKey.value,
      deepseekApiKey: dsKey.value,
    })
    emit("saved", { connected: true })
  } finally {
    saving.value = false
  }
}

const clearKeys = async () => {
  if (clearing.value) return
  clearing.value = true
  try {
    clearLocalKeys()
    imageKey.value = ""
    dsKey.value = ""
    imageTest.value = null
    dsTest.value = null
    errorText.value = ""
    // 立即重新拉取总览（不带旧 Key），回落显示服务端 .env 配置状态
    const overview = await fetchGatewayOverview(props.apiBase, {})
    if (overview) localOverview.value = overview
  } finally {
    clearing.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="gw-fade">
      <div v-if="open" class="gw-mask" @click.self="emit('close')">
        <section class="gw-modal" role="dialog" aria-modal="true" aria-label="网关配置">
          <header class="gw-head">
            <h2 class="gw-title">🔌 网关配置</h2>
            <button type="button" class="gw-close" aria-label="关闭" @click="emit('close')">×</button>
          </header>

          <div class="gw-body">
            <div v-if="activeEnvConfigured" class="gw-env-note">
              已使用服务端默认配置（可选填入个人 Key 覆盖）
            </div>

            <section class="gw-section">
              <h3 class="gw-section-title">生图模型</h3>
              <div class="gw-provider-list">
                <button
                  v-for="p in providerOptions"
                  :key="p.id"
                  type="button"
                  class="gw-provider-pill"
                  :class="{ active: providerId === p.id }"
                  @click="providerId = p.id"
                >
                  {{ p.label }}
                </button>
              </div>

              <label class="gw-field">
                <span class="gw-field-label">API Key</span>
                <div class="gw-key-wrap">
                  <input
                    v-model="imageKey"
                    :type="showImageKey ? 'text' : 'password'"
                    class="gw-input"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder="填入该模型的 API Key（可留空使用服务端默认）"
                  />
                  <button type="button" class="gw-eye" :aria-label="showImageKey ? '隐藏' : '显示'"
                    @click="showImageKey = !showImageKey">
                    {{ showImageKey ? "🙈" : "👁" }}
                  </button>
                </div>
              </label>

              <div class="gw-test-row">
                <button type="button" class="gw-test-btn" :disabled="testingImage" @click="testImage">
                  {{ testingImage ? "测试中…" : "测试连通" }}
                </button>
                <span v-if="imageTest" class="gw-test-result"
                  :class="imageTest.ok ? 'ok' : imageTest.supported === false ? 'neutral' : 'bad'">
                  {{
                    imageTest.ok
                      ? "连通"
                      : imageTest.supported === false
                        ? `仅校验配置：${imageTest.message}`
                        : `失败：${imageTest.message}`
                  }}
                </span>
              </div>
            </section>

            <section class="gw-section">
              <h3 class="gw-section-title">DeepSeek（可选）</h3>
              <label class="gw-field">
                <span class="gw-field-label">API Key</span>
                <div class="gw-key-wrap">
                  <input
                    v-model="dsKey"
                    :type="showDsKey ? 'text' : 'password'"
                    class="gw-input"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder="可选，用于 AI 解构 / 物理仲裁 / 看图说话"
                  />
                  <button type="button" class="gw-eye" :aria-label="showDsKey ? '隐藏' : '显示'"
                    @click="showDsKey = !showDsKey">
                    {{ showDsKey ? "🙈" : "👁" }}
                  </button>
                </div>
              </label>
              <div class="gw-test-row">
                <button type="button" class="gw-test-btn" :disabled="testingDs" @click="testDeepseek">
                  {{ testingDs ? "测试中…" : "测试连通" }}
                </button>
                <span v-if="dsTest" class="gw-test-result" :class="dsTest.ok ? 'ok' : 'bad'">
                  {{ dsTest.ok ? "连通" : `失败：${dsTest.message}` }}
                </span>
              </div>
              <p class="gw-hint">不填仍可正常生图，仅暂禁 AI 解构、纸娃娃物理仲裁、看图说话与 AB 反差。</p>
            </section>

            <p v-if="errorText" class="gw-error">{{ errorText }}</p>
          </div>

          <footer class="gw-foot">
            <button
              type="button"
              class="gw-clear"
              :disabled="clearing"
              @click="clearKeys"
            >
              {{ clearing ? "清除中…" : "清除本地 Key" }}
            </button>
            <button type="button" class="gw-save" :disabled="saving" @click="saveAndTest">
              {{ saving ? "保存中…" : "保存并测试" }}
            </button>
            <button type="button" class="gw-skip" @click="emit('skip')">暂不配置，仅预览进入</button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.gw-mask {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(8, 12, 20, 0.72);
  z-index: 70;
}

.gw-modal {
  width: min(560px, 94vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  background: #1b2434;
  border: 1px solid var(--border-highlight, rgba(129, 140, 248, 0.5));
  box-shadow: 0 24px 60px rgba(4, 8, 16, 0.7);
  color: var(--text-main, #e2e8f0);
  overflow: hidden;
}

.gw-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--border-subtle, rgba(226, 232, 240, 0.14));
}

.gw-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 800;
}

.gw-close {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: none;
  background: transparent;
  color: var(--text-sec, #cbd5e1);
  font-size: 1.1rem;
  cursor: pointer;
}

.gw-close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}

.gw-body {
  padding: 16px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.gw-env-note {
  padding: 8px 12px;
  border-radius: 9px;
  background: rgba(56, 189, 248, 0.12);
  border: 1px solid rgba(56, 189, 248, 0.4);
  color: #bae6fd;
  font-size: 0.76rem;
}

.gw-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.gw-section-title {
  margin: 0;
  font-size: 0.82rem;
  font-weight: 700;
  color: var(--text-sec, #cbd5e1);
}

.gw-provider-list {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
}

.gw-provider-pill {
  height: 34px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid rgba(226, 232, 240, 0.16);
  background: rgba(30, 39, 56, 0.82);
  color: var(--text-sec, #cbd5e1);
  font-size: 0.78rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: all 0.14s ease;
}

.gw-provider-pill:hover {
  border-color: rgba(129, 140, 248, 0.55);
  color: #ffffff;
}

.gw-provider-pill.active {
  background: rgba(99, 102, 241, 0.42);
  border-color: #818cf8;
  color: #ffffff;
}

.gw-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.gw-field-label {
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--text-muted, #94a3b8);
}

.gw-key-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px 0 10px;
  height: 36px;
  border-radius: 9px;
  background: var(--bg-input, rgba(15, 23, 42, 0.55));
  border: 1px solid rgba(226, 232, 240, 0.18);
}

.gw-input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  outline: none;
  color: #ffffff;
  font-size: 0.78rem;
}

.gw-eye {
  flex-shrink: 0;
  background: none;
  border: none;
  cursor: pointer;
  font-size: 0.85rem;
  line-height: 1;
}

.gw-test-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.gw-test-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.2);
  background: rgba(30, 39, 56, 0.75);
  color: var(--text-main, #e2e8f0);
  font-size: 0.76rem;
  font-weight: 700;
  cursor: pointer;
}

.gw-test-btn:hover:not(:disabled) {
  border-color: #38bdf8;
  color: #ffffff;
}

.gw-test-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.gw-test-result {
  font-size: 0.76rem;
  font-weight: 700;
}

.gw-test-result.ok {
  color: #34d399;
}

.gw-test-result.bad {
  color: #fca5a5;
}

.gw-test-result.neutral {
  color: #fbbf24;
}

.gw-hint {
  margin: 0;
  font-size: 0.72rem;
  line-height: 1.5;
  color: var(--text-muted, #94a3b8);
}

.gw-error {
  margin: 0;
  font-size: 0.76rem;
  color: #fca5a5;
}

.gw-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 18px;
  border-top: 1px solid var(--border-subtle, rgba(226, 232, 240, 0.14));
}

.gw-clear {
  margin-right: auto;
  height: 36px;
  padding: 0 14px;
  border-radius: 9px;
  border: 1px solid rgba(248, 113, 113, 0.45);
  background: transparent;
  color: #fca5a5;
  font-size: 0.78rem;
  font-weight: 700;
  cursor: pointer;
}

.gw-clear:hover:not(:disabled) {
  background: rgba(248, 113, 113, 0.12);
  border-color: #f87171;
}

.gw-clear:disabled {
  opacity: 0.6;
  cursor: default;
}

.gw-save {
  height: 36px;
  padding: 0 18px;
  border-radius: 9px;
  border: 1px solid rgba(129, 140, 248, 0.7);
  background: rgba(99, 102, 241, 0.5);
  color: #ffffff;
  font-size: 0.8rem;
  font-weight: 800;
  cursor: pointer;
}

.gw-save:hover:not(:disabled) {
  background: rgba(99, 102, 241, 0.7);
}

.gw-save:disabled {
  opacity: 0.6;
  cursor: default;
}

.gw-skip {
  height: 36px;
  padding: 0 14px;
  border-radius: 9px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-sec, #cbd5e1);
  font-size: 0.78rem;
  cursor: pointer;
}

.gw-skip:hover {
  color: #ffffff;
  border-color: var(--border-subtle, rgba(226, 232, 240, 0.14));
}

.gw-fade-enter-active,
.gw-fade-leave-active {
  transition: opacity 0.15s ease;
}

.gw-fade-enter-from,
.gw-fade-leave-to {
  opacity: 0;
}
</style>

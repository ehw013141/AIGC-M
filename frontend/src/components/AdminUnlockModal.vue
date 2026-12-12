<script setup lang="ts">
/* ==========================================================================
 * Phase 3D Batch 3：管理员口令解锁弹窗（A14）
 *
 * - 资产写操作命中 403 ADMIN_AUTH_REQUIRED 时由 http.ts 触发弹出；
 * - 口令校验 POST /api/admin/verify，通过后写 sessionStorage 并回调解锁；
 * - 错误态输入框边框 #f43f5e；口令绝不回显进日志/响应。
 * ========================================================================== */
import { ref, watch } from "vue"
import { setAdminToken } from "../composables/useGatewayConfig"

const props = defineProps<{
  open: boolean
  apiBase: string
}>()

const emit = defineEmits<{
  (e: "unlocked", token: string): void
  (e: "cancel"): void
}>()

const token = ref("")
const busy = ref(false)
const hasError = ref(false)
const errorText = ref("")

watch(
  () => props.open,
  open => {
    if (!open) return
    token.value = ""
    busy.value = false
    hasError.value = false
    errorText.value = ""
  }
)

const submit = async () => {
  const value = token.value.trim()
  if (!value || busy.value) {
    hasError.value = true
    errorText.value = "请输入管理员口令"
    return
  }
  busy.value = true
  hasError.value = false
  errorText.value = ""
  try {
    const res = await fetch(`${props.apiBase}/api/admin/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: value }),
    })
    const data = await res.json().catch(() => ({} as any))
    if (res.ok && data?.ok === true) {
      setAdminToken(value)
      emit("unlocked", value)
    } else {
      hasError.value = true
      errorText.value = String(data?.message || "口令错误，请重试")
    }
  } catch (e: any) {
    hasError.value = true
    errorText.value = e?.message ? String(e.message) : "网络异常，请重试"
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="admin-fade">
      <div v-if="open" class="admin-mask" @click.self="emit('cancel')">
        <section class="admin-modal" role="dialog" aria-modal="true" aria-label="管理员口令解锁">
          <h2 class="admin-title">🔒 管理员口令</h2>
          <p class="admin-desc">该操作会修改资产，请输入管理员口令解锁。</p>
          <input
            v-model="token"
            type="password"
            class="admin-input"
            :class="{ 'has-error': hasError }"
            autocomplete="off"
            spellcheck="false"
            placeholder="管理员口令"
            @keydown.enter="submit"
          />
          <p v-if="errorText" class="admin-error">{{ errorText }}</p>
          <div class="admin-actions">
            <button type="button" class="admin-cancel" @click="emit('cancel')">取消</button>
            <button type="button" class="admin-submit" :disabled="busy" @click="submit">
              {{ busy ? "校验中…" : "解锁→" }}
            </button>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.admin-mask {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(8, 12, 20, 0.72);
  z-index: 71;
}

.admin-modal {
  width: min(380px, 92vw);
  padding: 18px;
  border-radius: 14px;
  background: #1b2434;
  border: 1px solid var(--border-highlight, rgba(129, 140, 248, 0.5));
  box-shadow: 0 24px 60px rgba(4, 8, 16, 0.7);
  color: var(--text-main, #e2e8f0);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.admin-title {
  margin: 0;
  font-size: 0.96rem;
  font-weight: 800;
}

.admin-desc {
  margin: 0;
  font-size: 0.76rem;
  line-height: 1.5;
  color: var(--text-sec, #cbd5e1);
}

.admin-input {
  height: 38px;
  padding: 0 12px;
  border-radius: 9px;
  background: var(--bg-input, rgba(15, 23, 42, 0.55));
  border: 1px solid rgba(226, 232, 240, 0.2);
  color: #ffffff;
  font-size: 0.82rem;
  outline: none;
}

.admin-input:focus {
  border-color: rgba(129, 140, 248, 0.7);
}

.admin-input.has-error {
  border-color: #f43f5e;
  box-shadow: 0 0 0 1px rgba(244, 63, 94, 0.4);
}

.admin-error {
  margin: 0;
  font-size: 0.74rem;
  color: #fca5a5;
}

.admin-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.admin-cancel {
  height: 34px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, rgba(226, 232, 240, 0.14));
  background: transparent;
  color: var(--text-sec, #cbd5e1);
  font-size: 0.78rem;
  cursor: pointer;
}

.admin-submit {
  height: 34px;
  padding: 0 18px;
  border-radius: 8px;
  border: 1px solid rgba(129, 140, 248, 0.7);
  background: rgba(99, 102, 241, 0.5);
  color: #ffffff;
  font-size: 0.8rem;
  font-weight: 800;
  cursor: pointer;
}

.admin-submit:hover:not(:disabled) {
  background: rgba(99, 102, 241, 0.7);
}

.admin-submit:disabled {
  opacity: 0.6;
  cursor: default;
}

.admin-fade-enter-active,
.admin-fade-leave-active {
  transition: opacity 0.15s ease;
}

.admin-fade-enter-from,
.admin-fade-leave-to {
  opacity: 0;
}
</style>

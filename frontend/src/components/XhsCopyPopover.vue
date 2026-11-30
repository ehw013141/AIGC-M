<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue"

const props = defineProps<{
  open: boolean
  titles: string[]
  activeTitleIndex: number
  body: string
  tags: string[]
  loading: boolean
  error: string
  copyOk: boolean
}>()

const emit = defineEmits<{
  (e: "select-title", index: number): void
  (e: "copy-all"): void
  (e: "regenerate"): void
  (e: "close"): void
}>()

const copyText = computed(() => {
  const title = props.titles[props.activeTitleIndex] || props.titles[0] || ""
  return [title, "", props.body, "", props.tags.join(" ")].join("\n").trim()
})

const writeClipboard = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 继续走 execCommand 回退
  }
  try {
    const ta = document.createElement("textarea")
    ta.value = text
    ta.style.position = "fixed"
    ta.style.opacity = "0"
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand("copy")
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

const copyAll = async () => {
  if (props.loading || props.copyOk) return
  const ok = await writeClipboard(copyText.value)
  if (ok) emit("copy-all")
}

// 关闭交互：Esc 与 ContrastBPopover 一致，另补浮层外部点击关闭
const rootRef = ref<HTMLElement | null>(null)

const onKeydown = (e: KeyboardEvent) => {
  if (e.key === "Escape" && props.open) emit("close")
}

const onDocMousedown = (e: MouseEvent) => {
  if (!props.open) return
  const target = e.target as HTMLElement | null
  if (!target) return
  if (rootRef.value?.contains(target)) return
  // 底栏既是浮层锚点也是开关按钮所在处，避免关闭后同一击再次触发 toggle
  if (target.closest(".canvas-footer-bar")) return
  emit("close")
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown)
  window.addEventListener("mousedown", onDocMousedown)
})
onUnmounted(() => {
  window.removeEventListener("keydown", onKeydown)
  window.removeEventListener("mousedown", onDocMousedown)
})
</script>

<template>
  <Transition name="dropdown-fade">
    <div v-if="open" ref="rootRef" class="vp-pop xc-pop" role="dialog" aria-label="小红书文案">
      <div class="xc-head">
        <span class="xc-title">✍️ 小红书文案</span>
        <button type="button" class="xc-close" title="关闭" @click="emit('close')">×</button>
      </div>

      <template v-if="loading">
        <div class="xc-skeleton">
          <div v-for="i in 3" :key="i" class="xc-skeleton-row"></div>
          <span class="xc-loading-text">生成中…</span>
        </div>
      </template>

      <template v-else>
        <div class="xc-titles">
          <button v-for="(t, i) in titles" :key="i" type="button" class="xc-title-item"
            :class="{ active: i === activeTitleIndex }" @click="emit('select-title', i)">
            <span class="xc-idx">{{ i + 1 }}</span>
            <span class="xc-title-text">{{ t }}</span>
          </button>
        </div>

        <div class="xc-body">{{ body }}</div>

        <div class="xc-tags">
          <span v-for="tag in tags" :key="tag" class="xc-tag">{{ tag }}</span>
        </div>
      </template>

      <div v-if="error" class="xc-error">{{ error }}</div>

      <div class="xc-actions">
        <button type="button" class="xc-btn" :disabled="loading" @click="emit('regenerate')">
          🔄 重新生成
        </button>
        <button type="button" class="xc-btn primary xc-copy" :disabled="loading || copyOk || !body" @click="copyAll">
          {{ copyOk ? "✓ 已复制" : "📋 一键复制" }}
        </button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.vp-pop {
  position: absolute;
  right: 14px;
  bottom: calc(100% + 10px);
  width: 432px;
  max-width: calc(100% - 14px);
  max-height: 392px;
  z-index: 80;
  padding: 12px 13px;
  border-radius: 12px;
  background: rgba(24, 32, 49, 0.98);
  border: 1px solid rgba(129, 140, 248, 0.55);
  box-shadow: 0 18px 44px rgba(7, 11, 20, 0.72);
  backdrop-filter: blur(16px);
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.xc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.xc-title {
  font-size: 0.82rem;
  font-weight: 800;
  color: #e0e7ff;
}

.xc-close {
  background: transparent;
  border: none;
  color: #94a3b8;
  font-size: 1.1rem;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
}

.xc-close:hover {
  color: #ffffff;
}

.xc-titles {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.xc-title-item {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 8px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(255, 255, 255, 0.045);
  color: #dbe3ef;
  font-size: 0.72rem;
  text-align: left;
  cursor: pointer;
}

.xc-title-item.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.28);
  color: #eef2ff;
}

.xc-idx {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: rgba(148, 163, 184, 0.25);
  font-size: 0.62rem;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
}

.xc-title-item.active .xc-idx {
  background: rgba(129, 140, 248, 0.85);
  color: #0f172a;
}

.xc-title-text {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.xc-body {
  max-height: 104px;
  overflow-y: auto;
  scrollbar-width: thin;
  overscroll-behavior: contain;
  white-space: pre-wrap;
  font-size: 0.71rem;
  line-height: 1.55;
  color: #cbd5e1;
  background: rgba(15, 23, 42, 0.5);
  border-radius: 8px;
  padding: 7px 9px;
}

.xc-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.xc-tag {
  font-size: 0.65rem;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.3);
  border-radius: 999px;
  padding: 2px 7px;
}

.xc-skeleton {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 4px 0;
}

.xc-skeleton-row {
  height: 26px;
  border-radius: 8px;
  background: linear-gradient(90deg,
      rgba(148, 163, 184, 0.12),
      rgba(148, 163, 184, 0.26),
      rgba(148, 163, 184, 0.12));
  background-size: 200% 100%;
  animation: xcShimmer 1.2s ease-in-out infinite;
}

.xc-loading-text {
  font-size: 0.68rem;
  color: #94a3b8;
  text-align: center;
}

.xc-error {
  font-size: 0.68rem;
  color: #fda4af;
  line-height: 1.4;
}

.xc-actions {
  display: flex;
  gap: 7px;
  justify-content: flex-end;
}

.xc-btn {
  padding: 5px 11px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.32);
  background: rgba(255, 255, 255, 0.07);
  color: #e2e8f0;
  font-size: 0.71rem;
  font-weight: 700;
  cursor: pointer;
}

.xc-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
}

.xc-btn.primary {
  border-color: rgba(129, 140, 248, 0.62);
  background: rgba(99, 102, 241, 0.34);
  color: #eef2ff;
}

.xc-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

@keyframes xcShimmer {
  0% {
    background-position: 200% 0;
  }

  100% {
    background-position: -200% 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .xc-skeleton-row {
    animation-name: none;
  }
}
</style>

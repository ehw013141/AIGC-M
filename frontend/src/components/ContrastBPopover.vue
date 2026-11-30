<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue"

type ContrastOption = { id: string; label: string; desc?: string; value?: string }
type ContrastTab = { tab: string; label: string; options: ContrastOption[] }

const props = defineProps<{
  open: boolean
  activeTab: string
  tabs: ContrastTab[]
  selectedId: string
  customText: string
  generating: boolean
  error: string
}>()

const emit = defineEmits<{
  (e: "select-tab", tab: string): void
  (e: "select-master", id: string): void
  (e: "update:custom-text", text: string): void
  (e: "generate"): void
  (e: "cancel"): void
  (e: "close"): void
}>()

const TAB_EMOJI: Record<string, string> = { eat: "🍜", travel: "🚌", live: "🏠" }

const activeOptions = computed<ContrastOption[]>(() => {
  const tab = props.tabs.find(t => t.tab === props.activeTab)
  return tab?.options || []
})

const currentEmoji = computed(() => TAB_EMOJI[props.activeTab] || "⚡")

const canGenerate = computed(
  () =>
    activeOptions.value.some(o => o.id === props.selectedId) ||
    Boolean(props.customText.trim())
)

const selectTab = (tab: string) => {
  if (tab === props.activeTab) return
  emit("select-tab", tab)
  // 切 Tab 必须清空旧 Tab 的母版选中，避免跨 Tab 误用
  emit("select-master", "")
}

const pickMaster = (id: string) => {
  emit("select-master", id)
  emit("update:custom-text", "")
}

const onInput = (e: Event) => {
  const val = (e.target as HTMLInputElement).value
  emit("update:custom-text", val)
  if (val.trim()) emit("select-master", "")
}

const tryGenerate = () => {
  if (props.generating || !canGenerate.value) return
  emit("generate")
  // 生成即收起，失败原因由底栏单图态 .cfb-inline-err 兜底展示
  emit("close")
}

const onKeydown = (e: KeyboardEvent) => {
  if (e.key === "Escape" && props.open) emit("close")
}

// 点击外部关闭：与 XhsCopyPopover 相同的双守卫，避免与底栏 toggle 打架
const rootRef = ref<HTMLElement | null>(null)

const onDocMousedown = (e: MouseEvent) => {
  if (!props.open) return
  const target = e.target as HTMLElement | null
  if (!target) return
  if (rootRef.value?.contains(target)) return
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
    <div v-if="open" ref="rootRef" class="vp-pop cb-pop" role="dialog" aria-label="拍反差 B 面">
      <div class="cb-head">
        <span class="cb-title">⚡ 拍反差 B 面</span>
        <button type="button" class="cb-close" title="关闭" @click="emit('close')">×</button>
      </div>

      <div class="cb-tabs">
        <button v-for="t in tabs" :key="t.tab" type="button" class="cb-tab"
          :class="{ active: t.tab === activeTab }" @click="selectTab(t.tab)">
          {{ t.label }}
        </button>
      </div>

      <div v-if="activeOptions.length" class="cb-masters">
        <button v-for="opt in activeOptions" :key="opt.id" type="button" class="cb-master"
          :class="{ active: opt.id === selectedId }" :title="opt.desc || opt.label" @click="pickMaster(opt.id)">
          <span class="cb-emoji">{{ currentEmoji }}</span>
          <span class="cb-master-label">{{ opt.label }}</span>
        </button>
      </div>
      <div v-else class="cb-empty">该分类暂无母版，可输入一句话自定义</div>

      <div class="cb-custom-row">
        <input class="cb-input" :value="customText" maxlength="24" placeholder="或一句话描述 B 面（24 字内）"
          @input="onInput" @keydown.enter="tryGenerate" />
        <button type="button" class="cb-gen" :disabled="generating || !canGenerate" @click="tryGenerate">
          {{ generating ? "编译中…" : "生成" }}
        </button>
        <button v-if="generating" type="button" class="cb-cancel" @click="emit('cancel')">
          取消
        </button>
      </div>

      <div v-if="error" class="cb-error">{{ error }}</div>
      <div class="cb-hint">将沿用当前画幅与人物一致性</div>
    </div>
  </Transition>
</template>

<style scoped>
.vp-pop {
  position: absolute;
  right: 14px;
  bottom: calc(100% + 10px);
  width: 448px;
  max-width: calc(100% - 14px);
  max-height: 400px;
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
  overflow-y: auto;
  scrollbar-width: thin;
  overscroll-behavior: contain;
}

.cb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.cb-title {
  font-size: 0.82rem;
  font-weight: 800;
  color: #e0e7ff;
}

.cb-close {
  background: transparent;
  border: none;
  color: #94a3b8;
  font-size: 1.1rem;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
}

.cb-close:hover {
  color: #ffffff;
}

.cb-tabs {
  display: flex;
  gap: 6px;
}

.cb-tab {
  flex: 1;
  padding: 4px 8px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(255, 255, 255, 0.05);
  color: #cbd5e1;
  font-size: 0.72rem;
  font-weight: 700;
  cursor: pointer;
}

.cb-tab.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.26);
  color: #eef2ff;
}

.cb-masters {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.cb-master {
  min-height: 54px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 5px 4px;
  border-radius: 9px;
  border: 1px solid rgba(148, 163, 184, 0.26);
  background: rgba(255, 255, 255, 0.045);
  color: #dbe3ef;
  cursor: pointer;
  overflow: hidden;
}

.cb-master:hover {
  border-color: rgba(148, 163, 184, 0.55);
}

.cb-master.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.30);
}

.cb-emoji {
  font-size: 0.95rem;
  line-height: 1.1;
}

.cb-master-label {
  font-size: 0.66rem;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.cb-empty {
  font-size: 0.68rem;
  color: #94a3b8;
  padding: 6px 2px;
}

.cb-custom-row {
  display: flex;
  gap: 6px;
}

.cb-input {
  flex: 1;
  min-width: 0;
  padding: 5px 9px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.32);
  background: rgba(15, 23, 42, 0.62);
  color: #e2e8f0;
  font-size: 0.71rem;
  outline: none;
}

.cb-input:focus {
  border-color: rgba(129, 140, 248, 0.8);
}

.cb-input::placeholder {
  color: #64748b;
}

.cb-gen {
  flex-shrink: 0;
  padding: 5px 12px;
  border-radius: 8px;
  border: 1px solid rgba(129, 140, 248, 0.62);
  background: rgba(99, 102, 241, 0.34);
  color: #eef2ff;
  font-size: 0.71rem;
  font-weight: 800;
  cursor: pointer;
}

.cb-gen:hover:not(:disabled) {
  background: rgba(99, 102, 241, 0.5);
}

.cb-gen:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.cb-cancel {
  flex-shrink: 0;
  min-height: 30px;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid rgba(244, 63, 94, 0.45);
  background: rgba(244, 63, 94, 0.14);
  color: #fecdd3;
  font-size: 0.71rem;
  font-weight: 700;
  cursor: pointer;
}

.cb-cancel:hover {
  background: rgba(244, 63, 94, 0.28);
  color: #ffffff;
}

.cb-error {
  font-size: 0.68rem;
  color: #fda4af;
  line-height: 1.4;
}

.cb-hint {
  font-size: 0.64rem;
  color: #94a3b8;
  text-align: right;
}
</style>

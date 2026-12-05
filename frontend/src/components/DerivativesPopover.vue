<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue"

type ContrastOption = { id: string; label: string; desc?: string; value?: string }
type ContrastTab = { tab: string; label: string; options: ContrastOption[] }

const props = defineProps<{
  open: boolean
  activeRecipe: "contrast_b" | "pixel_bead"
  contrastTabs: ContrastTab[]
  contrastTab: string
  contrastSelectedId: string
  contrastCustomText: string
  contrastGenerating: boolean
  contrastError: string
  refImages: string[]
  hasCanvasImage: boolean
  generating: boolean
  error: string
  /** -1 = 当前成片；>=0 = 左栏第 N 张上传图 */
  uploadSourceIndex: number
}>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "update:activeRecipe", recipe: "contrast_b" | "pixel_bead"): void
  (e: "select-tab", tab: string): void
  (e: "select-master", id: string): void
  (e: "update:custom-text", text: string): void
  (e: "update:uploadSourceIndex", index: number): void
  (e: "generate-contrast"): void
  (e: "generate-pixel"): void
  (e: "cancel"): void
}>()

const TAB_EMOJI: Record<string, string> = { eat: "🍜", travel: "🚌", live: "🏠" }

const RECIPES: Array<{ key: "contrast_b" | "pixel_bead"; label: string }> = [
  { key: "contrast_b", label: "⚡️ AB 反差" },
  { key: "pixel_bead", label: "🧩 2D 拼豆" },
]

const activeOptions = computed<ContrastOption[]>(() => {
  const tab = props.contrastTabs.find(t => t.tab === props.contrastTab)
  return tab?.options || []
})

const currentEmoji = computed(() => TAB_EMOJI[props.contrastTab] || "⚡")

const canGenerateContrast = computed(
  () =>
    activeOptions.value.some(o => o.id === props.contrastSelectedId) ||
    Boolean(props.contrastCustomText.trim())
)

/** 上传图最多展示前 9 张 */
const uploadThumbs = computed(() => props.refImages.slice(0, 9))

const pixelSourceReady = computed(
  () => props.hasCanvasImage || uploadThumbs.value.length > 0
)

const selectRecipe = (recipe: "contrast_b" | "pixel_bead") => {
  if (recipe === props.activeRecipe) return
  emit("update:activeRecipe", recipe)
}

const selectTab = (tab: string) => {
  if (tab === props.contrastTab) return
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

const tryGenerateContrast = () => {
  if (props.generating || !props.hasCanvasImage || !canGenerateContrast.value) return
  emit("generate-contrast")
  // 生成即收起，失败原因由底栏单图态兜底展示
  emit("close")
}

const pickPixelSource = (index: number) => {
  emit("update:uploadSourceIndex", index)
}

const tryGeneratePixel = () => {
  if (props.generating || !pixelSourceReady.value) return
  emit("generate-pixel")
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

// 打开时校正源图选中：无成片但有上传图 → 默认选中第一张；索引越界 → 回落
watch(
  () => props.open,
  open => {
    if (!open) return
    const max = uploadThumbs.value.length - 1
    if (props.uploadSourceIndex > max) {
      emit("update:uploadSourceIndex", props.hasCanvasImage ? -1 : max >= 0 ? 0 : -1)
      return
    }
    if (!props.hasCanvasImage && max >= 0 && props.uploadSourceIndex < 0) {
      emit("update:uploadSourceIndex", 0)
    }
  }
)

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
    <div v-if="open" ref="rootRef" class="vp-pop dp-pop" role="dialog" aria-label="衍生工坊">
      <div class="dp-head">
        <span class="dp-title">✨ 衍生工坊</span>
        <button type="button" class="dp-close" title="关闭" @click="emit('close')">×</button>
      </div>

      <div class="dp-recipes">
        <button v-for="r in RECIPES" :key="r.key" type="button" class="dp-recipe"
          :class="{ active: activeRecipe === r.key }" @click="selectRecipe(r.key)">
          {{ r.label }}
        </button>
      </div>

      <!-- ============ 配方 1：AB 反差 ============ -->
      <template v-if="activeRecipe === 'contrast_b'">
        <div class="dp-tabs">
          <button v-for="t in contrastTabs" :key="t.tab" type="button" class="dp-tab"
            :class="{ active: t.tab === contrastTab }" @click="selectTab(t.tab)">
            {{ t.label }}
          </button>
        </div>

        <div v-if="activeOptions.length" class="dp-masters">
          <button v-for="opt in activeOptions" :key="opt.id" type="button" class="dp-master"
            :class="{ active: opt.id === contrastSelectedId }" :title="opt.desc || opt.label"
            @click="pickMaster(opt.id)">
            <span class="dp-emoji">{{ currentEmoji }}</span>
            <span class="dp-master-label">{{ opt.label }}</span>
          </button>
        </div>
        <div v-else class="dp-empty">该分类暂无母版，可输入一句话自定义</div>

        <div class="dp-custom-row">
          <input class="dp-input" :value="contrastCustomText" maxlength="24" placeholder="或一句话描述 B 面（24 字内）"
            @input="onInput" @keydown.enter="tryGenerateContrast" />
          <button type="button" class="dp-gen"
            :disabled="generating || !hasCanvasImage || !canGenerateContrast" @click="tryGenerateContrast">
            {{ contrastGenerating ? "编译中…" : "生成" }}
          </button>
          <button v-if="contrastGenerating" type="button" class="dp-cancel" @click="emit('cancel')">
            取消
          </button>
        </div>

        <p v-if="!hasCanvasImage" class="dp-hint-line">请先生成画布成片</p>
        <p v-else class="dp-hint">将沿用当前画幅与人物一致性</p>
        <p v-if="contrastError" class="dp-error">{{ contrastError }}</p>
      </template>

      <!-- ============ 配方 2：2D 拼豆 ============ -->
      <template v-else>
        <div class="dp-src-label">选择源图（单张）</div>

        <div v-if="pixelSourceReady" class="dp-src-grid">
          <button type="button" class="dp-src-tile canvas-tile" :class="{ active: uploadSourceIndex < 0 }"
            :disabled="!hasCanvasImage" :title="hasCanvasImage ? '使用当前画布成片' : '当前无成片'"
            @click="pickPixelSource(-1)">
            <span class="dp-src-ic">🖼️</span>
            <span class="dp-src-txt">当前成片</span>
          </button>
          <button v-for="(img, idx) in uploadThumbs" :key="idx" type="button" class="dp-src-tile"
            :class="{ active: uploadSourceIndex === idx }" :title="`使用第 ${idx + 1} 张上传图`"
            @click="pickPixelSource(idx)">
            <img :src="img" class="dp-src-img" alt="" />
          </button>
        </div>
        <p v-else class="dp-hint-line">请先生成画布成片，或上传一张参考图</p>

        <div class="dp-pixel-row">
          <button type="button" class="dp-gen wide" :disabled="generating || !pixelSourceReady" @click="tryGeneratePixel">
            🧩 生成拼豆
          </button>
          <button v-if="generating" type="button" class="dp-cancel" @click="emit('cancel')">
            取消
          </button>
        </div>

        <p class="dp-hint">单图源直出，不改动左栏任何参数</p>
        <p v-if="error" class="dp-error">{{ error }}</p>
      </template>
    </div>
  </Transition>
</template>

<style scoped>
/* 材质/层级完全沿用既有 .vp-pop（z-index 80，与小红书浮层互斥） */
.vp-pop {
  position: absolute;
  right: 14px;
  bottom: calc(100% + 10px);
  width: 480px;
  max-width: calc(100% - 14px);
  max-height: 420px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px 13px;
  gap: 9px;
  z-index: 80;
  border-radius: 12px;
  background: rgba(24, 32, 49, 0.98);
  border: 1px solid rgba(129, 140, 248, 0.55);
  box-shadow: 0 18px 44px rgba(7, 11, 20, 0.72);
  backdrop-filter: blur(16px);
  display: flex;
  flex-direction: column;
  scrollbar-width: thin;
}

.dp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.dp-title {
  font-size: 0.82rem;
  font-weight: 800;
  color: #e0e7ff;
}

.dp-close {
  background: transparent;
  border: none;
  color: #94a3b8;
  font-size: 1.1rem;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
}

.dp-close:hover {
  color: #ffffff;
}

.dp-recipes {
  display: flex;
  gap: 6px;
}

.dp-recipe {
  flex: 1;
  height: 26px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(255, 255, 255, 0.05);
  color: #cbd5e1;
  font-size: 0.72rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}

.dp-recipe.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.26);
  color: #eef2ff;
}

.dp-tabs {
  display: flex;
  gap: 6px;
}

.dp-tab {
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

.dp-tab.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.26);
  color: #eef2ff;
}

.dp-masters {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.dp-master {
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

.dp-master:hover {
  border-color: rgba(148, 163, 184, 0.55);
}

.dp-master.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.3);
}

.dp-emoji {
  font-size: 0.95rem;
  line-height: 1.1;
}

.dp-master-label {
  font-size: 0.66rem;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.dp-empty {
  font-size: 0.68rem;
  color: #94a3b8;
  padding: 6px 2px;
}

.dp-custom-row {
  display: flex;
  gap: 6px;
}

.dp-input {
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

.dp-input:focus {
  border-color: rgba(129, 140, 248, 0.8);
}

.dp-input::placeholder {
  color: #64748b;
}

.dp-gen {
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

.dp-gen.wide {
  flex: 1;
}

.dp-gen:hover:not(:disabled) {
  background: rgba(99, 102, 241, 0.5);
}

.dp-gen:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.dp-cancel {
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

.dp-cancel:hover {
  background: rgba(244, 63, 94, 0.28);
  color: #ffffff;
}

.dp-error {
  margin: 0;
  font-size: 0.68rem;
  color: #fda4af;
  line-height: 1.4;
}

.dp-hint {
  margin: 0;
  font-size: 0.64rem;
  color: #94a3b8;
  text-align: right;
}

.dp-hint-line {
  margin: 0;
  font-size: 0.68rem;
  color: #94a3b8;
  line-height: 1.4;
}

/* 2D 拼豆源图选择器 */
.dp-src-label {
  font-size: 0.68rem;
  font-weight: 700;
  color: #94a3b8;
}

.dp-src-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  gap: 6px;
}

.dp-src-tile {
  position: relative;
  height: 54px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 0;
  border-radius: 9px;
  border: 1px solid rgba(148, 163, 184, 0.26);
  background: rgba(255, 255, 255, 0.045);
  color: #dbe3ef;
  cursor: pointer;
  overflow: hidden;
}

.dp-src-tile:hover:not(:disabled) {
  border-color: rgba(148, 163, 184, 0.55);
}

.dp-src-tile.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.3);
}

.dp-src-tile:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.dp-src-ic {
  font-size: 1rem;
  line-height: 1;
}

.dp-src-txt {
  font-size: 0.62rem;
  font-weight: 700;
  white-space: nowrap;
}

.dp-src-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.dp-pixel-row {
  display: flex;
  gap: 6px;
}
</style>

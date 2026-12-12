<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from "vue"
import {
  useCreativeCenter,
  type CreativeGalleryItem,
  type CreativeHistoryRef,
  type CreativeTab,
} from "../composables/useCreativeCenter"
import type { Hd2dPipelineApi } from "../composables/useHd2dPipeline"
import Hd2dStudioPanel from "./Hd2dStudioPanel.vue"

/* ==========================================================================
 * ✨ 创意中心（居中 Modal）
 * 统一入口承载 AI 解构 / AB 反差双拍 / HD-2D 箱庭 / 看图说话。
 * 图源分「当前画布作品 / 历史作品库」，历史库直连 /api/gallery。
 * 所有配色复用全局 workbench.css Token，不新增色值。
 * ========================================================================== */

type ContrastOption = { id: string; label: string; desc?: string; value?: string }
type ContrastTab = { tab: string; label: string; options: ContrastOption[] }

const props = defineProps<{
  open: boolean
  apiBase: string
  hasCanvasImage: boolean
  deepseekReady: boolean
  hd2d: Hd2dPipelineApi
  contrastTabs: ContrastTab[]
  contrastTab: string
  contrastSelectedId: string
  contrastCustomText: string
  derivativeLoading: boolean
  derivativeType: string
  derivativeStage: string
  derivativeElapsed: number
  derivativeError: string
}>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "select-history", ref: CreativeHistoryRef | null): void
  (e: "select-tab", tab: string): void
  (e: "select-master", id: string): void
  (e: "update:custom-text", text: string): void
  (e: "generate-contrast", payload: { master: ContrastOption | null; custom: string }): void
  (e: "hd2d-archived"): void
  (e: "cancel"): void
  (e: "open-deconstruct"): void
  (e: "open-copywriting", ref: CreativeHistoryRef | null): void
}>()

const TABS: Array<{ key: CreativeTab; label: string }> = [
  { key: "deconstruct", label: "AI 解构" },
  { key: "contrast", label: "AB 反差双拍" },
  { key: "hd2d", label: "HD-2D 箱庭" },
  { key: "copy", label: "看图说话" },
]

const center = useCreativeCenter({
  apiBase: props.apiBase,
  hasCanvasImage: () => props.hasCanvasImage,
  deepseekReady: () => props.deepseekReady,
  setHistorySource: ref => emit("select-history", ref),
  getContrastMaster: () => {
    const tab = props.contrastTabs.find(t => t.tab === props.contrastTab)
    const options = Array.isArray(tab?.options) ? tab!.options : []
    return options.find(o => o.id === props.contrastSelectedId) || null
  },
  getContrastCustom: () => props.contrastCustomText,
  runContrastB: (master, custom) => emit("generate-contrast", { master, custom }),
  disposeHd2d: () => props.hd2d.dispose(),
  openCopywriting: ref => emit("open-copywriting", ref),
  openDeconstruct: () => emit("open-deconstruct"),
})

const activeOptions = computed<ContrastOption[]>(() => {
  const tab = props.contrastTabs.find(t => t.tab === props.contrastTab)
  return tab?.options || []
})

const selectedItemKey = computed(() => {
  const s = center.selectedHistory.value
  return s ? `${s.date_folder}/${s.filename}` : ""
})

const mediaUrl = (url?: string) => {
  if (!url) return ""
  return url.startsWith("http") ? url : `${props.apiBase}${url.startsWith("/") ? "" : "/"}${url}`
}

const isSelected = (item: CreativeGalleryItem) =>
  selectedItemKey.value === `${item.date_folder}/${item.filename}`

/** 所有关闭路径统一走这里：先清理 HD-2D 在途请求，再请求宿主关闭 */
const requestClose = () => {
  center.close()
  emit("close")
}

const onInput = (e: Event) => {
  const val = (e.target as HTMLInputElement).value
  emit("update:custom-text", val)
}

const onKeydown = (e: KeyboardEvent) => {
  if (e.key === "Escape" && props.open) requestClose()
}

onMounted(() => window.addEventListener("keydown", onKeydown))
onUnmounted(() => window.removeEventListener("keydown", onKeydown))

watch(
  () => props.open,
  open => {
    if (!open) return
    center.syncDefaultSegment()
    // 打开时若没有显式选中历史图，清掉上一次残留的历史源，避免 HD-2D 误读旧图
    if (!center.selectedHistory.value) emit("select-history", null)
    center.loadGallery()
  }
)

watch(
  () => props.hasCanvasImage,
  () => center.syncDefaultSegment()
)

/** 供 App 的 ✨ 快捷入口调用：预选历史图并直达「看图说话」 */
const openWithHistory = (item: CreativeGalleryItem | CreativeHistoryRef | null) =>
  center.openWithHistory(item)

defineExpose({ openWithHistory, selectHistory: center.selectHistory, setTab: center.setTab })
</script>

<template>
  <Transition name="cc-fade">
    <div v-if="open" class="cc-backdrop" @click.self="requestClose">
      <div class="cc-modal" :class="{ 'cc-modal-wide': center.activeTab.value === 'hd2d' }" role="dialog" aria-label="创意中心">
        <header class="cc-head">
          <span class="cc-title">✨ 创意中心</span>
          <button type="button" class="cc-close" title="关闭" @click="requestClose">×</button>
        </header>

        <div class="cc-body">
          <!-- 图源分段 -->
          <div class="cc-segment" role="group" aria-label="创意图源">
            <button type="button" class="cc-seg-btn" :class="{ active: center.sourceSegment.value === 'canvas' }"
              :disabled="!center.canvasAvailable.value"
              :aria-disabled="!center.canvasAvailable.value" @click="center.selectSegment('canvas')">
              🖼 当前画布作品
            </button>
            <button type="button" class="cc-seg-btn" :class="{ active: center.sourceSegment.value === 'history' }"
              @click="center.selectSegment('history')">
              🗂 历史作品库
            </button>
          </div>

          <!-- 历史作品库缩略图快选 -->
          <div v-if="center.sourceSegment.value === 'history'" class="cc-history">
            <p v-if="center.galleryLoading.value" class="cc-history-hint">历史作品加载中…</p>
            <p v-else-if="center.galleryError.value" class="cc-error">{{ center.galleryError.value }}</p>
            <p v-else-if="!center.galleryItems.value.length" class="cc-history-hint">
              画布还没有成图，先去生成一张，或从『历史作品库』选择一张开始～
            </p>
            <div v-else class="cc-history-scroll">
              <div v-for="group in center.galleryGroups.value" :key="group.date" class="cc-day">
                <div class="cc-day-title">{{ group.date }}</div>
                <div class="cc-thumbs">
                  <button v-for="item in group.items" :key="`${item.date_folder}/${item.filename}`" type="button"
                    class="cc-thumb" :class="{ selected: isSelected(item) }"
                    :title="item.filename" @click="center.selectHistory(item)">
                    <img :src="mediaUrl(item.thumb_url || item.media_url)" :alt="item.filename" loading="lazy"
                      decoding="async" />
                  </button>
                </div>
              </div>
            </div>
          </div>
          <p v-else class="cc-history-hint">当前画布成片将作为创意源图。</p>

          <!-- 4 标签 -->
          <nav class="cc-tabs" role="tablist" aria-label="创意类型">
            <button v-for="t in TABS" :key="t.key" type="button" class="cc-tab" role="tab"
              :class="{ active: center.activeTab.value === t.key }"
              :aria-selected="center.activeTab.value === t.key" @click="center.setTab(t.key)">
              {{ t.label }}
            </button>
          </nav>

          <div class="cc-panel">
            <!-- AI 解构：复用既有 DeconstructModal 全量能力 -->
            <template v-if="center.activeTab.value === 'deconstruct'">
              <p class="cc-hint">上传参考图或粘贴文字描述，自动拆解为可复用穿搭资产。</p>
              <button type="button" class="cc-primary" @click="center.openDeconstruct()">打开 AI 解构</button>
            </template>

            <!-- AB 反差双拍：收编 DerivaivesPopover 的母版 / 自定义表单 -->
            <template v-else-if="center.activeTab.value === 'contrast'">
              <div class="cc-subtabs">
                <button v-for="t in contrastTabs" :key="t.tab" type="button" class="cc-subtab"
                  :class="{ active: t.tab === contrastTab }" @click="emit('select-tab', t.tab)">
                  {{ t.label }}
                </button>
              </div>

              <div v-if="activeOptions.length" class="cc-masters">
                <button v-for="opt in activeOptions" :key="opt.id" type="button" class="cc-master"
                  :class="{ active: opt.id === contrastSelectedId }" :title="opt.desc || opt.label"
                  @click="emit('select-master', opt.id)">
                  {{ opt.label }}
                </button>
              </div>
              <p v-else class="cc-hint">该分类暂无母版，可输入一句话自定义。</p>

              <div class="cc-row">
                <input class="cc-input" :value="contrastCustomText" maxlength="24"
                  placeholder="或一句话描述 B 面（24 字内）" @input="onInput"
                  @keydown.enter="center.generateContrast()" />
                <button type="button" class="cc-primary" :disabled="derivativeLoading"
                  @click="center.generateContrast()">生成</button>
                <button v-if="derivativeLoading" type="button" class="cc-cancel" @click="emit('cancel')">取消</button>
              </div>
            </template>

            <!-- HD-2D 箱庭 -->
            <template v-else-if="center.activeTab.value === 'hd2d'">
              <Hd2dStudioPanel
                :api-base="apiBase"
                :hd2d="hd2d"
                :has-canvas-image="hasCanvasImage"
                :has-history-source="Boolean(center.selectedHistory.value)"
                @archived="emit('hd2d-archived')"
              />
            </template>

            <!-- 看图说话 -->
            <template v-else>
              <p class="cc-hint">基于当前选中作品生成小红书风格文案。</p>
              <button type="button" class="cc-primary" :disabled="!center.canCopy.value || !deepseekReady"
                :title="deepseekReady ? '' : '请先配置 DeepSeek 网关'" @click="center.startCopywriting()">
                ✍️ 开始看图说话
              </button>
            </template>

            <!-- 进度与错误：沿用 pipeline 的 derivativeStage / derivativeError（HD-2D 面板自带状态） -->
            <p v-if="center.activeTab.value !== 'hd2d' && derivativeLoading" class="cc-status">
              {{ derivativeStage || "生成中" }} · {{ derivativeElapsed.toFixed(1) }}s
            </p>
            <p v-if="center.activeTab.value !== 'hd2d' && derivativeError" class="cc-error">{{ derivativeError }}</p>
            <p v-if="center.localError.value" class="cc-error">{{ center.localError.value }}</p>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.cc-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9998;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(15, 21, 34, 0.82);
  backdrop-filter: blur(12px);
}

.cc-modal {
  width: min(760px, 94vw);
  max-height: min(78vh, 720px);
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  background: #242e44;
  border: 1px solid var(--border-highlight);
  box-shadow: 0 24px 64px rgba(7, 11, 20, 0.72);
  overflow: hidden;
  transition: width 200ms ease-out;
}

.cc-modal-wide {
  width: min(920px, 95vw);
  max-height: min(90vh, 980px);
}

.cc-head {
  height: 48px;
  flex-shrink: 0;
  padding: 0 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--border-subtle);
}

.cc-title {
  font-size: 0.92rem;
  font-weight: 800;
  color: var(--text-main);
}

.cc-close {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  font-size: 1.2rem;
  line-height: 1;
  cursor: pointer;
}

.cc-close:hover {
  color: var(--text-main);
  background: var(--bg-card-hover);
}

.cc-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 16px 16px;
  overflow-y: auto;
  scrollbar-width: thin;
}

.cc-segment {
  display: flex;
  gap: 8px;
}

.cc-seg-btn {
  flex: 1;
  height: 34px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  color: var(--text-sec);
  font-size: 0.78rem;
  font-weight: 700;
  cursor: pointer;
}

.cc-seg-btn.active {
  background: linear-gradient(135deg, rgba(99, 102, 241, 0.42), rgba(56, 189, 248, 0.32));
  border-color: var(--border-highlight);
  color: var(--text-main);
}

.cc-seg-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cc-history-hint {
  margin: 0;
  font-size: 0.76rem;
  color: var(--text-muted);
  line-height: 1.5;
}

.cc-history-scroll {
  max-height: 190px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cc-day-title {
  font-size: 0.72rem;
  color: var(--text-muted);
  margin-bottom: 4px;
}

.cc-thumbs {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: 8px;
}

.cc-thumb {
  aspect-ratio: 3 / 4;
  padding: 0;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  cursor: pointer;
}

.cc-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.cc-thumb.selected {
  border: 2px solid var(--accent-bright);
  box-shadow: 0 0 12px rgba(129, 140, 248, 0.55);
}

.cc-tabs {
  display: flex;
  gap: 6px;
}

.cc-tab {
  flex: 1;
  height: 34px;
  border-radius: 9px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  color: var(--text-sec);
  font-size: 0.76rem;
  font-weight: 700;
  cursor: pointer;
}

.cc-tab.active {
  background: var(--bg-card-hover);
  border-color: var(--border-highlight);
  color: var(--text-main);
}

.cc-panel {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.cc-hint {
  margin: 0;
  font-size: 0.76rem;
  color: var(--text-muted);
  line-height: 1.5;
}

.cc-subtabs {
  display: flex;
  gap: 6px;
}

.cc-subtab {
  flex: 1;
  padding: 5px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  color: var(--text-sec);
  font-size: 0.73rem;
  font-weight: 700;
  cursor: pointer;
}

.cc-subtab.active {
  border-color: var(--border-highlight);
  background: rgba(99, 102, 241, 0.26);
  color: var(--text-main);
}

.cc-masters {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.cc-master {
  min-height: 44px;
  padding: 4px 6px;
  border-radius: 9px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  color: var(--text-sec);
  font-size: 0.74rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cc-master.active {
  border-color: var(--border-highlight);
  background: rgba(99, 102, 241, 0.3);
  color: var(--text-main);
}

.cc-row {
  display: flex;
  gap: 8px;
}

.cc-input {
  flex: 1;
  min-width: 0;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  color: var(--text-main);
  font-size: 0.75rem;
  outline: none;
}

.cc-input:focus {
  border-color: var(--border-highlight);
}

.cc-primary {
  flex-shrink: 0;
  padding: 7px 14px;
  border-radius: 8px;
  border: 1px solid var(--border-highlight);
  background: rgba(99, 102, 241, 0.42);
  color: #eef2ff;
  font-size: 0.76rem;
  font-weight: 800;
  cursor: pointer;
}

.cc-primary:hover:not(:disabled) {
  background: rgba(99, 102, 241, 0.58);
}

.cc-primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cc-cancel {
  flex-shrink: 0;
  padding: 7px 12px;
  border-radius: 8px;
  border: 1px solid rgba(244, 63, 94, 0.45);
  background: rgba(244, 63, 94, 0.14);
  color: #fecdd3;
  font-size: 0.76rem;
  font-weight: 700;
  cursor: pointer;
}

.cc-status {
  margin: 0;
  font-size: 0.74rem;
  color: var(--accent-cyan);
}

.cc-error {
  margin: 0;
  font-size: 0.75rem;
  color: #fda4af;
  line-height: 1.4;
}

.cc-fade-enter-active,
.cc-fade-leave-active {
  transition: opacity 0.16s ease;
}

.cc-fade-enter-from,
.cc-fade-leave-to {
  opacity: 0;
}
</style>

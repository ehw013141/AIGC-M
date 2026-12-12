<script setup lang="ts">
/* ==========================================================================
 * Phase 3B：全局「看图说话」文案面板（原 XhsCopyPopover 升级重命名）
 *
 * 硬边界：只接受内部作品库坐标 {date_folder, filename}；
 *        无本地上传 / 拖拽 / 外部 URL 输入控件（不可通过 UI 引入任意图片）。
 * 竞态：AbortController + requestSeq，连续切语气 / 切作品不脏写。
 * 视觉锚点 12-13：432px 面板、语气 chip 26px / 999px、开关 emerald 默认 on。
 * ========================================================================== */
import { computed, onMounted, onUnmounted, ref, watch } from "vue"
import { createPriorApi } from "../api/priorApi"
import { createPacksApi } from "../api/packsApi"
import type { GalleryRef, ImageStorySuccess } from "../types/packs"
import {
  buildCopyText,
  normalizeStoryTones,
  shouldShowTags,
  shouldShowTitle,
} from "../utils/copywriting"

const props = defineProps<{
  open: boolean
  apiBase: string
  /** 内部作品库坐标；null 时面板仅展示边界提示 */
  galleryRef: GalleryRef | null
  /** 可选：外部注入 story_tones（测试/复用），缺省自行拉取 /api/core */
  storyTones?: Array<{ id: string; label: string; description: string }>
}>()

const emit = defineEmits<{
  (e: "close"): void
}>()

const priorApi = createPriorApi(props.apiBase)

const tones = ref<Array<{ id: string; label: string; description: string }>>(
  normalizeStoryTones(props.storyTones)
)
const toneId = ref<string>(tones.value[0]?.id || "xhs_lifestyle")
const customInstruction = ref("")
const useMetadataContext = ref(true)

const loading = ref(false)
const error = ref("")
const fallbackReason = ref("")
const story = ref<ImageStorySuccess | null>(null)
const copyOkMode = ref<"" | "body" | "all">("")
let copyTimer: ReturnType<typeof setTimeout> | null = null

let abortController: AbortController | null = null
let requestSeq = 0

const copyBodyText = computed(() =>
  story.value ? buildCopyText(story.value.title, story.value.content, story.value.tags, "body") : ""
)
const copyAllText = computed(() =>
  story.value ? buildCopyText(story.value.title, story.value.content, story.value.tags, "all") : ""
)

const showTitle = computed(() => !!story.value && shouldShowTitle(story.value.title))
const showTags = computed(() => !!story.value && shouldShowTags(story.value.tags))
const canGenerate = computed(() => !!props.galleryRef?.date_folder && !!props.galleryRef?.filename)

const loadTones = async () => {
  if (props.storyTones?.length) return
  try {
    const core = await createPacksApi(props.apiBase).getCore({ timeoutMs: 15000 })
    tones.value = normalizeStoryTones((core as any)?.story_tones)
    if (!tones.value.some(t => t.id === toneId.value)) toneId.value = tones.value[0]?.id || "xhs_lifestyle"
  } catch {
    // 保留内置兜底，不阻断生成
  }
}

const generate = async () => {
  if (!canGenerate.value || loading.value) return
  const ref = props.galleryRef as GalleryRef
  if (abortController) abortController.abort()
  const seq = ++requestSeq
  const controller = new AbortController()
  abortController = controller
  loading.value = true
  error.value = ""
  fallbackReason.value = ""
  story.value = null
  try {
    const res = await priorApi.imageStory(
      {
        date_folder: ref.date_folder,
        filename: ref.filename,
        tone_preset: toneId.value,
        custom_instruction: customInstruction.value.trim(),
        use_metadata_context: useMetadataContext.value,
      },
      { signal: controller.signal }
    )
    if (seq !== requestSeq) return
    if (res?.status === "success") {
      story.value = res as ImageStorySuccess
    } else {
      fallbackReason.value = String((res as any)?.reason || "生成失败，请重试")
    }
  } catch (e: any) {
    if (seq !== requestSeq) return
    if (e?.name === "ApiError" && e?.status === 0 && /取消/.test(String(e?.message))) return
    error.value = e?.message ? String(e.message) : String(e)
  } finally {
    if (seq === requestSeq) {
      loading.value = false
      if (abortController === controller) abortController = null
    }
  }
}

const selectTone = (id: string) => {
  if (toneId.value === id) return
  toneId.value = id
  if (story.value || fallbackReason.value || error.value) generate()
}

const retry = () => generate()

const writeClipboard = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 回退 execCommand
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

const copy = async (mode: "body" | "all") => {
  const text = mode === "body" ? copyBodyText.value : copyAllText.value
  if (!text) return
  const ok = await writeClipboard(text)
  if (!ok) {
    error.value = "复制失败，请手动选择文本"
    return
  }
  copyOkMode.value = mode
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copyOkMode.value = ""
    copyTimer = null
  }, 2000)
}

// 关闭交互：Esc + 浮层外部点击（底栏是锚点，避开误触）
const rootRef = ref<HTMLElement | null>(null)

const onKeydown = (e: KeyboardEvent) => {
  if (e.key === "Escape" && props.open) emit("close")
}

const onDocMousedown = (e: MouseEvent) => {
  if (!props.open) return
  const target = e.target as HTMLElement | null
  if (!target) return
  if (rootRef.value?.contains(target)) return
  if (target.closest(".canvas-footer-bar")) return
  emit("close")
}

watch(
  () => props.open,
  open => {
    if (open) {
      loadTones()
      if (!story.value && !loading.value) generate()
    } else if (abortController) {
      requestSeq += 1
      abortController.abort()
      abortController = null
      loading.value = false
    }
  }
)

watch(
  () => props.galleryRef && `${props.galleryRef.date_folder}/${props.galleryRef.filename}`,
  () => {
    story.value = null
    fallbackReason.value = ""
    error.value = ""
    if (props.open) generate()
  }
)

onMounted(() => {
  window.addEventListener("keydown", onKeydown)
  window.addEventListener("mousedown", onDocMousedown)
  if (props.open) {
    loadTones()
    generate()
  }
})

onUnmounted(() => {
  window.removeEventListener("keydown", onKeydown)
  window.removeEventListener("mousedown", onDocMousedown)
  requestSeq += 1
  if (abortController) abortController.abort()
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<template>
  <Transition name="dropdown-fade">
    <div v-if="open" ref="rootRef" class="vp-pop cp-pop" role="dialog" aria-label="看图说话文案">
      <div class="cp-head">
        <span class="cp-title">✍️ 看图说话</span>
        <button type="button" class="cp-close" title="关闭" @click="emit('close')">×</button>
      </div>

      <!-- 语气选择：动态消费 /api/core story_tones[] -->
      <div class="cp-tones" role="group" aria-label="语气风格">
        <button v-for="t in tones" :key="t.id" type="button" class="cp-tone" :class="{ active: toneId === t.id }"
          :title="t.description" @click="selectTone(t.id)">
          {{ t.label }}
        </button>
      </div>

      <!-- 仅内部作品库坐标；无上传 / 拖拽 / URL 输入 -->
      <div v-if="!canGenerate" class="cp-boundary">
        🖼️ 仅支持作品库中的成图（内部坐标 {{ '{date_folder, filename}' }}），不支持本地上传或外部链接。
      </div>

      <details class="cp-advanced">
        <summary>高级选项</summary>
        <label class="cp-field">
          自定义指令（可选）
          <input v-model="customInstruction" type="text" maxlength="80" placeholder="例如：突出面料细节，少用感叹号" />
        </label>
        <label class="cp-switch">
          <input v-model="useMetadataContext" type="checkbox" />
          <span class="cp-switch-knob"></span>
          <span>参考成图元数据（穿搭 / 场景）</span>
        </label>
      </details>

      <template v-if="loading">
        <div class="cp-skeleton">
          <div v-for="i in 3" :key="i" class="cp-skeleton-row"></div>
          <span class="cp-loading-text">生成中…</span>
        </div>
      </template>

      <template v-else-if="story">
        <h4 v-if="showTitle" class="cp-story-title">{{ story.title }}</h4>
        <div class="cp-body">{{ story.content }}</div>
        <div v-if="showTags" class="cp-tags">
          <span v-for="tag in story.tags" :key="tag" class="cp-tag">{{ tag }}</span>
        </div>
      </template>

      <div v-else-if="fallbackReason" class="cp-error">
        ⚠️ {{ fallbackReason }}
        <button type="button" class="cp-link" @click="retry">重试</button>
      </div>

      <div v-if="error" class="cp-error">{{ error }}</div>

      <div class="cp-actions">
        <button type="button" class="cp-btn" :disabled="loading || !canGenerate" @click="retry">
          🔄 重新生成
        </button>
        <button type="button" class="cp-btn" :disabled="loading || !copyBodyText" @click="copy('body')">
          {{ copyOkMode === "body" ? "✓ 已复制" : "📋 复制正文" }}
        </button>
        <button type="button" class="cp-btn primary" :disabled="loading || !copyAllText" @click="copy('all')">
          {{ copyOkMode === "all" ? "✓ 已复制" : "📋 复制全文" }}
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
  max-height: 420px;
  overflow-y: auto;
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

.cp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.cp-title {
  font-size: 0.82rem;
  font-weight: 800;
  color: #e0e7ff;
}

.cp-close {
  background: transparent;
  border: none;
  color: #94a3b8;
  font-size: 1.1rem;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
}

.cp-close:hover {
  color: #fff;
}

.cp-tones {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.cp-tone {
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(255, 255, 255, 0.05);
  color: #cbd5e1;
  font-size: 0.71rem;
  font-weight: 700;
  cursor: pointer;
  transition: background 150ms ease-out, border-color 150ms ease-out, color 150ms ease-out;
}

.cp-tone:hover {
  border-color: rgba(129, 140, 248, 0.6);
  color: #fff;
}

.cp-tone.active {
  background: rgba(99, 102, 241, 0.32);
  border-color: rgba(129, 140, 248, 0.85);
  color: #eef2ff;
}

.cp-tone:focus-visible {
  outline: 2px solid rgba(129, 140, 248, 0.9);
  outline-offset: 2px;
}

.cp-boundary {
  font-size: 0.71rem;
  line-height: 1.5;
  color: #fde68a;
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(245, 158, 11, 0.3);
  border-radius: 8px;
  padding: 6px 8px;
}

.cp-advanced {
  font-size: 0.71rem;
  color: #94a3b8;
}

.cp-advanced summary {
  cursor: pointer;
  font-weight: 700;
}

.cp-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: 6px;
}

.cp-field input {
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(15, 23, 42, 0.6);
  color: #e2e8f0;
  font-family: inherit;
  font-size: 0.72rem;
  outline: none;
}

.cp-field input:focus-visible {
  border-color: rgba(129, 140, 248, 0.9);
}

.cp-switch {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 7px;
  cursor: pointer;
  color: #cbd5e1;
}

.cp-switch input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.cp-switch-knob {
  width: 28px;
  height: 16px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.3);
  position: relative;
  transition: background 150ms ease-out;
  flex-shrink: 0;
}

.cp-switch-knob::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #e2e8f0;
  transition: transform 150ms ease-out;
}

.cp-switch input:checked+.cp-switch-knob {
  background: #10b981;
}

.cp-switch input:checked+.cp-switch-knob::after {
  transform: translateX(12px);
  background: #fff;
}

.cp-switch input:focus-visible+.cp-switch-knob {
  outline: 2px solid rgba(129, 140, 248, 0.9);
  outline-offset: 2px;
}

.cp-story-title {
  margin: 0;
  font-size: 0.8rem;
  font-weight: 800;
  color: #eef2ff;
  line-height: 1.4;
}

.cp-body {
  max-height: 130px;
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

.cp-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.cp-tag {
  font-size: 0.72rem;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.3);
  border-radius: 999px;
  padding: 2px 7px;
}

.cp-skeleton {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 4px 0;
}

.cp-skeleton-row {
  height: 26px;
  border-radius: 8px;
  background: linear-gradient(90deg,
      rgba(148, 163, 184, 0.12),
      rgba(148, 163, 184, 0.26),
      rgba(148, 163, 184, 0.12));
  background-size: 200% 100%;
  animation: cpShimmer 1.2s ease-in-out infinite;
}

.cp-loading-text {
  font-size: 0.75rem;
  color: #94a3b8;
  text-align: center;
}

.cp-error {
  font-size: 0.75rem;
  color: #fda4af;
  line-height: 1.4;
}

.cp-link {
  background: transparent;
  border: none;
  color: #c7d2fe;
  font-size: 0.72rem;
  font-weight: 700;
  cursor: pointer;
  text-decoration: underline;
}

.cp-actions {
  display: flex;
  gap: 7px;
  justify-content: flex-end;
  flex-wrap: wrap;
}

.cp-btn {
  padding: 5px 11px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.32);
  background: rgba(255, 255, 255, 0.07);
  color: #e2e8f0;
  font-size: 0.71rem;
  font-weight: 700;
  cursor: pointer;
  transition: background 150ms ease-out, border-color 150ms ease-out;
}

.cp-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
}

.cp-btn.primary {
  border-color: rgba(129, 140, 248, 0.62);
  background: rgba(99, 102, 241, 0.34);
  color: #eef2ff;
}

.cp-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

@keyframes cpShimmer {
  0% {
    background-position: 200% 0;
  }

  100% {
    background-position: -200% 0;
  }
}

@media (prefers-reduced-motion: reduce) {

  .cp-tone,
  .cp-btn,
  .cp-switch-knob,
  .cp-switch-knob::after {
    transition-duration: 0.01ms;
  }

  .cp-skeleton-row {
    animation-name: none;
  }
}
</style>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue"
import Hd2dLightingStage from "./Hd2dLightingStage.vue"
import { requestHd2dSaveComposite } from "../api/hd2d"
import { renderTurnaroundCard } from "../utils/hd2dTurnaroundCard"
import { downloadImageUri } from "../utils/imageUtils"
import type { Hd2dPhase, Hd2dPipelineApi } from "../composables/useHd2dPipeline"

/* ==========================================================================
 * HD-2D 箱庭工作台（创意中心 hd2d Tab 内容）
 *
 * 四段纵向布局：
 * ① Prompt 复核（三段可编辑，恢复原始 / 提取 / 一键直跑唯一主 CTA）
 * ② 双路状态（箱庭路 / 小人路，单路重试仅 error / ready 可用）
 * ③ 打光台（复用 Hd2dLightingStage，16:9 + 圆角 12）
 * ④ 三视图导出（小人就绪后激活；设定卡 / 3×1 / 4×1 三颗 ghost 下载）
 *
 * 只消费 App 注入的 useHd2dPipeline 实例，不重复创建管线。
 * ========================================================================== */

const props = defineProps<{
  apiBase: string
  hd2d: Hd2dPipelineApi
  hasCanvasImage: boolean
  hasHistorySource: boolean
}>()

const emit = defineEmits<{ (e: "archived"): void }>()

const {
  extractStatus,
  extractError,
  prompts,
  lightingHint,
  sourceFilename,
  diorama,
  sprite,
  turnaround,
  canRunAll,
  canGenerateTurnaround,
  extractPrompts,
  generateTurnaround,
  retryDiorama,
  retrySprite,
  runAll,
  restoreOriginalPrompts,
  dispose,
} = props.hd2d

const stageRef = ref<InstanceType<typeof Hd2dLightingStage> | null>(null)
const actionBusy = ref(false)
const actionError = ref("")
const actionNote = ref("")
const stageFallback = ref("")

const STATUS_TEXT: Record<Hd2dPhase, string> = {
  idle: "待命",
  loading: "运行中",
  ready: "完成",
  error: "失败",
}

const STATUS_CLASS: Record<Hd2dPhase, string> = {
  idle: "is-idle",
  loading: "is-running",
  ready: "is-done",
  error: "is-error",
}

const statusText = (status: Hd2dPhase) => STATUS_TEXT[status]
const statusClass = (status: Hd2dPhase) => STATUS_CLASS[status]
const canRetry = (status: Hd2dPhase) => status === "error" || status === "ready"

const promptFields = [
  { key: "diorama" as const, label: "箱庭 Prompt", placeholder: "16:9 场景底座 · 可编辑后直跑" },
  { key: "sprite" as const, label: "小人 Prompt", placeholder: "透明底角色 · 生成后自动清洗" },
  { key: "turnaround" as const, label: "三视图 Prompt", placeholder: "小人就绪后生成正 / 侧 / 背三视图" },
]

const promptEmpty = computed(
  () =>
    !prompts.diorama.trim() && !prompts.sprite.trim() && !prompts.turnaround.trim()
)

const canExtract = computed(
  () => props.hasCanvasImage || props.hasHistorySource || props.hd2d.sourceReady.value
)

const toAbsolute = (url: string): string => {
  if (!url) return ""
  if (url.startsWith("data:") || url.startsWith("http")) return url
  return `${props.apiBase}${url.startsWith("/") ? "" : "/"}${url}`
}

const safeSourceFilename = (): string => {
  const raw = String(sourceFilename.value || "").trim()
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(raw) ? raw : ""
}

const buildDownloadName = (suffix: string): string => {
  const base = String(sourceFilename.value || "hd2d")
    .replace(/\.[^.]+$/, "")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^[-_.]+/, "")
  return `${base || "hd2d"}_${suffix}.png`
}

const clearActionState = () => {
  actionError.value = ""
  actionNote.value = ""
}

const saveComposite = async (
  dataUrl: string,
  type: "hd2d_diorama" | "hd2d_turnaround",
  metadata: Record<string, any>
) => {
  const source = safeSourceFilename()
  const res = await requestHd2dSaveComposite(props.apiBase, {
    image_data_url: dataUrl,
    derivative_type: type,
    ...(source ? { source_filename: source } : {}),
    metadata,
  })
  if (res.status !== "success" || !res.url) throw new Error("成片归档失败")
  emit("archived")
}

const onExtract = async () => {
  clearActionState()
  await extractPrompts()
}

const onRunAll = async () => {
  if (!canRunAll.value) return
  clearActionState()
  await runAll()
}

const onRetry = async (route: "diorama" | "sprite") => {
  clearActionState()
  if (route === "diorama") await retryDiorama()
  else await retrySprite()
}

const onGenerateTurnaround = async () => {
  clearActionState()
  await generateTurnaround()
}

const onStageFallback = (message: string) => {
  stageFallback.value = message
}

const downloadDiorama = async () => {
  const stage = stageRef.value
  if (!stage) {
    actionError.value = "打光台尚未就绪"
    return
  }
  if (actionBusy.value) return
  clearActionState()
  actionBusy.value = true
  try {
    const dataUrl = await stage.exportPng(1280, 720)
    const lighting = stage.getLightingMetadata()
    await saveComposite(dataUrl, "hd2d_diorama", {
      ...lighting,
      final_prompt: prompts.diorama,
      route: "diorama",
    })
    await downloadImageUri(dataUrl, buildDownloadName("hd2d_diorama"))
    actionNote.value = "打光成片已归档并下载"
  } catch (error: any) {
    actionError.value = `打光成片导出失败：${error?.message || error}`
  } finally {
    actionBusy.value = false
  }
}

const downloadCard = async () => {
  const frames = turnaround.frames
  if (!frames) {
    actionError.value = "三视图尚未生成"
    return
  }
  if (actionBusy.value) return
  clearActionState()
  actionBusy.value = true
  try {
    const canvas = document.createElement("canvas")
    await renderTurnaroundCard(canvas, {
      frames,
      paletteHex: turnaround.palette,
      characterName: sourceFilename.value
        ? sourceFilename.value.replace(/\.[^.]+$/, "")
        : undefined,
    })
    const dataUrl = canvas.toDataURL("image/png")
    await saveComposite(dataUrl, "hd2d_turnaround", {
      final_prompt: prompts.turnaround,
      palette_hex: [...turnaround.palette],
      split_confidence: turnaround.splitConfidence,
      cell_size: turnaround.cellSize,
    })
    await downloadImageUri(dataUrl, buildDownloadName("hd2d_turnaround_card"))
    actionNote.value = "设定卡已归档并下载"
  } catch (error: any) {
    actionError.value = `设定卡导出失败：${error?.message || error}`
  } finally {
    actionBusy.value = false
  }
}

const downloadSheet = async (kind: "3x1" | "4x1") => {
  const url = kind === "3x1" ? turnaround.sheet3x1 : turnaround.sheet4x1
  if (!url) {
    actionError.value = `三视图 ${kind} 拼版尚未生成`
    return
  }
  clearActionState()
  try {
    await downloadImageUri(toAbsolute(url), buildDownloadName(`hd2d_turnaround_${kind}`))
  } catch (error: any) {
    actionError.value = `三视图下载失败：${error?.message || error}`
  }
}

onBeforeUnmount(() => {
  dispose()
})
</script>

<template>
  <div class="hd2d-studio">
    <!-- ① Prompt 复核 -->
    <section class="hd2d-block" aria-label="Prompt 复核">
      <header class="hd2d-block-head">
        <span class="hd2d-block-title">① Prompt 复核</span>
        <span v-if="sourceFilename" class="hd2d-source" :title="sourceFilename">
          源图 · {{ sourceFilename }}
        </span>
      </header>

      <div class="hd2d-prompt-grid">
        <label v-for="field in promptFields" :key="field.key" class="hd2d-prompt">
          <span class="hd2d-prompt-label">{{ field.label }}</span>
          <textarea
            v-model="prompts[field.key]"
            class="hd2d-textarea"
            :placeholder="field.placeholder"
            spellcheck="false"
          />
        </label>
      </div>

      <p v-if="extractStatus === 'loading'" class="hd2d-note">正在提取三段 Prompt…</p>
      <p v-if="extractError" class="hd2d-error">{{ extractError }}</p>
      <p v-else-if="!canExtract" class="hd2d-note">请先在上方选择「当前画布作品」或历史作品库中一张图。</p>

      <div class="hd2d-actions">
        <button
          type="button"
          class="hd2d-ghost"
          :disabled="!canExtract || extractStatus === 'loading'"
          @click="onExtract"
        >
          🔍 提取 Prompt
        </button>
        <button
          type="button"
          class="hd2d-ghost"
          :disabled="promptEmpty"
          @click="restoreOriginalPrompts"
        >
          ↺ 恢复原始 Prompt
        </button>
        <button
          type="button"
          class="hd2d-primary"
          :disabled="!canRunAll || !canExtract"
          title="未提取时先自动提取，再并发跑箱庭路与小人路"
          @click="onRunAll"
        >
          ⚡ 一键直跑
        </button>
      </div>
    </section>

    <!-- ② 双路状态 -->
    <section class="hd2d-block" aria-label="双路状态">
      <header class="hd2d-block-head">
        <span class="hd2d-block-title">② 双路状态</span>
        <span class="hd2d-note-inline">失败互不牵连 · 可单路重试</span>
      </header>

      <div class="hd2d-route-grid">
        <article class="hd2d-route">
          <div class="hd2d-route-head">
            <span class="hd2d-dot" :class="statusClass(diorama.status)" aria-hidden="true" />
            <b class="hd2d-route-title">箱庭路</b>
            <span class="hd2d-route-state">{{ statusText(diorama.status) }}</span>
          </div>
          <p class="hd2d-route-desc">16:9 · opaque · 1.5K · skip_archive</p>
          <img
            v-if="diorama.imageUrl"
            class="hd2d-thumb"
            :src="toAbsolute(diorama.imageUrl)"
            alt="箱庭路预览"
            loading="lazy"
            decoding="async"
          />
          <p v-if="diorama.error" class="hd2d-error">{{ diorama.error }}</p>
          <button
            type="button"
            class="hd2d-ghost hd2d-route-retry"
            :disabled="!canRetry(diorama.status)"
            @click="onRetry('diorama')"
          >
            ↻ 重试箱庭路
          </button>
        </article>

        <article class="hd2d-route">
          <div class="hd2d-route-head">
            <span class="hd2d-dot" :class="statusClass(sprite.status)" aria-hidden="true" />
            <b class="hd2d-route-title">小人路</b>
            <span class="hd2d-route-state">{{ statusText(sprite.status) }}</span>
          </div>
          <p class="hd2d-route-desc">3:4 · transparent · clean-sprite(single)</p>
          <img
            v-if="sprite.imageUrl"
            class="hd2d-thumb hd2d-thumb-checker"
            :src="toAbsolute(sprite.imageUrl)"
            alt="小人路预览"
            loading="lazy"
            decoding="async"
          />
          <p v-if="sprite.error" class="hd2d-error">{{ sprite.error }}</p>
          <button
            type="button"
            class="hd2d-ghost hd2d-route-retry"
            :disabled="!canRetry(sprite.status)"
            @click="onRetry('sprite')"
          >
            ↻ 重试小人路
          </button>
        </article>
      </div>
    </section>

    <!-- ③ 打光台 -->
    <section class="hd2d-block" aria-label="打光台">
      <header class="hd2d-block-head">
        <span class="hd2d-block-title">③ 打光台</span>
        <span class="hd2d-note-inline">WebGL2 · 16:9 · 拖动小人调整落脚点</span>
      </header>

      <Hd2dLightingStage
        ref="stageRef"
        :diorama-image="diorama.imageUrl"
        :sprite-image="sprite.imageUrl"
        :lighting-hint="lightingHint"
        @fallback="onStageFallback"
      />

      <div class="hd2d-actions">
        <button
          type="button"
          class="hd2d-ghost"
          :disabled="!diorama.imageUrl || !sprite.imageUrl || actionBusy"
          @click="downloadDiorama"
        >
          💾 导出打光成片（归档 hd2d_diorama）
        </button>
        <span v-if="actionNote" class="hd2d-note-inline">{{ actionNote }}</span>
      </div>
      <p v-if="stageFallback" class="hd2d-note">{{ stageFallback }}</p>
    </section>

    <!-- ④ 三视图导出 -->
    <section class="hd2d-block" aria-label="三视图导出">
      <header class="hd2d-block-head">
        <span class="hd2d-block-title">④ 三视图导出</span>
        <span class="hd2d-note-inline">小人路就绪后激活</span>
      </header>

      <div class="hd2d-actions">
        <button
          type="button"
          class="hd2d-secondary"
          :disabled="!canGenerateTurnaround || turnaround.status === 'loading'"
          @click="onGenerateTurnaround"
        >
          🧍 生成角色三视图
        </button>
      </div>

      <p v-if="turnaround.error" class="hd2d-error">{{ turnaround.error }}</p>
      <p v-if="turnaround.fallbackHint" class="hd2d-note">{{ turnaround.fallbackHint }}</p>

      <div class="hd2d-actions hd2d-download-row">
        <button
          type="button"
          class="hd2d-ghost"
          :disabled="!turnaround.frames || actionBusy"
          @click="downloadCard"
        >
          🪪 设定卡
        </button>
        <button
          type="button"
          class="hd2d-ghost"
          :disabled="!turnaround.sheet3x1"
          @click="downloadSheet('3x1')"
        >
          3×1 三视图
        </button>
        <button
          type="button"
          class="hd2d-ghost"
          :disabled="!turnaround.sheet4x1"
          @click="downloadSheet('4x1')"
        >
          4×1 三视图
        </button>
      </div>

      <p v-if="actionError" class="hd2d-error">{{ actionError }}</p>
    </section>
  </div>
</template>

<style scoped>
.hd2d-studio {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.hd2d-block {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 11px;
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  background: var(--bg-card);
}

.hd2d-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.hd2d-block-title {
  font-size: 0.8rem;
  font-weight: 800;
  color: var(--text-main);
}

.hd2d-source,
.hd2d-note-inline {
  min-width: 0;
  font-size: 0.7rem;
  font-weight: 600;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hd2d-prompt-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 9px;
}

@media (min-width: 720px) {
  .hd2d-prompt-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.hd2d-prompt {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.hd2d-prompt-label {
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--text-sec);
}

.hd2d-textarea {
  min-height: 88px;
  resize: vertical;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  color: var(--text-main);
  font-family: inherit;
  font-size: 0.74rem;
  line-height: 1.5;
  outline: none;
  transition: border-color 180ms ease-out;
}

.hd2d-textarea:hover {
  border-color: var(--border-highlight);
}

.hd2d-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.hd2d-primary,
.hd2d-secondary,
.hd2d-ghost {
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 0.74rem;
  font-weight: 800;
  cursor: pointer;
  transition:
    border-color 180ms ease-out,
    background 180ms ease-out,
    color 180ms ease-out,
    opacity 180ms ease-out;
}

.hd2d-primary {
  margin-left: auto;
  border: 1px solid var(--border-highlight);
  background: rgba(99, 102, 241, 0.5);
  color: #eef2ff;
}

.hd2d-primary:hover:not(:disabled) {
  background: rgba(129, 140, 248, 0.62);
  border-color: var(--accent-bright);
}

.hd2d-secondary {
  border: 1px solid rgba(56, 189, 248, 0.5);
  background: rgba(56, 189, 248, 0.14);
  color: #e0f2fe;
}

.hd2d-secondary:hover:not(:disabled) {
  border-color: var(--accent-cyan);
  background: rgba(56, 189, 248, 0.22);
}

.hd2d-ghost {
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-sec);
}

.hd2d-ghost:hover:not(:disabled) {
  border-color: var(--border-highlight);
  color: var(--text-main);
  background: var(--bg-card-hover);
}

.hd2d-primary:disabled,
.hd2d-secondary:disabled,
.hd2d-ghost:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.hd2d-studio button:focus-visible,
.hd2d-studio textarea:focus-visible {
  outline: 2px solid var(--accent-bright);
  outline-offset: 2px;
}

.hd2d-route-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.hd2d-route {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  padding: 9px;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.32);
}

.hd2d-route-head {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.hd2d-dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
  background: #94a3b8;
}

.hd2d-dot.is-idle {
  background: #94a3b8;
}

.hd2d-dot.is-running {
  background: var(--accent-cyan);
  animation: hd2d-pulse 1.15s ease-in-out infinite;
}

.hd2d-dot.is-done {
  background: #34d399;
}

.hd2d-dot.is-error {
  background: #fb7185;
}

@keyframes hd2d-pulse {
  0%,
  100% {
    opacity: 0.45;
    transform: scale(0.86);
  }
  50% {
    opacity: 1;
    transform: scale(1.16);
  }
}

@media (prefers-reduced-motion: reduce) {
  .hd2d-dot.is-running {
    animation: none;
  }
  .hd2d-textarea,
  .hd2d-primary,
  .hd2d-secondary,
  .hd2d-ghost {
    transition: none;
  }
}

.hd2d-route-title {
  font-size: 0.76rem;
  font-weight: 800;
  color: var(--text-main);
}

.hd2d-route-state {
  margin-left: auto;
  font-size: 0.68rem;
  font-weight: 700;
  color: var(--text-muted);
}

.hd2d-route-desc {
  margin: 0;
  font-size: 0.68rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.hd2d-thumb {
  display: block;
  width: 100%;
  max-height: 132px;
  object-fit: contain;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: #0b1020;
}

.hd2d-thumb-checker {
  background-image:
    linear-gradient(45deg, rgba(148, 163, 184, 0.12) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(148, 163, 184, 0.12) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(148, 163, 184, 0.12) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(148, 163, 184, 0.12) 75%);
  background-size: 12px 12px;
  background-position: 0 0, 0 6px, 6px -6px, -6px 0;
}

.hd2d-route-retry {
  align-self: flex-start;
  height: 28px;
  font-size: 0.7rem;
}

.hd2d-download-row {
  gap: 8px;
}

.hd2d-note {
  margin: 0;
  font-size: 0.71rem;
  color: var(--text-muted);
  line-height: 1.45;
}

.hd2d-error {
  margin: 0;
  font-size: 0.72rem;
  color: #fda4af;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
</style>

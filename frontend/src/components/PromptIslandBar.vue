<script setup lang="ts">
import { onUnmounted, ref } from "vue"

interface LintIssueLike {
  message: string
  suggestion?: string
}

interface ViewBadgeLike {
  tier: string
  label: string
  detail: string
}

const props = defineProps<{
  canArbitrate: boolean
  arbitratingPrior: boolean
  hasPriorOverride: boolean
  promptValue: string
  promptStats: { words: number; chars: number }
  blockingLintIssues: LintIssueLike[]
  infoLintIssues: LintIssueLike[]
  viewBadge: ViewBadgeLike | null
  isManualEdited: boolean
  loading: boolean
  elapsedSeconds: number
  model: string
  models: Array<{ id: string; name: string }> | null
  modelShortBadge: string
  modelDropdownOpen: boolean
  modelDisplayLabel: string
}>()

const emit = defineEmits<{
  (e: "update:promptValue", value: string): void
  (e: "trigger-import"): void
  (e: "open-deconstruct"): void
  (e: "run-arbitrate"): void
  (e: "reset-manual"): void
  (e: "generate"): void
  (e: "toggle-model-dropdown", event: MouseEvent): void
  (e: "select-model", modelId: string): void
}>()

// ==================== 提示词灵动岛状态与交互 ====================
const islandOpen = ref(false)
const islandPinned = ref(false)
const islandFocused = ref(false)
const copySuccess = ref(false)
let copyResetTimer: ReturnType<typeof setTimeout> | null = null
let islandCloseTimer: ReturnType<typeof setTimeout> | null = null

const openPromptIsland = () => {
  if (islandCloseTimer) {
    clearTimeout(islandCloseTimer)
    islandCloseTimer = null
  }
  islandOpen.value = true
}

const scheduleClosePromptIsland = () => {
  if (islandPinned.value || islandFocused.value) return
  if (islandCloseTimer) clearTimeout(islandCloseTimer)
  islandCloseTimer = setTimeout(() => {
    if (!islandPinned.value && !islandFocused.value) {
      islandOpen.value = false
    }
  }, 180)
}

const togglePinPromptIsland = () => {
  islandPinned.value = !islandPinned.value
  if (islandPinned.value) openPromptIsland()
}

const closeIsland = () => {
  if (!islandOpen.value && !islandCloseTimer) return
  if (islandCloseTimer) {
    clearTimeout(islandCloseTimer)
    islandCloseTimer = null
  }
  islandPinned.value = false
  islandFocused.value = false
  islandOpen.value = false
}

const onPromptInput = (e: Event) => {
  emit("update:promptValue", (e.target as HTMLTextAreaElement).value)
}

const copyCurrentPrompt = async () => {
  if (!props.promptValue) return
  const scheduleCopyReset = () => {
    if (copyResetTimer) clearTimeout(copyResetTimer)
    copyResetTimer = setTimeout(() => {
      copySuccess.value = false
    }, 2000)
  }
  try {
    await navigator.clipboard.writeText(props.promptValue)
    copySuccess.value = true
    scheduleCopyReset()
  } catch {
    // 兼容剪贴板降级
    const ta = document.createElement("textarea")
    ta.value = props.promptValue
    document.body.appendChild(ta)
    ta.select()
    document.execCommand("copy")
    document.body.removeChild(ta)
    copySuccess.value = true
    scheduleCopyReset()
  }
}

defineExpose({ closeIsland })

onUnmounted(() => {
  if (islandCloseTimer) clearTimeout(islandCloseTimer)
  if (copyResetTimer) clearTimeout(copyResetTimer)
})
</script>

<template>
  <div class="canvas-header">
    <!-- 左：导入 / AI添新衣 / 物理仲裁 -->
    <div class="canvas-hd-left">
      <button type="button" class="hd-tool-btn import" @click="emit('trigger-import')"
        title="导入 output/ 下的归档 .json 或带元数据 .png，一键复现搭配">
        📂 导入
      </button>
      <button type="button" class="hd-tool-btn add" @click="emit('open-deconstruct')"
        title="DeepSeek 看图拆衣 / 解析实拍场景入库">
        ✨ AI 解构
      </button>
      <button v-if="canArbitrate" type="button" class="hd-tool-btn prior" :class="{ done: hasPriorOverride }"
        :disabled="arbitratingPrior" @click="emit('run-arbitrate')"
        title="调用 DeepSeek 物理遮挡先验引擎仲裁多层穿搭与重力形态">
        {{ arbitratingPrior ? "⏳ 仲裁中…" : hasPriorOverride ? "✓ 已仲裁" : "🧠 物理仲裁" }}
      </button>
    </div>

    <!-- 中：提示词灵动岛（悬停展开查看/复制/手改，零占画布高度） -->
    <div class="prompt-island-wrap" @mouseenter="openPromptIsland" @mouseleave="scheduleClosePromptIsland">
      <button type="button" class="prompt-island-pill" :class="{
        open: islandOpen,
        warn: blockingLintIssues.length > 0,
        edited: isManualEdited,
      }" @click.stop="islandOpen ? closeIsland() : openPromptIsland()" title="悬停或点击展开检视、手动编辑或复制最终提示词">
        <span class="pi-dot"></span>
        <span class="pi-words">📝 {{ promptStats.words }} 词</span>
        <span class="pi-sep">·</span>
        <span class="pi-state">{{
          blockingLintIssues.length > 0
            ? `⚠️ ${blockingLintIssues.length} 项提醒`
            : isManualEdited
              ? "✏️ 已手改"
              : hasPriorOverride
                ? "🧠 已仲裁"
                : "✓ 校验通过"
        }}</span>
        <template v-if="viewBadge">
          <span class="pi-sep">·</span>
          <span class="pi-view" :title="viewBadge.detail">{{ viewBadge.label }}</span>
        </template>
      </button>
    </div>

    <!-- 灵动岛展开浮层（相对 .canvas-header 居中对齐，确保绝不越界） -->
    <Transition name="dropdown-fade">
      <div v-if="islandOpen" class="prompt-island-panel" @mouseenter="openPromptIsland"
        @mouseleave="scheduleClosePromptIsland" @click.stop>
        <div class="pi-panel-hd">
          <div class="pi-panel-meta">
            <span class="pi-panel-title">编译提示词</span>
            <span class="prompt-counter">{{ promptStats.words }} 词 · {{ promptStats.chars }} 字符</span>
            <span v-if="blockingLintIssues.length > 0" class="lint-warn-pill"
              :title="blockingLintIssues[0].suggestion || blockingLintIssues[0].message">
              ⚠️ {{ blockingLintIssues[0].message }}
            </span>
            <span v-else-if="infoLintIssues.length > 0" class="lint-info-pill"
              :title="infoLintIssues.map(i => i.message).join('\n')">
              {{ infoLintIssues[0].message }}
            </span>
            <span v-else class="lint-ok-pill">✓ 物理校验通过</span>
            <span v-if="viewBadge" class="view-badge-chip" :title="viewBadge.detail">
              {{ viewBadge.label }} · {{ viewBadge.detail }}
            </span>
          </div>
          <div class="pi-panel-actions">
            <button v-if="isManualEdited" type="button" class="pi-act-btn" @click="emit('reset-manual')"
              title="清除手动修改，恢复自动实时编译">
              ↺ 恢复自动
            </button>
            <button type="button" class="pi-act-btn" :class="{ active: islandPinned }"
              @click="togglePinPromptIsland" :title="islandPinned ? '取消固定' : '固定展开面板'">
              {{ islandPinned ? "📌 已固定" : "📌" }}
            </button>
            <button type="button" class="pi-copy-btn" :class="{ copied: copySuccess }" @click="copyCurrentPrompt">
              {{ copySuccess ? "✅ 已复制" : "📋 复制" }}
            </button>
          </div>
        </div>
        <textarea class="island-textarea" :value="promptValue" @input="onPromptInput" @focus="islandFocused = true"
          @blur="islandFocused = false" placeholder="在左右两栏点选参数与视觉卡片后，此处将实时生成结构化提示词，也可直接手动微调…"></textarea>
      </div>
    </Transition>

    <!-- 右：渲染分裂按钮（默认 5.5；模型列表多于 1 项时才显示右侧下拉箭头） -->
    <div class="canvas-hd-right">
      <div class="render-split-wrap studio-dropdown"
        :class="{ open: modelDropdownOpen, single: (models?.length || 0) <= 1 }">
        <button type="button" class="render-split-main" @click="emit('generate')" :disabled="loading"
          :title="`当前模型：${modelDisplayLabel}`">
          {{ loading ? `⏳ 渲染中 ${elapsedSeconds.toFixed(1)}s` : `✨ 立即渲染 · ${modelShortBadge}` }}
        </button>
        <button v-if="(models?.length || 0) > 1" type="button" class="render-split-caret"
          :disabled="loading || !models" @click.stop="emit('toggle-model-dropdown', $event)"
          title="切换生图模型">
          ▾
        </button>
        <Transition name="dropdown-fade">
          <div v-if="modelDropdownOpen" class="studio-dropdown-menu model-split-menu" @click.stop>
            <div class="studio-dropdown-group-title">生图模型（默认 Seedream 5.5）</div>
            <button v-for="m in (models || [])" :key="m.id" type="button" class="studio-dropdown-item"
              :class="{ active: model === m.id }" @click="emit('select-model', m.id)">
              <span class="dd-item-txt">{{ m.name }}</span>
              <span v-if="model === m.id" class="dd-check">✓</span>
            </button>
          </div>
        </Transition>
      </div>
    </div>
  </div>
</template>

<style scoped>
.canvas-header {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-subtle);
  background: rgba(38, 48, 68, 0.75);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.prompt-counter {
  font-size: 0.7rem;
  color: var(--text-muted);
  font-family: ui-monospace, SFMono-Regular, monospace;
}

.lint-ok-pill {
  font-size: 0.7rem;
  color: #6ee7b7;
  background: rgba(16, 185, 129, 0.15);
  padding: 2px 8px;
  border-radius: 999px;
}

.lint-warn-pill {
  font-size: 0.7rem;
  color: #fcd34d;
  background: rgba(245, 158, 11, 0.18);
  padding: 2px 8px;
  border-radius: 999px;
}

.lint-info-pill {
  font-size: 0.69rem;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.28);
  padding: 2px 8px;
  border-radius: 999px;
  max-width: 260px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pi-view {
  font-size: 0.7rem;
  color: var(--accent-cyan);
  white-space: nowrap;
}

.view-badge-chip {
  font-size: 0.69rem;
  color: var(--accent-cyan);
  background: var(--bg-input);
  border: 1px solid var(--border-subtle);
  padding: 2px 8px;
  border-radius: 999px;
  max-width: 360px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.canvas-header {
  position: relative;
  z-index: 40;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 10px;
  padding: 9px 14px;
}

.canvas-hd-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.canvas-hd-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
}

.hd-tool-btn {
  padding: 5px 9px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.16);
  background: rgba(30, 39, 56, 0.78);
  color: var(--text-sec);
  font-size: 0.72rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.14s ease;
}

.hd-tool-btn.import {
  border-color: rgba(16, 185, 129, 0.42);
  background: rgba(16, 185, 129, 0.14);
  color: #a7f3d0;
}

.hd-tool-btn.add {
  border-color: rgba(56, 189, 248, 0.42);
  background: rgba(56, 189, 248, 0.14);
  color: #bae6fd;
}

.hd-tool-btn.prior {
  border-color: rgba(129, 140, 248, 0.45);
  background: rgba(99, 102, 241, 0.18);
  color: #e0e7ff;
}

.hd-tool-btn.prior.done {
  border-color: rgba(16, 185, 129, 0.55);
  background: rgba(16, 185, 129, 0.22);
  color: #d1fae5;
}

.hd-tool-btn:hover:not(:disabled) {
  filter: brightness(1.18);
  color: #ffffff;
}

.hd-tool-btn:disabled {
  opacity: 0.58;
  cursor: not-allowed;
}

/* 提示词灵动岛（红框位置） */
.prompt-island-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
}

.prompt-island-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 13px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.34);
  background: rgba(20, 27, 42, 0.88);
  color: #e2e8f0;
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 4px 14px rgba(7, 11, 20, 0.35);
  transition: all 0.16s ease;
}

.prompt-island-pill:hover,
.prompt-island-pill.open {
  border-color: rgba(129, 140, 248, 0.72);
  background: rgba(30, 41, 64, 0.96);
  color: #ffffff;
  box-shadow: 0 6px 20px rgba(99, 102, 241, 0.35);
}

.prompt-island-pill.warn {
  border-color: rgba(245, 158, 11, 0.6);
  color: #fde68a;
}

.prompt-island-pill.edited {
  border-color: rgba(56, 189, 248, 0.65);
}

.pi-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #10b981;
  box-shadow: 0 0 6px rgba(16, 185, 129, 0.8);
}

.prompt-island-pill.warn .pi-dot {
  background: #f59e0b;
  box-shadow: 0 0 6px rgba(245, 158, 11, 0.85);
}

.prompt-island-pill.edited .pi-dot {
  background: #38bdf8;
  box-shadow: 0 0 6px rgba(56, 189, 248, 0.85);
}

.pi-sep {
  color: var(--text-muted);
}

.prompt-island-panel {
  position: absolute;
  top: calc(100% + 6px);
  left: 50%;
  transform: translateX(-50%);
  width: min(640px, calc(100% - 28px));
  background: rgba(24, 32, 49, 0.96);
  backdrop-filter: blur(18px);
  border: 1px solid rgba(129, 140, 248, 0.55);
  border-radius: 14px;
  box-shadow: 0 20px 54px rgba(7, 11, 20, 0.78);
  z-index: 150;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

/* 透明顶部桥接区，防止鼠标从胶囊滑向面板时误触 mouseleave */
.prompt-island-panel::before {
  content: "";
  position: absolute;
  top: -10px;
  left: 0;
  right: 0;
  height: 10px;
}

.pi-panel-hd {
  padding: 8px 12px;
  border-bottom: 1px solid rgba(226, 232, 240, 0.12);
  background: rgba(34, 44, 66, 0.85);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pi-panel-meta {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  min-width: 0;
}

.pi-panel-title {
  font-size: 0.74rem;
  font-weight: 700;
  color: #ffffff;
}

.pi-panel-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.pi-act-btn {
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: rgba(255, 255, 255, 0.07);
  color: var(--text-sec);
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
}

.pi-act-btn.active,
.pi-act-btn:hover {
  border-color: rgba(129, 140, 248, 0.65);
  background: rgba(99, 102, 241, 0.28);
  color: #ffffff;
}

.pi-copy-btn {
  padding: 3px 10px;
  border-radius: 6px;
  border: 1px solid rgba(129, 140, 248, 0.55);
  background: rgba(99, 102, 241, 0.38);
  color: #ffffff;
  font-size: 0.71rem;
  font-weight: 700;
  cursor: pointer;
}

.pi-copy-btn.copied {
  background: rgba(16, 185, 129, 0.42);
  border-color: rgba(16, 185, 129, 0.75);
}

.island-textarea {
  width: 100%;
  height: 230px;
  border: none;
  background: rgba(18, 24, 38, 0.9);
  color: #f1f5f9;
  padding: 10px 13px;
  font-family: "JetBrains Mono", Consolas, ui-monospace, monospace;
  font-size: 0.75rem;
  line-height: 1.54;
  resize: vertical;
  outline: none;
}

/* 右上角渲染分裂按钮 (Split Button) */
.render-split-wrap {
  position: relative;
  width: auto !important;
  display: inline-flex;
  align-items: stretch;
  border-radius: 9px;
  box-shadow: 0 4px 14px rgba(99, 102, 241, 0.38);
}

/* 单模型时隐藏下拉箭头：主按钮补全右侧描边与圆角，避免半截圆角/空白缝 */
.render-split-wrap.single .render-split-main {
  border-right: 1px solid rgba(129, 140, 248, 0.65);
  border-radius: 9px;
}

.render-split-main {
  padding: 6px 13px;
  border-radius: 9px 0 0 9px;
  border: 1px solid rgba(129, 140, 248, 0.65);
  border-right: none;
  background: linear-gradient(135deg, #4f46e5 0%, #2563eb 60%, #0369a1 100%);
  color: #ffffff;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
  font-size: 0.77rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: filter 0.15s ease;
}

.render-split-caret {
  padding: 0 9px;
  border-radius: 0 9px 9px 0;
  border: 1px solid rgba(129, 140, 248, 0.65);
  border-left: 1px solid rgba(255, 255, 255, 0.22);
  background: linear-gradient(135deg, #2563eb 0%, #0284c7 100%);
  color: #ffffff;
  font-size: 0.76rem;
  cursor: pointer;
  transition: filter 0.15s ease;
}

.render-split-main:hover:not(:disabled),
.render-split-caret:hover:not(:disabled) {
  filter: brightness(1.12);
}

.render-split-main:disabled,
.render-split-caret:disabled {
  opacity: 0.62;
  cursor: not-allowed;
}

.model-split-menu {
  top: calc(100% + 6px) !important;
  bottom: auto !important;
  left: auto !important;
  right: 0 !important;
  width: 290px !important;
}

@media (max-width: 1360px) {
  
  .hd-tool-btn {
    padding: 4px 7px;
    font-size: 0.69rem;
  }
}
</style>

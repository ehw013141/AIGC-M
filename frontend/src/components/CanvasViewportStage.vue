<script setup lang="ts">
import { computed, ref, watch } from "vue"
import type { RenderErrorState } from "../utils/renderErrors"
import DerivativesPopover from "./DerivativesPopover.vue"
import XhsCopyPopover from "./XhsCopyPopover.vue"

type ContrastOption = { id: string; label: string; desc?: string; value?: string }
type ContrastTab = { tab: string; label: string; options: ContrastOption[] }
type DerivativeType = "contrast_b" | "pixel_bead" | ""

const props = defineProps<{
  loading: boolean
  renderError: RenderErrorState | null
  generatedImage: string | null
  aspectRatio: string
  imageSize: string
  resolvedPixelBadge: string
  shotTypeLabel: string
  viewfinderAspectStyle: Record<string, string>
  elapsedSeconds: number
  loadingStageInfo: { step: number; title: string; sub: string }
  loadingProgressPercent: number
  comboLabels: { clothing: string; pose: string; scene: string }
  model: string
  protocolLabel: string
  importReplayMsg: string
  lastRenderDuration: string
  lastRenderedModel: string
  lastArchivedPath: string
  derivativeType: DerivativeType
  derivativeImage: string | null
  /** 锁存的源图（对比态左图），缺失时回落当前成片 */
  sourceImage: string | null
  derivativeLoading: boolean
  derivativeStageLabel: string
  refImages: string[]
  /** -1 = 当前成片；>=0 = 左栏第 N 张上传图 */
  uploadSourceIndex: number
  activeRecipe: "contrast_b" | "pixel_bead"
  xhsReady: boolean
  xhsTitles: string[]
  xhsActiveTitleIndex: number
  xhsBody: string
  xhsTags: string[]
  xhsLoading: boolean
  xhsError: string
  xhsCopyOk: boolean
  contrastTabs: ContrastTab[]
  contrastTab: string
  contrastSelectedId: string
  contrastCustomText: string
  derivativeError: string
}>()

const emit = defineEmits<{
  (e: "cancel"): void
  (e: "retry"): void
  (e: "switch-model-retry", modelId: string): void
  (e: "clear-error"): void
  (e: "open-lightbox"): void
  (e: "download"): void
  (e: "clear-image"): void
  (e: "clear-replay-msg"): void
  (e: "generate-contrast-b"): void
  (e: "generate-pixel-bead"): void
  (e: "cancel-derivative"): void
  (e: "select-contrast-tab", tab: string): void
  (e: "select-contrast-master", id: string): void
  (e: "update-contrast-custom-text", text: string): void
  (e: "update-active-recipe", recipe: "contrast_b" | "pixel_bead"): void
  (e: "update-upload-source-index", index: number): void
  (e: "close-derivatives-popover"): void
  (e: "toggle-xhs-popover"): void
  (e: "close-xhs-popover"): void
  (e: "select-xhs-title", index: number): void
  (e: "copy-xhs"): void
  (e: "regenerate-xhs"): void
  (e: "export-collage"): void
  (e: "download-both"): void
  (e: "back-to-single"): void
  (e: "open-lightbox-b"): void
}>()

// 错误详情展开状态内聚于画布：错误对象变化时自动收起
const showErrorDetail = ref(false)
watch(
  () => props.renderError,
  () => {
    showErrorDetail.value = false
  }
)

// 衍生工坊 / 小红书浮层互斥：同一时刻仅允许一个面板展开
const derivativesPopoverOpen = ref(false)
const xhsPopoverOpen = ref(false)

const toggleDerivativesPopover = () => {
  derivativesPopoverOpen.value = !derivativesPopoverOpen.value
  if (derivativesPopoverOpen.value) xhsPopoverOpen.value = false
}

const toggleXhsPopover = () => {
  if (!props.xhsReady && !xhsPopoverOpen.value) return
  xhsPopoverOpen.value = !xhsPopoverOpen.value
  if (xhsPopoverOpen.value) {
    derivativesPopoverOpen.value = false
    emit("toggle-xhs-popover")
  } else {
    emit("close-xhs-popover")
  }
}

const closeDerivativesPopover = () => {
  derivativesPopoverOpen.value = false
  emit("close-derivatives-popover")
}

const closeXhsPopover = () => {
  xhsPopoverOpen.value = false
  emit("close-xhs-popover")
}

// 回到单图 / 源图清空时，收起不再适用的浮层；衍生图就绪后收起工坊面板
watch(
  () => props.derivativeImage,
  v => {
    if (v) {
      derivativesPopoverOpen.value = false
    } else {
      xhsPopoverOpen.value = false
      derivativesPopoverOpen.value = false
    }
  }
)
watch(
  () => props.generatedImage,
  v => {
    if (!v) {
      derivativesPopoverOpen.value = false
      xhsPopoverOpen.value = false
    }
  }
)

// 衍生图角标 / 加载占位文案按配方泛化
const isPixelBead = computed(() => props.derivativeType === "pixel_bead")
const sourceBadge = computed(() => (isPixelBead.value ? "原图" : "A 面"))
const derivativeBadge = computed(() => (isPixelBead.value ? "2D 拼豆" : "B 面"))
const sourceImg = computed(() => props.sourceImage || props.generatedImage || "")
const derivativePendingTitle = computed(() =>
  isPixelBead.value ? "2D 拼豆生成中…" : "B 面生成中…"
)
const contrastGenerating = computed(
  () => props.derivativeLoading && props.derivativeType === "contrast_b"
)
// 衍生错误按当前配方 Tab 分流：AB Tab 只显示 AB 错误，拼豆 Tab 只显示拼豆错误
const contrastErrorText = computed(() =>
  props.activeRecipe === "contrast_b" ? props.derivativeError : ""
)
const pixelErrorText = computed(() =>
  props.activeRecipe === "pixel_bead" ? props.derivativeError : ""
)
const canOpenDerivatives = computed(
  () => Boolean(props.generatedImage) || props.refImages.length > 0
)
</script>

<template>
  <!-- 画布核心视口（100% 剩余高度全屏展示成片） -->
  <div class="canvas-viewport">
    <Transition name="canvas-fade" mode="out-in">
      <!-- 状态 1：生图渲染过渡动画 -->
      <div v-if="loading" key="state-loading" class="canvas-loading-stage">
        <div class="optical-scanner-frame" :style="viewfinderAspectStyle">
          <div class="scanner-laser"></div>
          <div class="corner-mark tl"></div>
          <div class="corner-mark tr"></div>
          <div class="corner-mark bl"></div>
          <div class="corner-mark br"></div>

          <div class="orbital-aperture">
            <div class="ring ring-1"></div>
            <div class="ring ring-2"></div>
            <div class="ring ring-3"></div>
            <div class="aperture-core">
              <span class="timer-num">{{ elapsedSeconds.toFixed(1) }}s</span>
            </div>
          </div>
        </div>

        <div class="loading-status-box">
          <div class="stage-step-row">
            <span class="stage-step-badge">STEP {{ loadingStageInfo.step }} / 4</span>
            <span class="stage-percent">{{ loadingProgressPercent }}%</span>
          </div>
          <h4 class="loading-stage-title">{{ loadingStageInfo.title }}</h4>
          <p class="loading-stage-sub">{{ loadingStageInfo.sub }}</p>

          <div class="progress-track">
            <div class="progress-fill" :style="{ width: loadingProgressPercent + '%' }"></div>
          </div>

          <div class="loading-combo-tags">
            <span class="l-tag">👗 {{ comboLabels.clothing }}</span>
            <span class="l-tag">💃 {{ comboLabels.pose }}</span>
            <span class="l-tag">🏞️ {{ comboLabels.scene }}</span>
          </div>

          <button type="button" class="abort-render-btn" @click="emit('cancel')">
            ✕ 中止本次等待
          </button>
        </div>
      </div>

      <!-- 状态 2：全方位错误诊断面板 -->
      <div v-else-if="renderError" key="state-error" class="canvas-error-stage">
        <div class="error-diag-card" :class="'err-theme-' + renderError.code.toLowerCase()">
          <div class="err-card-top">
            <div class="err-icon-wrap">{{ renderError.icon }}</div>
            <div class="err-head-info">
              <span class="err-code-badge">{{ renderError.badge }}</span>
              <h3 class="err-title">{{ renderError.title }}</h3>
            </div>
            <button class="err-close-x" @click="emit('clear-error')" title="关闭错误提示">×</button>
          </div>

          <p class="err-desc">{{ renderError.message }}</p>

          <div class="err-tips-box">
            <div class="err-tips-hd">💡 排查与解决建议：</div>
            <ul class="err-tips-list">
              <li v-for="(tip, tIdx) in renderError.tips" :key="tIdx">{{ tip }}</li>
            </ul>
          </div>

          <div v-if="renderError.detail" class="err-detail-section">
            <button type="button" class="err-detail-toggle" @click="showErrorDetail = !showErrorDetail">
              {{ showErrorDetail ? "▼ 收起网关原始响应详情" : "▶ 展开查看网关原始响应详情" }}
            </button>
            <pre v-if="showErrorDetail" class="err-raw-pre">{{ renderError.detail }}</pre>
          </div>

          <div class="err-actions-row">
            <button type="button" class="err-action-btn primary" @click="emit('retry')">
              🔄 立即重试
            </button>

            <button v-if="
              renderError.code === 'TIMEOUT' ||
              renderError.code === 'INSUFFICIENT_BALANCE' ||
              renderError.code === 'UPSTREAM_BUSY'
            " type="button" class="err-action-btn accent"
              @click="emit('switch-model-retry', 'doubao-seedream-5-0-pro-260628')">
              ⚡ 切换至 Seedream 5.0 Pro 重试
            </button>

            <button v-if="
              (renderError.code === 'SAFETY_BLOCKED' || renderError.code === 'INVALID_PARAM') &&
              model !== 'doubao-seedream-5-5-261028'
            " type="button" class="err-action-btn accent"
              @click="emit('switch-model-retry', 'doubao-seedream-5-5-261028')">
              ✨ 切换至 Seedream 5.5 重试
            </button>

            <button type="button" class="err-action-btn ghost" @click="emit('clear-error')">
              返回画布
            </button>
          </div>
        </div>
      </div>

      <!-- 状态 3A：原图 vs 衍生图并排对比（左源图右衍生） -->
      <div v-else-if="derivativeImage" key="state-derivative" class="canvas-result-stage is-ab">
        <div class="ab-duo-wrap">
          <div class="ab-frame">
            <span class="ab-badge a">{{ sourceBadge }}</span>
            <img :src="sourceImg" class="ab-img" :alt="sourceBadge + '成片'" :title="'点击放大' + sourceBadge"
              @click="emit('open-lightbox')" />
          </div>
          <div class="ab-frame">
            <span class="ab-badge b">{{ derivativeBadge }}</span>
            <img :src="derivativeImage" class="ab-img" :alt="derivativeBadge + '成片'"
              :title="'点击放大' + derivativeBadge" @click="emit('open-lightbox-b')" />
          </div>
        </div>
      </div>

      <!-- 状态 3B：衍生图生成中（左源图常驻，右侧占位） -->
      <div v-else-if="derivativeLoading && sourceImg" key="state-derivative-pending"
        class="canvas-result-stage is-ab">
        <div class="ab-duo-wrap">
          <div class="ab-frame">
            <span class="ab-badge a">{{ sourceBadge }}</span>
            <img :src="sourceImg" class="ab-img" :alt="sourceBadge + '成片'" :title="'点击放大' + sourceBadge"
              @click="emit('open-lightbox')" />
          </div>
          <div class="ab-frame is-placeholder">
            <span class="ab-badge b">{{ derivativeBadge }}</span>
            <div class="ab-ph-ring"></div>
            <div class="ab-ph-title">{{ derivativePendingTitle }}</div>
            <div class="ab-ph-sub">{{ derivativeStageLabel }} · {{ elapsedSeconds.toFixed(1) }}s</div>
            <div class="ab-ph-pulse"></div>
            <button type="button" class="ab-ph-cancel" @click="emit('cancel-derivative')">
              ✕ 取消
            </button>
          </div>
        </div>
      </div>

      <!-- 状态 3：生图完成全高展示（操作按钮已整合至底部蓝条） -->
      <div v-else-if="generatedImage" key="state-result" class="canvas-result-stage">
        <div class="image-showcase-wrap">
          <img :src="generatedImage" class="rendered-main-img" alt="Generated Artwork" @click="emit('open-lightbox')"
            title="点击打开全屏高清放大预览" />
        </div>
      </div>

      <!-- 状态 4：画布空闲取景器待机态 -->
      <div v-else key="state-idle" class="canvas-idle-stage">
        <div class="viewfinder-preview-box" :style="viewfinderAspectStyle">
          <div class="corner-mark tl"></div>
          <div class="corner-mark tr"></div>
          <div class="corner-mark bl"></div>
          <div class="corner-mark br"></div>

          <div class="vf-header-tag">{{ aspectRatio }} 画幅取景框</div>
          <div class="vf-center-icon">📸</div>
          <div class="vf-title">点击右上开始创作</div>
          <div class="vf-sub">{{ model }}</div>

          <div class="vf-combo-Readout">
            <div class="vf-row">
              <span>👗</span>
              <span class="vf-txt">{{ comboLabels.clothing }}</span>
            </div>
            <div class="vf-row">
              <span>💃</span>
              <span class="vf-txt">{{ comboLabels.pose }}</span>
            </div>
            <div class="vf-row">
              <span>🏞️</span>
              <span class="vf-txt">{{ comboLabels.scene }}</span>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </div>

  <!-- 底部统一信息与快捷操作长条（原底部提示词区收口于此） -->
  <div class="canvas-footer-bar">
    <div class="cfb-specs">
      <span class="canvas-meta-pill">
        {{ aspectRatio }} · {{ imageSize }} · {{ resolvedPixelBadge }} · {{ shotTypeLabel }}
      </span>
    </div>

    <div class="cfb-status">
      <template v-if="importReplayMsg">
        <span class="cfb-replay-pill">
          <span>{{ importReplayMsg }}</span>
          <button type="button" class="cs-clear" @click="emit('clear-replay-msg')" title="关闭提示">×</button>
        </span>
      </template>
      <template v-else-if="derivativeImage">
        <span>{{ sourceBadge }} ✅ · {{ derivativeBadge }} ✅<template v-if="xhsReady"> · 点击任一张放大</template></span>
        <span v-if="derivativeError" class="cfb-inline-err" :title="derivativeError">{{ derivativeError }}</span>
      </template>
      <template v-else-if="generatedImage">
        <span>✅ <strong>{{ lastRenderDuration || "—" }}</strong></span>
        <span class="cfb-sep">·</span>
        <span>{{ lastRenderedModel || model }}</span>
        <template v-if="lastArchivedPath">
          <span class="cfb-sep">·</span>
          <span class="cfb-path" :title="`已自动归档并写入元数据：${lastArchivedPath}`">📁 {{ lastArchivedPath }}</span>
        </template>
        <span v-if="derivativeLoading" class="cfb-sep">·</span>
        <span v-if="derivativeLoading">{{ derivativeBadge }}生成中…</span>
        <span v-if="derivativeError" class="cfb-inline-err" :title="derivativeError">{{ derivativeError }}</span>
      </template>
      <template v-else-if="derivativeLoading || derivativeError">
        <template v-if="derivativeLoading">
          <span>{{ derivativeBadge }}生成中…</span>
          <span class="cfb-sep">·</span>
          <span class="cfb-muted">{{ derivativeStageLabel }} · {{ elapsedSeconds.toFixed(1) }}s</span>
        </template>
        <span v-else class="cfb-inline-err" :title="derivativeError">{{ derivativeError }}</span>
      </template>
      <template v-else>
        <span class="cfb-muted">{{ protocolLabel }} · 悬停顶部灵动岛可检视或复制提示词</span>
      </template>
    </div>

    <div class="cfb-actions" v-if="!loading">
      <template v-if="derivativeImage">
        <button type="button" class="cfb-btn" @click="toggleDerivativesPopover" title="打开衍生工坊">
          ✨ 衍生工坊
        </button>
        <button type="button" class="cfb-btn" @click="emit('export-collage')" title="将两张并排导出为一张拼图">
          🧩 导出拼图
        </button>
        <button type="button" class="cfb-btn accent" :disabled="!xhsReady"
          :title="xhsReady ? '生成小红书文案' : '双面归档完成后可用'" @click="toggleXhsPopover">
          ✍️ 小红书文案
        </button>
        <button type="button" class="cfb-btn" @click="emit('download-both')" title="分别下载两张原图">
          ⬇️ 分别下载
        </button>
        <button type="button" class="cfb-btn danger" @click="emit('back-to-single')" title="返回单图态">
          ↩️ 返回单图
        </button>
      </template>
      <template v-else-if="derivativeLoading">
        <button type="button" class="cfb-btn" @click="emit('open-lightbox')" :title="'全屏放大检视 ' + sourceBadge">🔍 放大</button>
        <button type="button" class="cfb-btn accent" disabled :title="derivativePendingTitle">
          ⏳ {{ derivativeBadge }} {{ elapsedSeconds.toFixed(1) }}s
        </button>
        <button v-if="generatedImage" type="button" class="cfb-btn primary" @click="emit('download')" title="下载带元数据的 PNG 原图">⬇️
          PNG</button>
        <button type="button" class="cfb-btn danger" disabled title="衍生图生成中，暂不可清空">🗑️</button>
      </template>
      <template v-else-if="generatedImage">
        <button type="button" class="cfb-btn" @click="emit('open-lightbox')" title="全屏放大检视">🔍 放大</button>
        <button type="button" class="cfb-btn accent" @click="toggleDerivativesPopover" title="AB 反差 / 2D 拼豆衍生">
          ✨ 衍生工坊
        </button>
        <button type="button" class="cfb-btn primary" @click="emit('download')" title="下载带元数据的 PNG 原图">⬇️
          PNG</button>
        <button type="button" class="cfb-btn danger" @click="emit('clear-image')" title="清空当前画布">🗑️</button>
      </template>
      <template v-else-if="canOpenDerivatives">
        <button type="button" class="cfb-btn accent" @click="toggleDerivativesPopover" title="用上传图直出 2D 拼豆">
          ✨ 衍生工坊
        </button>
      </template>
    </div>

    <!-- 衍生工坊 / 小红书浮层均以底栏为锚点，绝对定位于上方 -->
    <DerivativesPopover :open="derivativesPopoverOpen" :active-recipe="activeRecipe" :contrast-tabs="contrastTabs"
      :contrast-tab="contrastTab" :contrast-selected-id="contrastSelectedId" :contrast-custom-text="contrastCustomText"
      :contrast-generating="contrastGenerating" :contrast-error="contrastErrorText" :ref-images="refImages"
      :has-canvas-image="Boolean(generatedImage)" :generating="derivativeLoading" :error="pixelErrorText"
      :upload-source-index="uploadSourceIndex" @select-tab="emit('select-contrast-tab', $event)"
      @select-master="emit('select-contrast-master', $event)"
      @update:custom-text="emit('update-contrast-custom-text', $event)"
      @update:active-recipe="emit('update-active-recipe', $event)"
      @update:upload-source-index="emit('update-upload-source-index', $event)"
      @generate-contrast="emit('generate-contrast-b')" @generate-pixel="emit('generate-pixel-bead')"
      @cancel="emit('cancel-derivative')" @close="closeDerivativesPopover" />

    <XhsCopyPopover :open="xhsPopoverOpen" :titles="xhsTitles" :active-title-index="xhsActiveTitleIndex" :body="xhsBody"
      :tags="xhsTags" :loading="xhsLoading" :error="xhsError" :copy-ok="xhsCopyOk"
      @select-title="emit('select-xhs-title', $event)" @copy-all="emit('copy-xhs')" @regenerate="emit('regenerate-xhs')"
      @close="closeXhsPopover" />
  </div>
</template>

<style scoped>
.canvas-meta-pill {
  font-size: 0.72rem;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.3);
  padding: 2px 9px;
  border-radius: 999px;
}

/* 画布主视口背景（明快棋盘微网格） */
.canvas-viewport {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background:
    radial-gradient(circle at center,
      rgba(56, 189, 248, 0.08),
      transparent 65%),
    linear-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
  background-size:
    100% 100%,
    24px 24px,
    24px 24px;
  background-color: #222b3e;
  overflow: hidden;
}

/* ==================== 画布状态 1：生图过渡动画 ==================== */
.canvas-loading-stage {
  display: flex;
  align-items: center;
  gap: 28px;
  max-width: 760px;
  width: 100%;
  justify-content: center;
  padding: 12px;
}

.optical-scanner-frame {
  position: relative;
  border-radius: 14px;
  background: rgba(30, 41, 59, 0.78);
  border: 1px solid rgba(129, 140, 248, 0.45);
  box-shadow: 0 0 32px rgba(99, 102, 241, 0.25) inset;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
}

.scanner-laser {
  position: absolute;
  left: 0;
  right: 0;
  height: 3px;
  background: linear-gradient(90deg,
      transparent,
      #38bdf8,
      #818cf8,
      #38bdf8,
      transparent);
  box-shadow: 0 0 16px #38bdf8;
  animation: laserScan 2.6s ease-in-out infinite;
}

.orbital-aperture {
  position: relative;
  width: 112px;
  height: 112px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ring {
  position: absolute;
  border-radius: 50%;
  border: 2px solid transparent;
}

.aperture-core {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.86rem;
  font-weight: 800;
  color: #ffffff;
}

.loading-status-box {
  flex: 1;
  max-width: 380px;
  background: rgba(45, 56, 80, 0.85);
  border: 1px solid rgba(226, 232, 240, 0.16);
  border-radius: 14px;
  padding: 18px 20px;
}

.stage-step-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}

.stage-step-badge {
  font-size: 0.7rem;
  font-weight: 800;
  color: #38bdf8;
  background: rgba(56, 189, 248, 0.16);
  padding: 2px 8px;
  border-radius: 6px;
}

.stage-percent {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.82rem;
  font-weight: 700;
  color: #e0e7ff;
}

.loading-stage-title {
  margin: 4px 0 6px;
  font-size: 0.95rem;
  color: #ffffff;
}

.loading-stage-sub {
  margin: 0 0 12px;
  font-size: 0.76rem;
  color: var(--text-sec);
  line-height: 1.45;
}

.progress-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.55);
  overflow: hidden;
  margin-bottom: 12px;
}

.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #6366f1, #38bdf8, #34d399);
  transition: width 0.3s ease;
}

.loading-combo-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}

.l-tag {
  font-size: 0.7rem;
  color: var(--text-sec);
  background: rgba(255, 255, 255, 0.07);
  padding: 3px 8px;
  border-radius: 6px;
}

.abort-render-btn {
  padding: 5px 12px;
  border-radius: 7px;
  border: 1px solid rgba(244, 63, 94, 0.45);
  background: rgba(244, 63, 94, 0.14);
  color: #fecdd3;
  font-size: 0.73rem;
  cursor: pointer;
}

.abort-render-btn:hover {
  background: rgba(244, 63, 94, 0.28);
  color: #ffffff;
}

/* ==================== 画布状态 2：全方位错误诊断面板 ==================== */
.canvas-error-stage {
  width: 100%;
  max-width: 620px;
  padding: 8px;
}

.error-diag-card {
  background: rgba(44, 54, 78, 0.96);
  border: 1px solid rgba(244, 63, 94, 0.45);
  border-radius: 16px;
  padding: 18px 20px;
  box-shadow: 0 18px 42px rgba(15, 23, 42, 0.45);
}

.error-diag-card.err-theme-insufficient_balance,
.error-diag-card.err-theme-rate_limited {
  border-color: rgba(245, 158, 11, 0.55);
}

.error-diag-card.err-theme-timeout {
  border-color: rgba(56, 189, 248, 0.55);
}

.err-card-top {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
}

.err-icon-wrap {
  width: 42px;
  height: 42px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.08);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.4rem;
  flex-shrink: 0;
}

.err-head-info {
  flex: 1;
}

.err-code-badge {
  display: inline-block;
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.67rem;
  font-weight: 800;
  color: #fda4af;
  background: rgba(244, 63, 94, 0.18);
  padding: 2px 7px;
  border-radius: 5px;
  margin-bottom: 3px;
}

.err-title {
  margin: 0;
  font-size: 0.98rem;
  color: #ffffff;
}

.err-desc {
  margin: 0 0 12px;
  font-size: 0.8rem;
  color: #e2e8f0;
  line-height: 1.5;
}

.err-tips-box {
  background: rgba(30, 39, 56, 0.78);
  border: 1px solid rgba(226, 232, 240, 0.12);
  border-radius: 10px;
  padding: 10px 13px;
  margin-bottom: 12px;
}

.err-tips-hd {
  font-size: 0.74rem;
  font-weight: 700;
  color: #bae6fd;
  margin-bottom: 5px;
}

.err-tips-list {
  margin: 0;
  padding-left: 18px;
  font-size: 0.74rem;
  color: var(--text-sec);
  line-height: 1.55;
}

.err-detail-section {
  margin-bottom: 12px;
}

.err-detail-toggle {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 0.72rem;
  cursor: pointer;
  padding: 0;
}

.err-detail-toggle:hover {
  color: #ffffff;
}

.err-raw-pre {
  margin-top: 6px;
  padding: 8px 10px;
  border-radius: 8px;
  background: #192030;
  color: #cbd5e1;
  font-size: 0.69rem;
  max-height: 90px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
}

.err-actions-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* ==================== 画布状态 3：生图完成展示与悬浮操作坞 ==================== */
.canvas-result-stage {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 0;
}

.image-showcase-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.rendered-main-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: 12px;
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.45);
  cursor: zoom-in;
  border: 1px solid rgba(255, 255, 255, 0.16);
}

/* ==================== 画布状态 4：空闲动态画幅取景框 ==================== */
.canvas-idle-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
}

.viewfinder-preview-box {
  position: relative;
  border-radius: 14px;
  border: 1px dashed rgba(148, 163, 184, 0.45);
  background: rgba(42, 53, 76, 0.55);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 16px;
  cursor: default;
  user-select: none;
}

.corner-mark {
  position: absolute;
  width: 12px;
  height: 12px;
  border-color: var(--accent-cyan);
  border-style: solid;
}

.corner-mark.tl {
  top: 8px;
  left: 8px;
  border-width: 2px 0 0 2px;
}

.corner-mark.tr {
  top: 8px;
  right: 8px;
  border-width: 2px 2px 0 0;
}

.corner-mark.bl {
  bottom: 8px;
  left: 8px;
  border-width: 0 0 2px 2px;
}

.corner-mark.br {
  bottom: 8px;
  right: 8px;
  border-width: 0 2px 2px 0;
}

.vf-header-tag {
  font-size: 0.68rem;
  font-weight: 700;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.16);
  padding: 2px 8px;
  border-radius: 999px;
  margin-bottom: 8px;
}

.vf-center-icon {
  font-size: 1.7rem;
  margin-bottom: 4px;
}

.vf-title {
  font-size: 0.85rem;
  font-weight: 700;
  color: #ffffff;
}

.vf-sub {
  font-size: 0.68rem;
  color: var(--text-muted);
  margin-bottom: 10px;
}

.vf-combo-Readout {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: rgba(28, 36, 52, 0.68);
  padding: 7px 9px;
  border-radius: 8px;
}

.vf-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.69rem;
  color: var(--text-sec);
}

.vf-txt {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 生图结果操作坞独立停靠在图片下方空白区，零遮挡成片 */
.canvas-result-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 100%;
  gap: 8px;
}

.image-showcase-wrap {
  flex: 1;
  min-height: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.rendered-main-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

/* ==================== AB 反差双拍并排对比 ==================== */
.canvas-result-stage.is-ab {
  justify-content: center;
}

.ab-duo-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  width: 100%;
  height: 100%;
  min-height: 0;
  align-items: center;
}

.ab-frame {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  border-radius: 10px;
  overflow: hidden;
}

.ab-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  cursor: zoom-in;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
}

.ab-badge {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 2;
  font-size: 0.66rem;
  font-weight: 800;
  padding: 3px 8px;
  border-radius: 999px;
  pointer-events: none;
}

.ab-badge.a {
  background: rgba(3, 105, 161, 0.92);
  color: #e0f2fe;
  border: 1px solid rgba(125, 211, 252, 0.7);
}

.ab-badge.b {
  background: rgba(109, 40, 217, 0.92);
  color: #ede9fe;
  border: 1px solid rgba(167, 139, 250, 0.7);
}

.ab-frame.is-placeholder {
  flex-direction: column;
  gap: 6px;
  border: 1px dashed rgba(148, 163, 184, 0.45);
  background: rgba(15, 23, 42, 0.45);
}

.ab-ph-ring {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid rgba(129, 140, 248, 0.28);
  border-top-color: #818cf8;
  animation: abSpin 0.9s linear infinite;
}

.ab-ph-title {
  font-size: 0.78rem;
  font-weight: 700;
  color: #e0e7ff;
}

.ab-ph-sub {
  font-size: 0.68rem;
  color: #94a3b8;
  font-variant-numeric: tabular-nums;
}

.ab-ph-pulse {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #34d399;
  box-shadow: 0 0 8px rgba(52, 211, 153, 0.9);
  animation: abPulse 1.4s ease-in-out infinite;
}

.ab-ph-cancel {
  margin-top: 2px;
  padding: 4px 12px;
  border-radius: 7px;
  border: 1px solid rgba(244, 63, 94, 0.7);
  background: rgba(244, 63, 94, 0.14);
  color: #fecdd3;
  font-size: 0.75rem;
  font-weight: 600;
  min-height: 28px;
  cursor: pointer;
  white-space: nowrap;
}

.ab-ph-cancel:hover {
  background: rgba(244, 63, 94, 0.28);
  color: #ffffff;
}

@keyframes abSpin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes abPulse {

  0%,
  100% {
    opacity: 0.35;
    transform: scale(0.85);
  }

  50% {
    opacity: 1;
    transform: scale(1.15);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ab-ph-ring {
    animation-name: none;
  }

  .ab-ph-pulse {
    animation-name: none;
  }
}

/* 画布底部蓝条信息与操作栏 */
.canvas-footer-bar {
  position: relative;
  flex-shrink: 0;
  min-height: 38px;
  padding: 6px 14px;
  border-top: 1px solid var(--border-subtle);
  background: rgba(34, 43, 62, 0.82);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 0.72rem;
  color: var(--text-sec);
}

.cfb-specs {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}

.cfb-status {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  overflow: hidden;
  white-space: nowrap;
}

.cfb-sep {
  color: var(--text-muted);
}

.cfb-path {
  overflow: hidden;
  text-overflow: ellipsis;
  color: #a7f3d0;
}

.cfb-muted {
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
}

.cfb-replay-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.16);
  border: 1px solid rgba(16, 185, 129, 0.38);
  color: #d1fae5;
  font-size: 0.7rem;
}

.cfb-actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
}

.cfb-btn {
  padding: 3px 9px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
  font-size: 0.71rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.cfb-btn:hover:not([disabled]) {
  background: rgba(255, 255, 255, 0.18);
}

.cfb-btn.primary {
  background: linear-gradient(135deg, #10b981, #059669);
  border-color: rgba(16, 185, 129, 0.65);
}

.cfb-btn.danger:hover {
  background: rgba(244, 63, 94, 0.35);
  border-color: rgba(244, 63, 94, 0.55);
}

.cfb-btn.accent {
  background: rgba(99, 102, 241, 0.22);
  border: 1px solid rgba(129, 140, 248, 0.62);
  color: #e0e7ff;
}

.cfb-btn.accent:hover:not([disabled]) {
  background: rgba(99, 102, 241, 0.38);
}

.cfb-btn[disabled] {
  opacity: 0.4;
  cursor: not-allowed;
}

.cfb-btn:focus-visible {
  outline: 2px solid var(--accent-cyan);
  outline-offset: 1px;
}

.cfb-inline-err {
  color: #fda4af;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (max-width: 1440px) {
  .cfb-specs {
    display: none;
  }
}

@media (max-width: 1180px) {
  .cfb-btn {
    font-size: 0.68rem;
    padding: 3px 7px;
  }
}

@media (max-width: 1360px) {
  

  .cfb-muted {
    display: none;
  }
}

.ring-1 {
  width: 108px;
  height: 108px;
  border-top-color: #818cf8;
  border-right-color: rgba(129, 140, 248, 0.3);
  animation: spinRing 2.2s linear infinite;
}
.ring-2 {
  width: 84px;
  height: 84px;
  border-bottom-color: #38bdf8;
  border-left-color: rgba(56, 189, 248, 0.35);
  animation: spinRingReverse 1.8s linear infinite;
}
.ring-3 {
  width: 62px;
  height: 62px;
  border-top-color: #34d399;
  animation: spinRing 1.4s linear infinite;
}
</style>

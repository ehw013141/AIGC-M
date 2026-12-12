<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue"
import {
  defaultRenderSettings,
  formatScaleLabel,
  Hd2dRenderer,
  normalizeLightingHint,
  type Hd2dLightingHintInput,
  type Hd2dRenderSettings,
} from "../utils/hd2dRenderer"

/* ==========================================================================
 * HD-2D WebGL2 打光台
 *
 * 常驻控件恰 5 项：主光角度 / 阴影浓度 / 移轴景深 / 缩放 / 翻转。
 * 「逆光」「氛围」默认折叠；「恢复默认光」常驻。
 * 所有设置通过 Hd2dRenderer 同步渲染，renderFrame 恒传 0（M2 确定性）。
 * ========================================================================== */

const props = withDefaults(
  defineProps<{
    dioramaImage?: string
    spriteImage?: string
    lightingHint?: Hd2dLightingHintInput | null
  }>(),
  { dioramaImage: "", spriteImage: "", lightingHint: null }
)

const emit = defineEmits<{
  (e: "fallback", message: string): void
}>()

const canvasRef = ref<HTMLCanvasElement | null>(null)
const renderer = ref<Hd2dRenderer | null>(null)
const renderMode = ref<"webgl2" | "canvas2d" | "unsupported" | "">("")
const assetError = ref("")
// 舞台外框宽高比：初始 16:9 兜底，箱庭图加载后跟随实际画幅
const stageAspect = ref("16 / 9")
let disposed = false
let assetSeq = 0
let dragging = false

const settings = reactive<Hd2dRenderSettings>(defaultRenderSettings(props.lightingHint))
const pose = reactive({ x: 0.5, y: 0.8 })

const hasAssets = computed(() => Boolean(props.dioramaImage && props.spriteImage))
const scaleLabel = computed(() => formatScaleLabel(settings.scale))

const syncRenderer = () => {
  const instance = renderer.value
  if (!instance) return
  instance.setSettings(settings)
  instance.setSpritePose(pose)
  instance.renderFrame(0)
}

const resetLighting = () => {
  Object.assign(settings, defaultRenderSettings(props.lightingHint))
  syncRenderer()
}

const toggleFlip = () => {
  settings.flip = !settings.flip
  syncRenderer()
}

const pointToPose = (event: PointerEvent) => {
  const canvas = canvasRef.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  pose.x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  pose.y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
  syncRenderer()
}

const onPointerDown = (event: PointerEvent) => {
  if (!renderer.value) return
  dragging = true
  ;(event.currentTarget as HTMLCanvasElement).setPointerCapture?.(event.pointerId)
  pointToPose(event)
}

const onPointerMove = (event: PointerEvent) => {
  if (!dragging) return
  pointToPose(event)
}

const onPointerUp = (event: PointerEvent) => {
  dragging = false
  ;(event.currentTarget as HTMLCanvasElement).releasePointerCapture?.(event.pointerId)
}

onMounted(() => {
  const canvas = canvasRef.value
  if (!canvas) return
  try {
    // 初始渲染用 16:9 合理默认；箱庭图加载后 setAssets 会按实际画幅 resize
    const instance = new Hd2dRenderer(canvas, { width: 1024, height: 576 })
    renderer.value = instance
    renderMode.value = instance.mode
    instance.setSettings(settings)
    instance.setSpritePose(pose)
    instance.renderFrame(0)
    if (instance.mode !== "webgl2") {
      emit("fallback", instance.mode === "canvas2d" ? "WebGL2 不可用，已降级为 2D Canvas 打光预览" : "当前环境不支持 WebGL2 / Canvas 2D")
    }
  } catch (error: any) {
    renderMode.value = "unsupported"
    assetError.value = `渲染器初始化失败：${error?.message || error}`
    emit("fallback", assetError.value)
  }
})

watch(
  () => [props.dioramaImage, props.spriteImage] as const,
  async ([diorama, sprite]) => {
    const instance = renderer.value
    if (!instance || disposed) return
    if (!diorama || !sprite) return
    const seq = ++assetSeq
    assetError.value = ""
    try {
      await instance.setAssets(diorama, sprite)
      if (seq !== assetSeq || disposed) return
      // 箱庭图加载后画布逻辑尺寸已跟随自然画幅，同步舞台外框宽高比
      const canvas = canvasRef.value
      if (canvas && canvas.width > 0 && canvas.height > 0) {
        stageAspect.value = `${canvas.width} / ${canvas.height}`
      }
      syncRenderer()
    } catch (error: any) {
      if (seq !== assetSeq) return
      assetError.value = `打光贴图加载失败：${error?.message || error}`
    }
  },
  { immediate: true }
)

watch(
  () => props.lightingHint,
  hint => {
    Object.assign(settings, defaultRenderSettings(hint))
    syncRenderer()
  },
  { deep: true }
)

watch(
  settings,
  () => {
    syncRenderer()
  },
  { deep: true }
)

onBeforeUnmount(() => {
  disposed = true
  assetSeq += 1
  renderer.value?.dispose()
  renderer.value = null
})

const exportPng = async (targetWidth?: number, targetHeight?: number): Promise<string> => {
  const instance = renderer.value
  if (!instance) throw new Error("打光台尚未就绪")
  return instance.exportPng(targetWidth, targetHeight)
}

const getLightingMetadata = () => ({
  light_angle_deg: normalizeLightingHint(props.lightingHint).light_angle_deg,
  current_light_angle_deg: settings.lightAngle,
  shadow_opacity: settings.shadowOpacity,
  tilt_shift: settings.tiltShift,
  scale: settings.scale,
  flip: settings.flip,
  rim_intensity: settings.rimIntensity,
  rim_temperature: settings.rimTemperature,
  bloom: settings.bloom,
  vignette: settings.vignette,
  ambient_hex: settings.ambientHex,
  rim_hex: settings.rimHex,
  render_mode: renderMode.value,
})

defineExpose({ exportPng, getLightingMetadata })
</script>

<template>
  <section class="hd2d-light" aria-label="HD-2D 打光台">
    <div class="hd2d-stage-shell" :style="{ aspectRatio: stageAspect }">
      <canvas
        ref="canvasRef"
        class="hd2d-stage-canvas"
        aria-label="HD-2D 箱庭打光预览"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
      />
      <span class="hd2d-scale-badge">{{ scaleLabel }}</span>
      <span v-if="!hasAssets" class="hd2d-stage-empty">双路完成后在此打光 · 拖动小人调整落脚点</span>
    </div>

    <p v-if="assetError" class="hd2d-error">{{ assetError }}</p>
    <p v-else-if="renderMode && renderMode !== 'webgl2'" class="hd2d-soft-note">
      当前为 {{ renderMode === "canvas2d" ? "2D Canvas 兜底" : "不支持渲染" }}，WebGL2 下的伪法线逆光与 Bloom 不会显示。
    </p>

    <div class="hd2d-controls">
      <label class="hd2d-control">
        <span>主光角度</span>
        <input v-model.number="settings.lightAngle" type="range" min="0" max="360" step="1" />
        <b>{{ Math.round(settings.lightAngle) }}°</b>
      </label>
      <label class="hd2d-control">
        <span>阴影浓度</span>
        <input v-model.number="settings.shadowOpacity" type="range" min="0" max="1" step="0.01" />
        <b>{{ settings.shadowOpacity.toFixed(2) }}</b>
      </label>
      <label class="hd2d-control">
        <span>移轴景深</span>
        <input v-model.number="settings.tiltShift" type="range" min="0" max="1" step="0.01" />
        <b>{{ settings.tiltShift.toFixed(2) }}</b>
      </label>
      <label class="hd2d-control">
        <span>缩放</span>
        <input v-model.number="settings.scale" type="range" min="0.5" max="1.6" step="0.1" />
        <b>{{ scaleLabel }}</b>
      </label>
      <button type="button" class="hd2d-flip-btn" :class="{ active: settings.flip }" :aria-pressed="settings.flip"
        @click="toggleFlip">
        {{ settings.flip ? "↔ 已翻转" : "↔ 水平翻转" }}
      </button>
    </div>

    <div class="hd2d-fold-row">
      <details class="hd2d-fold">
        <summary>逆光</summary>
        <label class="hd2d-control">
          <span>强度</span>
          <input v-model.number="settings.rimIntensity" type="range" min="0" max="1" step="0.01" />
          <b>{{ settings.rimIntensity.toFixed(2) }}</b>
        </label>
        <label class="hd2d-control">
          <span>色温</span>
          <input v-model.number="settings.rimTemperature" type="range" min="-1" max="1" step="0.01" />
          <b>{{ settings.rimTemperature > 0 ? "暖" : settings.rimTemperature < 0 ? "冷" : "中性" }}</b>
        </label>
      </details>
      <details class="hd2d-fold">
        <summary>氛围</summary>
        <label class="hd2d-control">
          <span>Bloom</span>
          <input v-model.number="settings.bloom" type="range" min="0" max="1" step="0.01" />
          <b>{{ settings.bloom.toFixed(2) }}</b>
        </label>
        <label class="hd2d-control">
          <span>暗角</span>
          <input v-model.number="settings.vignette" type="range" min="0" max="1" step="0.01" />
          <b>{{ settings.vignette.toFixed(2) }}</b>
        </label>
      </details>
      <button type="button" class="hd2d-reset-btn" @click="resetLighting">↺ 恢复默认光</button>
    </div>
  </section>
</template>

<style scoped>
.hd2d-light {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hd2d-stage-shell {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: 12px;
  overflow: hidden;
  background: #0b1020;
  border: 1px solid var(--border-subtle);
}

.hd2d-stage-canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: grab;
}

.hd2d-stage-canvas:active {
  cursor: grabbing;
}

.hd2d-scale-badge {
  position: absolute;
  right: 10px;
  bottom: 10px;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.74);
  border: 1px solid var(--border-subtle);
  color: var(--accent-cyan);
  font-size: 0.7rem;
  font-weight: 800;
  pointer-events: none;
}

.hd2d-stage-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 0.78rem;
  pointer-events: none;
}

.hd2d-controls {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px 12px;
  align-items: center;
}

.hd2d-control {
  display: grid;
  grid-template-columns: auto minmax(60px, 1fr) auto;
  align-items: center;
  gap: 6px;
  font-size: 0.72rem;
  color: var(--text-sec);
}

.hd2d-control input[type="range"] {
  width: 100%;
  accent-color: var(--accent-bright);
}

.hd2d-control b {
  min-width: 44px;
  text-align: right;
  color: var(--text-main);
  font-variant-numeric: tabular-nums;
}

.hd2d-flip-btn,
.hd2d-reset-btn {
  height: 30px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  color: var(--text-sec);
  font-size: 0.72rem;
  font-weight: 700;
  cursor: pointer;
  transition: border-color 180ms ease-out, background 180ms ease-out, color 180ms ease-out;
}

.hd2d-flip-btn.active {
  border-color: var(--accent-bright);
  color: var(--text-main);
  background: rgba(129, 140, 248, 0.2);
}

.hd2d-flip-btn:focus-visible,
.hd2d-reset-btn:focus-visible,
.hd2d-control input:focus-visible,
.hd2d-fold summary:focus-visible {
  outline: 2px solid var(--accent-bright);
  outline-offset: 2px;
}

.hd2d-fold-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: flex-start;
}

.hd2d-fold {
  flex: 1 1 210px;
  border: 1px solid var(--border-subtle);
  border-radius: 9px;
  padding: 6px 10px;
  background: var(--bg-input);
}

.hd2d-fold summary {
  cursor: pointer;
  color: var(--text-sec);
  font-size: 0.74rem;
  font-weight: 700;
}

.hd2d-fold[open] {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.hd2d-error {
  margin: 0;
  font-size: 0.74rem;
  color: #fda4af;
  line-height: 1.4;
}

.hd2d-soft-note {
  margin: 0;
  font-size: 0.72rem;
  color: var(--text-muted);
  line-height: 1.4;
}
</style>

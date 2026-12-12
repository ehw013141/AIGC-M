<script setup lang="ts">
import { ref, watch } from "vue"
import type { GalleryRef } from "../types/packs"

const props = defineProps<{
  open: boolean
  imageUrl: string | null
  /** Phase 3B：来源为作品库时提供内部坐标，可一键设为风格包封面 */
  galleryRef?: GalleryRef | null
}>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "download"): void
  (e: "set-cover"): void
  /** Phase 3E：以当前作品图为源打开创意中心 */
  (e: "open-creative"): void
}>()

// 缩放状态内聚于灯箱：每次打开重置为 100%
const zoom = ref(1)

watch(
  () => props.open,
  open => {
    if (open) zoom.value = 1
  }
)

const adjustZoom = (delta: number) => {
  const next = Number((zoom.value + delta).toFixed(2))
  zoom.value = Math.min(3.5, Math.max(0.5, next))
}

const handleWheel = (e: WheelEvent) => {
  e.preventDefault()
  adjustZoom(e.deltaY < 0 ? 0.15 : -0.15)
}
</script>

<template>
  <Transition name="canvas-fade">
    <div v-if="open && imageUrl" class="lightbox-backdrop" @click.self="emit('close')" @wheel="handleWheel">
      <div class="lightbox-topbar">
        <div class="lb-info">
          <span class="lb-title">🔍 高清原图检视器</span>
          <span class="lb-sub">缩放比例：{{ Math.round(zoom * 100) }}%（支持鼠标滚轮缩放）</span>
        </div>
        <div class="lb-controls">
          <button type="button" class="lb-btn" @click="adjustZoom(-0.25)">➖ 缩小</button>
          <button type="button" class="lb-btn" @click="zoom = 1">100% 原始适应</button>
          <button type="button" class="lb-btn" @click="adjustZoom(0.25)">➕ 放大</button>
          <button type="button" class="lb-btn primary" @click="emit('download')">⬇️ 下载高清原图</button>
          <button v-if="galleryRef" type="button" class="lb-btn" @click="emit('set-cover')">🖼️ 设为封面</button>
          <button v-if="galleryRef" type="button" class="lb-btn" @click="emit('open-creative')">✨ 创意</button>
          <button type="button" class="lb-btn close" @click="emit('close')">✕ 关闭 (ESC)</button>
        </div>
      </div>

      <div class="lightbox-stage" @click.self="emit('close')">
        <img :src="imageUrl" class="lightbox-img" :style="{ transform: `scale(${zoom})` }" alt="Fullscreen Preview" />
      </div>
    </div>
  </Transition>
</template>

<style scoped>
/* ==================== 全屏灯箱预览 Modal ==================== */
.lightbox-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: rgba(15, 21, 34, 0.92);
  backdrop-filter: blur(16px);
  display: flex;
  flex-direction: column;
}

.lightbox-topbar {
  height: 58px;
  padding: 0 24px;
  background: rgba(30, 39, 56, 0.9);
  border-bottom: 1px solid rgba(255, 255, 255, 0.14);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
}

.lb-info {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.lb-title {
  font-size: 0.95rem;
  font-weight: 700;
  color: #ffffff;
}

.lb-sub {
  font-size: 0.76rem;
  color: var(--text-sec);
}

.lb-controls {
  display: flex;
  gap: 8px;
}

.lb-btn {
  padding: 6px 13px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.09);
  color: #ffffff;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}

.lb-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.lb-btn.primary {
  background: #10b981;
  border-color: #34d399;
}

.lb-btn.close {
  background: rgba(244, 63, 94, 0.25);
  border-color: rgba(244, 63, 94, 0.5);
}

.lightbox-stage {
  flex: 1;
  overflow: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.lightbox-img {
  max-width: 92vw;
  max-height: 86vh;
  object-fit: contain;
  border-radius: 10px;
  transition: transform 0.15s ease-out;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65);
}
</style>

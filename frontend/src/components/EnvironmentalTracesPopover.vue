<script setup lang="ts">
import { computed } from "vue"
import {
  ENVIRONMENTAL_TRACE_OPTIONS,
  MAX_ACTIVE_TRACES,
  type EnvironmentalTracesSelection,
  type TraceId,
  type TraceIntensity,
} from "../prompt/builders/photography/traces"

const props = defineProps<{
  open: boolean
  modelValue: EnvironmentalTracesSelection
  previewText: string
}>()

const emit = defineEmits<{
  (e: "update:modelValue", next: EnvironmentalTracesSelection): void
  (e: "close"): void
}>()

const skinOptions = computed(() =>
  ENVIRONMENTAL_TRACE_OPTIONS.filter(option => option.category === "skin_hair")
)
const garmentOptions = computed(() =>
  ENVIRONMENTAL_TRACE_OPTIONS.filter(option => option.category === "garment_footwear")
)

const isSelected = (id: TraceId) => props.modelValue.items.includes(id)
const isDisabled = (id: TraceId) =>
  !isSelected(id) && props.modelValue.items.length >= MAX_ACTIVE_TRACES

const toggle = (id: TraceId) => {
  if (isDisabled(id)) return
  const items = isSelected(id)
    ? props.modelValue.items.filter(item => item !== id)
    : [...props.modelValue.items, id]
  emit("update:modelValue", { ...props.modelValue, items })
}

const setIntensity = (intensity: TraceIntensity) => {
  if (props.modelValue.intensity === intensity) return
  emit("update:modelValue", { ...props.modelValue, intensity })
}

const clearAll = () => {
  emit("update:modelValue", { items: [], intensity: props.modelValue.intensity })
}
</script>

<template>
  <div class="traces-popover" @click.stop>
    <Transition name="dropdown-fade">
      <div v-if="open" class="traces-panel">
        <div class="traces-hd">
          <span class="traces-title">💧 拟真痕迹 ({{ modelValue.items.length }}/{{ MAX_ACTIVE_TRACES }})</span>
          <div class="traces-intensity">
            <button type="button" :class="{ active: modelValue.intensity === 'subtle' }"
              @click="setIntensity('subtle')">轻微</button>
            <button type="button" :class="{ active: modelValue.intensity === 'noticeable' }"
              @click="setIntensity('noticeable')">明显</button>
          </div>
          <button v-if="modelValue.items.length > 0" type="button" class="traces-clear" @click="clearAll">
            ↺ 清空
          </button>
          <button type="button" class="traces-close" @click="emit('close')" title="关闭痕迹面板">×</button>
        </div>

        <div class="traces-groups">
          <div class="traces-group">
            <div class="traces-group-title">皮肤与发丝</div>
            <div class="traces-grid">
              <button v-for="option in skinOptions" :key="option.id" type="button" class="traces-chip"
                :class="{ active: isSelected(option.id), disabled: isDisabled(option.id) }"
                :disabled="isDisabled(option.id)"
                :title="isDisabled(option.id) ? '最多同时叠加 3 项拟真痕迹' : option.shortHintZh"
                @click="toggle(option.id)">
                <span class="traces-ico">{{ option.icon }}</span>
                <span class="traces-label">{{ option.labelZh }}</span>
              </button>
            </div>
          </div>

          <div class="traces-group">
            <div class="traces-group-title">衣物与鞋帽</div>
            <div class="traces-grid">
              <button v-for="option in garmentOptions" :key="option.id" type="button" class="traces-chip"
                :class="{ active: isSelected(option.id), disabled: isDisabled(option.id) }"
                :disabled="isDisabled(option.id)"
                :title="isDisabled(option.id) ? '最多同时叠加 3 项拟真痕迹' : option.shortHintZh"
                @click="toggle(option.id)">
                <span class="traces-ico">{{ option.icon }}</span>
                <span class="traces-label">{{ option.labelZh }}</span>
              </button>
            </div>
          </div>
        </div>

        <div class="traces-preview-line" :title="previewText">
          {{ previewText || (modelValue.items.length > 0
            ? "当前景别/场景下痕迹已被引擎静默。"
            : "未选择拟真痕迹，编译提示词保持零变化。") }}
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.traces-popover {
  position: absolute;
  left: 0;
  right: 0;
  top: 38px;
  z-index: 95;
  pointer-events: none;
}

.traces-panel {
  pointer-events: auto;
  background: rgba(24, 32, 48, 0.97);
  border: 1px solid rgba(129, 140, 248, 0.45);
  border-radius: 12px;
  box-shadow: 0 16px 36px rgba(5, 9, 18, 0.6);
  padding: 9px 10px 8px;
  backdrop-filter: blur(18px);
}

.traces-hd {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  padding-bottom: 7px;
  border-bottom: 1px solid rgba(226, 232, 240, 0.12);
}

.traces-title {
  font-size: 0.7rem;
  font-weight: 700;
  color: var(--text-main, #f8fafc);
  white-space: nowrap;
}

.traces-intensity {
  display: inline-flex;
  border: 1px solid rgba(129, 140, 248, 0.35);
  border-radius: 999px;
  overflow: hidden;
  margin-left: auto;
}

.traces-intensity button {
  border: 0;
  background: transparent;
  color: var(--text-muted, #94a3b8);
  font-size: 0.75rem;
  padding: 2px 6px;
  cursor: pointer;
}

.traces-intensity button.active {
  background: rgba(99, 102, 241, 0.42);
  color: #fff;
}

.traces-clear,
.traces-close {
  border: 0;
  background: transparent;
  color: var(--text-sec, #cbd5e1);
  font-size: 0.75rem;
  cursor: pointer;
  padding: 1px 3px;
  border-radius: 5px;
}

.traces-clear:hover,
.traces-close:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}

.traces-groups {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 7px;
}

.traces-group-title {
  font-size: 0.72rem;
  color: var(--text-muted, #94a3b8);
  margin-bottom: 4px;
}

.traces-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}

.traces-chip {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 38px;
  padding: 4px 3px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.14);
  background: rgba(35, 44, 64, 0.8);
  color: var(--text-sec, #cbd5e1);
  font-size: 0.62rem;
  cursor: pointer;
  transition: all 0.14s ease;
}

.traces-chip:hover {
  border-color: rgba(129, 140, 248, 0.55);
  background: rgba(45, 58, 84, 0.92);
}

.traces-chip.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.3);
  color: #fff;
}

.traces-chip.disabled,
.traces-chip:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.traces-ico {
  font-size: 0.8rem;
  line-height: 1;
}

.traces-label {
  font-size: 0.75rem;
  line-height: 1.15;
  text-align: center;
}

.traces-preview-line {
  margin-top: 7px;
  padding-top: 6px;
  border-top: 1px dashed rgba(129, 140, 248, 0.25);
  font-size: 0.63rem;
  line-height: 1.35;
  color: var(--text-sec, #cbd5e1);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
</style>

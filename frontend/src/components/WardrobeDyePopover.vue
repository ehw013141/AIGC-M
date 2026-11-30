<script setup lang="ts">
import { computed } from "vue"
import {
  CURATED_DYE_SWATCHES,
  resolveDyedWardrobeItem,
  type DyeableWardrobeSlot,
  type GarmentColorOverride,
} from "../prompt/builders/photography/colorDye"
import type { WardrobeItem } from "../prompt/builders/photography/wardrobe"

const props = defineProps<{
  slotKey: DyeableWardrobeSlot | null
  slotLabel: string
  item: WardrobeItem | null
  override: GarmentColorOverride | null
}>()

const emit = defineEmits<{
  (e: "apply-hex", slot: DyeableWardrobeSlot, hex: string): void
  (e: "clear", slot: DyeableWardrobeSlot): void
  (e: "close"): void
}>()

const previewText = computed(() => {
  if (!props.item) return ""
  return resolveDyedWardrobeItem(props.item, props.override)?.value || props.item.value
})

const currentTag = computed(() =>
  props.override
    ? `${props.override.labelZh} · ${props.override.promptColor}`
    : "当前：单品原色"
)

const onCustomInput = (e: Event) => {
  if (!props.slotKey) return
  const val = (e.target as HTMLInputElement).value
  if (val) emit("apply-hex", props.slotKey, val)
}
</script>

<template>
  <Transition name="dropdown-fade">
    <div v-if="slotKey && item" class="dye-popover" @click.stop>
      <div class="dye-pop-hd">
        <span class="dye-pop-title">🎨 {{ slotLabel }} · {{ item.label }}</span>
        <div class="dye-pop-acts">
          <button v-if="override" type="button" class="ws-pill" @click="emit('clear', slotKey)">
            ↺ 还原原色
          </button>
          <button type="button" class="cs-clear" @click="emit('close')" title="关闭色盘">×</button>
        </div>
      </div>

      <div class="dye-swatch-grid">
        <button
          v-for="sw in CURATED_DYE_SWATCHES"
          :key="sw.hex"
          type="button"
          class="dye-swatch-btn"
          :class="{ active: override?.hex === sw.hex }"
          :style="{ backgroundColor: sw.hex }"
          :title="`${sw.labelZh} (${sw.promptColor})`"
          @click="emit('apply-hex', slotKey, sw.hex)"
        ></button>
      </div>

      <div class="dye-custom-row">
        <label class="dye-picker-label" title="点击打开系统自由取色盘">
          <input type="color" class="dye-native-input" :value="override?.hex || '#7E99B5'" @input="onCustomInput" />
          <span>自由取色</span>
        </label>
        <span class="dye-current-tag">{{ currentTag }}</span>
      </div>

      <div class="dye-preview-line" :title="previewText">{{ previewText }}</div>
    </div>
  </Transition>
</template>

<style scoped>
.dye-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 95;
  padding: 10px 11px;
  border-radius: 12px;
  background: rgba(24, 32, 49, 0.98);
  backdrop-filter: blur(14px);
  border: 1px solid rgba(129, 140, 248, 0.58);
  box-shadow: 0 16px 40px rgba(7, 11, 20, 0.78);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dye-pop-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.dye-pop-title {
  font-size: 0.72rem;
  font-weight: 700;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dye-pop-acts {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.dye-swatch-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 6px;
}

.dye-swatch-btn {
  width: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  cursor: pointer;
  transition: transform 0.12s ease, box-shadow 0.12s ease;
}

.dye-swatch-btn:hover {
  transform: scale(1.14);
  border-color: #ffffff;
}

.dye-swatch-btn.active {
  transform: scale(1.1);
  border: 2px solid #ffffff;
  box-shadow: 0 0 0 2px #38bdf8;
}

.dye-custom-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid rgba(226, 232, 240, 0.1);
}

.dye-picker-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 7px;
  border: 1px solid rgba(129, 140, 248, 0.45);
  background: rgba(99, 102, 241, 0.2);
  color: #e0e7ff;
  font-size: 0.69rem;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}

.dye-native-input {
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.dye-current-tag {
  flex: 1;
  min-width: 0;
  font-size: 0.68rem;
  color: #bae6fd;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dye-preview-line {
  padding: 5px 7px;
  border-radius: 6px;
  background: rgba(15, 23, 42, 0.65);
  border: 1px solid rgba(226, 232, 240, 0.08);
  color: #94a3b8;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.66rem;
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>

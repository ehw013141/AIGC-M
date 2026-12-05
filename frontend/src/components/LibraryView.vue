<script setup lang="ts">
/**
 * 全屏资产中心视图（薄壳）。
 * 只把 AssetManagerModal 以 displayMode="workspace" 复用到 .workbench-body 同槽位，
 * 4 域 CRUD、批量操作、配套场景编辑、缩略图能力全部沿用原组件，不做任何逻辑改写。
 */
import AssetManagerModal, { type AssetManagerDomain } from "./AssetManagerModal.vue"
import type {
  WardrobeCatalog,
  WardrobeItem,
  WardrobeOutfitPreset,
  WardrobeSlotKey,
} from "../prompt/builders/photography/wardrobe"
import type { GroupedAssetGroup, GroupedAssetSlotKey } from "./GroupedAssetView.vue"

defineProps<{
  apiBase: string
  styleId: string
  catalog: WardrobeCatalog
  initialDomain?: AssetManagerDomain
  initialSlot: WardrobeSlotKey
  wornIdMap: Record<WardrobeSlotKey, string[]>
  groupedSlots: Record<GroupedAssetSlotKey, GroupedAssetGroup[]>
  selectedGroupedValues: Record<GroupedAssetSlotKey, string>
}>()

const emit = defineEmits<{
  (e: "close"): void
  (
    e: "catalog-updated",
    payload: {
      slots: Record<WardrobeSlotKey, WardrobeItem[]>
      categories: Record<WardrobeSlotKey, string[]>
      outfits?: WardrobeOutfitPreset[]
    }
  ): void
  (e: "equip-item", payload: { slot: WardrobeSlotKey; item: WardrobeItem }): void
  (e: "open-ai-deconstruct", payload: { slot: WardrobeSlotKey }): void
  (e: "apply-outfit", outfit: WardrobeOutfitPreset): void
  (e: "open-save-outfit"): void
  (
    e: "grouped-updated",
    payload: {
      slotKey: GroupedAssetSlotKey
      groups: GroupedAssetGroup[]
      replacedValue?: { oldValue: string; newValue: string }
    }
  ): void
  (e: "select-grouped-item", payload: { slotKey: GroupedAssetSlotKey; value: string }): void
  (e: "open-ai-scene"): void
}>()
</script>

<template>
  <div class="asset-workspace">
    <AssetManagerModal
      display-mode="workspace"
      :open="true"
      :api-base="apiBase"
      :style-id="styleId"
      :catalog="catalog"
      :initial-domain="initialDomain"
      :initial-slot="initialSlot"
      :worn-id-map="wornIdMap"
      :grouped-slots="groupedSlots"
      :selected-grouped-values="selectedGroupedValues"
      @close="emit('close')"
      @catalog-updated="emit('catalog-updated', $event)"
      @equip-item="emit('equip-item', $event)"
      @open-ai-deconstruct="emit('open-ai-deconstruct', $event)"
      @apply-outfit="emit('apply-outfit', $event)"
      @open-save-outfit="emit('open-save-outfit')"
      @grouped-updated="emit('grouped-updated', $event)"
      @select-grouped-item="emit('select-grouped-item', $event)"
      @open-ai-scene="emit('open-ai-scene')"
    />
  </div>
</template>

<style scoped>
.asset-workspace {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
</style>

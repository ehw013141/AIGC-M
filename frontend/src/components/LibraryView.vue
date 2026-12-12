<script setup lang="ts">
/**
 * 全屏资产中心视图（薄壳）。
 * 只把 AssetManagerModal 以 displayMode="workspace" 复用到 .workbench-body 同槽位，
 * 4 域 CRUD、批量操作、配套场景编辑、缩略图能力全部沿用原组件，不做任何逻辑改写。
 */
import AssetManagerModal, { type AssetManagerDomain } from "./AssetManagerModal.vue"
import type { AssetManagerScope } from "./AssetManagerModal.vue"
import type { FacePersona } from "./FaceVaultView.vue"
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
  /** 脸模人设列表（App.vue 集中托管） */
  faces?: FacePersona[]
  activeFaceId?: string
  /** 脸模人设载入失败/繁忙拦截提示（App.vue 透传给内部 AssetManagerModal → FaceVaultView） */
  faceActionError?: string
  /** 当前激活风格包（DLC 作用域停用当前包 → 安全退回大厅） */
  activePackId?: string
  activePackName?: string
  /** 初始作用域：默认第 4 项「当前风格包资产」 */
  initialScope?: AssetManagerScope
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
  (e: "faces-updated", faces?: FacePersona[]): void
  (e: "contrast-updated"): void
  (e: "load-face", face: FacePersona): void
  (e: "clear-face-action-error"): void
  (e: "request-return-lobby", packId: string): void
  (e: "packs-changed"): void
  /** Phase 3B 返工 P1-1：级联删除完成 → 上层清空被删资产的选中态 */
  (
    e: "asset-deleted",
    payload: {
      assetType: "item" | "scene" | "set"
      assetId: string
      slot?: string
      cleanedSets: any[]
      cleanedOutfits: any[]
      removedThumbFile: string | null
      switchedDefaultSetId: string | null
    }
  ): void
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
      :faces="faces"
      :active-face-id="activeFaceId"
      :face-action-error="faceActionError"
      :active-pack-id="activePackId"
      :active-pack-name="activePackName"
      :initial-scope="initialScope"
      @close="emit('close')"
      @catalog-updated="emit('catalog-updated', $event)"
      @equip-item="emit('equip-item', $event)"
      @open-ai-deconstruct="emit('open-ai-deconstruct', $event)"
      @apply-outfit="emit('apply-outfit', $event)"
      @open-save-outfit="emit('open-save-outfit')"
      @grouped-updated="emit('grouped-updated', $event)"
      @select-grouped-item="emit('select-grouped-item', $event)"
      @open-ai-scene="emit('open-ai-scene')"
      @faces-updated="emit('faces-updated', $event)"
      @contrast-updated="emit('contrast-updated')"
      @load-face="emit('load-face', $event)"
      @clear-face-action-error="emit('clear-face-action-error')"
      @request-return-lobby="emit('request-return-lobby', $event)"
      @packs-changed="emit('packs-changed')"
      @asset-deleted="emit('asset-deleted', $event)"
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

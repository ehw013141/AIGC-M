<script setup lang="ts">
/* ==========================================================================
 * Phase 3B ②：级联删除弹窗（item / scene / set 三型统一）
 *
 * 两阶段语义（锚点 8-10）：
 *   1) 首次删除不带 force → 命中引用抛 409 {code:"ASSET_IN_USE", referenced_by_sets, referenced_by_outfits}
 *      默认套组场景额外带 is_default_set:true；
 *   2) 用户在弹窗内确认「仍要强制删除」→ 带 ?force=true 重发 → 摘要展示
 *      cleaned_sets / cleaned_outfits / removed_thumb_file / switched_default_set_id。
 * set 删除成功且切换默认套组时回传 switched_default_set_id，供上层刷新 manifest。
 * ========================================================================== */
import { computed, ref, watch } from "vue"
import { cascadeApiFromBase, runCascadeDelete, runVaultDelete } from "../utils/cascadeDelete"
import type { AssetInUseDetail } from "../types/packs"

type DeleteAssetType = "item" | "scene" | "set"

const props = withDefaults(
  defineProps<{
    open: boolean
    apiBase: string
    /** vault 模式下仅用于展示，可为空串 */
    packId?: string
    assetType: DeleteAssetType
    assetId: string
    assetLabel: string
    slot?: string
    /** pack = 包内资产（两阶段 409）；vault = 全局仓库（直删，无 409） */
    scope?: "pack" | "vault"
  }>(),
  { packId: "", scope: "pack" }
)

const emit = defineEmits<{
  (e: "close"): void
  (
    e: "deleted",
    payload: {
      assetType: DeleteAssetType
      assetId: string
      slot?: string
      cleanedSets: any[]
      cleanedOutfits: any[]
      removedThumbFile: string | null
      switchedDefaultSetId: string | null
    }
  ): void
}>()

const api = computed(() => cascadeApiFromBase(props.apiBase))
const isVaultScope = computed(() => props.scope === "vault")

const busy = ref(false)
const errorMsg = ref("")
const conflict = ref<AssetInUseDetail | null>(null)
const summary = ref<{
  cleanedSets: any[]
  cleanedOutfits: any[]
  removedThumbFile: string | null
  switchedDefaultSetId: string | null
} | null>(null)

const typeLabel = computed(() => {
  if (props.assetType === "item") return "单品"
  if (props.assetType === "scene") return "场景"
  return "套组"
})

const isDefaultSetConflict = computed(() => conflict.value?.is_default_set === true)

const referenceCount = computed(
  () => (conflict.value?.referenced_by_sets?.length || 0) + (conflict.value?.referenced_by_outfits?.length || 0)
)

const reset = () => {
  busy.value = false
  errorMsg.value = ""
  conflict.value = null
  summary.value = null
}

watch(
  () => [props.open, props.assetId, props.assetType],
  () => {
    if (props.open) reset()
  }
)

const performDelete = async (force: boolean) => {
  busy.value = true
  errorMsg.value = ""
  const target = { assetType: props.assetType, assetId: props.assetId, slot: props.slot }
  // Vault 侧无两阶段：直删并展示 removed_thumb_file
  const outcome = isVaultScope.value
    ? await runVaultDelete(props.apiBase, props.assetType === "set" ? "item" : props.assetType, props.assetId)
    : await runCascadeDelete(props.packId, target, api.value, force)
  busy.value = false

  if (outcome.status === "conflict") {
    conflict.value = outcome.detail
    return
  }
  if (outcome.status === "error") {
    errorMsg.value = outcome.message
    return
  }
  summary.value = outcome.summary
  emit("deleted", {
    assetType: props.assetType,
    assetId: props.assetId,
    slot: props.slot,
    cleanedSets: outcome.summary.cleanedSets,
    cleanedOutfits: outcome.summary.cleanedOutfits,
    removedThumbFile: outcome.summary.removedThumbFile,
    switchedDefaultSetId: outcome.summary.switchedDefaultSetId,
  })
}

const firstDelete = () => performDelete(false)
const forceDelete = () => performDelete(true)

const close = () => emit("close")
</script>

<template>
  <div v-if="open" class="cd-overlay" @click.self="close">
    <div class="cd-dialog">
      <header class="cd-hd">
        <strong>{{ isDefaultSetConflict ? "⚠️ 默认套组删除确认" : "🗑️ 删除确认" }}</strong>
        <button type="button" class="cd-x" @click="close">✕</button>
      </header>

      <div v-if="errorMsg" class="cd-alert err">⚠️ {{ errorMsg }}</div>

      <!-- 阶段 0：初次确认 -->
      <template v-if="!conflict && !summary">
        <p class="cd-text">
          即将删除{{ typeLabel }}「{{ assetLabel }}」
          <span v-if="slot" class="cd-slot">槽位 {{ slot }}</span>。
        </p>
        <p class="cd-hint">若仍被套组或穿搭套组引用，系统会列出引用清单并请求二次确认。</p>
        <footer class="cd-ft">
          <button type="button" class="cd-btn ghost" @click="close">取消</button>
          <button type="button" class="cd-btn danger" :disabled="busy" @click="firstDelete">
            {{ busy ? "检测中…" : "确认删除" }}
          </button>
        </footer>
      </template>

      <!-- 阶段 1：409 引用冲突 -->
      <template v-else-if="conflict && !summary">
        <div class="cd-alert warn">
          {{ conflict.message }}
        </div>

        <template v-if="isDefaultSetConflict">
          <p class="cd-text">
            该套组为当前风格包默认套组。强制删除后将自动把默认套组切换为剩余首个套组（无剩余则置空）。
          </p>
        </template>
        <template v-else>
          <p class="cd-text">
            该{{ typeLabel }}仍被 <strong>{{ referenceCount }}</strong> 处引用，强制删除会同时清理这些引用：
          </p>
          <div v-if="conflict.referenced_by_sets.length" class="cd-ref-group">
            <div class="cd-ref-title">套装 / 套组</div>
            <ul class="cd-ref-list">
              <li v-for="(r, i) in conflict.referenced_by_sets" :key="`s-${i}`">
                {{ r.label || r.id || "未命名" }}
                <span v-if="r.group_id" class="cd-slot">{{ r.group_id }}</span>
              </li>
            </ul>
          </div>
          <div v-if="conflict.referenced_by_outfits.length" class="cd-ref-group">
            <div class="cd-ref-title">穿搭套组</div>
            <ul class="cd-ref-list">
              <li v-for="(r, i) in conflict.referenced_by_outfits" :key="`o-${i}`">
                {{ r.label || r.id || "未命名" }}
              </li>
            </ul>
          </div>
        </template>

        <footer class="cd-ft">
          <button type="button" class="cd-btn ghost" @click="close">取消</button>
          <button type="button" class="cd-btn danger" :disabled="busy" @click="forceDelete">
            {{ busy ? "删除中…" : "确认物理删除（不可恢复）" }}
          </button>
        </footer>
      </template>

      <!-- 阶段 2：删除完成摘要 -->
      <template v-else-if="summary">
        <div class="cd-alert ok">✅ 已删除{{ typeLabel }}「{{ assetLabel }}」</div>
        <ul class="cd-summary">
          <li v-if="summary.cleanedSets.length">清理套装 / 套组引用 {{ summary.cleanedSets.length }} 处</li>
          <li v-if="summary.cleanedOutfits.length">清理穿搭套组引用 {{ summary.cleanedOutfits.length }} 处</li>
          <li v-if="summary.removedThumbFile">缩略图 {{ summary.removedThumbFile }} 已同步清理</li>
          <li v-if="summary.switchedDefaultSetId">默认套组已切换为 {{ summary.switchedDefaultSetId }}</li>
          <li v-if="!summary.cleanedSets.length && !summary.cleanedOutfits.length && !summary.removedThumbFile && !summary.switchedDefaultSetId">
            无额外引用需要清理
          </li>
        </ul>
        <footer class="cd-ft">
          <button type="button" class="cd-btn primary" @click="close">完成</button>
        </footer>
      </template>
    </div>
  </div>
</template>

<style scoped>
.cd-overlay {
  position: fixed;
  inset: 0;
  z-index: 85;
  background: rgba(8, 12, 20, 0.76);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.cd-dialog {
  width: min(520px, 94vw);
  max-height: 88vh;
  overflow-y: auto;
  border-radius: 14px;
  border: 1px solid rgba(244, 63, 94, 0.32);
  background: #1b2434;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cd-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #fff;
  font-size: 0.9rem;
}

.cd-x {
  border: none;
  background: transparent;
  color: var(--text-muted, #94a3b8);
  font-size: 0.9rem;
  cursor: pointer;
}

.cd-alert {
  padding: 8px 11px;
  border-radius: 8px;
  font-size: 0.76rem;
  line-height: 1.5;
}

.cd-alert.err {
  background: rgba(244, 63, 94, 0.16);
  border: 1px solid rgba(244, 63, 94, 0.36);
  color: #fecdd3;
}

.cd-alert.warn {
  background: rgba(245, 158, 11, 0.16);
  border: 1px solid rgba(245, 158, 11, 0.38);
  color: #fde68a;
}

.cd-alert.ok {
  background: rgba(16, 185, 129, 0.16);
  border: 1px solid rgba(16, 185, 129, 0.34);
  color: #d1fae5;
}

.cd-text {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.6;
  color: var(--text-sec, #cbd5e1);
}

.cd-hint {
  margin: 0;
  font-size: 0.71rem;
  color: var(--text-muted, #94a3b8);
}

.cd-slot {
  margin-left: 6px;
  font-size: 0.64rem;
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.6);
  color: #cbd5e1;
}

.cd-ref-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cd-ref-title {
  font-size: 0.7rem;
  font-weight: 700;
  color: #fde68a;
}

.cd-ref-list {
  margin: 0;
  padding-left: 16px;
  font-size: 0.73rem;
  color: var(--text-sec, #cbd5e1);
  max-height: 140px;
  overflow-y: auto;
}

.cd-summary {
  margin: 0;
  padding-left: 16px;
  font-size: 0.74rem;
  line-height: 1.7;
  color: var(--text-sec, #cbd5e1);
}

.cd-ft {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.cd-btn {
  padding: 6px 13px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.76rem;
  font-weight: 700;
  cursor: pointer;
  transition: background 150ms ease-out, border-color 150ms ease-out;
}

.cd-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec, #cbd5e1);
}

.cd-btn.danger {
  background: linear-gradient(135deg, #f43f5e, #e11d48);
  border-color: #e11d48;
  color: #fff;
}

.cd-btn.danger:hover:not(:disabled) {
  background: linear-gradient(135deg, #e11d48, #be123c);
}

.cd-btn.primary {
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  border-color: rgba(129, 140, 248, 0.65);
  color: #fff;
}

.cd-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

@media (prefers-reduced-motion: reduce) {
  .cd-btn {
    transition-duration: 0.01ms;
  }
}
</style>

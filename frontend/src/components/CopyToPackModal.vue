<script setup lang="ts">
/* ==========================================================================
 * Phase 3B ②：Vault → 风格包 复制弹窗
 *
 * 契约：GET /api/packs?include_disabled=false、POST /api/vault/copy-to-pack
 *       请求 {target_pack_id, asset_type, asset_ids, target_category?, target_group_id?}
 *       响应 {status, copied:[{asset_type,source_id,new_id,slot}], skipped:[{id,reason}]}
 * 行为：目标为当前激活包 → emit copied 供工作台热刷新。
 * ========================================================================== */
import { computed, onMounted, ref } from "vue"
import { createPacksApi } from "../api/packsApi"
import { createVaultApi } from "../api/vaultApi"
import type { CopyToPackResult, PackSummary } from "../types/packs"

const props = defineProps<{
  apiBase: string
  activePackId?: string
  itemIds: string[]
  sceneIds: string[]
}>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "copied", payload: { targetPackId: string; result: CopyToPackResult }): void
}>()

const packsApi = createPacksApi(props.apiBase)
const vaultApi = createVaultApi(props.apiBase)

const packs = ref<PackSummary[]>([])
const loadingPacks = ref(true)
const targetPackId = ref(props.activePackId || "")
const targetCategory = ref("")
const targetGroupId = ref("")
const copying = ref(false)
const errorMsg = ref("")
const result = ref<CopyToPackResult | null>(null)

const hasItems = computed(() => props.itemIds.length > 0)
const hasScenes = computed(() => props.sceneIds.length > 0)
const totalCount = computed(() => props.itemIds.length + props.sceneIds.length)

const absUrl = (url: string | null | undefined): string => {
  const raw = String(url || "")
  if (!raw) return ""
  if (/^(https?:|data:|blob:)/i.test(raw)) return raw
  return `${String(props.apiBase || "").replace(/\/+$/, "")}${raw.startsWith("/") ? raw : `/${raw}`}`
}

const loadPacks = async () => {
  loadingPacks.value = true
  try {
    const data = await packsApi.listPacks(false)
    packs.value = data.packs || []
    if (!targetPackId.value && packs.value.length) targetPackId.value = packs.value[0].id
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    loadingPacks.value = false
  }
}

const submit = async () => {
  if (!targetPackId.value) {
    errorMsg.value = "请选择目标风格包"
    return
  }
  copying.value = true
  errorMsg.value = ""
  try {
    const merged: CopyToPackResult = { status: "success", copied: [], skipped: [] }
    if (hasItems.value) {
      const res = await vaultApi.copyToPack({
        target_pack_id: targetPackId.value,
        asset_type: "item",
        asset_ids: props.itemIds,
        target_category: targetCategory.value.trim() || null,
      })
      merged.copied.push(...res.copied)
      merged.skipped.push(...res.skipped)
    }
    if (hasScenes.value) {
      const res = await vaultApi.copyToPack({
        target_pack_id: targetPackId.value,
        asset_type: "scene",
        asset_ids: props.sceneIds,
        target_group_id: targetGroupId.value.trim() || null,
      })
      merged.copied.push(...res.copied)
      merged.skipped.push(...res.skipped)
    }
    result.value = merged
    emit("copied", { targetPackId: targetPackId.value, result: merged })
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    copying.value = false
  }
}

onMounted(loadPacks)
</script>

<template>
  <div class="ctp-overlay" @click.self="emit('close')">
    <div class="ctp-dialog">
      <header class="ctp-hd">
        <strong>📦 复制入包</strong>
        <button type="button" class="ctp-x" @click="emit('close')">✕</button>
      </header>

      <p class="ctp-sub">共 {{ totalCount }} 项资产（单品 {{ itemIds.length }} · 场景 {{ sceneIds.length }}）</p>

      <div v-if="errorMsg" class="ctp-alert err">⚠️ {{ errorMsg }}</div>

      <template v-if="!result">
        <div v-if="loadingPacks" class="ctp-empty">正在加载风格包…</div>
        <div v-else-if="packs.length === 0" class="ctp-empty">没有可用的启用风格包</div>
        <div v-else class="ctp-packs">
          <button v-for="p in packs" :key="p.id" type="button"
            :class="['ctp-pack', { active: targetPackId === p.id }]" @click="targetPackId = p.id">
            <span class="ctp-pack-cover">
              <img v-if="absUrl(p.cover_url)" :src="absUrl(p.cover_url)" :alt="p.manifest.name" />
              <span v-else>🖼️</span>
            </span>
            <span class="ctp-pack-name" :title="p.manifest.name">{{ p.manifest.name }}</span>
            <span v-if="activePackId === p.id" class="ctp-pack-cur">当前包</span>
          </button>
        </div>

        <label v-if="hasItems" class="ctp-field">
          目标分类（可选，留空按原分类）
          <input v-model="targetCategory" type="text" maxlength="24" placeholder="例如：长裙" />
        </label>
        <label v-if="hasScenes" class="ctp-field">
          目标分组 ID（可选，留空新建分组）
          <input v-model="targetGroupId" type="text" maxlength="64" placeholder="例如：scene_group_02" />
        </label>

        <footer class="ctp-ft">
          <button type="button" class="ctp-btn ghost" @click="emit('close')">取消</button>
          <button type="button" class="ctp-btn primary" :disabled="copying || !targetPackId" @click="submit">
            {{ copying ? "复制中…" : "确认复制" }}
          </button>
        </footer>
      </template>

      <template v-else>
        <div class="ctp-result">
          <div class="ctp-result-row ok">✅ 已复制 {{ result.copied.length }} 项</div>
          <ul v-if="result.copied.length" class="ctp-list">
            <li v-for="c in result.copied" :key="`${c.asset_type}-${c.source_id}`">
              {{ c.asset_type === "item" ? "单品" : "场景" }} → {{ c.new_id }}
              <span v-if="c.slot" class="ctp-slot">{{ c.slot }}</span>
            </li>
          </ul>
          <div v-if="result.skipped.length" class="ctp-result-row warn">
            ⚠️ 已跳过 {{ result.skipped.length }} 项
          </div>
          <ul v-if="result.skipped.length" class="ctp-list">
            <li v-for="s in result.skipped" :key="s.id">{{ s.id }}：{{ s.reason }}</li>
          </ul>
        </div>
        <footer class="ctp-ft">
          <button type="button" class="ctp-btn primary" @click="emit('close')">完成</button>
        </footer>
      </template>
    </div>
  </div>
</template>

<style scoped>
.ctp-overlay {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(8, 12, 20, 0.74);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.ctp-dialog {
  width: min(560px, 94vw);
  max-height: 88vh;
  overflow-y: auto;
  border-radius: 14px;
  border: 1px solid rgba(129, 140, 248, 0.32);
  background: #1b2434;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ctp-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #fff;
  font-size: 0.9rem;
}

.ctp-x {
  border: none;
  background: transparent;
  color: var(--text-muted, #94a3b8);
  font-size: 0.9rem;
  cursor: pointer;
}

.ctp-sub {
  margin: 0;
  font-size: 0.74rem;
  color: var(--text-muted, #94a3b8);
}

.ctp-alert.err {
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 0.75rem;
  background: rgba(244, 63, 94, 0.16);
  border: 1px solid rgba(244, 63, 94, 0.36);
  color: #fecdd3;
}

.ctp-empty {
  padding: 26px 10px;
  text-align: center;
  font-size: 0.78rem;
  color: var(--text-muted, #94a3b8);
}

.ctp-packs {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 8px;
  max-height: 240px;
  overflow-y: auto;
}

.ctp-pack {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px;
  border-radius: 10px;
  border: 1px solid rgba(226, 232, 240, 0.16);
  background: rgba(44, 55, 79, 0.8);
  cursor: pointer;
  text-align: left;
  transition: border-color 150ms ease-out, background 150ms ease-out;
}

.ctp-pack:hover {
  border-color: rgba(129, 140, 248, 0.5);
}

.ctp-pack.active {
  border-color: #34d399;
  background: rgba(16, 185, 129, 0.14);
}

.ctp-pack-cover {
  aspect-ratio: 16 / 9;
  border-radius: 7px;
  overflow: hidden;
  background: rgba(15, 23, 42, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.1rem;
  color: var(--text-muted, #94a3b8);
}

.ctp-pack-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ctp-pack-name {
  font-size: 0.74rem;
  font-weight: 700;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ctp-pack-cur {
  align-self: flex-start;
  font-size: 0.62rem;
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(16, 185, 129, 0.2);
  color: #6ee7b7;
}

.ctp-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.7rem;
  color: var(--text-sec, #cbd5e1);
}

.ctp-field input {
  padding: 6px 9px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input, #1a2232);
  color: #fff;
  font-family: inherit;
  font-size: 0.75rem;
  outline: none;
}

.ctp-field input:focus-visible {
  border-color: rgba(129, 140, 248, 0.9);
}

.ctp-ft {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.ctp-btn {
  padding: 6px 13px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.76rem;
  font-weight: 700;
  cursor: pointer;
  transition: background 150ms ease-out, border-color 150ms ease-out;
}

.ctp-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec, #cbd5e1);
}

.ctp-btn.primary {
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  border-color: rgba(129, 140, 248, 0.65);
  color: #fff;
}

.ctp-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ctp-result {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ctp-result-row {
  font-size: 0.78rem;
  font-weight: 700;
}

.ctp-result-row.ok {
  color: #6ee7b7;
}

.ctp-result-row.warn {
  color: #fde68a;
}

.ctp-list {
  margin: 0;
  padding-left: 16px;
  font-size: 0.72rem;
  color: var(--text-sec, #cbd5e1);
  max-height: 180px;
  overflow-y: auto;
}

.ctp-slot {
  margin-left: 6px;
  font-size: 0.62rem;
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.6);
}

@media (prefers-reduced-motion: reduce) {
  .ctp-pack,
  .ctp-btn {
    transition-duration: 0.01ms;
  }
}
</style>

<script setup lang="ts">
/* ==========================================================================
 * Phase 3B ①：DLC 管理（风格包启用 / 元信息 / 封面双通道 / 停用当前包安全退回）
 *
 * 契约：GET /api/packs?include_disabled=true、PATCH manifest、PUT/DELETE/from-gallery cover
 * 视觉锚点 3-5：网格 minmax(300px,1fr)/gap12、卡 padding12/radius12、封面 16:9 hover 浮层、
 *              开关 34×18、stats chip 0.63rem/radius5。
 * ========================================================================== */
import { computed, onMounted, ref } from "vue"
import { createPacksApi } from "../api/packsApi"
import { ApiError } from "../api/http"
import type { PackManifest, PackScene, PackSet, PackSummary } from "../types/packs"
import { validateCoverFile } from "../utils/coverValidation"
import CascadeDeleteModal from "./CascadeDeleteModal.vue"

const props = defineProps<{
  apiBase: string
  /** 当前激活包：停用即触发安全退回大厅 */
  activePackId?: string
}>()

const emit = defineEmits<{
  (e: "request-return-lobby", packId: string): void
  (e: "packs-changed"): void
}>()

const api = createPacksApi(props.apiBase)

const packs = ref<PackSummary[]>([])
const loading = ref(false)
const errorMsg = ref("")
const toast = ref("")
const busyId = ref("")

const editingId = ref("")
const draft = ref({ name: "", subtitle: "", description: "", order: 0 })
const savingMeta = ref(false)



const absUrl = (url: string | null | undefined): string => {
  const raw = String(url || "")
  if (!raw) return ""
  if (/^(https?:|data:|blob:)/i.test(raw)) return raw
  return `${String(props.apiBase || "").replace(/\/+$/, "")}${raw.startsWith("/") ? raw : `/${raw}`}`
}

const withCacheBust = (url: string | null | undefined): string => {
  const base = absUrl(url)
  if (!base) return ""
  return `${base}${base.includes("?") ? "&" : "?"}v=${Date.now()}`
}

const enabledCount = computed(() => packs.value.filter(p => p.manifest.enabled).length)

const flash = (msg: string) => {
  toast.value = msg
  window.setTimeout(() => {
    if (toast.value === msg) toast.value = ""
  }, 2600)
}

const load = async () => {
  loading.value = true
  errorMsg.value = ""
  try {
    const data = await api.listPacks(true)
    packs.value = data.packs || []
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    loading.value = false
  }
}

const mergeManifest = (packId: string, manifest: PackManifest) => {
  const target = packs.value.find(p => p.id === packId)
  if (target) target.manifest = { ...target.manifest, ...manifest }
}

const toggleEnabled = async (pack: PackSummary) => {
  const next = !pack.manifest.enabled
  busyId.value = pack.id
  try {
    const res = await api.patchManifest(pack.id, { enabled: next })
    mergeManifest(pack.id, res.manifest)
    emit("packs-changed")
    if (!next && props.activePackId === pack.id) {
      flash("当前风格包已停用，正在安全退回大厅…")
      emit("request-return-lobby", pack.id)
    } else {
      flash(next ? "已启用该风格包" : "已停用该风格包")
    }
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    busyId.value = ""
  }
}

const startEdit = (pack: PackSummary) => {
  editingId.value = pack.id
  draft.value = {
    name: String(pack.manifest.name || ""),
    subtitle: String(pack.manifest.subtitle || ""),
    description: String(pack.manifest.description || ""),
    order: Number(pack.manifest.order || 0),
  }
}

const saveMeta = async (pack: PackSummary) => {
  if (!draft.value.name.trim()) {
    errorMsg.value = "包名称不能为空"
    return
  }
  savingMeta.value = true
  try {
    const res = await api.patchManifest(pack.id, {
      name: draft.value.name.trim(),
      subtitle: draft.value.subtitle.trim(),
      description: draft.value.description.trim(),
      order: Number(draft.value.order) || 0,
    })
    mergeManifest(pack.id, res.manifest)
    editingId.value = ""
    flash("元信息已更新")
    emit("packs-changed")
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    savingMeta.value = false
  }
}

/* --------------------- Phase 3B 返工 P1-1：套组 / 场景删除 --------------------- */

const assetPanelId = ref("")
const assetPanelLoading = ref("")
const packAssets = ref<Record<string, { sets: PackSet[]; scenes: PackScene[] }>>({})
const deleteTarget = ref<{
  packId: string
  assetType: "set" | "scene"
  assetId: string
  label: string
} | null>(null)

const loadPackAssets = async (packId: string) => {
  assetPanelLoading.value = packId
  try {
    const detail = await api.getPack(packId)
    packAssets.value[packId] = {
      sets: detail?.sets?.sets || [],
      scenes: detail?.scenes?.scenes || [],
    }
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    assetPanelLoading.value = ""
  }
}

const toggleAssetPanel = async (pack: PackSummary) => {
  if (assetPanelId.value === pack.id) {
    assetPanelId.value = ""
    return
  }
  assetPanelId.value = pack.id
  if (!packAssets.value[pack.id]) await loadPackAssets(pack.id)
}

const askDeleteSet = (pack: PackSummary, set: PackSet) => {
  deleteTarget.value = { packId: pack.id, assetType: "set", assetId: set.id, label: set.label }
}

const askDeleteScene = (pack: PackSummary, scene: PackScene) => {
  deleteTarget.value = { packId: pack.id, assetType: "scene", assetId: scene.id, label: scene.label }
}

const targetPack = computed(() => packs.value.find(p => p.id === deleteTarget.value?.packId) || null)

const onCascadeDeleted = async (payload: {
  assetType: "item" | "scene" | "set"
  assetId: string
  switchedDefaultSetId: string | null
}) => {
  const packId = deleteTarget.value?.packId || ""
  deleteTarget.value = null
  // 删除套组后重取包详情：sets 列表 + manifest.default_set_id 都需要回填真值
  if (packId) {
    await loadPackAssets(packId)
    try {
      const detail = await api.getPack(packId)
      if (detail?.manifest) mergeManifest(packId, detail.manifest)
    } catch {
      // manifest 刷新失败不阻断；列表已由 packs-changed 兜底
    }
  }
  const suffix = payload.switchedDefaultSetId ? `，默认套组已切换为 ${payload.switchedDefaultSetId}` : ""
  flash(`🗑️ 已删除${payload.assetType === "set" ? "套组" : "场景"}${suffix}`)
  emit("packs-changed")
}

/* ------------------------------ 封面双通道 ------------------------------ */

const fileInputs = new Map<string, HTMLInputElement>()

const bindFileInput = (packId: string, el: any) => {
  if (el) fileInputs.set(packId, el as HTMLInputElement)
}

const pickCover = (pack: PackSummary) => {
  fileInputs.get(pack.id)?.click()
}

const onCoverFile = async (pack: PackSummary, event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file) return
  const check = validateCoverFile(file)
  if (!check.ok) {
    errorMsg.value = check.message
    return
  }
  busyId.value = pack.id
  try {
    const res = await api.uploadCover(pack.id, file)
    pack.cover_url = withCacheBust(res.cover_url)
    flash("封面已更新")
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    busyId.value = ""
  }
}

const clearCover = async (pack: PackSummary) => {
  busyId.value = pack.id
  try {
    await api.deleteCover(pack.id)
    pack.cover_url = null
    flash("封面已清除")
  } catch (e: any) {
    if (e instanceof ApiError && e.isRetryableConflict) {
      errorMsg.value = "封面文件正被占用，稍后重试"
    } else {
      errorMsg.value = e?.message || String(e)
    }
  } finally {
    busyId.value = ""
  }
}

onMounted(load)
</script>

<template>
  <section class="dlc-view">
    <div class="dlc-topbar">
      <div class="dlc-title">
        <strong>🧩 DLC 风格包管理</strong>
        <span class="dlc-sub">共 {{ packs.length }} 包 · 启用 {{ enabledCount }} · 停用 {{ packs.length - enabledCount }}</span>
      </div>
      <button type="button" class="dlc-btn ghost" :disabled="loading" @click="load">🔄 刷新</button>
    </div>

    <div v-if="toast" class="dlc-toast ok">{{ toast }}</div>
    <div v-if="errorMsg" class="dlc-toast err">⚠️ {{ errorMsg }}</div>

    <div v-if="loading && packs.length === 0" class="dlc-empty">正在加载风格包…</div>
    <div v-else-if="packs.length === 0" class="dlc-empty">暂无风格包</div>

    <div v-else class="dlc-grid">
      <article v-for="pack in packs" :key="pack.id" class="dlc-card" :class="{ disabled: !pack.manifest.enabled }">
        <div class="dlc-cover">
          <img v-if="absUrl(pack.cover_url)" :src="absUrl(pack.cover_url)" :alt="pack.manifest.name" loading="lazy" />
          <div v-else class="dlc-cover-ph">🖼️ 暂无封面</div>

          <div class="dlc-cover-ops">
            <button type="button" class="dlc-cover-btn" :disabled="busyId === pack.id" @click="pickCover(pack)">
              ⬆️ 上传
            </button>
            <button v-if="absUrl(pack.cover_url)" type="button" class="dlc-cover-btn danger"
              :disabled="busyId === pack.id" @click="clearCover(pack)">
              🗑️ 清除
            </button>
            <input :ref="el => bindFileInput(pack.id, el)" type="file" accept="image/jpeg,image/png,image/webp"
              class="dlc-file" @change="onCoverFile(pack, $event)" />
          </div>
        </div>

        <div class="dlc-card-hd">
          <span class="dlc-name" :title="pack.manifest.name">{{ pack.manifest.name }}</span>
          <span class="dlc-id">{{ pack.id }}</span>
        </div>
        <p v-if="pack.manifest.subtitle" class="dlc-subtitle">{{ pack.manifest.subtitle }}</p>

        <div class="dlc-stats">
          <span class="dlc-chip">🎭 套组 {{ pack.stats?.sets ?? 0 }}</span>
          <span class="dlc-chip">👗 单品 {{ pack.stats?.items ?? 0 }}</span>
          <span class="dlc-chip">🏞️ 场景 {{ pack.stats?.scenes ?? 0 }}</span>
          <span v-if="activePackId === pack.id" class="dlc-chip current">▶ 当前</span>
        </div>

        <!-- 元信息编辑 -->
        <div v-if="editingId === pack.id" class="dlc-edit">
          <label>名称<input v-model="draft.name" type="text" maxlength="60" /></label>
          <label>副标题<input v-model="draft.subtitle" type="text" maxlength="80" /></label>
          <label>描述<textarea v-model="draft.description" rows="2" maxlength="400"></textarea></label>
          <label>排序<input v-model.number="draft.order" type="number" min="0" max="999" /></label>
          <div class="dlc-edit-ops">
            <button type="button" class="dlc-btn primary" :disabled="savingMeta" @click="saveMeta(pack)">
              {{ savingMeta ? "保存中…" : "保存" }}
            </button>
            <button type="button" class="dlc-btn ghost" @click="editingId = ''">取消</button>
          </div>
        </div>

        <div v-else class="dlc-card-ft">
          <button type="button" class="dlc-toggle" :class="{ on: pack.manifest.enabled }"
            :disabled="busyId === pack.id" :title="pack.manifest.enabled ? '点击停用' : '点击启用'"
            @click="toggleEnabled(pack)">
            <span class="dlc-toggle-knob"></span>
          </button>
          <span class="dlc-toggle-label">{{ pack.manifest.enabled ? "已启用" : "已停用" }}</span>
          <button type="button" class="dlc-btn ghost small" @click="startEdit(pack)">✏️ 编辑</button>
          <button type="button" class="dlc-btn ghost small" @click="toggleAssetPanel(pack)">
            🗂 套组/场景
          </button>
        </div>

        <!-- Phase 3B 返工 P1-1：套组 / 场景清单 + 级联删除入口 -->
        <div v-if="assetPanelId === pack.id" class="dlc-assets">
          <div v-if="assetPanelLoading === pack.id" class="dlc-assets-empty">正在加载包内资产…</div>
          <template v-else>
            <div class="dlc-assets-group">
              <div class="dlc-assets-title">
                🎭 套组 <span class="dlc-assets-cnt">{{ (packAssets[pack.id]?.sets || []).length }}</span>
              </div>
              <div v-if="!(packAssets[pack.id]?.sets || []).length" class="dlc-assets-empty">本包暂无套组</div>
              <div v-for="s in packAssets[pack.id]?.sets || []" :key="s.id" class="dlc-assets-row">
                <span class="dlc-assets-name" :title="s.label">{{ s.label }}</span>
                <span v-if="pack.manifest.default_set_id === s.id" class="dlc-assets-def">默认</span>
                <button type="button" class="dlc-assets-del" title="删除套组（含 409 二次确认）"
                  @click="askDeleteSet(pack, s)">🗑</button>
              </div>
            </div>

            <div class="dlc-assets-group">
              <div class="dlc-assets-title">
                🏞️ 场景 <span class="dlc-assets-cnt">{{ (packAssets[pack.id]?.scenes || []).length }}</span>
              </div>
              <div v-if="!(packAssets[pack.id]?.scenes || []).length" class="dlc-assets-empty">本包暂无场景</div>
              <div v-for="sc in packAssets[pack.id]?.scenes || []" :key="sc.id" class="dlc-assets-row">
                <span class="dlc-assets-name" :title="sc.label">{{ sc.label }}</span>
                <button type="button" class="dlc-assets-del" title="删除场景（含 409 二次确认）"
                  @click="askDeleteScene(pack, sc)">🗑</button>
              </div>
            </div>
          </template>
        </div>
      </article>
    </div>
    <!-- Phase 3B 返工 P1-1：套组 / 场景级联删除（409 → force → switched_default_set_id 刷新） -->
    <CascadeDeleteModal v-if="deleteTarget" :open="true" :api-base="apiBase" :pack-id="deleteTarget.packId"
      :asset-type="deleteTarget.assetType" :asset-id="deleteTarget.assetId" :asset-label="deleteTarget.label"
      scope="pack" @deleted="onCascadeDeleted" @close="deleteTarget = null" />
  </section>
</template>

<style scoped>
.dlc-view {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dlc-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.dlc-title {
  display: flex;
  align-items: baseline;
  gap: 10px;
  color: #fff;
  font-size: 0.92rem;
}

.dlc-sub {
  font-size: 0.72rem;
  color: var(--text-muted, #94a3b8);
}

.dlc-toast {
  padding: 7px 12px;
  border-radius: 8px;
  font-size: 0.76rem;
}

.dlc-toast.ok {
  background: rgba(16, 185, 129, 0.16);
  border: 1px solid rgba(16, 185, 129, 0.34);
  color: #d1fae5;
}

.dlc-toast.err {
  background: rgba(244, 63, 94, 0.16);
  border: 1px solid rgba(244, 63, 94, 0.36);
  color: #fecdd3;
}

.dlc-empty {
  padding: 46px 12px;
  text-align: center;
  color: var(--text-muted, #94a3b8);
  font-size: 0.8rem;
}

.dlc-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 12px;
}

.dlc-card {
  padding: 12px;
  border-radius: 12px;
  border: 1px solid rgba(226, 232, 240, 0.15);
  background: rgba(44, 55, 79, 0.8);
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: border-color 150ms ease-out, opacity 150ms ease-out;
}

.dlc-card:hover,
.dlc-card:focus-within {
  border-color: rgba(129, 140, 248, 0.55);
}

.dlc-card.disabled {
  opacity: 0.82;
}

.dlc-cover {
  position: relative;
  aspect-ratio: 16 / 9;
  border-radius: 9px;
  overflow: hidden;
  background: rgba(15, 23, 42, 0.6);
}

.dlc-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.dlc-cover-ph {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted, #94a3b8);
  font-size: 0.76rem;
}

.dlc-cover-ops {
  position: absolute;
  inset: auto 0 0 0;
  padding: 7px 8px;
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  background: rgba(15, 23, 42, 0.62);
  opacity: 0;
  transition: opacity 150ms ease-out;
}

.dlc-cover:hover .dlc-cover-ops,
.dlc-cover:focus-within .dlc-cover-ops {
  opacity: 1;
}

.dlc-cover-btn {
  padding: 4px 9px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.22);
  background: rgba(30, 41, 59, 0.9);
  color: #e2e8f0;
  font-size: 0.71rem;
  font-weight: 600;
  cursor: pointer;
}

.dlc-cover-btn.danger {
  border-color: rgba(244, 63, 94, 0.45);
  color: #fecdd3;
}

.dlc-cover-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dlc-file {
  display: none;
}

.dlc-card-hd {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.dlc-name {
  font-size: 0.86rem;
  font-weight: 800;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dlc-id {
  font-size: 0.64rem;
  color: var(--text-muted, #94a3b8);
  font-family: ui-monospace, SFMono-Regular, monospace;
}

.dlc-subtitle {
  margin: 0;
  font-size: 0.7rem;
  color: var(--text-sec, #cbd5e1);
  line-height: 1.4;
}

.dlc-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.dlc-chip {
  font-size: 0.63rem;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.45);
  color: #cbd5e1;
}

.dlc-chip.current {
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
}

.dlc-card-ft {
  margin-top: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

.dlc-toggle {
  width: 34px;
  height: 18px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(148, 163, 184, 0.2);
  padding: 1px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  transition: background 150ms ease-out, border-color 150ms ease-out;
}

.dlc-toggle.on {
  background: rgba(16, 185, 129, 0.5);
  border-color: #34d399;
}

.dlc-toggle-knob {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #e2e8f0;
  transform: translateX(0);
  transition: transform 150ms ease-out;
}

.dlc-toggle.on .dlc-toggle-knob {
  transform: translateX(16px);
  background: #fff;
}

.dlc-toggle:focus-visible {
  outline: 2px solid rgba(129, 140, 248, 0.9);
  outline-offset: 2px;
}

.dlc-toggle-label {
  font-size: 0.7rem;
  color: var(--text-sec, #cbd5e1);
}

.dlc-btn {
  padding: 5px 11px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.74rem;
  font-weight: 700;
  cursor: pointer;
  transition: background 150ms ease-out, border-color 150ms ease-out;
}

.dlc-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec, #cbd5e1);
}

.dlc-btn.ghost:hover {
  background: rgba(99, 102, 241, 0.22);
  border-color: rgba(129, 140, 248, 0.5);
  color: #fff;
}

.dlc-btn.primary {
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  border-color: rgba(129, 140, 248, 0.65);
  color: #fff;
}

.dlc-btn.small {
  padding: 3px 9px;
  font-size: 0.71rem;
}

.dlc-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.dlc-btn:focus-visible {
  outline: 2px solid rgba(129, 140, 248, 0.9);
  outline-offset: 2px;
}

.dlc-edit {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px dashed rgba(255, 255, 255, 0.1);
}

.dlc-edit label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.69rem;
  color: var(--text-sec, #cbd5e1);
}

.dlc-edit input,
.dlc-edit textarea {
  width: 100%;
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input, #1a2232);
  color: #fff;
  font-family: inherit;
  font-size: 0.74rem;
  outline: none;
  resize: vertical;
}

.dlc-edit input:focus-visible,
.dlc-edit textarea:focus-visible {
  border-color: rgba(129, 140, 248, 0.9);
}

.dlc-edit-ops {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}

@media (prefers-reduced-motion: reduce) {
  .dlc-card,
  .dlc-cover-ops,
  .dlc-toggle,
  .dlc-toggle-knob,
  .dlc-btn {
    transition-duration: 0.01ms;
  }
}

/* Phase 3B 返工 P1-1：包内套组 / 场景清单 */
.dlc-assets {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.55);
  border: 1px solid rgba(99, 102, 241, 0.18);
}

.dlc-assets-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dlc-assets-title {
  font-size: 0.68rem;
  font-weight: 700;
  color: #c7d2fe;
}

.dlc-assets-cnt {
  font-size: 0.62rem;
  color: var(--text-muted, #94a3b8);
}

.dlc-assets-empty {
  font-size: 0.66rem;
  color: var(--text-muted, #94a3b8);
  padding: 2px 0;
}

.dlc-assets-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px;
  border-radius: 7px;
  background: rgba(30, 41, 59, 0.6);
}

.dlc-assets-name {
  flex: 1;
  min-width: 0;
  font-size: 0.68rem;
  color: var(--text-sec, #cbd5e1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dlc-assets-def {
  flex-shrink: 0;
  height: 16px;
  padding: 0 4px;
  border-radius: 5px;
  font-size: 0.58rem;
  font-weight: 700;
  line-height: 16px;
  color: #d1fae5;
  background: rgba(16, 185, 129, 0.18);
  border: 1px solid rgba(16, 185, 129, 0.4);
}

.dlc-assets-del {
  flex-shrink: 0;
  border: none;
  background: transparent;
  color: #fda4af;
  font-size: 0.72rem;
  cursor: pointer;
  padding: 0 2px;
  border-radius: 5px;
}

.dlc-assets-del:hover {
  background: rgba(244, 63, 94, 0.18);
}

@media (prefers-reduced-motion: reduce) {
  .dlc-assets-del {
    transition: none;
  }
}
</style>

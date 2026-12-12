<script setup lang="ts">
/* ==========================================================================
 * Phase 3B ②：全局 Vault 仓库（列表 / 筛选 / 搜索 / 在线编辑 / 缩略图 / 复制入包）
 *
 * 契约：GET /api/vault、PUT /api/vault/items|scenes、POST /api/vault/thumbs、
 *       DELETE /api/vault/items|scenes（物理删除，无 409）、POST /api/vault/copy-to-pack
 * 硬约束：atomic_set / replaces_slots / meta 全字段透传，只读徽标呈现，绝不降级。
 * 视觉锚点：卡片 grid minmax(260px,1fr)、缩略图 4:3、chip 0.63rem/radius5、过渡 150ms。
 * ========================================================================== */
import { computed, onMounted, ref } from "vue"
import { createVaultApi } from "../api/vaultApi"
import { compressImageFileToJpeg } from "../utils/imageUtils"
import type { VaultItem, VaultPayload, VaultScene } from "../types/packs"
import CopyToPackModal from "./CopyToPackModal.vue"
import CascadeDeleteModal from "./CascadeDeleteModal.vue"

const props = defineProps<{
  apiBase: string
  /** 当前工作台激活包（复制目标高亮 + 热刷新判断） */
  activePackId?: string
}>()

const emit = defineEmits<{
  (e: "packs-changed"): void
  (e: "open-copy-to-pack"): void
  (e: "open-deconstruct"): void
}>()

const api = createVaultApi(props.apiBase)

const SLOT_OPTIONS = [
  { key: "inner_top", label: "内搭" },
  { key: "outerwear", label: "外套" },
  { key: "bottom", label: "下装" },
  { key: "hosiery", label: "袜装" },
  { key: "footwear", label: "鞋履" },
  { key: "accessories", label: "配饰" },
]

type AssetType = "all" | "item" | "scene"

const vault = ref<VaultPayload>({ items: [], scenes: [], thumbs: [], stats: { items: 0, scenes: 0 } })
const loading = ref(false)
const errorMsg = ref("")
const toast = ref("")

const assetType = ref<AssetType>("all")
const slotFilter = ref<string>("")
const keyword = ref("")

const selectedItemIds = ref<string[]>([])
const selectedSceneIds = ref<string[]>([])
const copyOpen = ref(false)

const editing = ref<{ type: "item" | "scene"; id: string } | null>(null)
const draft = ref<Record<string, any>>({})
const saving = ref(false)

const previewSrc = ref("")
const deleteConfirm = ref<{ type: "item" | "scene"; id: string; label: string } | null>(null)

const absUrl = (url: string | null | undefined): string => {
  const raw = String(url || "")
  if (!raw) return ""
  if (/^(https?:|data:|blob:)/i.test(raw)) return raw
  return `${String(props.apiBase || "").replace(/\/+$/, "")}${raw.startsWith("/") ? raw : `/${raw}`}`
}

const thumbSrc = (thumb: string | null | undefined): string => {
  const name = String(thumb || "")
  if (!name) return ""
  return api.thumbUrl(name)
}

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
    vault.value = await api.getVault()
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    loading.value = false
  }
}

const matches = (label: string, value: string, category?: string) => {
  const kw = keyword.value.trim().toLowerCase()
  if (!kw) return true
  return [label, value, category || ""].some(t => String(t || "").toLowerCase().includes(kw))
}

const visibleItems = computed<VaultItem[]>(() => {
  if (assetType.value === "scene") return []
  return vault.value.items.filter(it => {
    if (slotFilter.value && it.slot !== slotFilter.value) return false
    return matches(it.label, it.value, it.category)
  })
})

const visibleScenes = computed<VaultScene[]>(() => {
  if (assetType.value === "item") return []
  return vault.value.scenes.filter(sc => matches(sc.label, sc.value, sc.group_id))
})

const selectedCount = computed(() => selectedItemIds.value.length + selectedSceneIds.value.length)

const toggleItem = (id: string) => {
  const i = selectedItemIds.value.indexOf(id)
  if (i >= 0) selectedItemIds.value.splice(i, 1)
  else selectedItemIds.value.push(id)
}

const toggleScene = (id: string) => {
  const i = selectedSceneIds.value.indexOf(id)
  if (i >= 0) selectedSceneIds.value.splice(i, 1)
  else selectedSceneIds.value.push(id)
}

const clearSelection = () => {
  selectedItemIds.value = []
  selectedSceneIds.value = []
}

const startEdit = (type: "item" | "scene", entry: VaultItem | VaultScene) => {
  editing.value = { type, id: entry.id }
  draft.value = {
    label: entry.label || "",
    value: entry.value || "",
    slot: (entry as VaultItem).slot || "",
    category: (entry as VaultItem).category || "",
    group_id: (entry as VaultScene).group_id || "",
    metaText: JSON.stringify(entry.meta || {}, null, 2),
    // 一体件字段只读展示，保存时原样回传（不降级）
    atomic_set: !!(entry as VaultItem).atomic_set,
    replaces_slots: Array.isArray((entry as VaultItem).replaces_slots)
      ? [...((entry as VaultItem).replaces_slots as string[])]
      : [],
  }
}

const parseMeta = (): Record<string, any> | null => {
  const text = String(draft.value.metaText || "").trim()
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      errorMsg.value = "meta 必须是 JSON 对象"
      return null
    }
    return parsed
  } catch {
    errorMsg.value = "meta 不是合法 JSON"
    return null
  }
}

const saveEdit = async () => {
  const target = editing.value
  if (!target) return
  const meta = parseMeta()
  if (meta === null) return
  saving.value = true
  errorMsg.value = ""
  try {
    if (target.type === "item") {
      const res = await api.updateItem(target.id, {
        label: String(draft.value.label || "").trim(),
        value: String(draft.value.value || "").trim(),
        slot: draft.value.slot || null,
        category: String(draft.value.category || "").trim(),
        meta,
        atomic_set: !!draft.value.atomic_set,
        replaces_slots: Array.isArray(draft.value.replaces_slots) ? draft.value.replaces_slots : [],
      })
      const idx = vault.value.items.findIndex(i => i.id === res.item.id)
      if (idx >= 0) vault.value.items[idx] = { ...vault.value.items[idx], ...res.item }
    } else {
      const res = await api.updateScene(target.id, {
        label: String(draft.value.label || "").trim(),
        value: String(draft.value.value || "").trim(),
        group_id: String(draft.value.group_id || "").trim(),
        meta,
      })
      const idx = vault.value.scenes.findIndex(s => s.id === res.scene.id)
      if (idx >= 0) vault.value.scenes[idx] = { ...vault.value.scenes[idx], ...res.scene }
    }
    editing.value = null
    flash("已保存")
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    saving.value = false
  }
}

/* ------------------------------ 缩略图上传 ------------------------------ */

const thumbInputs = new Map<string, HTMLInputElement>()
const bindThumbInput = (id: string, el: any) => {
  if (el) thumbInputs.set(id, el as HTMLInputElement)
}

const pickThumb = (item: VaultItem) => thumbInputs.get(item.id)?.click()

const onThumbFile = async (item: VaultItem, event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file) return
  if (!file.type.startsWith("image/")) {
    errorMsg.value = "请选择图片文件"
    return
  }
  try {
    const dataUrl = await compressImageFileToJpeg(file, 1024)
    const res = await api.uploadThumb(dataUrl)
    const updated = await api.updateItem(item.id, {
      label: item.label,
      value: item.value,
      slot: item.slot || null,
      category: item.category || "",
      meta: item.meta || {},
      thumb: res.thumb,
      atomic_set: !!item.atomic_set,
      replaces_slots: item.replaces_slots || [],
    })
    const idx = vault.value.items.findIndex(i => i.id === item.id)
    if (idx >= 0) vault.value.items[idx] = { ...vault.value.items[idx], ...updated.item }
    flash("缩略图已更新")
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  }
}

/* ------------------------------- 删除 ------------------------------- */

const askDelete = (type: "item" | "scene", entry: VaultItem | VaultScene) => {
  deleteConfirm.value = { type, id: entry.id, label: entry.label }
}

/** Phase 3B 返工 P1-1：统一走 CascadeDeleteModal（scope=vault，无 409），此处只做本地状态收敛 */
const onVaultDeleted = (payload: {
  assetType: "item" | "scene" | "set"
  assetId: string
  removedThumbFile: string | null
}) => {
  const target = deleteConfirm.value
  deleteConfirm.value = null
  if (target?.type === "item") {
    vault.value.items = vault.value.items.filter(i => i.id !== target.id)
    selectedItemIds.value = selectedItemIds.value.filter(id => id !== target.id)
  } else if (target?.type === "scene") {
    vault.value.scenes = vault.value.scenes.filter(s => s.id !== target.id)
    selectedSceneIds.value = selectedSceneIds.value.filter(id => id !== target.id)
  }
  vault.value.stats = {
    items: vault.value.items.length,
    scenes: vault.value.scenes.length,
  }
  flash(payload.removedThumbFile ? `✅ 已删除，缩略图 ${payload.removedThumbFile} 同步清理` : "✅ 已删除")
}

/* ---------------------------- 复制入包 ---------------------------- */

const openCopy = () => {
  if (selectedCount.value === 0) {
    errorMsg.value = "请先勾选要复制入包的资产"
    return
  }
  copyOpen.value = true
  emit("open-copy-to-pack")
}

const onCopied = (payload: { targetPackId: string }) => {
  copyOpen.value = false
  clearSelection()
  flash("已复制入包")
  if (props.activePackId && payload.targetPackId === props.activePackId) emit("packs-changed")
}

onMounted(load)
</script>

<template>
  <section class="vault-view">
    <div class="vault-topbar">
      <div class="vault-title">
        <strong>🗄️ 全局 Vault 仓库</strong>
        <span class="vault-sub">单品 {{ vault.stats.items }} · 场景 {{ vault.stats.scenes }}</span>
      </div>
      <div class="vault-actions">
        <button type="button" class="vault-btn ghost" :disabled="loading" @click="load">🔄 刷新</button>
        <button type="button" class="vault-btn primary" :disabled="selectedCount === 0" @click="openCopy">
          📦 复制入包（{{ selectedCount }}）
        </button>
      </div>
    </div>

    <div class="vault-filters">
      <div class="vault-pills">
        <button v-for="t in [{ k: 'all', l: '全部' }, { k: 'item', l: '单品' }, { k: 'scene', l: '场景' }]" :key="t.k"
          type="button" :class="['vault-pill', { active: assetType === t.k }]" @click="assetType = t.k as AssetType">
          {{ t.l }}
        </button>
      </div>
      <select v-model="slotFilter" class="vault-select" :disabled="assetType === 'scene'">
        <option value="">全部槽位</option>
        <option v-for="s in SLOT_OPTIONS" :key="s.key" :value="s.key">{{ s.label }}</option>
      </select>
      <input v-model="keyword" type="search" class="vault-search" placeholder="搜索名称 / 描述 / 分类" />
      <button v-if="selectedCount" type="button" class="vault-btn ghost small" @click="clearSelection">清空选择</button>
    </div>

    <div v-if="toast" class="vault-toast ok">{{ toast }}</div>
    <div v-if="errorMsg" class="vault-toast err">⚠️ {{ errorMsg }}</div>

    <div v-if="loading && vault.stats.items + vault.stats.scenes === 0" class="vault-empty">正在加载 Vault…</div>
    <div v-else-if="vault.stats.items + vault.stats.scenes === 0" class="vault-empty vault-empty--guide">
      <div class="vault-empty-mark" aria-hidden="true">🗄️</div>
      <p class="vault-empty-title">全局 Vault 是空的</p>
      <p class="vault-empty-desc">Vault 是全流程复用的公共资产仓库。用「AI 解构」从图片 / 文本 / 场景中抽取单品，即可沉淀到这里跨包复用。</p>
      <button type="button" class="vault-empty-cta" @click="emit('open-deconstruct')">✨ 打开 AI 解构</button>
    </div>
    <div v-else-if="visibleItems.length === 0 && visibleScenes.length === 0" class="vault-empty">
      暂无匹配资产
    </div>

    <div v-else class="vault-grid">
      <article v-for="it in visibleItems" :key="it.id" class="vault-card"
        :class="{ picked: selectedItemIds.includes(it.id) }">
        <label class="vault-pick">
          <input type="checkbox" :checked="selectedItemIds.includes(it.id)" @change="toggleItem(it.id)" />
        </label>
        <div class="vault-thumb">
          <img v-if="it.thumb" :src="thumbSrc(it.thumb)" :alt="it.label" loading="lazy"
            @click="previewSrc = thumbSrc(it.thumb)" />
          <div v-else class="vault-thumb-ph">👕</div>
          <button type="button" class="vault-thumb-btn" @click="pickThumb(it)">⬆️</button>
          <input :ref="el => bindThumbInput(it.id, el)" type="file" accept="image/*" class="vault-file"
            @change="onThumbFile(it, $event)" />
        </div>
        <div class="vault-card-hd">
          <span class="vault-name" :title="it.label">{{ it.label }}</span>
          <span v-if="it.slot" class="vault-chip">{{ SLOT_OPTIONS.find(s => s.key === it.slot)?.label || it.slot }}</span>
        </div>
        <p class="vault-desc" :title="it.value">{{ it.value }}</p>
        <div class="vault-badges">
          <span v-if="it.atomic_set" class="vault-badge atomic">🧩 一体件</span>
          <span v-if="it.replaces_slots && it.replaces_slots.length" class="vault-badge">
            覆盖 {{ it.replaces_slots.join(" / ") }}
          </span>
        </div>
        <div class="vault-card-ft">
          <button type="button" class="vault-btn ghost small" @click="startEdit('item', it)">✏️ 编辑</button>
          <button type="button" class="vault-btn danger small" @click="askDelete('item', it)">🗑️ 删除</button>
        </div>
      </article>

      <article v-for="sc in visibleScenes" :key="sc.id" class="vault-card"
        :class="{ picked: selectedSceneIds.includes(sc.id) }">
        <label class="vault-pick">
          <input type="checkbox" :checked="selectedSceneIds.includes(sc.id)" @change="toggleScene(sc.id)" />
        </label>
        <div class="vault-thumb scene">
          <div class="vault-thumb-ph">🏞️</div>
        </div>
        <div class="vault-card-hd">
          <span class="vault-name" :title="sc.label">{{ sc.label }}</span>
          <span class="vault-chip">场景</span>
        </div>
        <p class="vault-desc" :title="sc.value">{{ sc.value }}</p>
        <div class="vault-badges">
          <span v-if="sc.group_id" class="vault-badge">分组 {{ sc.group_id }}</span>
        </div>
        <div class="vault-card-ft">
          <button type="button" class="vault-btn ghost small" @click="startEdit('scene', sc)">✏️ 编辑</button>
          <button type="button" class="vault-btn danger small" @click="askDelete('scene', sc)">🗑️ 删除</button>
        </div>
      </article>
    </div>

    <!-- 编辑抽屉 -->
    <div v-if="editing" class="vault-overlay" @click.self="editing = null">
      <div class="vault-dialog">
        <header class="vault-dialog-hd">
          <strong>{{ editing.type === "item" ? "编辑 Vault 单品" : "编辑 Vault 场景" }}</strong>
          <button type="button" class="vault-x" @click="editing = null">✕</button>
        </header>
        <div class="vault-form">
          <label>名称<input v-model="draft.label" type="text" maxlength="40" /></label>
          <label>英文描述<textarea v-model="draft.value" rows="3"></textarea></label>
          <label v-if="editing.type === 'item'">槽位
            <select v-model="draft.slot">
              <option v-for="s in SLOT_OPTIONS" :key="s.key" :value="s.key">{{ s.label }}</option>
            </select>
          </label>
          <label v-if="editing.type === 'item'">分类<input v-model="draft.category" type="text" maxlength="24" /></label>
          <label v-else>分组 ID<input v-model="draft.group_id" type="text" maxlength="64" /></label>
          <label>meta（JSON）<textarea v-model="draft.metaText" rows="4"></textarea></label>
          <div v-if="editing.type === 'item'" class="vault-readonly">
            <span v-if="draft.atomic_set" class="vault-badge atomic">🧩 一体件（只读，保存原样保留）</span>
            <span v-if="draft.replaces_slots.length" class="vault-badge">
              覆盖槽位（只读）{{ draft.replaces_slots.join(" / ") }}
            </span>
          </div>
        </div>
        <footer class="vault-dialog-ft">
          <button type="button" class="vault-btn ghost" @click="editing = null">取消</button>
          <button type="button" class="vault-btn primary" :disabled="saving" @click="saveEdit">
            {{ saving ? "保存中…" : "保存" }}
          </button>
        </footer>
      </div>
    </div>

    <CopyToPackModal v-if="copyOpen" :api-base="apiBase" :active-pack-id="activePackId"
      :item-ids="selectedItemIds" :scene-ids="selectedSceneIds"
      @close="copyOpen = false" @copied="onCopied" />

    <!-- Phase 3B 返工 P1-1：删除统一走 CascadeDeleteModal（scope=vault，只做常规确认 + removed_thumb_file 摘要） -->
    <CascadeDeleteModal v-if="deleteConfirm" :open="true" :api-base="apiBase" :asset-type="deleteConfirm.type"
      :asset-id="deleteConfirm.id" :asset-label="deleteConfirm.label" scope="vault"
      @deleted="onVaultDeleted" @close="deleteConfirm = null" />

    <!-- 缩略图预览 -->
    <div v-if="previewSrc" class="vault-overlay" @click.self="previewSrc = ''">
      <img class="vault-preview" :src="previewSrc" alt="预览" />
    </div>
  </section>
</template>

<style scoped>
.vault-view {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.vault-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.vault-title {
  display: flex;
  align-items: baseline;
  gap: 10px;
  color: #fff;
  font-size: 0.92rem;
}

.vault-sub {
  font-size: 0.72rem;
  color: var(--text-muted, #94a3b8);
}

.vault-actions {
  display: flex;
  gap: 8px;
}

.vault-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.vault-pills {
  display: flex;
  gap: 4px;
}

.vault-pill {
  padding: 4px 11px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.16);
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-sec, #cbd5e1);
  font-size: 0.73rem;
  font-weight: 700;
  cursor: pointer;
  transition: background 150ms ease-out, border-color 150ms ease-out;
}

.vault-pill.active {
  background: rgba(99, 102, 241, 0.3);
  border-color: rgba(129, 140, 248, 0.7);
  color: #fff;
}

.vault-select,
.vault-search {
  padding: 5px 9px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input, #1a2232);
  color: #fff;
  font-size: 0.75rem;
  font-family: inherit;
  outline: none;
}

.vault-search {
  flex: 1;
  min-width: 160px;
}

.vault-toast {
  padding: 7px 12px;
  border-radius: 8px;
  font-size: 0.76rem;
}

.vault-toast.ok {
  background: rgba(16, 185, 129, 0.16);
  border: 1px solid rgba(16, 185, 129, 0.34);
  color: #d1fae5;
}

.vault-toast.err {
  background: rgba(244, 63, 94, 0.16);
  border: 1px solid rgba(244, 63, 94, 0.36);
  color: #fecdd3;
}

.vault-empty {
  padding: 46px 12px;
  text-align: center;
  color: var(--text-muted, #94a3b8);
  font-size: 0.8rem;
}

/* A15：空仓引导态 */
.vault-empty--guide {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 54px 16px;
}
.vault-empty-mark {
  font-size: 2rem;
  line-height: 1;
  opacity: 0.9;
}
.vault-empty-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: #e2e8f0;
}
.vault-empty-desc {
  margin: 0;
  max-width: 440px;
  line-height: 1.55;
  color: var(--text-sec, #cbd5e1);
  font-size: 0.8rem;
}
.vault-empty-cta {
  height: 34px;
  padding: 0 16px;
  border-radius: 9px;
  border: 1px solid rgba(129, 140, 248, 0.7);
  background: rgba(99, 102, 241, 0.42);
  color: #ffffff;
  font-size: 0.8rem;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.14s ease;
}
.vault-empty-cta:hover {
  background: rgba(99, 102, 241, 0.62);
}

.vault-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.vault-card {
  position: relative;
  padding: 10px;
  border-radius: 12px;
  border: 1px solid rgba(226, 232, 240, 0.15);
  background: rgba(44, 55, 79, 0.8);
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition: border-color 150ms ease-out;
}

.vault-card:hover,
.vault-card:focus-within {
  border-color: rgba(129, 140, 248, 0.5);
}

.vault-card.picked {
  border-color: #34d399;
  box-shadow: 0 0 0 1px rgba(52, 211, 153, 0.4) inset;
}

.vault-pick {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 2;
  background: rgba(15, 23, 42, 0.7);
  border-radius: 6px;
  padding: 2px 4px;
}

.vault-thumb {
  position: relative;
  aspect-ratio: 4 / 3;
  border-radius: 9px;
  overflow: hidden;
  background: rgba(15, 23, 42, 0.6);
}

.vault-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  cursor: zoom-in;
}

.vault-thumb-ph {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.5rem;
  opacity: 0.6;
}

.vault-thumb-btn {
  position: absolute;
  right: 6px;
  bottom: 6px;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  border: 1px solid rgba(226, 232, 240, 0.24);
  background: rgba(30, 41, 59, 0.92);
  color: #e2e8f0;
  font-size: 0.72rem;
  cursor: pointer;
  opacity: 0;
  transition: opacity 150ms ease-out;
}

.vault-thumb:hover .vault-thumb-btn,
.vault-thumb:focus-within .vault-thumb-btn {
  opacity: 1;
}

.vault-file {
  display: none;
}

.vault-card-hd {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.vault-name {
  font-size: 0.83rem;
  font-weight: 800;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.vault-chip {
  font-size: 0.63rem;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.5);
  color: #cbd5e1;
  flex-shrink: 0;
}

.vault-desc {
  margin: 0;
  font-size: 0.7rem;
  color: var(--text-sec, #cbd5e1);
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.vault-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.vault-badge {
  font-size: 0.63rem;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(99, 102, 241, 0.18);
  color: #c7d2fe;
}

.vault-badge.atomic {
  background: rgba(245, 158, 11, 0.2);
  color: #fde68a;
}

.vault-card-ft {
  margin-top: auto;
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}

.vault-btn {
  padding: 5px 11px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.74rem;
  font-weight: 700;
  cursor: pointer;
  transition: background 150ms ease-out, border-color 150ms ease-out;
}

.vault-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec, #cbd5e1);
}

.vault-btn.ghost:hover {
  background: rgba(99, 102, 241, 0.22);
  border-color: rgba(129, 140, 248, 0.5);
  color: #fff;
}

.vault-btn.primary {
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  border-color: rgba(129, 140, 248, 0.65);
  color: #fff;
}

.vault-btn.danger {
  background: rgba(244, 63, 94, 0.16);
  border-color: rgba(244, 63, 94, 0.4);
  color: #fecdd3;
}

.vault-btn.small {
  padding: 3px 8px;
  font-size: 0.71rem;
}

.vault-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.vault-btn:focus-visible {
  outline: 2px solid rgba(129, 140, 248, 0.9);
  outline-offset: 2px;
}

.vault-overlay {
  position: fixed;
  inset: 0;
  z-index: 70;
  background: rgba(8, 12, 20, 0.72);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.vault-dialog {
  width: min(520px, 94vw);
  max-height: 86vh;
  overflow-y: auto;
  border-radius: 14px;
  border: 1px solid rgba(129, 140, 248, 0.32);
  background: #1b2434;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
}

.vault-dialog.narrow {
  width: min(420px, 92vw);
}

.vault-dialog-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #fff;
  font-size: 0.88rem;
}

.vault-x {
  border: none;
  background: transparent;
  color: var(--text-muted, #94a3b8);
  font-size: 0.9rem;
  cursor: pointer;
}

.vault-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vault-form label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.7rem;
  color: var(--text-sec, #cbd5e1);
}

.vault-form input,
.vault-form select,
.vault-form textarea {
  width: 100%;
  padding: 6px 9px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input, #1a2232);
  color: #fff;
  font-family: inherit;
  font-size: 0.75rem;
  outline: none;
  resize: vertical;
}

.vault-form input:focus-visible,
.vault-form select:focus-visible,
.vault-form textarea:focus-visible {
  border-color: rgba(129, 140, 248, 0.9);
}

.vault-readonly {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.vault-confirm-text {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.6;
  color: var(--text-sec, #cbd5e1);
}

.vault-dialog-ft {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.vault-preview {
  max-width: 90vw;
  max-height: 88vh;
  border-radius: 12px;
  object-fit: contain;
}

@media (prefers-reduced-motion: reduce) {
  .vault-pill,
  .vault-card,
  .vault-thumb-btn,
  .vault-btn {
    transition-duration: 0.01ms;
  }
}
</style>

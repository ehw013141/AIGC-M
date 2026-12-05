<script setup lang="ts">
/**
 * 反差母版库（contrast_b 预设 CRUD）。
 * 后端契约（api/index.py）：
 *   GET    /api/contrast-b/presets             -> { status, tabs:[{tab,label,options:[{id,label,value,desc}]}] }
 *   POST   /api/contrast-b/presets             -> { status, option_id, tabs }
 *   PUT    /api/contrast-b/presets/{option_id} -> { status, option_id, tabs }（label/value 必填，可迁移 tab）
 *   DELETE /api/contrast-b/presets/{option_id} -> { status, deleted_id, tabs }
 * 分类键固定 eat / travel / live。
 */
import { computed, onMounted, ref } from "vue"

type ContrastTabOption = {
  id: string
  label: string
  value: string
  desc?: string
}

type ContrastTab = {
  tab: string
  label: string
  options: ContrastTabOption[]
}

const props = defineProps<{
  apiBase: string
}>()

const emit = defineEmits<{
  (e: "contrast-updated"): void
}>()

const TAB_KEYS = ["eat", "travel", "live"]
const MAX_LABEL_LEN = 24
const MAX_DESC_LEN = 80

const tabs = ref<ContrastTab[]>([])
const activeTab = ref<string>("eat")
const searchQuery = ref("")
const busy = ref(false)
const loading = ref(false)
const errorMsg = ref("")
const statusMsg = ref("")
const confirmDeleteId = ref("")

const flashStatus = (msg: string) => {
  statusMsg.value = msg
  errorMsg.value = ""
  setTimeout(() => {
    if (statusMsg.value === msg) statusMsg.value = ""
  }, 3200)
}

const readErrorDetail = async (res: Response, fallback: string): Promise<string> => {
  try {
    const data = await res.json()
    const detail = (data && (data.detail || data.message)) || ""
    // FastAPI 422 的 detail 是数组：只取第一条 msg，避免 [object Object]
    if (Array.isArray(detail)) {
      const first = detail[0]
      const msg = typeof first === "string" ? first : String((first && first.msg) || "")
      return msg || fallback
    }
    return String(detail || fallback)
  } catch {
    return fallback
  }
}

const applyTabs = (list: ContrastTab[] | undefined) => {
  tabs.value = Array.isArray(list) ? list : []
  if (!tabs.value.some(t => t.tab === activeTab.value) && tabs.value.length > 0) {
    activeTab.value = tabs.value[0].tab
  }
  emit("contrast-updated")
}

const tabLabel = (key: string): string => {
  const found = tabs.value.find(t => t.tab === key)
  if (found && found.label) return found.label
  if (key === "eat") return "🍜 吃"
  if (key === "travel") return "🚌 行"
  if (key === "live") return "🏠 住"
  return key
}

const currentTab = computed<ContrastTab | null>(
  () => tabs.value.find(t => t.tab === activeTab.value) || null
)

const currentOptions = computed<ContrastTabOption[]>(() =>
  Array.isArray(currentTab.value?.options) ? currentTab.value!.options : []
)

const visibleOptions = computed<ContrastTabOption[]>(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return currentOptions.value
  return currentOptions.value.filter(opt => {
    if (String(opt.label || "").toLowerCase().includes(q)) return true
    if (String(opt.desc || "").toLowerCase().includes(q)) return true
    return String(opt.value || "").toLowerCase().includes(q)
  })
})

const fetchPresets = async () => {
  loading.value = true
  try {
    const res = await fetch(`${props.apiBase}/api/contrast-b/presets`)
    const data = await res.json()
    if (data?.status === "success" && Array.isArray(data.tabs)) {
      tabs.value = data.tabs
      if (tabs.value.length > 0 && !tabs.value.some(t => t.tab === activeTab.value)) {
        activeTab.value = tabs.value[0].tab
      }
    } else {
      errorMsg.value = String(data?.message || "反差母版数据不可用")
    }
  } catch (err: any) {
    errorMsg.value = `网络异常：${err?.message || err}`
  } finally {
    loading.value = false
  }
}

onMounted(fetchPresets)

// ==================== 抽屉 ====================
const drawerOpen = ref(false)
const drawerMode = ref<"create" | "edit">("create")
const editingId = ref("")
const drawerErrorMsg = ref("")
const draft = ref<{
  tab: string
  label: string
  desc: string
  value: string
}>({
  tab: "eat",
  label: "",
  desc: "",
  value: "",
})

const openCreateDrawer = () => {
  drawerMode.value = "create"
  editingId.value = ""
  drawerErrorMsg.value = ""
  draft.value = { tab: activeTab.value, label: "", desc: "", value: "" }
  drawerOpen.value = true
}

const openEditDrawer = (option: ContrastTabOption) => {
  drawerMode.value = "edit"
  editingId.value = option.id
  drawerErrorMsg.value = ""
  draft.value = {
    tab: activeTab.value,
    label: option.label || "",
    desc: option.desc || "",
    value: option.value || "",
  }
  drawerOpen.value = true
}

const submitDrawer = async () => {
  if (busy.value) return
  const label = draft.value.label.trim()
  const value = draft.value.value.trim()
  const desc = draft.value.desc.trim()

  if (!label) {
    drawerErrorMsg.value = "母版标题不能为空"
    return
  }
  if (label.length > MAX_LABEL_LEN) {
    drawerErrorMsg.value = `母版标题最多 ${MAX_LABEL_LEN} 个字`
    return
  }
  if (!value) {
    drawerErrorMsg.value = "母版内容不能为空"
    return
  }
  if (desc.length > MAX_DESC_LEN) {
    drawerErrorMsg.value = `母版说明最多 ${MAX_DESC_LEN} 个字`
    return
  }

  drawerErrorMsg.value = ""
  busy.value = true
  try {
    const isEdit = drawerMode.value === "edit" && Boolean(editingId.value)
    const payload = { tab: draft.value.tab, label, value, desc }
    const res = await fetch(
      isEdit
        ? `${props.apiBase}/api/contrast-b/presets/${encodeURIComponent(editingId.value)}`
        : `${props.apiBase}/api/contrast-b/presets`,
      {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    )
    if (!res.ok) {
      // 高危词 / 源分类只剩 1 条等业务错误：原文直出到抽屉里
      drawerErrorMsg.value = await readErrorDetail(res, "保存失败")
      return
    }
    const data = await res.json()
    activeTab.value = draft.value.tab
    applyTabs(data?.tabs)
    drawerOpen.value = false
    flashStatus(`✅ 已保存母版「${label}」`)
  } catch (err: any) {
    drawerErrorMsg.value = `网络异常：${err?.message || err}`
  } finally {
    busy.value = false
  }
}

const deletePreset = async (option: ContrastTabOption) => {
  if (confirmDeleteId.value !== option.id) {
    confirmDeleteId.value = option.id
    return
  }
  if (busy.value) return
  busy.value = true
  errorMsg.value = ""
  try {
    const res = await fetch(
      `${props.apiBase}/api/contrast-b/presets/${encodeURIComponent(option.id)}`,
      { method: "DELETE" }
    )
    if (!res.ok) {
      errorMsg.value = await readErrorDetail(res, "删除失败")
      return
    }
    const data = await res.json()
    applyTabs(data?.tabs)
    confirmDeleteId.value = ""
    if (editingId.value === option.id) drawerOpen.value = false
    flashStatus(`🗑️ 已删除母版「${option.label || option.id}」`)
  } catch (err: any) {
    errorMsg.value = `网络异常：${err?.message || err}`
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="cp-root">
    <!-- 工具条：左分类胶囊 + 右搜索 -->
    <div class="cp-toolbar">
      <div class="cp-tb-left">
        <button v-for="key in TAB_KEYS" :key="key" type="button"
          :class="['cp-tab-pill', { active: activeTab === key }]" @click="activeTab = key; searchQuery = ''">
          {{ tabLabel(key) }}
        </button>
        <span class="cp-meta">共 {{ currentOptions.length }} 条</span>
      </div>
      <div class="cp-tb-right">
        <div class="cp-search-box">
          <span>🔍</span>
          <input v-model="searchQuery" type="text" class="cp-search-input"
            placeholder="搜索中文标题 / 场景说明 / 英文提示词…" />
          <button v-if="searchQuery" type="button" class="cp-clear-x" @click="searchQuery = ''">×</button>
        </div>
        <button type="button" class="cp-btn primary" @click="openCreateDrawer">＋ 新建母版</button>
      </div>
    </div>

    <div v-if="statusMsg || errorMsg" class="cp-toast" :class="{ err: !!errorMsg }">
      {{ errorMsg ? `⚠️ ${errorMsg}` : statusMsg }}
    </div>

    <div class="cp-body">
      <div class="cp-grid-wrap">
        <div v-if="loading" class="cp-empty">正在读取反差母版…</div>
        <div v-else-if="visibleOptions.length === 0" class="cp-empty">
          {{ searchQuery ? "没有匹配的母版，换个关键词试试。" : "这个分类还没有母版，点「＋ 新建母版」写一条。" }}
        </div>
        <div v-else class="cp-card-grid">
          <article v-for="opt in visibleOptions" :key="opt.id" class="cp-card">
            <div class="cp-name" :title="opt.label">{{ opt.label }}</div>
            <div class="cp-desc" :title="opt.desc">{{ opt.desc || "未填写场景说明" }}</div>
            <div class="cp-div"></div>
            <div class="cp-val" :title="opt.value">{{ opt.value }}</div>
            <div class="cp-acts">
              <button type="button" class="cp-act edit" @click.stop="openEditDrawer(opt)">✏️编辑</button>
              <button type="button" class="cp-act del" :class="{ confirm: confirmDeleteId === opt.id }"
                :disabled="currentOptions.length <= 1"
                :title="currentOptions.length <= 1 ? '每个分类至少保留 1 条母版' : confirmDeleteId === opt.id ? '再次点击确认删除' : '删除这条母版'"
                @click.stop="deletePreset(opt)">
                {{ confirmDeleteId === opt.id ? "✓" : "🗑" }}
              </button>
            </div>
          </article>
        </div>
      </div>

      <!-- 编辑 / 新建抽屉 -->
      <Transition name="cp-drawer">
        <aside v-if="drawerOpen" class="cp-drawer">
          <div class="cp-drawer-hd">
            <span>{{ drawerMode === "create" ? "＋ 新建反差母版" : "✏️ 编辑反差母版" }}</span>
            <button type="button" class="cp-clear-x" title="关闭" @click="drawerOpen = false">×</button>
          </div>

          <div class="cp-drawer-body">
            <div class="cp-field">
              <label>所属分类（切换即迁移，源分类需保留 ≥1 条）</label>
              <select v-model="draft.tab" class="cp-input">
                <option v-for="key in TAB_KEYS" :key="key" :value="key">{{ tabLabel(key) }}</option>
              </select>
            </div>

            <div class="cp-field">
              <label>中文标题 *（≤24 字）</label>
              <input v-model="draft.label" type="text" class="cp-input" maxlength="24"
                placeholder="如：外卖袋蹲店门口" />
            </div>

            <div class="cp-field ta">
              <label>场景说明（≤80 字）</label>
              <textarea v-model="draft.desc" rows="4" class="cp-input cp-ta" maxlength="80"
                placeholder="一句中文说明这条母版的画面关系"></textarea>
            </div>

            <div class="cp-field ta">
              <label>英文提示词 *（喂给 DeepSeek 的画面描述）</label>
              <textarea v-model="draft.value" rows="4" class="cp-input cp-ta"
                placeholder="squatting on the curb outside a takeaway shop at night…"></textarea>
            </div>

            <div v-if="drawerErrorMsg" class="cp-drawer-err">⚠️ {{ drawerErrorMsg }}</div>
          </div>

          <div class="cp-drawer-ft">
            <button type="button" class="cp-btn ghost" @click="drawerOpen = false">取消</button>
            <button type="button" class="cp-btn primary" :disabled="busy" @click="submitDrawer">
              {{ busy ? "保存中…" : "💾 保存" }}
            </button>
          </div>
        </aside>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.cp-root {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ==================== 工具条 ==================== */
.cp-toolbar {
  padding: 10px 18px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.cp-tb-left {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
}

.cp-tab-pill {
  height: 22px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: rgba(35, 44, 64, 0.75);
  color: var(--text-sec);
  font-size: 0.7rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.14s ease;
}

.cp-tab-pill:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}

.cp-tab-pill.active {
  background: linear-gradient(135deg, rgba(99, 102, 241, 0.44), rgba(56, 189, 248, 0.34));
  border-color: var(--border-highlight);
  color: #ffffff;
}

.cp-meta {
  font-size: 0.7rem;
  color: var(--text-muted);
  white-space: nowrap;
}

.cp-tb-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.cp-btn {
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.73rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}

.cp-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec);
}

.cp-btn.ghost:hover {
  background: rgba(99, 102, 241, 0.25);
  border-color: rgba(129, 140, 248, 0.55);
  color: #ffffff;
}

.cp-btn.primary {
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  border-color: rgba(129, 140, 248, 0.65);
  color: #ffffff;
}

.cp-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.cp-search-box {
  width: 260px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 9px;
  background: var(--bg-input);
  border: 1px solid rgba(226, 232, 240, 0.16);
}

.cp-search-input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  color: #ffffff;
  font-size: 0.74rem;
  outline: none;
}

.cp-clear-x {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 1rem;
  cursor: pointer;
}

/* ==================== 提示条 ==================== */
.cp-toast {
  padding: 6px 18px;
  background: rgba(16, 185, 129, 0.16);
  border-bottom: 1px solid rgba(16, 185, 129, 0.32);
  color: #d1fae5;
  font-size: 0.73rem;
  flex-shrink: 0;
}

.cp-toast.err {
  background: rgba(244, 63, 94, 0.18);
  border-bottom-color: rgba(244, 63, 94, 0.4);
  color: #fecdd3;
}

/* ==================== 主体 ==================== */
.cp-body {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.cp-grid-wrap {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 18px;
}

.cp-empty {
  font-size: 0.78rem;
  color: var(--text-muted);
  padding: 6px 2px;
}

.cp-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 10px;
}

/* ==================== 卡片（固定 168px） ==================== */
.cp-card {
  height: 168px;
  box-sizing: border-box;
  padding: 11px 12px;
  border-radius: 11px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-card);
  display: flex;
  flex-direction: column;
  gap: 5px;
  overflow: hidden;
  min-width: 0;
}

.cp-name {
  font-size: 0.8rem;
  font-weight: 700;
  line-height: 1.25;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cp-desc {
  font-size: 0.69rem;
  line-height: 1.3;
  color: var(--text-sec);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.cp-div {
  border-top: 1px dashed rgba(129, 140, 248, 0.28);
}

.cp-val {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.66rem;
  line-height: 1.35;
  color: var(--text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.cp-acts {
  margin-top: auto;
  display: flex;
  align-items: center;
  gap: 6px;
}

.cp-act {
  height: 24px;
  padding: 0;
  border-radius: 7px;
  border: 1px solid transparent;
  font-size: 0.66rem;
  font-weight: 700;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  overflow: hidden;
}

.cp-act.edit {
  width: 44px;
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec);
}

.cp-act.edit:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.16);
}

.cp-act.del {
  width: 28px;
  background: transparent;
  border-color: rgba(244, 63, 94, 0.45);
  color: #fecdd3;
  font-size: 0.7rem;
}

/* 只剩最后 1 条母版时禁删，避免分类被清空 */
.cp-act.del:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cp-act.del.confirm {
  background: rgba(244, 63, 94, 0.28);
  border-color: rgba(244, 63, 94, 0.8);
  color: #ffffff;
}

/* ==================== 抽屉（360 / 40 / 12·14 / 48） ==================== */
.cp-drawer {
  width: 360px;
  flex-shrink: 0;
  border-left: 1px solid var(--border-subtle);
  background: rgba(25, 33, 49, 0.96);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.cp-drawer-hd {
  height: 40px;
  padding: 0 14px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.82rem;
  font-weight: 700;
  color: #ffffff;
  flex-shrink: 0;
}

.cp-drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cp-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  height: 52px;
}

.cp-field.ta {
  height: auto;
}

.cp-field label {
  height: 16px;
  line-height: 16px;
  font-size: 0.69rem;
  color: var(--text-sec);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cp-input {
  width: 100%;
  height: 32px;
  box-sizing: border-box;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input);
  color: #ffffff;
  font-family: inherit;
  font-size: 0.74rem;
  outline: none;
}

.cp-input:focus {
  border-color: var(--accent-bright);
}

.cp-ta {
  height: auto;
  resize: vertical;
  line-height: 1.48;
}

.cp-drawer-err {
  font-size: 0.7rem;
  line-height: 1.4;
  color: #fecdd3;
  background: rgba(244, 63, 94, 0.16);
  border: 1px solid rgba(244, 63, 94, 0.38);
  border-radius: 8px;
  padding: 6px 8px;
  word-break: break-word;
}

.cp-drawer-ft {
  height: 48px;
  padding: 0 14px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-shrink: 0;
}

/* 抽屉入场：140ms 透明 + 4px 位移 */
.cp-drawer-enter-active,
.cp-drawer-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}

.cp-drawer-enter-from,
.cp-drawer-leave-to {
  opacity: 0;
  transform: translateX(4px);
}
</style>

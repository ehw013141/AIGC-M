<script setup lang="ts">
import { ref, reactive, computed, watch } from "vue"

export type GroupedAssetSlotKey = "clothing" | "pose" | "scene"

export interface GroupedAssetOption {
  label: string
  value: string
  disabled?: boolean
  recommended_scene?: string
}

export interface GroupedAssetGroup {
  label: string
  options: GroupedAssetOption[]
}

const props = defineProps<{
  apiBase: string
  styleId: string
  slotKey: GroupedAssetSlotKey
  groups: GroupedAssetGroup[]
  selectedValue: string
  sceneGroups?: GroupedAssetGroup[]
}>()

const emit = defineEmits<{
  (
    e: "groups-updated",
    payload: {
      slotKey: GroupedAssetSlotKey
      groups: GroupedAssetGroup[]
      replacedValue?: { oldValue: string; newValue: string }
    }
  ): void
  (e: "select-item", payload: { slotKey: GroupedAssetSlotKey; value: string }): void
  (e: "open-ai-scene"): void
}>()

const SLOT_META: Record<GroupedAssetSlotKey, { name: string; unit: string; placeholderZh: string; placeholderEn: string }> = {
  clothing: {
    name: "主题套装",
    unit: "套服装",
    placeholderZh: "如：雾霾蓝真丝法式茶歇裙 (Dusty Blue Silk Tea Dress)",
    placeholderEn: "English cut, fabric texture, color and drape description...",
  },
  pose: {
    name: "姿态动作",
    unit: "个姿态",
    placeholderZh: "如：靠窗单手托腮侧目 (Window-Side Chin Rest)",
    placeholderEn: "Concise natural body posture and limb placement in English...",
  },
  scene: {
    name: "环境场景",
    unit: "个场景",
    placeholderZh: "如：老小区梧桐树影步道 (Quiet Old Residential Walkway)",
    placeholderEn: "Concrete environment, everyday props, surfaces and available light in English...",
  },
}

const activeGroup = ref<string>("ALL")
const searchQuery = ref("")
const statusMsg = ref("")
const errorMsg = ref("")
const busy = ref(false)

// 分组内联管理
const newGroupName = ref("")
const renamingGroup = ref<string | null>(null)
const renameGroupInput = ref("")
const confirmDeleteGroup = ref<string | null>(null)

// 批量操作
const batchMode = ref(false)
const selectedKeys = ref<string[]>([])
const bulkTargetGroup = ref("")
const confirmBulkDelete = ref(false)
const confirmDeleteKey = ref<string | null>(null)

// 右侧编辑/新建抽屉
const drawerOpen = ref(false)
const drawerMode = ref<"create" | "edit">("create")
const editingOldGroup = ref("")
const editingOldValue = ref("")
const draft = reactive({
  group_label: "",
  newGroupInput: "",
  label: "",
  value: "",
  recommended_scene: "",
})

const itemKey = (groupLabel: string, value: string) => `${groupLabel}:::${value}`

const sceneShortLabel = (label: string) => String(label || "").split("(")[0].trim()

const recommendedSceneKnown = computed(() => {
  const val = draft.recommended_scene.trim()
  if (!val) return true
  return (props.sceneGroups || []).some(g =>
    (g.options || []).some(o => sceneShortLabel(o.label) === val)
  )
})

watch(
  () => props.slotKey,
  () => {
    activeGroup.value = "ALL"
    searchQuery.value = ""
    batchMode.value = false
    selectedKeys.value = []
    drawerOpen.value = false
    errorMsg.value = ""
    statusMsg.value = ""
    confirmDeleteKey.value = null
    confirmBulkDelete.value = false
    confirmDeleteGroup.value = null
    renamingGroup.value = null
    if (props.groups.length > 0) {
      bulkTargetGroup.value = props.groups[0].label
    }
  },
  { immediate: true }
)

watch(
  () => props.groups,
  list => {
    if (list.length > 0 && !list.some(g => g.label === bulkTargetGroup.value)) {
      bulkTargetGroup.value = list[0].label
    }
    if (activeGroup.value !== "ALL" && !list.some(g => g.label === activeGroup.value)) {
      activeGroup.value = "ALL"
    }
  },
  { deep: true }
)

const flashStatus = (msg: string) => {
  statusMsg.value = msg
  errorMsg.value = ""
  setTimeout(() => {
    if (statusMsg.value === msg) statusMsg.value = ""
  }, 3200)
}

const totalCount = computed(() =>
  props.groups.reduce((acc, g) => acc + (g.options?.length || 0), 0)
)

const visibleItems = computed(() => {
  const targetGroups =
    activeGroup.value === "ALL"
      ? props.groups
      : props.groups.filter(g => g.label === activeGroup.value)
  const q = searchQuery.value.trim().toLowerCase()
  const out: Array<{ groupLabel: string; groupShort: string; label: string; value: string; key: string; recommended_scene?: string }> = []
  for (const g of targetGroups) {
    const short = g.label.split("(")[0].trim()
    for (const o of g.options || []) {
      if (q) {
        const hay = `${o.label} ${o.value} ${g.label} ${o.recommended_scene || ""}`.toLowerCase()
        if (!hay.includes(q)) continue
      }
      out.push({
        groupLabel: g.label,
        groupShort: short,
        label: o.label,
        value: o.value,
        key: itemKey(g.label, o.value),
        recommended_scene: o.recommended_scene,
      })
    }
  }
  return out
})

const isChecked = (k: string) => selectedKeys.value.includes(k)

const toggleCheck = (k: string) => {
  const idx = selectedKeys.value.indexOf(k)
  if (idx >= 0) selectedKeys.value.splice(idx, 1)
  else selectedKeys.value.push(k)
}

const toggleSelectAllVisible = () => {
  const keys = visibleItems.value.map(x => x.key)
  if (keys.length > 0 && keys.every(k => selectedKeys.value.includes(k))) {
    selectedKeys.value = []
  } else {
    selectedKeys.value = keys
  }
}

const openCreateDrawer = () => {
  drawerMode.value = "create"
  editingOldGroup.value = ""
  editingOldValue.value = ""
  draft.group_label =
    activeGroup.value !== "ALL"
      ? activeGroup.value
      : props.groups[0]?.label || "__NEW__"
  draft.newGroupInput = ""
  draft.label = ""
  draft.value = ""
  draft.recommended_scene = ""
  errorMsg.value = ""
  drawerOpen.value = true
}

const openEditDrawer = (it: {
  groupLabel: string
  label: string
  value: string
  recommended_scene?: string
}) => {
  drawerMode.value = "edit"
  editingOldGroup.value = it.groupLabel
  editingOldValue.value = it.value
  draft.group_label = it.groupLabel
  draft.newGroupInput = ""
  draft.label = it.label
  draft.value = it.value
  draft.recommended_scene = it.recommended_scene || ""
  errorMsg.value = ""
  drawerOpen.value = true
}

const submitDrawer = async () => {
  if (busy.value) return
  const label = draft.label.trim()
  const value = draft.value.trim()
  const finalGroup =
    draft.group_label === "__NEW__"
      ? draft.newGroupInput.trim()
      : draft.group_label.trim()

  if (!label || !value) {
    errorMsg.value = "请填写名称和英文描述。"
    return
  }
  if (!finalGroup) {
    errorMsg.value = "请选择或输入所属分组。"
    return
  }

  busy.value = true
  errorMsg.value = ""
  try {
    const endpoint = `${props.apiBase}/api/assets/${props.styleId}/${props.slotKey}/items`
    const res = await fetch(endpoint, {
      method: drawerMode.value === "create" ? "POST" : "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        drawerMode.value === "create"
          ? { group_label: finalGroup, label, value, recommended_scene: draft.recommended_scene }
          : {
              old_group_label: editingOldGroup.value,
              old_value: editingOldValue.value,
              new_group_label: finalGroup,
              label,
              value,
              recommended_scene: draft.recommended_scene,
            }
      ),
    })
    const data = await res.json()
    if (!res.ok || data?.status !== "success") {
      errorMsg.value = data?.detail || "保存失败"
      return
    }
    emit("groups-updated", {
      slotKey: props.slotKey,
      groups: data.groups,
      replacedValue:
        drawerMode.value === "edit" && editingOldValue.value !== value
          ? { oldValue: editingOldValue.value, newValue: value }
          : undefined,
    })
    drawerOpen.value = false
    flashStatus(drawerMode.value === "create" ? "✅ 新条目已入库" : "✅ 条目已保存更新")
  } catch (e: any) {
    errorMsg.value = `网络异常：${e?.message || e}`
  } finally {
    busy.value = false
  }
}

const deleteSingle = async (it: { groupLabel: string; label: string; value: string; key: string }) => {
  if (confirmDeleteKey.value !== it.key) {
    confirmDeleteKey.value = it.key
    return
  }
  if (busy.value) return
  busy.value = true
  try {
    const res = await fetch(`${props.apiBase}/api/assets/${props.styleId}/${props.slotKey}/items/bulk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "delete",
        items: [{ group_label: it.groupLabel, value: it.value }],
      }),
    })
    const data = await res.json()
    if (!res.ok || data?.status !== "success") {
      errorMsg.value = data?.detail || "删除失败"
      return
    }
    confirmDeleteKey.value = null
    if (drawerOpen.value && editingOldValue.value === it.value) drawerOpen.value = false
    emit("groups-updated", { slotKey: props.slotKey, groups: data.groups })
    flashStatus(`🗑️ 已删除「${it.label.split("(")[0].trim()}」`)
  } finally {
    busy.value = false
  }
}

const runBulk = async (action: "delete" | "move_group") => {
  if (selectedKeys.value.length === 0 || busy.value) return
  if (action === "delete" && !confirmBulkDelete.value) {
    confirmBulkDelete.value = true
    return
  }
  const refs = visibleItems.value
    .filter(x => selectedKeys.value.includes(x.key))
    .map(x => ({ group_label: x.groupLabel, value: x.value }))
  if (refs.length === 0) return

  busy.value = true
  errorMsg.value = ""
  try {
    const res = await fetch(`${props.apiBase}/api/assets/${props.styleId}/${props.slotKey}/items/bulk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        items: refs,
        target_group: action === "move_group" ? bulkTargetGroup.value : undefined,
      }),
    })
    const data = await res.json()
    if (!res.ok || data?.status !== "success") {
      errorMsg.value = data?.detail || "批量操作失败"
      return
    }
    emit("groups-updated", { slotKey: props.slotKey, groups: data.groups })
    selectedKeys.value = []
    confirmBulkDelete.value = false
    flashStatus(
      action === "delete"
        ? `🗑️ 已批量删除 ${data.affected} 条`
        : `✅ 已移动 ${data.affected} 条至目标分组`
    )
  } finally {
    busy.value = false
  }
}

// --- 分组 CRUD ---
const addGroup = async () => {
  const name = newGroupName.value.trim()
  if (!name || busy.value) return
  busy.value = true
  try {
    const res = await fetch(`${props.apiBase}/api/assets/${props.styleId}/${props.slotKey}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "add", name }),
    })
    const data = await res.json()
    if (res.ok && data?.status === "success") {
      newGroupName.value = ""
      emit("groups-updated", { slotKey: props.slotKey, groups: data.groups })
      activeGroup.value = name
      flashStatus(`✅ 已新建分组「${name}」`)
    }
  } finally {
    busy.value = false
  }
}

const submitRenameGroup = async (oldName: string) => {
  const next = renameGroupInput.value.trim()
  renamingGroup.value = null
  if (!next || next === oldName || busy.value) return
  busy.value = true
  try {
    const res = await fetch(`${props.apiBase}/api/assets/${props.styleId}/${props.slotKey}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "rename", name: oldName, new_name: next }),
    })
    const data = await res.json()
    if (res.ok && data?.status === "success") {
      if (activeGroup.value === oldName) activeGroup.value = next
      emit("groups-updated", { slotKey: props.slotKey, groups: data.groups })
      flashStatus(`✅ 分组已重命名为「${next}」`)
    }
  } finally {
    busy.value = false
  }
}

const deleteGroup = async (name: string) => {
  if (confirmDeleteGroup.value !== name) {
    confirmDeleteGroup.value = name
    return
  }
  if (busy.value) return
  busy.value = true
  try {
    const res = await fetch(`${props.apiBase}/api/assets/${props.styleId}/${props.slotKey}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", name }),
    })
    const data = await res.json()
    if (res.ok && data?.status === "success") {
      if (activeGroup.value === name) activeGroup.value = "ALL"
      confirmDeleteGroup.value = null
      emit("groups-updated", { slotKey: props.slotKey, groups: data.groups })
      flashStatus(`已移除分组「${name}」（原条目已安全移入其他分组）`)
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="ga-root">
    <!-- 工具条 -->
    <div class="ga-toolbar">
      <div class="ga-tb-left">
        <span class="ga-meta-pill">{{ SLOT_META[slotKey].name }} · 共 {{ totalCount }} {{ SLOT_META[slotKey].unit }}</span>
        <button type="button" class="ga-btn ghost" :class="{ active: batchMode }"
          @click="batchMode = !batchMode; selectedKeys = []; confirmBulkDelete = false">
          ☑ {{ batchMode ? "退出批量" : "批量管理" }}
        </button>
        <button v-if="slotKey === 'scene'" type="button" class="ga-btn accent" @click="emit('open-ai-scene')">
          ✨ DeepSeek 解析场景
        </button>
        <button type="button" class="ga-btn primary" @click="openCreateDrawer">
          ＋ 手动新建
        </button>
      </div>

      <div class="ga-search-box">
        <span>🔍</span>
        <input v-model="searchQuery" type="text" class="ga-search-input"
          :placeholder="slotKey === 'clothing'
            ? '搜索主题套装（中英文 / 分组 / 配套场景）…'
            : `搜索${SLOT_META[slotKey].name}（中英文 / 分组）…`" />
        <button v-if="searchQuery" type="button" class="ga-clear-x" @click="searchQuery = ''">×</button>
      </div>
    </div>

    <div v-if="statusMsg || errorMsg" class="ga-toast" :class="{ err: !!errorMsg }">
      {{ errorMsg ? `⚠️ ${errorMsg}` : statusMsg }}
    </div>

    <!-- 批量操作栏 -->
    <div v-if="batchMode" class="ga-bulk-bar">
      <div class="ga-bulk-grp">
        <button type="button" class="ga-mini-btn" @click="toggleSelectAllVisible">
          {{ visibleItems.length > 0 && visibleItems.every(x => isChecked(x.key)) ? "取消全选" : "全选当前" }}
        </button>
        <span class="ga-bulk-cnt">已选 <strong>{{ selectedKeys.length }}</strong> 条</span>
      </div>
      <div class="ga-bulk-grp">
        <select v-model="bulkTargetGroup" class="ga-mini-select">
          <option v-for="g in groups" :key="g.label" :value="g.label">
            移至：{{ g.label.split("(")[0].trim() }}
          </option>
        </select>
        <button type="button" class="ga-mini-btn" :disabled="selectedKeys.length === 0 || busy"
          @click="runBulk('move_group')">
          应用分组
        </button>
        <button type="button" class="ga-mini-btn danger" :disabled="selectedKeys.length === 0 || busy"
          @click="runBulk('delete')">
          {{ confirmBulkDelete ? "确认删除所选？" : "🗑️ 批量删除" }}
        </button>
      </div>
    </div>

    <!-- 主体：左侧分组树 + 中间卡片网格 + 右侧抽屉 -->
    <div class="ga-body">
      <aside class="ga-sidebar">
        <div class="ga-sb-hd">分组目录</div>
        <button type="button" :class="['ga-grp-row', { active: activeGroup === 'ALL' }]"
          @click="activeGroup = 'ALL'">
          <span class="ga-grp-name">全部条目</span>
          <span class="ga-grp-cnt">{{ totalCount }}</span>
        </button>

        <div class="ga-grp-list">
          <div v-for="g in groups" :key="g.label"
            :class="['ga-grp-row', { active: activeGroup === g.label }]"
            @click="renamingGroup !== g.label && (activeGroup = g.label)">
            <template v-if="renamingGroup === g.label">
              <input v-model="renameGroupInput" type="text" class="ga-inline-input" @click.stop
                @keydown.enter="submitRenameGroup(g.label)" @keydown.esc="renamingGroup = null" />
              <button type="button" class="ga-ic-btn ok" @click.stop="submitRenameGroup(g.label)">✓</button>
              <button type="button" class="ga-ic-btn" @click.stop="renamingGroup = null">×</button>
            </template>
            <template v-else>
              <span class="ga-grp-name" :title="g.label">{{ g.label.split("(")[0].trim() }}</span>
              <span class="ga-grp-cnt">{{ g.options.length }}</span>
              <div class="ga-grp-ops" @click.stop>
                <button type="button" class="ga-ic-btn"
                  @click="renamingGroup = g.label; renameGroupInput = g.label; confirmDeleteGroup = null"
                  title="重命名">✏️</button>
                <button type="button" class="ga-ic-btn danger" @click="deleteGroup(g.label)"
                  :title="confirmDeleteGroup === g.label ? '再次点击确认移除分组（不删条目）' : '移除分组'">
                  {{ confirmDeleteGroup === g.label ? "✓" : "×" }}
                </button>
              </div>
            </template>
          </div>
        </div>

        <div class="ga-add-grp">
          <input v-model="newGroupName" type="text" class="ga-add-input" placeholder="新建分组名…"
            @keydown.enter="addGroup" />
          <button type="button" class="ga-add-btn" :disabled="!newGroupName.trim() || busy" @click="addGroup">＋</button>
        </div>
      </aside>

      <section class="ga-grid-wrap">
        <div v-if="visibleItems.length === 0" class="ga-empty">
          当前分组暂无条目，点击上方「＋ 手动新建」{{ slotKey === "scene" ? "或「✨ DeepSeek 解析场景」" : "" }}添加。
        </div>
        <div v-else class="ga-card-grid">
          <div v-for="it in visibleItems" :key="it.key"
            :class="['ga-card', { selected: selectedValue === it.value, checked: batchMode && isChecked(it.key) }]"
            @click="batchMode ? toggleCheck(it.key) : openEditDrawer(it)">
            <div class="ga-card-top">
              <input v-if="batchMode" type="checkbox" :checked="isChecked(it.key)" class="ga-chk"
                @click.stop="toggleCheck(it.key)" />
              <span class="ga-card-title" :title="it.label">{{ it.label.split("(")[0].trim() }}</span>
              <span v-if="selectedValue === it.value" class="ga-active-pill">使用中</span>
            </div>
            <p class="ga-card-val" :title="it.value">{{ it.value }}</p>
            <div class="ga-card-ft" @click.stop>
              <span class="ga-grp-chip" :title="it.groupLabel">{{ it.groupShort }}</span>
              <span v-if="it.recommended_scene" class="ga-scene-chip"
                :title="`配套场景：${it.recommended_scene}`">🏞️ 配套</span>
              <div class="ga-card-acts">
                <button type="button" class="ga-act equip"
                  @click="emit('select-item', { slotKey, value: it.value })">
                  {{ selectedValue === it.value ? "取消" : "选用" }}
                </button>
                <button type="button" class="ga-act" @click="openEditDrawer(it)">编辑</button>
                <button type="button" class="ga-act danger" @click="deleteSingle(it)">
                  {{ confirmDeleteKey === it.key ? "确认删?" : "删除" }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 右侧编辑/新建抽屉 -->
      <aside v-if="drawerOpen" class="ga-drawer">
        <div class="ga-drawer-hd">
          <span>{{ drawerMode === "create" ? `＋ 新建${SLOT_META[slotKey].name}` : `✏️ 编辑${SLOT_META[slotKey].name}` }}</span>
          <button type="button" class="ga-clear-x" @click="drawerOpen = false">×</button>
        </div>
        <div class="ga-drawer-body">
          <div class="ga-field">
            <label>所属分组（可跨组迁移）</label>
            <select v-model="draft.group_label" class="ga-input">
              <option v-for="g in groups" :key="g.label" :value="g.label">{{ g.label }}</option>
              <option value="__NEW__">＋ 直接输入新分组…</option>
            </select>
          </div>
          <div v-if="draft.group_label === '__NEW__'" class="ga-field">
            <label>新分组名称</label>
            <input v-model="draft.newGroupInput" type="text" class="ga-input" placeholder="如：🏠 城市街巷实拍" />
          </div>
          <div class="ga-field">
            <label>展示名称（建议：中文名 (English Title)）*</label>
            <input v-model="draft.label" type="text" class="ga-input" :placeholder="SLOT_META[slotKey].placeholderZh" />
          </div>
          <div class="ga-field">
            <label>英文提示词描述 (value) *</label>
            <textarea v-model="draft.value" rows="6" class="ga-input ga-ta"
              :placeholder="SLOT_META[slotKey].placeholderEn"></textarea>
          </div>
          <div v-if="slotKey === 'clothing'" class="ga-field">
            <label>配套场景（可选）</label>
            <select v-model="draft.recommended_scene" class="ga-input">
              <option value="">不指定</option>
              <option v-if="!recommendedSceneKnown" :value="draft.recommended_scene">
                {{ draft.recommended_scene }}（当前绑定）
              </option>
              <optgroup v-for="g in (sceneGroups || [])" :key="g.label" :label="g.label">
                <option v-for="o in g.options" :key="o.value" :value="sceneShortLabel(o.label)">
                  {{ sceneShortLabel(o.label) }}
                </option>
              </optgroup>
            </select>
          </div>
        </div>
        <div class="ga-drawer-ft">
          <button type="button" class="ga-btn ghost" @click="drawerOpen = false">取消</button>
          <button type="button" class="ga-btn primary" :disabled="busy" @click="submitDrawer">
            {{ busy ? "保存中…" : "💾 保存更改" }}
          </button>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.ga-root {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.ga-toolbar {
  padding: 10px 18px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.ga-tb-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ga-meta-pill {
  font-size: 0.72rem;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.3);
  padding: 3px 9px;
  border-radius: 999px;
  font-weight: 600;
}

.ga-btn {
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.73rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}

.ga-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec);
}

.ga-btn.ghost.active,
.ga-btn.ghost:hover {
  background: rgba(99, 102, 241, 0.25);
  border-color: rgba(129, 140, 248, 0.55);
  color: #ffffff;
}

.ga-btn.accent {
  background: rgba(16, 185, 129, 0.16);
  border-color: rgba(16, 185, 129, 0.45);
  color: #a7f3d0;
}

.ga-btn.primary {
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  border-color: rgba(129, 140, 248, 0.65);
  color: #ffffff;
}

.ga-search-box {
  width: 260px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 9px;
  background: var(--bg-input);
  border: 1px solid rgba(226, 232, 240, 0.16);
}

.ga-search-input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  color: #ffffff;
  font-size: 0.74rem;
  outline: none;
}

.ga-clear-x {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 1rem;
  cursor: pointer;
}

.ga-toast {
  padding: 6px 18px;
  background: rgba(16, 185, 129, 0.16);
  border-bottom: 1px solid rgba(16, 185, 129, 0.32);
  color: #d1fae5;
  font-size: 0.73rem;
  flex-shrink: 0;
}

.ga-toast.err {
  background: rgba(244, 63, 94, 0.18);
  border-bottom-color: rgba(244, 63, 94, 0.4);
  color: #fecdd3;
}

.ga-bulk-bar {
  padding: 7px 18px;
  background: rgba(99, 102, 241, 0.16);
  border-bottom: 1px solid rgba(129, 140, 248, 0.32);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

.ga-bulk-grp {
  display: flex;
  align-items: center;
  gap: 7px;
}

.ga-bulk-cnt {
  font-size: 0.73rem;
  color: #e0e7ff;
}

.ga-mini-select {
  padding: 4px 8px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.2);
  background: #1c2436;
  color: #f8fafc;
  font-size: 0.72rem;
}

.ga-mini-btn {
  padding: 4px 9px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.2);
  background: rgba(255, 255, 255, 0.09);
  color: #ffffff;
  font-size: 0.71rem;
  font-weight: 600;
  cursor: pointer;
}

.ga-mini-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ga-mini-btn.danger {
  border-color: rgba(244, 63, 94, 0.45);
  background: rgba(244, 63, 94, 0.2);
  color: #fecdd3;
}

.ga-body {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.ga-sidebar {
  width: 225px;
  flex-shrink: 0;
  border-right: 1px solid var(--border-subtle);
  background: rgba(26, 34, 50, 0.7);
  padding: 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
}

.ga-sb-hd {
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--text-muted);
  padding: 2px 6px 4px;
}

.ga-grp-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  scrollbar-width: none;
}

.ga-grp-list::-webkit-scrollbar {
  display: none;
}

.ga-grp-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-sec);
  font-size: 0.73rem;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}

.ga-grp-row:hover {
  background: rgba(255, 255, 255, 0.07);
  color: #ffffff;
}

.ga-grp-row.active {
  background: rgba(99, 102, 241, 0.32);
  border-color: rgba(129, 140, 248, 0.55);
  color: #ffffff;
}

.ga-grp-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ga-grp-cnt {
  font-size: 0.66rem;
  color: var(--text-muted);
  font-family: ui-monospace, SFMono-Regular, monospace;
}

.ga-grp-ops {
  display: none;
  gap: 2px;
}

.ga-grp-row:hover .ga-grp-ops {
  display: inline-flex;
}

.ga-ic-btn {
  background: rgba(255, 255, 255, 0.08);
  border: none;
  color: var(--text-sec);
  border-radius: 5px;
  padding: 4px;
  font-size: 0.68rem;
  cursor: pointer;
  min-width: 24px;
  min-height: 24px;
}

.ga-ic-btn.ok {
  color: #6ee7b7;
}

.ga-ic-btn.danger {
  min-width: 28px;
  min-height: 28px;
}

.ga-ic-btn.danger:hover {
  background: rgba(244, 63, 94, 0.35);
  color: #ffffff;
}

.ga-inline-input {
  flex: 1;
  min-width: 0;
  padding: 2px 6px;
  border-radius: 5px;
  border: 1px solid #818cf8;
  background: #171f30;
  color: #ffffff;
  font-size: 0.72rem;
  outline: none;
}

.ga-add-grp {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  gap: 5px;
}

.ga-add-input {
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.16);
  background: var(--bg-input);
  color: #ffffff;
  font-size: 0.72rem;
  outline: none;
}

.ga-add-btn {
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid rgba(129, 140, 248, 0.5);
  background: rgba(99, 102, 241, 0.32);
  color: #ffffff;
  font-weight: 700;
  cursor: pointer;
}

.ga-add-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ga-grid-wrap {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 14px;
}

.ga-empty {
  padding: 48px 20px;
  text-align: center;
  color: var(--text-muted);
  font-size: 0.8rem;
}

.ga-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 10px;
}

.ga-card {
  padding: 10px 11px;
  border-radius: 11px;
  border: 1px solid rgba(226, 232, 240, 0.14);
  background: rgba(44, 55, 79, 0.78);
  display: flex;
  flex-direction: column;
  gap: 6px;
  cursor: pointer;
  transition: all 0.14s ease;
}

.ga-card:hover {
  border-color: rgba(129, 140, 248, 0.55);
  background: rgba(54, 67, 96, 0.92);
}

.ga-card.selected {
  border-color: rgba(16, 185, 129, 0.6);
  box-shadow: 0 0 0 1px rgba(16, 185, 129, 0.22) inset;
}

.ga-card.checked {
  border-color: #818cf8;
  background: rgba(99, 102, 241, 0.22);
}

.ga-card-top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ga-chk {
  accent-color: #818cf8;
  cursor: pointer;
}

.ga-card-title {
  flex: 1;
  min-width: 0;
  font-size: 0.78rem;
  font-weight: 700;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ga-active-pill {
  font-size: 0.72rem;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.22);
  color: #6ee7b7;
  flex-shrink: 0;
}

.ga-card-val {
  margin: 0;
  font-size: 0.69rem;
  color: var(--text-sec);
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 4.1em;
}

.ga-card-ft {
  margin-top: auto;
  padding-top: 5px;
  border-top: 1px dashed rgba(255, 255, 255, 0.08);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.ga-grp-chip {
  font-size: 0.72rem;
  padding: 1px 6px;
  border-radius: 5px;
  background: rgba(99, 102, 241, 0.25);
  color: #c7d2fe;
  max-width: 115px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ga-scene-chip {
  font-size: 0.75rem;
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(16, 185, 129, 0.18);
  border: 1px solid rgba(16, 185, 129, 0.35);
  color: #a7f3d0;
  white-space: nowrap;
}

.ga-card-acts {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.ga-act {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-sec);
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  min-height: 24px;
}

.ga-act:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.15);
}

.ga-act.equip {
  border-color: rgba(56, 189, 248, 0.4);
  background: rgba(56, 189, 248, 0.14);
  color: #bae6fd;
}

.ga-act.danger {
  min-height: 28px;
}

.ga-act.danger:hover {
  border-color: rgba(244, 63, 94, 0.5);
  background: rgba(244, 63, 94, 0.28);
  color: #ffffff;
}

.ga-drawer {
  width: 340px;
  flex-shrink: 0;
  border-left: 1px solid var(--border-subtle);
  background: rgba(25, 33, 49, 0.96);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.ga-drawer-hd {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.82rem;
  font-weight: 700;
  color: #ffffff;
}

.ga-drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ga-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ga-field label {
  font-size: 0.69rem;
  color: var(--text-sec);
  font-weight: 600;
}

.ga-input {
  width: 100%;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: var(--bg-input);
  color: #ffffff;
  font-family: inherit;
  font-size: 0.74rem;
  outline: none;
}

.ga-input:focus {
  border-color: var(--accent-bright);
}

.ga-ta {
  resize: vertical;
  line-height: 1.48;
}

.ga-drawer-ft {
  padding: 10px 14px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
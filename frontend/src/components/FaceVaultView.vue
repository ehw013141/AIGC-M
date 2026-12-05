<script setup lang="ts">
/**
 * 脸模人设库（人脸人设 CRUD）。
 * 后端契约（api/index.py）：
 *   GET    /api/faces                  -> { status, faces }
 *   POST   /api/faces/images           -> { status, filename, url }
 *   POST   /api/faces                  -> { status, face, faces }
 *   PUT    /api/faces/{id}             -> { status, face, faces }（只更新 provided 字段）
 *   DELETE /api/faces/{id}             -> { status, deleted_id, faces }
 * media_urls 为相对路径 /api/faces/images/<file>。
 */
import { computed, ref, watch } from "vue"

export type FacePersona = {
  id: string
  name: string
  note: string
  tags: string[]
  favorite: boolean
  images: string[]
  media_urls: string[]
  default_unlock_hairstyle: boolean
  created_at: string
  updated_at: string
}

const props = defineProps<{
  apiBase: string
  /** 由 App.vue 集中托管的人设列表（唯一数据源） */
  faces: FacePersona[]
  /** 当前画布已绑定的脸模人设 id */
  activeFaceId?: string
  /** 全屏「资产中心 → 脸模人设」载入失败/繁忙拦截的外部错误（由 App.vue 透传，优先展示） */
  faceActionError?: string
}>()

const emit = defineEmits<{
  (e: "faces-updated", faces: FacePersona[]): void
  (e: "load-face", face: FacePersona): void
  (e: "clear-face-action-error"): void
}>()

const MAX_IMAGES = 5
const MAX_NAME_LEN = 32
const MAX_NOTE_LEN = 120
const MAX_TAGS = 6
const MAX_TAG_LEN = 16
const MAX_IMAGE_BYTES = 15 * 1024 * 1024
const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp"]

// ==================== 列表状态 ====================
const items = ref<FacePersona[]>([])
const searchQuery = ref("")
const busy = ref(false)
const errorMsg = ref("")
const statusMsg = ref("")
const confirmDeleteId = ref("")

watch(
  () => props.faces,
  list => {
    items.value = Array.isArray(list) ? list : []
  },
  { immediate: true, deep: true }
)

const flashStatus = (msg: string) => {
  statusMsg.value = msg
  errorMsg.value = ""
  setTimeout(() => {
    if (statusMsg.value === msg) statusMsg.value = ""
  }, 3200)
}

/** toast 文案：外部（载入人设）错误优先于组件自身的局部提示 */
const toastText = computed(() => {
  if (props.faceActionError) return `⚠️ ${props.faceActionError}`
  if (errorMsg.value) return `⚠️ ${errorMsg.value}`
  return statusMsg.value
})

const visibleFaces = computed<FacePersona[]>(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return items.value
  return items.value.filter(face => {
    if (String(face.name || "").toLowerCase().includes(q)) return true
    if (String(face.note || "").toLowerCase().includes(q)) return true
    return (face.tags || []).some(tag => String(tag || "").toLowerCase().includes(q))
  })
})

// ==================== 封面缩略点条（上限即 MAX_IMAGES=5，故直接逐张出点，无折叠分支） ====================
const dotUrls = (face: FacePersona): string[] => face.media_urls || []

const visibleTags = (face: FacePersona): string[] => (face.tags || []).slice(0, 3)
const extraTagCount = (face: FacePersona): number =>
  Math.max(0, (face.tags || []).length - 3)

const faceSrc = (mediaUrl: string): string =>
  mediaUrl ? `${props.apiBase}${mediaUrl}` : ""

// ==================== 抽屉状态 ====================
const drawerOpen = ref(false)
const drawerMode = ref<"create" | "edit">("create")
const editingId = ref("")
const drawerErrorMsg = ref("")
const uploading = ref(false)
const imageInputRef = ref<HTMLInputElement | null>(null)
const previewUrls = ref<Record<string, string>>({})
const draft = ref<{
  name: string
  note: string
  tagsText: string
  favorite: boolean
  default_unlock_hairstyle: boolean
  images: string[]
}>({
  name: "",
  note: "",
  tagsText: "",
  favorite: false,
  default_unlock_hairstyle: false,
  images: [],
})

const thumbSrc = (filename: string): string =>
  previewUrls.value[filename] || `${props.apiBase}/api/faces/images/${filename}`

const resetDraft = () => {
  draft.value = {
    name: "",
    note: "",
    tagsText: "",
    favorite: false,
    default_unlock_hairstyle: false,
    images: [],
  }
  previewUrls.value = {}
  drawerErrorMsg.value = ""
}

const openCreateDrawer = () => {
  resetDraft()
  drawerMode.value = "create"
  editingId.value = ""
  drawerOpen.value = true
  errorMsg.value = ""
}

const openEditDrawer = (face: FacePersona) => {
  resetDraft()
  drawerMode.value = "edit"
  editingId.value = face.id
  draft.value = {
    name: face.name || "",
    note: face.note || "",
    tagsText: (face.tags || []).join(", "),
    favorite: Boolean(face.favorite),
    default_unlock_hairstyle: Boolean(face.default_unlock_hairstyle),
    images: [...(face.images || [])],
  }
  drawerOpen.value = true
  errorMsg.value = ""
}

// ==================== 通用请求辅助 ====================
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

const applyFaces = (list: FacePersona[] | undefined) => {
  items.value = Array.isArray(list) ? list : []
  emit("faces-updated", items.value)
}

const readFileAsDataUrl = (file: File): Promise<string> =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ""))
    reader.onerror = () => reject(new Error("本地读取图片失败"))
    reader.readAsDataURL(file)
  })

// ==================== 图片上传（单张 < 15MB，仅 JPG/PNG/WebP） ====================
const triggerImagePick = () => {
  if (uploading.value || draft.value.images.length >= MAX_IMAGES) return
  imageInputRef.value?.click()
}

const handleImagePicked = async (event: Event) => {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ""
  if (files.length === 0) return

  drawerErrorMsg.value = ""
  uploading.value = true
  try {
    for (const file of files) {
      if (draft.value.images.length >= MAX_IMAGES) {
        drawerErrorMsg.value = `人脸图片最多 ${MAX_IMAGES} 张`
        break
      }
      if (!ALLOWED_MIME.includes(file.type)) {
        drawerErrorMsg.value = "仅支持 JPG / PNG / WebP 人脸图片"
        continue
      }
      if (file.size > MAX_IMAGE_BYTES) {
        drawerErrorMsg.value = "人脸图片体积超过 15MB 上限"
        continue
      }
      const dataUrl = await readFileAsDataUrl(file)
      const res = await fetch(`${props.apiBase}/api/faces/images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_data_url: dataUrl }),
      })
      if (!res.ok) {
        drawerErrorMsg.value = await readErrorDetail(res, "人脸图片上传失败")
        continue
      }
      const data = await res.json()
      const filename = String(data?.filename || "")
      if (!filename) {
        drawerErrorMsg.value = "人脸图片上传返回缺少文件名"
        continue
      }
      previewUrls.value = { ...previewUrls.value, [filename]: dataUrl }
      draft.value.images = [...draft.value.images, filename]
    }
  } catch (err: any) {
    drawerErrorMsg.value = `上传失败：${err?.message || err}`
  } finally {
    uploading.value = false
  }
}

const removeDraftImage = (index: number) => {
  draft.value.images = draft.value.images.filter((_, i) => i !== index)
}

const setCover = (index: number) => {
  if (index <= 0 || index >= draft.value.images.length) return
  const next = [...draft.value.images]
  const [picked] = next.splice(index, 1)
  next.unshift(picked)
  draft.value.images = next
}

const moveLeft = (index: number) => {
  if (index <= 0 || index >= draft.value.images.length) return
  const next = [...draft.value.images]
  const tmp = next[index - 1]
  next[index - 1] = next[index]
  next[index] = tmp
  draft.value.images = next
}

// ==================== 保存 / 删除 / 星标 ====================
const parseTags = (raw: string): string[] => {
  const out: string[] = []
  for (const piece of String(raw || "").split(/[,，、]/)) {
    const tag = piece.trim().slice(0, MAX_TAG_LEN)
    if (tag && !out.includes(tag)) out.push(tag)
  }
  return out
}

const submitDrawer = async () => {
  if (busy.value) return
  const name = draft.value.name.trim()
  const note = draft.value.note.trim()
  const tags = parseTags(draft.value.tagsText)

  if (!name) {
    drawerErrorMsg.value = "人设名称不能为空"
    return
  }
  if (name.length > MAX_NAME_LEN) {
    drawerErrorMsg.value = `人设名称最多 ${MAX_NAME_LEN} 个字`
    return
  }
  if (note.length > MAX_NOTE_LEN) {
    drawerErrorMsg.value = `人设备注最多 ${MAX_NOTE_LEN} 个字`
    return
  }
  if (tags.length > MAX_TAGS) {
    drawerErrorMsg.value = `人设标签最多 ${MAX_TAGS} 个`
    return
  }
  if (draft.value.images.length === 0) {
    drawerErrorMsg.value = "请至少上传 1 张人脸图片"
    return
  }
  if (draft.value.images.length > MAX_IMAGES) {
    drawerErrorMsg.value = `人脸图片最多 ${MAX_IMAGES} 张`
    return
  }

  drawerErrorMsg.value = ""
  busy.value = true
  try {
    const payload = {
      name,
      note,
      tags,
      favorite: Boolean(draft.value.favorite),
      default_unlock_hairstyle: Boolean(draft.value.default_unlock_hairstyle),
      images: draft.value.images,
    }
    const isEdit = drawerMode.value === "edit" && Boolean(editingId.value)
    const res = await fetch(
      isEdit
        ? `${props.apiBase}/api/faces/${encodeURIComponent(editingId.value)}`
        : `${props.apiBase}/api/faces`,
      {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    )
    if (!res.ok) {
      drawerErrorMsg.value = await readErrorDetail(res, "保存失败")
      return
    }
    const data = await res.json()
    applyFaces(data?.faces)
    drawerOpen.value = false
    flashStatus(`✅ 已保存人设「${name}」`)
  } catch (err: any) {
    drawerErrorMsg.value = `网络异常：${err?.message || err}`
  } finally {
    busy.value = false
  }
}

const deleteFace = async (face: FacePersona) => {
  if (confirmDeleteId.value !== face.id) {
    confirmDeleteId.value = face.id
    return
  }
  if (busy.value) return
  busy.value = true
  errorMsg.value = ""
  try {
    const res = await fetch(`${props.apiBase}/api/faces/${encodeURIComponent(face.id)}`, {
      method: "DELETE",
    })
    if (!res.ok) {
      errorMsg.value = await readErrorDetail(res, "删除失败")
      return
    }
    const data = await res.json()
    applyFaces(data?.faces)
    confirmDeleteId.value = ""
    if (editingId.value === face.id) drawerOpen.value = false
    flashStatus(`🗑️ 已删除人设「${face.name || face.id}」`)
  } catch (err: any) {
    errorMsg.value = `网络异常：${err?.message || err}`
  } finally {
    busy.value = false
  }
}

const toggleFavorite = async (face: FacePersona) => {
  if (busy.value) return
  busy.value = true
  errorMsg.value = ""
  try {
    const res = await fetch(`${props.apiBase}/api/faces/${encodeURIComponent(face.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favorite: !face.favorite }),
    })
    if (!res.ok) {
      errorMsg.value = await readErrorDetail(res, "星标更新失败")
      return
    }
    const data = await res.json()
    applyFaces(data?.faces)
  } catch (err: any) {
    errorMsg.value = `网络异常：${err?.message || err}`
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="fv-root">
    <!-- 工具条 -->
    <div class="fv-toolbar">
      <div class="fv-tb-left">
        <span class="fv-meta-pill">👤 脸模人设 · 共 {{ items.length }} 个</span>
        <button type="button" class="fv-btn primary" @click="openCreateDrawer">＋ 新建人设</button>
      </div>
      <div class="fv-search-box">
        <span>🔍</span>
        <input v-model="searchQuery" type="text" class="fv-search-input"
          placeholder="搜索人设名称 / 备注 / 标签…" />
        <button v-if="searchQuery" type="button" class="fv-clear-x" @click="searchQuery = ''">×</button>
      </div>
    </div>

    <div v-if="faceActionError || statusMsg || errorMsg" class="fv-toast"
      :class="{ err: !!faceActionError || !!errorMsg }"
      @click="faceActionError && emit('clear-face-action-error')">
      <span class="fv-toast-text">{{ toastText }}</span>
      <button v-if="faceActionError" type="button" class="fv-toast-x" title="关闭提示"
        @click.stop="emit('clear-face-action-error')">×</button>
    </div>

    <!-- 主体：卡片网格 + 右侧抽屉 -->
    <div class="fv-body">
      <div class="fv-grid-wrap">
        <div v-if="visibleFaces.length === 0" class="fv-empty">
          {{ searchQuery ? "没有匹配的人设，换个关键词试试。" : "还没有人设，点「＋ 新建人设」把锁脸概念图存成第一个脸模。" }}
        </div>
        <div v-else class="fv-card-grid">
          <article v-for="face in visibleFaces" :key="face.id" class="fv-card">
            <div class="fv-cover">
              <img v-if="(face.media_urls || []).length > 0" :src="faceSrc(face.media_urls[0])"
                :alt="face.name" />
              <div v-else class="fv-cover-empty">👤</div>

              <span v-if="activeFaceId === face.id" class="fv-bound">已载入</span>
              <button type="button" class="fv-star" :class="{ on: face.favorite }"
                :title="face.favorite ? '取消星标' : '加星标（置顶排序）'"
                @click.stop="toggleFavorite(face)">
                {{ face.favorite ? "⭐" : "☆" }}
              </button>

              <div class="fv-dots">
                <span v-for="(url, i) in dotUrls(face)" :key="url + i" class="fv-dot"
                  :class="{ cover: i === 0 }"></span>
              </div>
            </div>

            <div class="fv-name" :title="face.name">{{ face.name }}</div>
            <div class="fv-note" :title="face.note">{{ face.note || "未填写备注" }}</div>
            <div class="fv-tags">
              <span v-for="tag in visibleTags(face)" :key="tag" class="fv-tag">{{ tag }}</span>
              <span v-if="extraTagCount(face) > 0" class="fv-tag more">+{{ extraTagCount(face) }}</span>
            </div>

            <div class="fv-acts">
              <button type="button" class="fv-act apply" title="把这人设的锁脸参考图载入左栏垫图"
                @click.stop="emit('load-face', face)">⚡️载入</button>
              <button type="button" class="fv-act edit" @click.stop="openEditDrawer(face)">✏️编辑</button>
              <button type="button" class="fv-act del" :class="{ confirm: confirmDeleteId === face.id }"
                :title="confirmDeleteId === face.id ? '再次点击确认删除' : '删除这个人设'"
                @click.stop="deleteFace(face)">
                {{ confirmDeleteId === face.id ? "✓" : "🗑" }}
              </button>
            </div>
          </article>
        </div>
      </div>

      <!-- 编辑 / 新建抽屉 -->
      <Transition name="fv-drawer">
        <aside v-if="drawerOpen" class="fv-drawer">
          <div class="fv-drawer-hd">
            <span>{{ drawerMode === "create" ? "＋ 新建脸模人设" : "✏️ 编辑脸模人设" }}</span>
            <button type="button" class="fv-clear-x" title="关闭" @click="drawerOpen = false">×</button>
          </div>

          <div class="fv-drawer-body">
            <div class="fv-field">
              <label>人设名称 *（≤32 字）</label>
              <input v-model="draft.name" type="text" class="fv-input" maxlength="32"
                placeholder="如：小美 / 冷脸通勤姐姐" />
            </div>

            <div class="fv-field ta">
              <label>备注（≤120 字）</label>
              <textarea v-model="draft.note" rows="4" class="fv-input fv-ta" maxlength="120"
                placeholder="记录骨相、脸型、妆容特征，方便下次直接复用"></textarea>
            </div>

            <div class="fv-field">
              <label>标签（逗号分隔，≤6 个）</label>
              <input v-model="draft.tagsText" type="text" class="fv-input"
                placeholder="如：鹅蛋脸, 冷白皮, 通勤" />
            </div>

            <div class="fv-toggles">
              <label class="fv-toggle">
                <input v-model="draft.favorite" type="checkbox" />
                <span>⭐ 星标置顶</span>
              </label>
              <label class="fv-toggle" title="勾选后仅锁五官骨相，允许发型随场景自然变化">
                <input v-model="draft.default_unlock_hairstyle" type="checkbox" />
                <span>仅锁五官</span>
              </label>
            </div>

            <div class="fv-img-area">
              <button type="button" class="fv-img-upload"
                :disabled="uploading || draft.images.length >= MAX_IMAGES" @click="triggerImagePick">
                <span class="fv-upload-main">
                  {{ uploading ? "上传中…" : (draft.images.length >= MAX_IMAGES ? "已达 5 张上限" : "＋ 上传人脸图") }}
                </span>
                <span class="fv-upload-sub">JPG / PNG / WebP · 单张 ≤ 15MB · 最多 5 张</span>
              </button>
              <input ref="imageInputRef" type="file" multiple accept="image/jpeg,image/png,image/webp"
                style="display: none" @change="handleImagePicked" />

              <div class="fv-thumbs">
                <div v-for="(filename, idx) in draft.images" :key="filename" class="fv-thumb">
                  <img :src="thumbSrc(filename)" :alt="`人脸图 ${idx + 1}`" />
                  <span v-if="idx === 0" class="fv-thumb-cover-tag">封面</span>
                  <div class="fv-thumb-ops">
                    <button v-if="idx > 0" type="button" title="设为封面" @click="setCover(idx)">封</button>
                    <button v-if="idx > 0" type="button" title="左移一位" @click="moveLeft(idx)">◀</button>
                    <button type="button" title="删除这张图" @click="removeDraftImage(idx)">×</button>
                  </div>
                </div>
              </div>
            </div>

            <div v-if="drawerErrorMsg" class="fv-drawer-err">⚠️ {{ drawerErrorMsg }}</div>
          </div>

          <div class="fv-drawer-ft">
            <button type="button" class="fv-btn ghost" @click="drawerOpen = false">取消</button>
            <button type="button" class="fv-btn primary" :disabled="busy || uploading" @click="submitDrawer">
              {{ busy ? "保存中…" : "💾 保存" }}
            </button>
          </div>
        </aside>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.fv-root {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ==================== 工具条 ==================== */
.fv-toolbar {
  padding: 10px 18px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.fv-tb-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
}

.fv-meta-pill {
  font-size: 0.72rem;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.3);
  padding: 3px 9px;
  border-radius: 999px;
  font-weight: 600;
  white-space: nowrap;
}

.fv-btn {
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.73rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}

.fv-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec);
}

.fv-btn.ghost:hover {
  background: rgba(99, 102, 241, 0.25);
  border-color: rgba(129, 140, 248, 0.55);
  color: #ffffff;
}

.fv-btn.primary {
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  border-color: rgba(129, 140, 248, 0.65);
  color: #ffffff;
}

.fv-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.fv-search-box {
  width: 260px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 9px;
  background: var(--bg-input);
  border: 1px solid rgba(226, 232, 240, 0.16);
  flex-shrink: 0;
}

.fv-search-input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  color: #ffffff;
  font-size: 0.74rem;
  outline: none;
}

.fv-clear-x {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 1rem;
  cursor: pointer;
}

/* ==================== 提示条 ==================== */
.fv-toast {
  padding: 6px 18px;
  background: rgba(16, 185, 129, 0.16);
  border-bottom: 1px solid rgba(16, 185, 129, 0.32);
  color: #d1fae5;
  font-size: 0.73rem;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.fv-toast-text {
  flex: 1;
  min-width: 0;
}

.fv-toast-x {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font-size: 0.9rem;
  line-height: 1;
  cursor: pointer;
}

.fv-toast-x:hover {
  background: rgba(255, 255, 255, 0.16);
}

.fv-toast.err {
  background: rgba(244, 63, 94, 0.18);
  border-bottom-color: rgba(244, 63, 94, 0.4);
  color: #fecdd3;
}

/* ==================== 主体 ==================== */
.fv-body {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.fv-grid-wrap {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 18px;
}

.fv-empty {
  font-size: 0.78rem;
  color: var(--text-muted);
  padding: 6px 2px;
}

.fv-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}

/* ==================== 卡片 ==================== */
.fv-card {
  position: relative;
  border-radius: 11px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-card);
  padding: 10px 11px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.fv-cover {
  position: relative;
  aspect-ratio: 4 / 5;
  border-radius: 8px;
  overflow: hidden;
  background: rgba(15, 23, 42, 0.55);
}

.fv-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.fv-cover-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.4rem;
  color: var(--text-muted);
}

.fv-bound {
  position: absolute;
  left: 5px;
  top: 4px;
  font-size: 0.58rem;
  font-weight: 700;
  color: #ffffff;
  background: rgba(99, 102, 241, 0.82);
  border-radius: 999px;
  padding: 1px 6px;
}

.fv-star {
  position: absolute;
  right: 5px;
  top: 3px;
  border: none;
  background: rgba(15, 23, 42, 0.5);
  border-radius: 999px;
  width: 20px;
  height: 20px;
  line-height: 1;
  font-size: 0.72rem;
  color: var(--text-sec);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}

.fv-star.on {
  color: #fde047;
}

/* 缩略点条：bottom 6px 居中，最多 5 点 */
.fv-dots {
  position: absolute;
  left: 50%;
  bottom: 6px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 6px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.55);
}

.fv-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: rgba(226, 232, 240, 0.55);
}

.fv-dot.cover {
  background: #ffffff;
}

.fv-name {
  font-size: 0.8rem;
  font-weight: 700;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fv-note {
  font-size: 0.68rem;
  line-height: 1.35;
  color: var(--text-sec);
  display: -webkit-box;
  -webkit-line-clamp: 1;
  line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.fv-tags {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 18px;
  overflow: hidden;
}

.fv-tag {
  font-size: 0.62rem;
  line-height: 1;
  padding: 2px 5px;
  border-radius: 999px;
  background: rgba(99, 102, 241, 0.18);
  border: 1px solid rgba(129, 140, 248, 0.32);
  color: #c7d2fe;
  white-space: nowrap;
}

.fv-tag.more {
  background: transparent;
  border-color: transparent;
  color: var(--text-muted);
}

.fv-acts {
  display: flex;
  align-items: center;
  gap: 6px;
}

.fv-act {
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
  overflow: hidden;
  white-space: nowrap;
}

.fv-act.apply {
  width: 52px;
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  border-color: rgba(129, 140, 248, 0.65);
  color: #ffffff;
}

.fv-act.edit {
  width: 44px;
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec);
}

.fv-act.edit:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.16);
}

.fv-act.del {
  width: 28px;
  background: transparent;
  border-color: rgba(244, 63, 94, 0.45);
  color: #fecdd3;
  font-size: 0.7rem;
}

.fv-act.del.confirm {
  background: rgba(244, 63, 94, 0.28);
  border-color: rgba(244, 63, 94, 0.8);
  color: #ffffff;
}

/* ==================== 抽屉（360 / 40 / 12·14 / 48） ==================== */
.fv-drawer {
  width: 360px;
  flex-shrink: 0;
  border-left: 1px solid var(--border-subtle);
  background: rgba(25, 33, 49, 0.96);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.fv-drawer-hd {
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

.fv-drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.fv-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  height: 52px;
}

.fv-field.ta {
  height: auto;
}

.fv-field label {
  height: 16px;
  line-height: 16px;
  font-size: 0.69rem;
  color: var(--text-sec);
  font-weight: 600;
}

.fv-input {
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

.fv-input:focus {
  border-color: var(--accent-bright);
}

.fv-ta {
  height: auto;
  resize: vertical;
  line-height: 1.48;
}

.fv-toggles {
  display: flex;
  align-items: center;
  gap: 14px;
  height: 22px;
}

.fv-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.69rem;
  color: var(--text-sec);
  cursor: pointer;
  user-select: none;
}

.fv-toggle input {
  accent-color: var(--accent);
  cursor: pointer;
}

/* 图区：上传条 72px + 5 个 56×56 缩略（gap 6px） */
.fv-img-area {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fv-img-upload {
  height: 72px;
  border-radius: 9px;
  border: 1px dashed rgba(129, 140, 248, 0.45);
  background: rgba(35, 44, 64, 0.6);
  color: var(--text-sec);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
}

.fv-img-upload:hover:not(:disabled) {
  border-color: rgba(129, 140, 248, 0.8);
  background: rgba(45, 58, 84, 0.85);
}

.fv-img-upload:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.fv-upload-main {
  font-size: 0.74rem;
  font-weight: 700;
  color: #ffffff;
}

.fv-upload-sub {
  font-size: 0.63rem;
  color: var(--text-muted);
}

.fv-thumbs {
  display: flex;
  gap: 6px;
}

.fv-thumb {
  position: relative;
  width: 56px;
  height: 56px;
  border-radius: 7px;
  overflow: hidden;
  border: 1px solid var(--border-subtle);
  background: rgba(15, 23, 42, 0.55);
  flex-shrink: 0;
}

.fv-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.fv-thumb-cover-tag {
  position: absolute;
  left: 0;
  top: 0;
  font-size: 0.52rem;
  line-height: 1;
  padding: 1px 4px;
  color: #ffffff;
  background: rgba(99, 102, 241, 0.85);
  border-bottom-right-radius: 5px;
}

.fv-thumb-ops {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 1px;
  background: rgba(15, 23, 42, 0.62);
}

.fv-thumb-ops button {
  border: none;
  background: transparent;
  color: #ffffff;
  font-size: 0.56rem;
  line-height: 1;
  padding: 1px 2px;
  cursor: pointer;
  border-radius: 3px;
}

.fv-thumb-ops button:hover {
  background: rgba(255, 255, 255, 0.18);
}

.fv-drawer-err {
  font-size: 0.7rem;
  line-height: 1.4;
  color: #fecdd3;
  background: rgba(244, 63, 94, 0.16);
  border: 1px solid rgba(244, 63, 94, 0.38);
  border-radius: 8px;
  padding: 6px 8px;
}

.fv-drawer-ft {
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
.fv-drawer-enter-active,
.fv-drawer-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}

.fv-drawer-enter-from,
.fv-drawer-leave-to {
  opacity: 0;
  transform: translateX(4px);
}
</style>

<script setup lang="ts">
/**
 * 04 卡片里的人设库浮层。
 * - 单击人设 → 载入为当前垫图（emit load-face）
 * - 💾 把当前垫图另存为新的人设（emit faces-updated）
 * - 📁 打开完整人设库（emit open-face-library）
 * Esc / 点击外部由本组件自行接管并 stopPropagation，避免触发 App.vue 的全局 Esc。
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import type { FacePersona } from "./FaceVaultView.vue"

const props = defineProps<{
  open: boolean
  apiBase: string
  faces: FacePersona[]
  activeFaceId?: string
  /** 当前垫图（Data URL 或 /media 相对路径） */
  refImages: string[]
  /** 新建人设时默认写入 unlock_hairstyle */
  defaultUnlockHairstyle?: boolean
}>()

const emit = defineEmits<{
  (e: "load-face", face: FacePersona): void
  (e: "faces-updated"): void
  (e: "open-face-library"): void
  (e: "close"): void
}>()

const MAX_VISIBLE = 6

const rootEl = ref<HTMLElement | null>(null)
/** 控制 .fv-save-row 输入行显隐，只由 beginSave / cancelSave / 保存成功决定 */
const saveRowOpen = ref(false)
/** 异步提交中状态，只用于防重入与按钮 disabled */
const submitting = ref(false)
const saveName = ref("")
const nameInputEl = ref<HTMLInputElement | null>(null)
const msg = ref("")
const isErr = ref(false)

const visibleFaces = computed<FacePersona[]>(() => {
  const list = Array.isArray(props.faces) ? props.faces : []
  return list.slice(0, MAX_VISIBLE)
})

const coverOf = (face: FacePersona): string => {
  const urls = Array.isArray(face.media_urls) ? face.media_urls : []
  if (urls.length > 0) return `${props.apiBase}${urls[0]}`
  // 兜底：images 里存的是裸文件名，必须拼回 /api/faces/images/<filename>
  const filenames = Array.isArray(face.images) ? face.images : []
  if (filenames.length > 0) return `${props.apiBase}/api/faces/images/${filenames[0]}`
  return ""
}

const flash = (text: string, err = false) => {
  msg.value = text
  isErr.value = err
  window.setTimeout(() => {
    if (msg.value === text) msg.value = ""
  }, 2600)
}

/** 后端业务错误原文直出（违禁词 / 体积 / 数量限制等） */
const readDetail = async (res: Response, fallback: string): Promise<string> => {
  try {
    const data = await res.json()
    const detail = data?.detail || data?.message || ""
    // FastAPI 422 的 detail 是数组：只取第一条 msg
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

const pick = (face: FacePersona) => {
  emit("load-face", face)
}

// ==================== 另存当前垫图为新的人设 ====================
const beginSave = () => {
  if (props.refImages.length === 0) {
    flash("先上传垫图，再存为人设。", true)
    return
  }
  if (props.refImages.length > 5) {
    flash("人设最多保存 5 张垫图。", true)
    return
  }
  saveRowOpen.value = true
  submitting.value = false
  saveName.value = ""
  requestAnimationFrame(() => nameInputEl.value?.focus())
}

const cancelSave = () => {
  saveRowOpen.value = false
  saveName.value = ""
  submitting.value = false
}

const toDataUrl = async (url: string): Promise<string> => {
  const raw = String(url || "").trim()
  if (!raw) throw new Error("空图片地址")
  if (raw.startsWith("data:")) return raw
  const target = /^https?:\/\//i.test(raw) ? raw : `${props.apiBase}${raw}`
  const res = await fetch(target)
  if (!res.ok) throw new Error(`读取垫图失败（${res.status}）`)
  const blob = await res.blob()
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ""))
    reader.onerror = () => reject(new Error("垫图转码失败"))
    reader.readAsDataURL(blob)
  })
}

const confirmSave = async () => {
  if (submitting.value) return
  if (props.refImages.length === 0) return
  const name = saveName.value.trim()
  if (!name) {
    flash("给人设起个名字吧", true)
    return
  }
  if (name.length > 32) {
    flash("人设名称最多 32 个字", true)
    return
  }
  submitting.value = true
  try {
    // 后端 images 字段存的是已落盘的文件名 → 先逐张上传拿 filename
    const filenames: string[] = []
    for (const url of props.refImages) {
      const dataUrl = await toDataUrl(url)
      const uploaded = await fetch(`${props.apiBase}/api/faces/images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_data_url: dataUrl }),
      })
      if (!uploaded.ok) {
        flash(await readDetail(uploaded, "垫图上传失败"), true)
        return
      }
      const payload = await uploaded.json()
      const filename = String(payload?.filename || "")
      if (!filename) {
        flash("垫图上传未返回文件名", true)
        return
      }
      filenames.push(filename)
    }

    const created = await fetch(`${props.apiBase}/api/faces`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        images: filenames,
        note: "",
        tags: [],
        favorite: false,
        default_unlock_hairstyle: Boolean(props.defaultUnlockHairstyle),
      }),
    })
    if (!created.ok) {
      flash(await readDetail(created, "保存失败"), true)
      return
    }
    cancelSave()
    flash(`✅ 已存为人设「${name}」`)
    // POST /api/faces 返回最新 faces，通知 App.vue 刷新全局人设列表
    emit("faces-updated")
  } catch (err: any) {
    flash(`网络异常：${err?.message || err}`, true)
  } finally {
    // 只复位提交态：失败时输入行与用户已填名称必须保留
    submitting.value = false
  }
}

// ==================== Esc / 点击外部 ====================
const onKeydown = (event: KeyboardEvent) => {
  if (!props.open) return
  if (event.key !== "Escape") return
  event.stopPropagation()
  event.preventDefault()
  if (saveRowOpen.value) {
    // 提交中忽略 Esc：请求仍在飞行，此时取消会把 submitting 复位、造成二次提交
    if (!submitting.value) cancelSave()
    return
  }
  emit("close")
}

const onMousedown = (event: MouseEvent) => {
  if (!props.open) return
  const target = event.target as Node | null
  if (!target) return
  if (rootEl.value && rootEl.value.contains(target)) return
  const el = event.target as HTMLElement | null
  if (el && typeof el.closest === "function" && el.closest(".face-vault-trigger-btn")) return
  emit("close")
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown, true)
  window.addEventListener("mousedown", onMousedown)
})

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown, true)
  window.removeEventListener("mousedown", onMousedown)
})
</script>

<template>
  <div ref="rootEl" class="fv-popover" @click.stop>
    <Transition name="dropdown-fade">
      <div v-if="open" class="fv-panel">
        <div class="fv-hd">
          <span class="fv-title">👤 人设库 ({{ faces.length }})</span>
          <button v-if="!saveRowOpen" type="button" class="fv-save-btn" :disabled="refImages.length === 0"
            :title="refImages.length === 0 ? '先上传垫图' : '把当前垫图存为新的人设'" @click.stop="beginSave">
            💾 存为人设
          </button>
        </div>

        <!-- 另存为 -->
        <div v-show="saveRowOpen" class="fv-save-row" :class="{ 'is-busy': submitting }">
          <input ref="nameInputEl" v-model="saveName" type="text" class="fv-save-input" maxlength="32"
            placeholder="人设名字（≤32 字）" :disabled="submitting" @keydown.enter.stop.prevent="confirmSave"
            @keydown.esc.stop.prevent="cancelSave" />
          <button type="button" class="fv-mini primary" :disabled="submitting" @click.stop="confirmSave">存</button>
          <button type="button" class="fv-mini" :disabled="submitting" @click.stop="cancelSave">取消</button>
        </div>

        <!-- 列表 -->
        <div class="fv-list">
          <div v-if="visibleFaces.length === 0" class="fv-empty">
            还没有人设。上传垫图后点「💾 存为人设」，或在人设库新建。
          </div>
          <button v-for="face in visibleFaces" :key="face.id" type="button"
            :class="['fv-item', { active: activeFaceId === face.id }]" @click.stop="pick(face)">
            <span class="fv-item-cover">
              <img v-if="coverOf(face)" :src="coverOf(face)" alt="" />
              <span v-else>👤</span>
            </span>
            <span class="fv-item-text">
              <span class="fv-item-name">
                <span v-if="face.favorite" class="fv-star">⭐</span>{{ face.name }}
              </span>
              <span class="fv-item-sub">
                {{ face.images.length }} 张 · {{ face.default_unlock_hairstyle ? "解锁发型" : "锁定发型" }}
              </span>
            </span>
            <span v-if="activeFaceId === face.id" class="fv-item-dot">●</span>
          </button>
        </div>

        <div v-if="msg" class="fv-msg" :class="{ err: isErr }">{{ msg }}</div>

        <div class="fv-ft">
          <button type="button" class="fv-ft-btn" @click.stop="emit('open-face-library')">📁 管理人设库</button>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.fv-popover {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 6px);
  z-index: 96;
  pointer-events: none;
}

.fv-panel {
  pointer-events: auto;
  max-height: min(300px, 34vh);
  overflow-y: auto;
  padding: 9px 10px 8px;
  border-radius: 12px;
  background: rgba(24, 32, 48, 0.97);
  border: 1px solid rgba(129, 140, 248, 0.45);
  box-shadow: 0 16px 36px rgba(5, 9, 18, 0.6);
  backdrop-filter: blur(18px);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.fv-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.fv-title {
  font-size: 0.71rem;
  font-weight: 700;
  color: var(--text-sec);
  white-space: nowrap;
}

.fv-save-btn {
  height: 20px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-sec);
  font-size: 0.66rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}

.fv-save-btn:hover:not(:disabled) {
  background: rgba(99, 102, 241, 0.3);
  border-color: rgba(129, 140, 248, 0.6);
  color: #ffffff;
}

.fv-save-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* 另存为：单行内联输入 */
.fv-save-row {
  display: flex;
  align-items: center;
  gap: 5px;
}

/* 提交中：输入框与「存 / 取消」整体降透明，禁止点击 */
.fv-save-row.is-busy .fv-save-input,
.fv-save-row.is-busy .fv-mini {
  opacity: 0.55;
  cursor: not-allowed;
}

.fv-save-input {
  flex: 1;
  min-width: 0;
  height: 22px;
  box-sizing: border-box;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid rgba(129, 140, 248, 0.5);
  background: var(--bg-input);
  color: #ffffff;
  font-family: inherit;
  font-size: 0.7rem;
  outline: none;
}

.fv-mini {
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid rgba(226, 232, 240, 0.18);
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-sec);
  font-size: 0.66rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.fv-mini.primary {
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  border-color: rgba(129, 140, 248, 0.65);
  color: #ffffff;
}

/* 列表：6 × 34px */
.fv-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.fv-empty {
  font-size: 0.68rem;
  line-height: 1.45;
  color: var(--text-muted);
  padding: 3px 2px;
}

.fv-item {
  height: 34px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 7px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  text-align: left;
  min-width: 0;
}

.fv-item:hover {
  background: rgba(255, 255, 255, 0.07);
}

.fv-item.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.3);
}

.fv-item-cover {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  overflow: hidden;
  flex-shrink: 0;
  background: rgba(255, 255, 255, 0.08);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.8rem;
}

.fv-item-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.fv-item-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.fv-item-name {
  font-size: 0.72rem;
  font-weight: 700;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fv-star {
  margin-right: 2px;
}

.fv-item-sub {
  font-size: 0.62rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fv-item-dot {
  font-size: 0.6rem;
  color: #a5b4fc;
  flex-shrink: 0;
}

.fv-msg {
  font-size: 0.66rem;
  line-height: 1.4;
  color: #d1fae5;
  background: rgba(16, 185, 129, 0.16);
  border-radius: 6px;
  padding: 4px 7px;
  word-break: break-word;
}

.fv-msg.err {
  color: #fecdd3;
  background: rgba(244, 63, 94, 0.18);
}

.fv-ft {
  border-top: 1px solid rgba(226, 232, 240, 0.12);
  padding-top: 6px;
}

.fv-ft-btn {
  width: 100%;
  height: 22px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-sec);
  font-size: 0.68rem;
  font-weight: 700;
  cursor: pointer;
}

.fv-ft-btn:hover {
  background: rgba(99, 102, 241, 0.26);
  color: #ffffff;
}
</style>

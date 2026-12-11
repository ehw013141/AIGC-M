<script setup lang="ts">
/* ==========================================================================
 * Phase 3B ②：作品 → 风格包封面选择器（锚点 11）
 *
 * 契约：GET /api/packs?include_disabled=true、POST /api/packs/{id}/cover/from-gallery
 *       请求体仅内部坐标 {date_folder, filename}（绝无本地上传 / 外部 URL 入口）
 * 行为：应用成功后用新 cover_url 拼 ?v= 破缓存，并 toast 反馈。
 * ========================================================================== */
import { onMounted, ref } from "vue"
import { createPacksApi } from "../api/packsApi"
import type { GalleryRef, PackSummary } from "../types/packs"

const props = defineProps<{
  apiBase: string
  galleryRef: GalleryRef
  sourceLabel?: string
}>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "applied", payload: { packId: string; packName: string; coverUrl: string | null }): void
}>()

const api = createPacksApi(props.apiBase)

const packs = ref<PackSummary[]>([])
const loading = ref(true)
const errorMsg = ref("")
const applyingId = ref("")
const donePack = ref<{ id: string; name: string } | null>(null)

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

const sourcePreview = () => {
  const folder = String(props.galleryRef.date_folder || "").replace(/\/+$/, "")
  const name = String(props.galleryRef.filename || "")
  const base = String(props.apiBase || "").replace(/\/+$/, "")
  return `${base}/api/gallery/file?date_folder=${encodeURIComponent(folder)}&filename=${encodeURIComponent(name)}`
}

const load = async () => {
  loading.value = true
  try {
    const data = await api.listPacks(true)
    packs.value = data.packs || []
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    loading.value = false
  }
}

const apply = async (pack: PackSummary) => {
  applyingId.value = pack.id
  errorMsg.value = ""
  try {
    const res = await api.coverFromGallery(pack.id, {
      date_folder: props.galleryRef.date_folder,
      filename: props.galleryRef.filename,
    })
    pack.cover_url = withCacheBust(res.cover_url)
    donePack.value = { id: pack.id, name: pack.manifest.name }
    emit("applied", {
      packId: pack.id,
      packName: pack.manifest.name,
      coverUrl: pack.cover_url,
    })
  } catch (e: any) {
    errorMsg.value = e?.message || String(e)
  } finally {
    applyingId.value = ""
  }
}

onMounted(load)
</script>

<template>
  <div class="pcp-overlay" @click.self="emit('close')">
    <div class="pcp-dialog">
      <header class="pcp-hd">
        <strong>🖼️ 设为风格包封面</strong>
        <button type="button" class="pcp-x" @click="emit('close')">✕</button>
      </header>

      <div class="pcp-source">
        <img :src="sourcePreview()" :alt="sourceLabel || '来源作品'" />
        <span class="pcp-source-label">{{ sourceLabel || galleryRef.filename }}</span>
      </div>

      <div v-if="errorMsg" class="pcp-alert err">⚠️ {{ errorMsg }}</div>
      <div v-if="donePack" class="pcp-alert ok">
        ✅ 已将封面写入「{{ donePack.name }}」
      </div>

      <div v-if="loading" class="pcp-empty">正在加载风格包…</div>
      <div v-else-if="packs.length === 0" class="pcp-empty">暂无风格包</div>

      <div v-else class="pcp-grid">
        <button v-for="p in packs" :key="p.id" type="button" class="pcp-pack"
          :class="{ 'is-active': applyingId === p.id || donePack?.id === p.id }" :disabled="applyingId !== ''"
          @click="apply(p)">
          <span class="pcp-pack-cover">
            <img v-if="absUrl(p.cover_url)" :src="absUrl(p.cover_url)" :alt="p.manifest.name" />
            <span v-else>🖼️</span>
          </span>
          <span class="pcp-pack-name" :title="p.manifest.name">{{ p.manifest.name }}</span>
          <span v-if="!p.manifest.enabled" class="pcp-pack-off">已停用</span>
          <span v-if="applyingId === p.id" class="pcp-pack-busy">写入中…</span>
        </button>
      </div>

      <footer class="pcp-ft">
        <button type="button" class="pcp-btn ghost" @click="emit('close')">关闭</button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.pcp-overlay {
  position: fixed;
  inset: 0;
  z-index: 82;
  background: rgba(8, 12, 20, 0.76);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.pcp-dialog {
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

.pcp-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #fff;
  font-size: 0.9rem;
}

.pcp-x {
  border: none;
  background: transparent;
  color: var(--text-muted, #94a3b8);
  font-size: 0.9rem;
  cursor: pointer;
}

.pcp-source {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px;
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.5);
}

.pcp-source img {
  width: 64px;
  height: 48px;
  object-fit: cover;
  border-radius: 7px;
  flex-shrink: 0;
}

.pcp-source-label {
  font-size: 0.72rem;
  color: var(--text-sec, #cbd5e1);
  word-break: break-all;
}

.pcp-alert {
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 0.75rem;
}

.pcp-alert.err {
  background: rgba(244, 63, 94, 0.16);
  border: 1px solid rgba(244, 63, 94, 0.36);
  color: #fecdd3;
}

.pcp-alert.ok {
  background: rgba(16, 185, 129, 0.16);
  border: 1px solid rgba(16, 185, 129, 0.34);
  color: #d1fae5;
}

.pcp-empty {
  padding: 26px 10px;
  text-align: center;
  font-size: 0.78rem;
  color: var(--text-muted, #94a3b8);
}

.pcp-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.pcp-pack {
  position: relative;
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

.pcp-pack:hover {
  border-color: rgba(129, 140, 248, 0.55);
}

.pcp-pack.is-active {
  border-color: #818cf8;
  background: rgba(99, 102, 241, 0.22);
}

.pcp-pack:disabled {
  cursor: not-allowed;
  opacity: 0.7;
}

.pcp-pack-cover {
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

.pcp-pack-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.pcp-pack-name {
  font-size: 0.73rem;
  font-weight: 700;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pcp-pack-off {
  position: absolute;
  top: 10px;
  right: 10px;
  font-size: 0.6rem;
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.8);
  color: #cbd5e1;
}

.pcp-pack-busy {
  position: absolute;
  inset: auto 7px 7px 7px;
  text-align: center;
  font-size: 0.66rem;
  padding: 2px 4px;
  border-radius: 6px;
  background: rgba(99, 102, 241, 0.85);
  color: #fff;
}

.pcp-ft {
  display: flex;
  justify-content: flex-end;
}

.pcp-btn {
  padding: 6px 13px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.76rem;
  font-weight: 700;
  cursor: pointer;
}

.pcp-btn.ghost {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.16);
  color: var(--text-sec, #cbd5e1);
}

@media (prefers-reduced-motion: reduce) {
  .pcp-pack {
    transition-duration: 0.01ms;
  }
}
</style>

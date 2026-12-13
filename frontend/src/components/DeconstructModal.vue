<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { WARDROBE_SUB_TABS } from "../config/studioOptions"
import { compressDataUrlToThumb, compressImageFileToJpeg } from "../utils/imageUtils"
import type { WardrobeItem, WardrobeSlotKey } from "../prompt/builders/photography/wardrobe"
import type { GroupedAssetGroup } from "./GroupedAssetView.vue"

const props = defineProps<{
  open: boolean
  apiBase: string
  styleId: string
  initialTab: "image" | "text" | "scene"
  initialSlot: WardrobeSlotKey
  sceneGroups: GroupedAssetGroup[]
}>()

const emit = defineEmits<{
  (e: "close"): void
  (e: "wardrobe-batch-saved", payload: {
    slots: any
    categories?: any
    saved?: Array<{ slot: WardrobeSlotKey; item: WardrobeItem }>
    equipNow: boolean
  }): void
  (e: "wardrobe-item-saved", payload: {
    slot: WardrobeSlotKey
    item: WardrobeItem
    slots: any
    categories?: any
  }): void
  (e: "scene-saved", payload: {
    groups: any
    item: any
    applyNow: boolean
    label: string
  }): void
  (e: "gateway-used"): void
  /** Phase 3B：解构确认入库统一只写 Vault */
  (e: "vault-saved", payload: { kind: "item" | "scene"; count: number }): void
  /** 一键跳转到资产中心 · 全局仓库作用域 */
  (e: "open-vault"): void
}>()

// ==================== 弹窗内部草稿状态（完全内聚） ====================
const deconstructTab = ref<"image" | "text" | "scene">("image")
const sceneDeconMode = ref<"image" | "text">("image")
/** 场景图像来源：实景照片（默认）或游戏截图（后端剥离 UI/HUD 与人物，仅取空景） */
const sceneSourceType = ref<"photo" | "game_screenshot">("photo")
const sceneDeconImageDataUrl = ref("")
const sceneDeconDescZh = ref("")
const sceneDeconHint = ref("")
const deconstructingScene = ref(false)
const deconstructedScene = ref<{
  label: string
  value: string
  group_label: string
  new_group_input: string
  indoor_outdoor: string
} | null>(null)
const savingSceneAsset = ref(false)
const sceneDeconFileInputRef = ref<HTMLInputElement | null>(null)
const deconstructSlot = ref<WardrobeSlotKey>("inner_top")
const deconstructDescZh = ref("")
const deconstructingItem = ref(false)
const deconstructedPreview = ref<WardrobeItem | null>(null)
const deconstructError = ref("")
const savingDeconstructedItem = ref(false)
const deconstructImageTarget = ref<"all" | WardrobeSlotKey>("all")
const deconstructImageDataUrl = ref("")
const deconstructImageHint = ref("")
const deconstructingImage = ref(false)
const deconstructedBatch = ref<
  Array<{ selected: boolean; slot: WardrobeSlotKey; item: WardrobeItem }>
>([])
const deconstructFileInputRef = ref<HTMLInputElement | null>(null)
const bindDeconstructThumb = ref(true)
/** 入库成功回执（Vault 唯一落点） */
const vaultSavedInfo = ref<{ kind: "item" | "scene"; count: number } | null>(null)

const getWardrobeSlotLabel = (slot: WardrobeSlotKey) =>
  WARDROBE_SUB_TABS.find(t => t.key === slot)?.label || slot

const selectedBatchCount = computed(
  () => deconstructedBatch.value.filter(x => x.selected).length
)

const resetDraft = () => {
  deconstructTab.value = props.initialTab
  deconstructSlot.value = props.initialSlot
  deconstructDescZh.value = ""
  deconstructedPreview.value = null
  deconstructImageDataUrl.value = ""
  deconstructImageHint.value = ""
  deconstructedBatch.value = []
  sceneDeconImageDataUrl.value = ""
  sceneDeconDescZh.value = ""
  sceneDeconHint.value = ""
  deconstructedScene.value = null
  deconstructError.value = ""
  vaultSavedInfo.value = null
}

watch(
  () => props.open,
  open => {
    if (open) resetDraft()
  }
)

const uploadWardrobeThumbDataUrl = async (dataUrl: string): Promise<string | null> => {
  try {
    const small = await compressDataUrlToThumb(dataUrl, 360)
    const res = await fetch(`${props.apiBase}/api/vault/thumbs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image_data_url: small }),
    })
    const data = await res.json()
    return res.ok && data?.status === "success" && data?.thumb ? String(data.thumb) : null
  } catch {
    return null
  }
}

const loadSceneDeconImageFile = async (file: File) => {
  if (!file.type.startsWith("image/")) {
    deconstructError.value = "请上传场景参考图（JPG / PNG / WebP）"
    return
  }
  deconstructError.value = ""
  deconstructedScene.value = null
  try {
    sceneDeconImageDataUrl.value = await compressImageFileToJpeg(file, 1024)
  } catch (e: any) {
    deconstructError.value = e?.message || "图片处理失败"
  }
}

const onSceneDeconFileChange = async (e: Event) => {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) await loadSceneDeconImageFile(file)
  input.value = ""
}

const onSceneDeconDrop = async (e: DragEvent) => {
  const file = e.dataTransfer?.files?.[0]
  if (file) await loadSceneDeconImageFile(file)
}

const triggerDeconstructScene = async () => {
  if (deconstructingScene.value) return
  if (sceneDeconMode.value === "image" && !sceneDeconImageDataUrl.value) return
  if (sceneDeconMode.value === "text" && !sceneDeconDescZh.value.trim()) return

  deconstructingScene.value = true
  deconstructError.value = ""
  deconstructedScene.value = null
  try {
    const existingGroups = props.sceneGroups.map(g => g.label)
    const res = await fetch(`${props.apiBase}/api/prior/deconstruct-scene`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: sceneDeconMode.value,
        image_data_url: sceneDeconMode.value === "image" ? sceneDeconImageDataUrl.value : "",
        description_zh: sceneDeconMode.value === "text" ? sceneDeconDescZh.value.trim() : "",
        extra_hint_zh: sceneDeconHint.value.trim(),
        existing_groups: existingGroups,
        // 图像来源透传（仅 image 模式有意义；text 模式为 undefined，JSON 序列化自动省略，后端默认 photo）
        source_type: sceneDeconMode.value === "image" ? sceneSourceType.value : undefined,
      }),
    })
    const data = await res.json()
    if (data?.status === "success" && data?.scene) {
      const s = data.scene
      const matched = existingGroups.includes(s.suggested_group)
        ? s.suggested_group
        : existingGroups[0] || "__NEW__"
      deconstructedScene.value = {
        label: s.label || "",
        value: s.value || "",
        group_label: matched,
        new_group_input: matched === "__NEW__" ? s.suggested_group || "" : "",
        indoor_outdoor: s.indoor_outdoor || "outdoor",
      }
      emit("gateway-used")
    } else {
      deconstructError.value = data?.message || "场景解析失败，请重试"
    }
  } catch (e: any) {
    deconstructError.value = `场景解析请求失败：${e?.message || e}`
  } finally {
    deconstructingScene.value = false
  }
}

const saveDeconstructedScene = async (_applyNow = false) => {
  if (!deconstructedScene.value || savingSceneAsset.value) return
  const sc = deconstructedScene.value
  const finalGroup =
    sc.group_label === "__NEW__" ? sc.new_group_input.trim() : sc.group_label.trim()
  if (!sc.label.trim() || !sc.value.trim() || !finalGroup) {
    deconstructError.value = "请填写场景名称、英文描述与所属分组。"
    return
  }
  savingSceneAsset.value = true
  deconstructError.value = ""
  try {
    // Phase 3B：统一只写 Vault，禁止写 /api/packs/*
    const res = await fetch(`${props.apiBase}/api/vault/scenes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: sc.label.trim(),
        group_id: finalGroup,
        value: sc.value.trim(),
        meta: { indoor_outdoor: sc.indoor_outdoor },
      }),
    })
    const data = await res.json()
    if (!res.ok || data?.status !== "success") {
      deconstructError.value = data?.detail || "场景入库失败"
      return
    }
    vaultSavedInfo.value = { kind: "scene", count: 1 }
    emit("vault-saved", { kind: "scene", count: 1 })
  } catch (e: any) {
    deconstructError.value = `保存异常：${e?.message || e}`
  } finally {
    savingSceneAsset.value = false
  }
}

const loadDeconstructImageFile = async (file: File) => {
  if (!file.type.startsWith("image/")) {
    deconstructError.value = "请上传图片文件（JPG / PNG / WebP）"
    return
  }
  deconstructError.value = ""
  deconstructedBatch.value = []
  try {
    deconstructImageDataUrl.value = await compressImageFileToJpeg(file, 1024)
  } catch (e: any) {
    deconstructError.value = e?.message || "图片处理失败"
  }
}

const onDeconstructFileChange = async (e: Event) => {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) await loadDeconstructImageFile(file)
  input.value = ""
}

const onDeconstructDrop = async (e: DragEvent) => {
  const file = e.dataTransfer?.files?.[0]
  if (file) await loadDeconstructImageFile(file)
}

const onDeconstructPaste = async (e: ClipboardEvent) => {
  const isClothImg = deconstructTab.value === "image"
  const isSceneImg = deconstructTab.value === "scene" && sceneDeconMode.value === "image"
  if (!isClothImg && !isSceneImg) return
  const items = e.clipboardData?.items
  if (!items) return
  for (let i = 0; i < items.length; i++) {
    if (items[i].type.startsWith("image/")) {
      const file = items[i].getAsFile()
      if (file) {
        e.preventDefault()
        if (isSceneImg) await loadSceneDeconImageFile(file)
        else await loadDeconstructImageFile(file)
      }
      break
    }
  }
}

const triggerDeconstructImage = async () => {
  if (!deconstructImageDataUrl.value || deconstructingImage.value) return
  deconstructingImage.value = true
  deconstructError.value = ""
  deconstructedBatch.value = []
  try {
    const res = await fetch(`${props.apiBase}/api/prior/deconstruct-image`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image_data_url: deconstructImageDataUrl.value,
        target_slot: deconstructImageTarget.value,
        extra_hint_zh: deconstructImageHint.value.trim(),
      }),
    })
    const data = await res.json()
    if (data?.status === "success" && Array.isArray(data?.items)) {
      deconstructedBatch.value = data.items.map(
        (entry: { slot: WardrobeSlotKey; item: WardrobeItem }) => ({
          selected: true,
          slot: entry.slot,
          item: entry.item,
        })
      )
      emit("gateway-used")
    } else {
      deconstructError.value = data?.message || "看图拆衣失败，请重试"
    }
  } catch (e: any) {
    deconstructError.value = `视觉接口请求失败：${e?.message || e}`
  } finally {
    deconstructingImage.value = false
  }
}

const postVaultItem = async (slot: WardrobeSlotKey, item: Record<string, any>, thumb?: string | null) => {
  // 全字段透传：atomic_set / replaces_slots / meta 一律不丢、不降级
  const payload: Record<string, any> = {
    ...item,
    slot,
    label: item.label,
    value: item.value,
  }
  if (thumb) payload.thumb = thumb
  const res = await fetch(`${props.apiBase}/api/vault/items`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  const data = await res.json()
  if (!res.ok || data?.status !== "success") {
    throw new Error(data?.detail || "Vault 入库失败")
  }
  return data.item
}

const saveDeconstructedBatch = async (_equipNow = false) => {
  const chosen = deconstructedBatch.value.filter(x => x.selected)
  if (chosen.length === 0 || savingDeconstructedItem.value) return
  savingDeconstructedItem.value = true
  deconstructError.value = ""
  try {
    let sharedThumb: string | null = null
    if (bindDeconstructThumb.value && deconstructImageDataUrl.value) {
      sharedThumb = await uploadWardrobeThumbDataUrl(deconstructImageDataUrl.value)
    }
    // Phase 3B：批量确认入库统一只写 Vault，禁止写 /api/packs/*
    let saved = 0
    for (const x of chosen) {
      await postVaultItem(x.slot, x.item, sharedThumb)
      saved += 1
    }
    vaultSavedInfo.value = { kind: "item", count: saved }
    emit("vault-saved", { kind: "item", count: saved })
  } catch (e: any) {
    deconstructError.value = `保存异常：${e?.message || e}`
  } finally {
    savingDeconstructedItem.value = false
  }
}

const triggerDeconstructItem = async () => {
  if (!deconstructDescZh.value.trim() || deconstructingItem.value) return
  deconstructingItem.value = true
  deconstructError.value = ""
  deconstructedPreview.value = null
  try {
    const res = await fetch(`${props.apiBase}/api/prior/deconstruct-item`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slot: deconstructSlot.value,
        description_zh: deconstructDescZh.value.trim(),
      }),
    })
    const data = await res.json()
    if (data?.status === "success" && data?.item) {
      deconstructedPreview.value = data.item
      emit("gateway-used")
    } else {
      deconstructError.value = data?.message || "解构失败，请调整描述重试"
    }
  } catch (e: any) {
    deconstructError.value = `请求失败：${e?.message || e}`
  } finally {
    deconstructingItem.value = false
  }
}

const saveAndEquipDeconstructedItem = async () => {
  if (!deconstructedPreview.value || savingDeconstructedItem.value) return
  savingDeconstructedItem.value = true
  deconstructError.value = ""
  try {
    // Phase 3B：单件确认入库统一只写 Vault
    await postVaultItem(deconstructSlot.value, deconstructedPreview.value as any)
    vaultSavedInfo.value = { kind: "item", count: 1 }
    emit("vault-saved", { kind: "item", count: 1 })
  } catch (e: any) {
    deconstructError.value = `保存异常：${e?.message || e}`
  } finally {
    savingDeconstructedItem.value = false
  }
}
</script>

<template>
  <Transition name="canvas-fade">
    <div v-if="open" class="decon-backdrop" @click.self="emit('close')" @paste="onDeconstructPaste">
      <div class="decon-modal">
        <div class="decon-hd">
          <span class="decon-title">✨ DeepSeek 资产解构器</span>
          <div class="wm-switch-group">
            <button type="button" :class="['wm-pill', { active: deconstructTab === 'image' }]"
              @click="deconstructTab = 'image'; deconstructError = ''">
              🖼️ 看图拆衣
            </button>
            <button type="button" :class="['wm-pill', { active: deconstructTab === 'text' }]"
              @click="deconstructTab = 'text'; deconstructError = ''">
              ✍️ 文字拆衣
            </button>
            <button type="button" :class="['wm-pill', { active: deconstructTab === 'scene' }]"
              @click="deconstructTab = 'scene'; deconstructError = ''">
              🏞️ 解析场景
            </button>
          </div>
          <button type="button" class="err-close-x" @click="emit('close')">×</button>
        </div>

        <!-- 模式 A：看图拆衣 -->
        <div v-if="deconstructTab === 'image'" class="decon-body">
          <div class="field-item" style="margin-top: 0">
            <label class="field-label">提取范围</label>
            <div class="decon-slot-pills">
              <button type="button" :class="['cat-pill', { active: deconstructImageTarget === 'all' }]"
                @click="deconstructImageTarget = 'all'">
                整套自动拆解
              </button>
              <button v-for="sub in WARDROBE_SUB_TABS" :key="sub.key" type="button"
                :class="['cat-pill', { active: deconstructImageTarget === sub.key }]"
                @click="deconstructImageTarget = sub.key">
                仅{{ sub.label }}
              </button>
            </div>
          </div>

          <div class="decon-dropzone" @dragover.prevent @drop.prevent="onDeconstructDrop"
            @click="deconstructFileInputRef?.click()">
            <input ref="deconstructFileInputRef" type="file" accept="image/jpeg,image/png,image/webp"
              style="display: none" @change="onDeconstructFileChange" />
            <template v-if="deconstructImageDataUrl">
              <img :src="deconstructImageDataUrl" class="decon-thumb" alt="Outfit Reference" />
              <div class="decon-thumb-meta">
                <span>图片已就绪（点击更换或直接 Ctrl+V 粘贴新图）</span>
                <button type="button" class="ws-pill"
                  @click.stop="deconstructImageDataUrl = ''; deconstructedBatch = []">
                  清空图片
                </button>
              </div>
            </template>
            <div v-else class="decon-drop-placeholder">
              <span>🖼️ 点击选图 / 拖拽电商穿搭图到此处 / 直接 <strong>Ctrl + V</strong> 粘贴截图</span>
              <small>自动剥离模特身材、姿势、水印与背景，仅提取纯服装与物理元数据</small>
            </div>
          </div>

          <div class="decon-input-row">
            <input v-model="deconstructImageHint" type="text" class="visual-search-input decon-text-input"
              placeholder="可选补充（如：忽略手提包 / 上衣其实是一件假两件）…" @keydown.enter="triggerDeconstructImage" />
            <button type="button" class="primary-render-btn"
              :disabled="deconstructingImage || !deconstructImageDataUrl" @click="triggerDeconstructImage">
              {{ deconstructingImage ? "读图拆解中…" : "⚡ 看图拆衣" }}
            </button>
          </div>

          <div v-if="deconstructError" class="decon-err-box">
            ⚠️ {{ deconstructError }}
          </div>

          <div v-if="deconstructedBatch.length > 0" class="decon-batch-list">
            <div class="decon-batch-hd">
              已识别 {{ deconstructedBatch.length }} 件单品（勾选需要入库的项，可直接微调中英文）
            </div>
            <div v-for="(entry, idx) in deconstructedBatch" :key="entry.item.id + '_' + idx"
              :class="['decon-batch-row', { unchecked: !entry.selected }]">
              <input v-model="entry.selected" type="checkbox" class="decon-chk" />
              <div class="decon-batch-fields">
                <div class="decon-batch-top">
                  <span class="protocol-tag">{{ getWardrobeSlotLabel(entry.slot) }}</span>
                  <input v-model="entry.item.label" type="text" class="decon-edit-input title" placeholder="中文名称" />
                </div>
                <input v-model="entry.item.value" type="text" class="decon-edit-input val" placeholder="英文面料与剪裁描述" />
              </div>
            </div>
          </div>
        </div>

        <!-- 模式 B：原有文字描述解构 -->
        <div v-else-if="deconstructTab === 'text'" class="decon-body">
          <div class="field-item" style="margin-top: 0">
            <label class="field-label">目标衣柜槽位</label>
            <div class="decon-slot-pills">
              <button v-for="sub in WARDROBE_SUB_TABS" :key="sub.key" type="button"
                :class="['cat-pill', { active: deconstructSlot === sub.key }]"
                @click="deconstructSlot = sub.key; deconstructedPreview = null">
                {{ sub.label }}
              </button>
            </div>
          </div>

          <div class="field-item">
            <label class="field-label">中文描述这件单品（版型、材质、颜色、露肤细节）</label>
            <div class="decon-input-row">
              <input v-model="deconstructDescZh" type="text" class="visual-search-input decon-text-input"
                placeholder="例如：一件略微半透的雾霾蓝细针织挂脖露背短款上衣" @keydown.enter="triggerDeconstructItem" />
              <button type="button" class="primary-render-btn"
                :disabled="deconstructingItem || !deconstructDescZh.trim()" @click="triggerDeconstructItem">
                {{ deconstructingItem ? "解构中…" : "⚡ 智能解构" }}
              </button>
            </div>
          </div>

          <div v-if="deconstructError" class="decon-err-box">
            ⚠️ {{ deconstructError }}
          </div>

          <div v-if="deconstructedPreview" class="decon-preview-card">
            <div class="decon-prev-row">
              <strong>{{ deconstructedPreview.label }}</strong>
              <span class="protocol-tag">{{ deconstructedPreview.id }}</span>
            </div>
            <p class="decon-prev-val">{{ deconstructedPreview.value }}</p>
            <p v-if="deconstructedPreview.peek" class="decon-prev-peek">
              领口露边简写：<code>{{ deconstructedPreview.peek }}</code>
            </p>
            <pre class="decon-prev-meta">{{ JSON.stringify(deconstructedPreview.meta, null, 2) }}</pre>
          </div>
        </div>

        <!-- 模式 C：DeepSeek 场景解析（看图 / 文字双模式） -->
        <div v-else class="decon-body">
          <div class="field-item" style="margin-top: 0">
            <div class="field-label-row">
              <label class="field-label">解析方式</label>
              <div class="wm-switch-group">
                <button type="button" :class="['wm-pill', { active: sceneDeconMode === 'image' }]"
                  @click="sceneDeconMode = 'image'; deconstructError = ''">
                  📷 看图析场景
                </button>
                <button type="button" :class="['wm-pill', { active: sceneDeconMode === 'text' }]"
                  @click="sceneDeconMode = 'text'; deconstructError = ''">
                  ✍️ 文字写场景
                </button>
              </div>
            </div>
          </div>

          <template v-if="sceneDeconMode === 'image'">
            <div class="field-item" style="margin-top: 0">
              <div class="field-label-row">
                <label class="field-label">场景来源</label>
                <div class="wm-switch-group">
                  <button type="button" :class="['wm-pill', { active: sceneSourceType === 'photo' }]"
                    @click="sceneSourceType = 'photo'; deconstructError = ''">
                    📷 实景照片
                  </button>
                  <button type="button" :class="['wm-pill', { active: sceneSourceType === 'game_screenshot' }]"
                    @click="sceneSourceType = 'game_screenshot'; deconstructError = ''">
                    🎮 游戏截图
                  </button>
                </div>
              </div>
              <p style="font-size: 12px; color: var(--text-muted); margin: 2px 0 0">
                游戏截图将剥离 UI/HUD 与人物，仅取空景
              </p>
            </div>

            <div class="decon-dropzone" @dragover.prevent @drop.prevent="onSceneDeconDrop"
              @click="sceneDeconFileInputRef?.click()">
              <input ref="sceneDeconFileInputRef" type="file" accept="image/jpeg,image/png,image/webp"
                style="display: none" @change="onSceneDeconFileChange" />
              <template v-if="sceneDeconImageDataUrl">
                <img :src="sceneDeconImageDataUrl" class="decon-thumb" alt="Scene Reference" />
                <div class="decon-thumb-meta">
                  <span>场景图已就绪（点击更换或直接 Ctrl+V 粘贴）</span>
                  <button type="button" class="ws-pill"
                    @click.stop="sceneDeconImageDataUrl = ''; deconstructedScene = null">
                    清空图片
                  </button>
                </div>
              </template>
              <div v-else class="decon-drop-placeholder">
                <span>🏞️ 点击选图 / 拖拽实拍照片到此处 / 直接 <strong>Ctrl + V</strong> 粘贴截图</span>
                <small>自动剥离画面中的人物与器材词，仅提炼环境材质、日常陈设与真实自然光</small>
              </div>
            </div>

            <div class="decon-input-row">
              <input v-model="sceneDeconHint" type="text" class="visual-search-input decon-text-input"
                placeholder="可选补充（如：保留雨天湿滑路面，忽略路人）…" @keydown.enter="triggerDeconstructScene" />
              <button type="button" class="primary-render-btn"
                :disabled="deconstructingScene || !sceneDeconImageDataUrl" @click="triggerDeconstructScene">
                {{ deconstructingScene ? "解析中…" : "⚡ 解析场景" }}
              </button>
            </div>
          </template>

          <div v-else class="decon-input-row">
            <input v-model="sceneDeconDescZh" type="text" class="visual-search-input decon-text-input"
              placeholder="例如：傍晚阴天老旧居民楼楼下，停着几辆电瓶车，微风吹动香樟树叶" @keydown.enter="triggerDeconstructScene" />
            <button type="button" class="primary-render-btn"
              :disabled="deconstructingScene || !sceneDeconDescZh.trim()" @click="triggerDeconstructScene">
              {{ deconstructingScene ? "解析中…" : "⚡ 生成场景词" }}
            </button>
          </div>

          <div v-if="deconstructError" class="decon-err-box">
            ⚠️ {{ deconstructError }}
          </div>

          <div v-if="deconstructedScene" class="decon-preview-card">
            <div class="decon-prev-row">
              <strong>场景解析结果（可直接微调后入库）</strong>
              <span class="protocol-tag">{{ deconstructedScene.indoor_outdoor === "indoor" ? "内景" : "外景" }}</span>
            </div>
            <div class="field-item" style="margin-top: 6px">
              <label class="field-label">归属场景分组</label>
              <select v-model="deconstructedScene.group_label" class="ctrl-select">
                <option v-for="g in sceneGroups" :key="g.label" :value="g.label">{{ g.label }}</option>
                <option value="__NEW__">＋ 新建分组…</option>
              </select>
              <input v-if="deconstructedScene.group_label === '__NEW__'" v-model="deconstructedScene.new_group_input"
                type="text" class="decon-edit-input" style="margin-top: 4px" placeholder="输入新场景分组名…" />
            </div>
            <div class="field-item">
              <label class="field-label">场景名称</label>
              <input v-model="deconstructedScene.label" type="text" class="decon-edit-input title" />
            </div>
            <div class="field-item">
              <label class="field-label">英文环境与自然光描述</label>
              <textarea v-model="deconstructedScene.value" rows="3" class="decon-edit-input val"
                style="resize: vertical; line-height: 1.45"></textarea>
            </div>
          </div>
        </div>

        <div v-if="vaultSavedInfo" class="decon-vault-ok">
          <span>✅ 已入库到 Vault（{{ vaultSavedInfo.count }} 项）</span>
          <button type="button" class="err-action-btn ghost" @click="emit('open-vault')">🗄️ 打开全局 Vault</button>
        </div>

        <div class="decon-ft">
          <label v-if="deconstructTab === 'image' && deconstructImageDataUrl" class="decon-bind-thumb-chk">
            <input v-model="bindDeconstructThumb" type="checkbox" />
            <span>自动绑定为单品封面图</span>
          </label>
          <button type="button" class="err-action-btn ghost" @click="emit('close')">
            取消
          </button>
          <template v-if="deconstructTab === 'image'">
            <button type="button" class="err-action-btn primary"
              :disabled="selectedBatchCount === 0 || savingDeconstructedItem" @click="saveDeconstructedBatch()">
              {{ savingDeconstructedItem ? "写入中…" : `💾 确认入库到 Vault (${selectedBatchCount})` }}
            </button>
          </template>
          <template v-else-if="deconstructTab === 'scene'">
            <button type="button" class="err-action-btn primary" :disabled="!deconstructedScene || savingSceneAsset"
              @click="saveDeconstructedScene()">
              {{ savingSceneAsset ? "写入中…" : "💾 确认入库到 Vault" }}
            </button>
          </template>
          <button v-else type="button" class="err-action-btn primary"
            :disabled="!deconstructedPreview || savingDeconstructedItem" @click="saveAndEquipDeconstructedItem">
            {{ savingDeconstructedItem ? "写入中…" : "💾 确认入库到 Vault" }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.decon-vault-ok {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 8px 16px 0;
  padding: 7px 12px;
  border-radius: 9px;
  font-size: 0.76rem;
  background: rgba(16, 185, 129, 0.16);
  border: 1px solid rgba(16, 185, 129, 0.34);
  color: #d1fae5;
}
/* 「AI 添新衣」解构弹窗 */
.decon-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9998;
  background: rgba(15, 21, 34, 0.82);
  backdrop-filter: blur(12px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.decon-modal {
  width: min(560px, 94vw);
  background: #242e44;
  border: 1px solid rgba(129, 140, 248, 0.45);
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  overflow: hidden;
}

.decon-hd {
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.decon-title {
  font-size: 0.9rem;
  font-weight: 700;
  color: #ffffff;
}

.decon-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
  flex: 1;
}

.decon-slot-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.decon-input-row {
  display: flex;
  gap: 8px;
}

.decon-text-input {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg-input);
  border: 1px solid rgba(226, 232, 240, 0.18);
}

.decon-err-box {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(244, 63, 94, 0.16);
  border: 1px solid rgba(244, 63, 94, 0.4);
  color: #fecdd3;
  font-size: 0.75rem;
}

.decon-preview-card {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(30, 39, 56, 0.85);
  border: 1px solid rgba(56, 189, 248, 0.35);
}

.decon-prev-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
  font-size: 0.82rem;
}

.decon-prev-val {
  margin: 4px 0;
  font-size: 0.76rem;
  color: #e2e8f0;
}

.decon-prev-peek {
  margin: 4px 0;
  font-size: 0.72rem;
  color: #bae6fd;
}

.decon-prev-meta {
  margin: 6px 0 0;
  padding: 6px 8px;
  border-radius: 6px;
  background: #192030;
  font-size: 0.68rem;
  color: #94a3b8;
  overflow-x: auto;
}

.decon-ft {
  padding: 10px 16px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-shrink: 0;
}

.decon-modal {
  width: min(640px, 94vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
}

.decon-dropzone {
  border: 1px dashed rgba(129, 140, 248, 0.55);
  border-radius: 10px;
  padding: 10px 12px;
  background: rgba(25, 32, 48, 0.7);
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 12px;
}

.decon-dropzone:hover {
  border-color: #818cf8;
  background: rgba(30, 39, 56, 0.88);
}

.decon-drop-placeholder {
  width: 100%;
  padding: 12px 6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  text-align: center;
  font-size: 0.78rem;
  color: #e2e8f0;
}

.decon-drop-placeholder small {
  font-size: 0.68rem;
  color: #94a3b8;
}

.decon-thumb {
  width: 68px;
  height: 86px;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  flex-shrink: 0;
}

.decon-thumb-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  font-size: 0.74rem;
  color: #cbd5e1;
}

.decon-batch-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.decon-batch-hd {
  font-size: 0.72rem;
  color: #bae6fd;
  font-weight: 600;
}

.decon-batch-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(30, 39, 56, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.decon-batch-row.unchecked {
  opacity: 0.48;
}

.decon-chk {
  margin-top: 6px;
  accent-color: #818cf8;
  cursor: pointer;
}

.decon-batch-fields {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.decon-batch-top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.decon-edit-input {
  width: 100%;
  background: #192030;
  border: 1px solid rgba(226, 232, 240, 0.14);
  border-radius: 6px;
  padding: 4px 8px;
  color: #f1f5f9;
  font-size: 0.74rem;
}

.decon-edit-input.title {
  font-weight: 600;
}

.decon-edit-input.val {
  color: #cbd5e1;
  font-size: 0.71rem;
}

.decon-bind-thumb-chk {
  margin-right: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.72rem;
  color: #a7f3d0;
  cursor: pointer;
}

.decon-bind-thumb-chk input {
  accent-color: #10b981;
}

.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
</style>

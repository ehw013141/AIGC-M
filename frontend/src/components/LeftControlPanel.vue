<script setup lang="ts">
import { computed, ref, watch } from "vue"
import {
  CAPTURE_MODE_OPTIONS,
  CAMERA_DIRECTION_OPTIONS,
  CAMERA_HEIGHT_OPTIONS,
  CINEMA_OPTICS_OPTIONS,
  EXPRESSION_OPTIONS,
  IMAGE_SIZE_OPTIONS,
  REALISM_MODE_OPTIONS,
  getCupBadgeLabel,
  getSizeOptionLabel as formatSizeOptionLabel,
} from "../config/studioOptions"
import type { CaptureMode } from "../prompt/builders/photography/engine"
import type { EnvironmentalTracesSelection } from "../prompt/builders/photography/traces"
import StudioDropdown from "./StudioDropdown.vue"
import EnvironmentalTracesPopover from "./EnvironmentalTracesPopover.vue"
import FaceVaultPopover from "./FaceVaultPopover.vue"
import type { FacePersona } from "./FaceVaultView.vue"

const props = defineProps<{
  globalConfig: any
  currentSlots: Record<string, any>
  compositionOptions: Array<{ label: string; value: string }>
  openDropdownKey: string | null
  refImages: string[]
  traces: EnvironmentalTracesSelection
  tracesOpen: boolean
  tracesPreviewText: string
  values: {
    realism_mode: "candid" | "raw" | "editorial"
    capture_mode: CaptureMode
    aspect_ratio: string
    image_size: string
    shot_type: string
    composition: string
    camera_height: string
    camera_direction: string
    lighting: string
    camera: string
    body_type: string
    cup_size: string
    makeup: string
    expression: string
    unlock_hairstyle: boolean
    /** 片场实拍光学档位（cinema_set 专用） */
    cinema_optics?: string
    /** 必杀机位（cinema_set 专用）：none / cut_in / wide_hero */
    hero_shot?: string
  }
  /** 渲染档位：cinema_set 时切到片场实拍控件分支；缺省写真不变 */
  renderProfile?: string
  /** 人设库浮层开关 */
  faceVaultOpen?: boolean
  /** 脸模人设列表（App.vue 集中托管） */
  faces?: FacePersona[]
  activeFaceId?: string
  activeFaceName?: string
  apiBase?: string
}>()

const emit = defineEmits<{
  (e: "update:openDropdownKey", key: string | null): void
  (e: "update-field", key: "realism_mode" | "capture_mode" | "unlock_hairstyle" | "cinema_optics" | "hero_shot", value: any): void
  (e: "apply-hero-shot", hero: "cut_in" | "wide_hero"): void
  (e: "select-option", slotKey: string, value: string): void
  (e: "reset-regular"): void
  (e: "add-ref-image", dataUrl: string): void
  (e: "remove-ref-image", index: number): void
  (e: "clear-ref-images"): void
  (e: "toggle-traces"): void
  (e: "close-traces"): void
  (e: "update-traces", val: EnvironmentalTracesSelection): void
  (e: "toggle-face-vault"): void
  (e: "close-face-vault"): void
  (e: "load-face", face: FacePersona): void
  (e: "faces-updated"): void
  (e: "open-face-library"): void
}>()

// ==================== 自适应暗色下拉定位引擎 ====================
const activeTriggerEl = ref<HTMLElement | null>(null)
const activeDropdownFullWidth = ref<boolean>(false)
const placement = ref<{
  dirY: "down" | "up"
  alignX: "left" | "right" | "full"
  maxHeight: number
}>({
  dirY: "down",
  alignX: "left",
  maxHeight: 260,
})

const computeDropdownPlacement = (triggerEl: HTMLElement | null, isFullWidth = false) => {
  if (!triggerEl) return
  const triggerRect = triggerEl.getBoundingClientRect()
  const paneEl = triggerEl.closest(".left-pane") as HTMLElement | null
  const cardEl = triggerEl.closest(".card") as HTMLElement | null

  const boundTop = paneEl ? Math.max(8, paneEl.getBoundingClientRect().top) : 8
  const boundBottom = paneEl
    ? Math.min(window.innerHeight - 8, paneEl.getBoundingClientRect().bottom)
    : window.innerHeight - 8

  const spaceBelow = boundBottom - triggerRect.bottom - 8
  const spaceAbove = triggerRect.top - boundTop - 8

  // 下方可用空间不足 235px 且上方更充裕时自动向上翻转 (dir-up)
  if (spaceBelow < 235 && spaceAbove > spaceBelow) {
    placement.value.dirY = "up"
    placement.value.maxHeight = Math.max(135, Math.min(280, Math.floor(spaceAbove)))
  } else {
    placement.value.dirY = "down"
    placement.value.maxHeight = Math.max(135, Math.min(280, Math.floor(spaceBelow)))
  }

  // 单列全宽占满 100%；双列网格按左右列锚定 left / right
  if (isFullWidth) {
    placement.value.alignX = "full"
  } else if (cardEl) {
    const cardRect = cardEl.getBoundingClientRect()
    const triggerCenter = triggerRect.left + triggerRect.width / 2
    const cardCenter = cardRect.left + cardRect.width / 2
    placement.value.alignX = triggerCenter > cardCenter ? "right" : "left"
  } else {
    placement.value.alignX = "left"
  }
}

const handleToggle = (slotKey: string, e: MouseEvent) => {
  if (props.openDropdownKey === slotKey) {
    emit("update:openDropdownKey", null)
    return
  }
  const triggerEl = (e.currentTarget as HTMLElement | null) || null
  activeTriggerEl.value = triggerEl
  activeDropdownFullWidth.value = false
  computeDropdownPlacement(triggerEl, false)
  emit("update:openDropdownKey", slotKey)
}

const handleLeftPaneScroll = () => {
  if (props.openDropdownKey && activeTriggerEl.value) {
    computeDropdownPlacement(activeTriggerEl.value, activeDropdownFullWidth.value)
  }
}

watch(
  () => props.openDropdownKey,
  () => {
    if (!isCard02DropdownActive.value && !isCard03DropdownActive.value) {
      activeTriggerEl.value = null
    }
  }
)

const isCard02DropdownActive = computed(() =>
  [
    "aspect_ratio",
    "image_size",
    "shot_type",
    "composition",
    "camera_height",
    "camera_direction",
    "lighting",
    "camera",
  ].includes(props.openDropdownKey || "")
)

const isCard03DropdownActive = computed(
  () =>
    props.tracesOpen ||
    ["body_type", "cup_size", "makeup", "expression"].includes(props.openDropdownKey || "")
)

const findLabel = (
  options: Array<{ label?: string; name?: string; value?: string; id?: string }> | undefined,
  currentVal: string,
  fallback = "-- 请选择 --"
): string => {
  if (!currentVal) return fallback
  for (const opt of options || []) {
    const v = opt.value ?? opt.id ?? ""
    if (v === currentVal) return opt.label || opt.name || String(currentVal)
  }
  return String(currentVal)
}

const getSlotDisplayLabel = (slotKey: string): string => {
  const val = props.values[slotKey as keyof typeof props.values] as string
  if (!val) return "-- 默认/不指定 --"
  const opts = props.currentSlots?.[slotKey]?.options || []
  if (opts.length > 0 && "options" in opts[0]) {
    for (const group of opts) {
      for (const opt of group.options || []) {
        if (opt.value === val) return opt.label
      }
    }
  } else {
    for (const opt of opts) {
      if (opt?.value === val) return opt.label
    }
  }
  return String(val)
}

const imageSizeOptions = computed(() =>
  IMAGE_SIZE_OPTIONS.map(sz => ({
    label: formatSizeOptionLabel(sz.value, props.values.aspect_ratio, false),
    value: sz.value,
    title: sz.title,
  }))
)

const imageSizeCompactLabel = computed(() =>
  formatSizeOptionLabel(props.values.image_size, props.values.aspect_ratio, true)
)

const imageSizeFullLabel = computed(() =>
  formatSizeOptionLabel(props.values.image_size, props.values.aspect_ratio, false)
)

const cupSizeFullLabel = computed(() =>
  findLabel(props.globalConfig?.cup_sizes, props.values.cup_size, "-- 默认 --")
)

const cupSizeTitle = computed(() =>
  findLabel(props.globalConfig?.cup_sizes, props.values.cup_size)
)

const isCinemaProfile = computed(() => props.renderProfile === "cinema_set")

const cinemaOpticsLabel = computed(
  () =>
    CINEMA_OPTICS_OPTIONS.find(o => o.value === props.values.cinema_optics)?.label ||
    CINEMA_OPTICS_OPTIONS[0].label
)

// ==================== 参考垫图上传 ====================
const fileInput = ref<HTMLInputElement | null>(null)
const triggerUpload = () => fileInput.value?.click()

const handleFileChange = (e: Event) => {
  const input = e.target as HTMLInputElement
  const files = input.files
  if (!files) return

  Array.from(files).forEach(file => {
    const reader = new FileReader()
    reader.onload = ev => {
      if (ev.target?.result) emit("add-ref-image", ev.target.result as string)
    }
    reader.readAsDataURL(file)
  })
  // 允许连续选择同一文件重复上传
  input.value = ""
}
</script>

<template>
  <aside class="left-pane" @scroll.passive="handleLeftPaneScroll">
    <!-- 01 写实档位 / 片场实拍光学档位 -->
    <section class="card">
      <div class="card-hd" style="margin-bottom: 8px">
        <span class="step-badge">01</span>
        <span class="card-title">{{ isCinemaProfile ? "片场实拍光学档位" : "写实档位" }}</span>
        <span class="card-hint">{{
          isCinemaProfile
            ? cinemaOpticsLabel
            : (REALISM_MODE_OPTIONS.find(r => r.value === values.realism_mode)?.label || "原相机生活照")
        }}</span>
      </div>

      <div v-if="isCinemaProfile" class="style-pills" style="margin-bottom: 0">
        <button v-for="opt in CINEMA_OPTICS_OPTIONS" :key="opt.value" type="button"
          :class="['style-pill', { active: (values.cinema_optics || 'epic_35mm') === opt.value }]"
          :title="opt.title" @click="emit('update-field', 'cinema_optics', opt.value)">
          {{ opt.label }}
        </button>
      </div>

      <div v-else class="style-pills" style="margin-bottom: 0">
        <button v-for="rm in REALISM_MODE_OPTIONS" :key="rm.value" type="button"
          :class="['style-pill', { active: values.realism_mode === rm.value }]" :title="rm.title"
          @click="emit('update-field', 'realism_mode', rm.value)">
          {{ rm.label }}
        </button>
      </div>
    </section>

    <!-- 02 拍摄与光学参数（4行×2列并排下拉） -->
    <section class="card" :class="{ 'card-dropdown-active': isCard02DropdownActive }" v-if="globalConfig">
      <div class="card-hd" style="margin-bottom: 8px">
        <span class="step-badge">02</span>
        <span class="card-title">拍摄与光学参数</span>
        <span class="card-hint">画幅·构图·光影·设备</span>
      </div>
      <div v-if="isCinemaProfile" class="capture-mode-pills" style="grid-template-columns: repeat(2, 1fr)">
        <button type="button" :class="['capture-pill', { active: values.hero_shot === 'cut_in' }]"
          title="宿命特写 Cut-In：贴近面部与胸甲的高张力电影特写（自动对齐「特写」景别）"
          @click="emit('apply-hero-shot', 'cut_in')">
          宿命特写 Cut-In
        </button>
        <button type="button" :class="['capture-pill', { active: values.hero_shot === 'wide_hero' }]"
          title="24mm 广角强透视：超广角场景压场 + 人物全身定装（自动对齐「全身照」景别）"
          @click="emit('apply-hero-shot', 'wide_hero')">
          24mm 广角强透视
        </button>
      </div>
      <div v-else class="capture-mode-pills">
        <button v-for="cm in CAPTURE_MODE_OPTIONS" :key="cm.value" type="button"
          :class="['capture-pill', { active: values.capture_mode === cm.value }]" :title="cm.title"
          @click="emit('update-field', 'capture_mode', cm.value)">
          {{ cm.label }}
        </button>
      </div>

      <!-- 行 1：画幅比例 & 输出分辨率 -->
      <div class="grid-2col">
        <div class="field-item" style="margin-top: 0">
          <label class="field-label">画幅比例</label>
          <StudioDropdown :model-value="values.aspect_ratio" :options="globalConfig.aspect_ratios || []"
            :open="openDropdownKey === 'aspect_ratio'" :placement="placement"
            :display-label="values.aspect_ratio"
            :display-title="findLabel(globalConfig.aspect_ratios, values.aspect_ratio)"
            @toggle="handleToggle('aspect_ratio', $event)"
            @select="(v: string) => emit('select-option', 'aspect_ratio', v)" />
        </div>

        <div class="field-item" style="margin-top: 0">
          <label class="field-label">输出分辨率</label>
          <StudioDropdown :model-value="values.image_size" :options="imageSizeOptions"
            :open="openDropdownKey === 'image_size'" :placement="placement"
            :display-label="imageSizeCompactLabel" :display-title="imageSizeFullLabel"
            @toggle="handleToggle('image_size', $event)"
            @select="(v: string) => emit('select-option', 'image_size', v)" />
        </div>
      </div>

      <!-- 行 2：镜头景别 & 构图法则 -->
      <div class="grid-2col" style="margin-top: 7px">
        <div class="field-item" style="margin-top: 0">
          <label class="field-label" title="镜头景别 (Shot Framing)">镜头景别</label>
          <StudioDropdown :model-value="values.shot_type" :options="globalConfig.shot_types || []"
            :open="openDropdownKey === 'shot_type'" :placement="placement"
            :display-label="findLabel(globalConfig.shot_types, values.shot_type)"
            :display-title="findLabel(globalConfig.shot_types, values.shot_type)"
            @toggle="handleToggle('shot_type', $event)"
            @select="(v: string) => emit('select-option', 'shot_type', v)" />
        </div>

        <div class="field-item" style="margin-top: 0">
          <label class="field-label" title="构图法则 (打破人物死板居中)">构图法则</label>
          <StudioDropdown :model-value="values.composition" :options="compositionOptions"
            :open="openDropdownKey === 'composition'" :placement="placement"
            :display-label="findLabel(compositionOptions, values.composition, '-- 默认居中 --')"
            :display-title="findLabel(compositionOptions, values.composition, '-- 默认居中 --')"
            @toggle="handleToggle('composition', $event)"
            @select="(v: string) => emit('select-option', 'composition', v)" />
        </div>
      </div>

      <!-- 行 3：机位高度 & 人物朝向 -->
      <div class="grid-2col" style="margin-top: 7px">
        <div class="field-item" style="margin-top: 0">
          <label class="field-label">机位高度</label>
          <StudioDropdown :model-value="values.camera_height" :options="CAMERA_HEIGHT_OPTIONS"
            :open="openDropdownKey === 'camera_height'" :placement="placement"
            :display-label="findLabel(CAMERA_HEIGHT_OPTIONS, values.camera_height)"
            :display-title="findLabel(CAMERA_HEIGHT_OPTIONS, values.camera_height)"
            @toggle="handleToggle('camera_height', $event)"
            @select="(v: string) => emit('select-option', 'camera_height', v)" />
        </div>

        <div class="field-item" style="margin-top: 0">
          <label class="field-label">人物朝向</label>
          <StudioDropdown :model-value="values.camera_direction" :options="CAMERA_DIRECTION_OPTIONS"
            :open="openDropdownKey === 'camera_direction'" :placement="placement"
            :display-label="findLabel(CAMERA_DIRECTION_OPTIONS, values.camera_direction)"
            :display-title="findLabel(CAMERA_DIRECTION_OPTIONS, values.camera_direction)"
            @toggle="handleToggle('camera_direction', $event)"
            @select="(v: string) => emit('select-option', 'camera_direction', v)" />
        </div>
      </div>

      <!-- 行 4：光影 & 手机设备 -->
      <div class="grid-2col" style="margin-top: 7px" v-if="currentSlots.lighting || currentSlots.camera">
        <div class="field-item" style="margin-top: 0" v-if="currentSlots.lighting">
          <label class="field-label">{{ currentSlots.lighting.label }}</label>
          <StudioDropdown :model-value="values.lighting" :options="currentSlots.lighting.options || []"
            :open="openDropdownKey === 'lighting'" :placement="placement"
            :display-label="getSlotDisplayLabel('lighting')"
            :display-title="getSlotDisplayLabel('lighting')" :clearable="true"
            clear-label="-- 默认/不指定 --" @toggle="handleToggle('lighting', $event)"
            @select="(v: string) => emit('select-option', 'lighting', v)" />
        </div>

        <div class="field-item" style="margin-top: 0" v-if="currentSlots.camera && !isCinemaProfile">
          <label class="field-label">{{ currentSlots.camera.label }}</label>
          <StudioDropdown :model-value="values.camera" :options="currentSlots.camera.options || []"
            :open="openDropdownKey === 'camera'" :placement="placement"
            :display-label="getSlotDisplayLabel('camera')" :display-title="getSlotDisplayLabel('camera')"
            :clearable="true" clear-label="-- 默认/不指定 --" @toggle="handleToggle('camera', $event)"
            @select="(v: string) => emit('select-option', 'camera', v)" />
        </div>
        <!-- 片场实拍：隐藏手机设备下拉，用不可见占位守住右格宽度，避免光影格跳动 -->
        <div class="field-item" style="margin-top: 0; visibility: hidden" v-else-if="isCinemaProfile" aria-hidden="true"></div>
      </div>
    </section>

    <!-- 03 人物与神态参数 -->
    <section class="card" :class="{ 'card-dropdown-active': isCard03DropdownActive }" v-if="globalConfig">
      <div class="card-hd" style="margin-bottom: 8px">
        <span class="step-badge">03</span>
        <span class="card-title">人物与神态参数</span>
        <div class="card-hd-actions">
          <button type="button" class="traces-trigger-btn" :class="{ active: traces.items.length > 0 }"
            @click.stop="emit('toggle-traces')"
            :title="traces.items.length > 0 ? `已选 ${traces.items.length} 项拟真痕迹` : '添加运动微汗、雨后微湿、风吹发丝等拟真痕迹'">
            💧 痕迹<span v-if="traces.items.length > 0"> ({{ traces.items.length }})</span>
          </button>
          <button type="button" class="mini-link-btn" @click="emit('reset-regular')">
            重置默认
          </button>
        </div>
      </div>

      <EnvironmentalTracesPopover
        :open="tracesOpen"
        :model-value="traces"
        :preview-text="tracesPreviewText"
        @update:model-value="(next) => emit('update-traces', next)"
        @close="emit('close-traces')"
      />

      <div class="grid-2col">
        <div class="field-item" style="margin-top: 0">
          <label class="field-label">体型轮廓</label>
          <StudioDropdown :model-value="values.body_type" :options="globalConfig.body_types || []"
            :open="openDropdownKey === 'body_type'" :placement="placement"
            :display-label="findLabel(globalConfig.body_types, values.body_type)"
            :display-title="findLabel(globalConfig.body_types, values.body_type)"
            @toggle="handleToggle('body_type', $event)"
            @select="(v: string) => emit('select-option', 'body_type', v)" />
        </div>

        <div class="field-item" style="margin-top: 0">
          <label class="field-label">胸围张力</label>
          <StudioDropdown :model-value="values.cup_size" :options="globalConfig.cup_sizes || []"
            :open="openDropdownKey === 'cup_size'" :placement="placement"
            :display-label="getCupBadgeLabel(cupSizeFullLabel)" :display-title="cupSizeTitle"
            @toggle="handleToggle('cup_size', $event)"
            @select="(v: string) => emit('select-option', 'cup_size', v)" />
        </div>
      </div>

      <div class="grid-2col" style="margin-top: 7px">
        <div class="field-item" style="margin-top: 0" v-if="currentSlots.makeup">
          <label class="field-label">{{ currentSlots.makeup.label }}</label>
          <StudioDropdown :model-value="values.makeup" :options="currentSlots.makeup.options || []"
            :open="openDropdownKey === 'makeup'" :placement="placement"
            :display-label="getSlotDisplayLabel('makeup')" :display-title="getSlotDisplayLabel('makeup')"
            :clearable="true" clear-label="-- 默认/不指定 --" @toggle="handleToggle('makeup', $event)"
            @select="(v: string) => emit('select-option', 'makeup', v)" />
        </div>

        <div class="field-item" style="margin-top: 0">
          <label class="field-label">微表情与神态</label>
          <StudioDropdown :model-value="values.expression" :options="EXPRESSION_OPTIONS"
            :open="openDropdownKey === 'expression'" :placement="placement"
            :display-label="findLabel(EXPRESSION_OPTIONS, values.expression, '-- 默认 --')"
            :display-title="findLabel(EXPRESSION_OPTIONS, values.expression, '-- 默认（跟随姿态/原图） --')"
            @toggle="handleToggle('expression', $event)"
            @select="(v: string) => emit('select-option', 'expression', v)" />
        </div>
      </div>
    </section>

    <!-- 04 锁脸参考垫图 -->
    <section class="card card-04-ref">
      <div class="card-hd">
        <span class="step-badge">04</span>
        <span class="card-title">锁脸与多图融合参考</span>
        <button type="button" class="face-vault-trigger-btn"
          :class="{ active: faceVaultOpen || !!activeFaceName }"
          :title="activeFaceName ? `当前人设：${activeFaceName}` : '打开人设库，一键载入锁脸垫图'"
          @click.stop="emit('toggle-face-vault')">
          <span class="fv-tb-icon">👤</span>
          <span class="fv-tb-text">{{ activeFaceName || '人设库' }}</span>
        </button>
        <span class="card-hint">已传 {{ refImages.length }} 张</span>

        <FaceVaultPopover :open="!!faceVaultOpen" :api-base="apiBase || ''" :faces="faces || []"
          :active-face-id="activeFaceId" :ref-images="refImages"
          :default-unlock-hairstyle="values.unlock_hairstyle" @load-face="emit('load-face', $event)"
          @faces-updated="emit('faces-updated')" @open-face-library="emit('open-face-library')"
          @close="emit('close-face-vault')" />
      </div>

      <div class="upload-row">
        <div class="upload-trigger" @click="triggerUpload">
          <input type="file" ref="fileInput" @change="handleFileChange" multiple accept="image/*"
            style="display: none" />
          <span class="upload-icon">🖼️</span>
          <div class="upload-text-col">
            <span class="upload-main-txt">点击上传参考人脸 / 风格垫图</span>
            <span class="upload-sub-txt">Doubao Seedream 支持最多 10 张多图参考（单图 ≤ 30MB）</span>
          </div>
        </div>
        <button v-if="refImages.length > 0" class="clear-img-btn" @click="emit('clear-ref-images')">
          清空
        </button>
      </div>

      <label class="hair-unlock-toggle" title="勾选后仅锁定参考图五官骨相，允许发型随场景风力、穿搭或姿态自然变化（如扎马尾、戴帽、吹散）">
        <input type="checkbox" :checked="values.unlock_hairstyle"
          @change="emit('update-field', 'unlock_hairstyle', ($event.target as HTMLInputElement).checked)" />
        <span>仅锁五官（允许发型随场景自由变化）</span>
      </label>

      <div class="preview-strip" v-if="refImages.length > 0">
        <div v-for="(img, idx) in refImages" :key="idx" class="preview-thumb">
          <img :src="img" />
          <button class="thumb-del" @click="emit('remove-ref-image', idx)">×</button>
        </div>
      </div>
    </section>
  </aside>
</template>

<style scoped>
/* 风格选择胶囊 */
.style-pills {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin-bottom: 10px;
}
.style-pill {
  padding: 7px 6px;
  border-radius: 9px;
  border: 1px solid var(--border-subtle);
  background: rgba(35, 44, 64, 0.75);
  color: var(--text-sec);
  font-size: 0.77rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
  text-align: center;
}
.style-pill:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}
.style-pill.active {
  background: linear-gradient(135deg,
      rgba(99, 102, 241, 0.42),
      rgba(56, 189, 248, 0.32));
  border-color: var(--border-highlight);
  color: #ffffff;
  box-shadow: 0 3px 12px rgba(99, 102, 241, 0.25);
}
/* 04 垫图上传 */
.upload-row {
  display: flex;
  gap: 8px;
  align-items: stretch;
}
.upload-trigger {
  flex: 1;
  border: 1px dashed rgba(203, 213, 225, 0.32);
  background: rgba(35, 44, 64, 0.55);
  border-radius: 10px;
  padding: 8px 11px;
  display: flex;
  align-items: center;
  gap: 9px;
  cursor: pointer;
  transition: all 0.15s;
}
.upload-trigger:hover {
  border-color: var(--accent-cyan);
  background: rgba(56, 189, 248, 0.1);
}
.upload-icon {
  font-size: 1.15rem;
}
.upload-text-col {
  display: flex;
  flex-direction: column;
}
.upload-main-txt {
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--text-main);
}
.upload-sub-txt {
  font-size: 0.67rem;
  color: var(--text-muted);
}
.clear-img-btn {
  padding: 0 11px;
  border-radius: 9px;
  border: 1px solid rgba(244, 63, 94, 0.4);
  background: rgba(244, 63, 94, 0.15);
  color: #fda4af;
  font-size: 0.74rem;
  cursor: pointer;
}
.hair-unlock-toggle {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 0.72rem;
  color: var(--text-sec);
  cursor: pointer;
  user-select: none;
}
.hair-unlock-toggle input[type="checkbox"] {
  accent-color: var(--accent-cyan);
  width: 14px;
  height: 14px;
  cursor: pointer;
}
.hair-unlock-toggle:hover {
  color: #ffffff;
}
.preview-strip {
  display: flex;
  gap: 7px;
  margin-top: 8px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.preview-thumb {
  position: relative;
  width: 48px;
  height: 48px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.22);
  flex-shrink: 0;
}
.preview-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.thumb-del {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.85);
  color: #fff;
  border: none;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}
/* 左栏 02 拍摄方式 4 档紧凑胶囊（守住 1080p 单屏零滚动） */
.capture-mode-pills {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
  margin-bottom: 7px;
}
.capture-pill {
  padding: 5px 4px;
  border-radius: 7px;
  border: 1px solid var(--border-subtle);
  background: rgba(35, 44, 64, 0.75);
  color: var(--text-main);
  font-size: 0.71rem;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s ease;
  text-align: center;
  white-space: nowrap;
}
.capture-pill:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}
.capture-pill.active {
  background: linear-gradient(135deg, rgba(67, 56, 202, 0.82), rgba(37, 99, 235, 0.72));
  border-color: var(--border-highlight);
  color: #ffffff;
  text-shadow: 0 1px 1px rgba(0, 0, 0, 0.3);
  box-shadow: 0 2px 10px rgba(99, 102, 241, 0.25);
}
.card-hd-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.card-hd-actions .mini-link-btn {
  margin-left: 0;
}

.traces-trigger-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 7px;
  border-radius: 6px;
  border: 1px solid rgba(129, 140, 248, 0.35);
  background: rgba(99, 102, 241, 0.16);
  color: var(--text-sec, #cbd5e1);
  font-size: 0.7rem;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
}

.traces-trigger-btn:hover {
  border-color: rgba(129, 140, 248, 0.6);
  background: rgba(99, 102, 241, 0.28);
  color: #fff;
}

.traces-trigger-btn.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.38);
  color: #fff;
  box-shadow: 0 0 10px rgba(99, 102, 241, 0.35);
}

/* 04 卡：人设库触发按钮（hd 高度从 17px → 20px，用 margin 回收 4px） */
.card-04-ref > .card-hd {
  position: relative;
  margin-bottom: 6px;
}

.face-vault-trigger-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 20px;
  max-width: 64px;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid rgba(129, 140, 248, 0.35);
  background: rgba(99, 102, 241, 0.16);
  color: var(--text-sec, #cbd5e1);
  font-family: inherit;
  font-size: 0.70rem;
  line-height: 1;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: all 0.15s ease;
}

.face-vault-trigger-btn:hover {
  border-color: rgba(129, 140, 248, 0.6);
  background: rgba(99, 102, 241, 0.28);
  color: #fff;
}

.face-vault-trigger-btn.active {
  border-color: rgba(129, 140, 248, 0.85);
  background: rgba(99, 102, 241, 0.38);
  color: #fff;
  box-shadow: 0 0 10px rgba(99, 102, 241, 0.35);
}

.fv-tb-icon {
  font-size: 0.72rem;
  line-height: 1;
  flex-shrink: 0;
}

.fv-tb-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 窄屏（≤1440px）只留图标，保证「已传 N 张」不被挤没 */
@media (max-width: 1440px) {
  .face-vault-trigger-btn {
    width: 26px;
    max-width: 26px;
    padding: 0;
    justify-content: center;
  }

  .face-vault-trigger-btn .fv-tb-text {
    display: none;
  }
}
</style>

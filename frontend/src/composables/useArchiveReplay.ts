/* ==========================================================================
 * 归档导入 / 复现 composable（Batch B / 域③）
 *
 * 承载：.json / .png 归档解析 → applyArchiveRecord 写回表单；包会话复现结果
 *       回写纸娃娃六槽（applyPackReplayToFormState）；归档文件选择入口。
 *
 * 边界：只做「归档 → 表单」的纯数据复现，不碰生图请求（useStudioRender）、
 *       不碰表单交互主逻辑（useStudioForm）、不碰画廊/灯箱/封面等 UI 编排。
 * ========================================================================== */

import { nextTick, ref, type Ref } from "vue"
import {
  extractAigcMetaFromPngBuffer,
  resolveStaticOptionValue,
  resolveSlotValueByLabelOrValue as resolveSlotValueFromOptions,
  replayModularWardrobeSnapshot,
  replayLegacyModularWardrobe,
  applyModularWardrobeReplay,
  resolveArchiveCameraDirection,
  replayArchiveRecord,
  LEGACY_ARCHIVE_REPLAY_MESSAGE,
} from "../utils/archiveReplay"
import { normalizeEnvironmentalTraces } from "../prompt/builders/photography/traces"
import {
  type ModularWardrobeSelection,
  type WardrobeCatalog,
} from "../prompt/builders/photography/wardrobe"
import type { DyeableWardrobeSlot } from "../prompt/builders/photography/colorDye"
import {
  CAMERA_HEIGHT_OPTIONS,
  EXPRESSION_OPTIONS,
  getCupBadgeLabel,
  type VisualSlotKey,
} from "../config/studioOptions"
import { NO_EFFECT_ID, findPromptEffect } from "../config/promptEffects"
import type { PackSessionState } from "./usePackSession"
import type { StudioFormState } from "./useStudioForm"

export interface ArchiveReplayDeps {
  formState: StudioFormState
  wardrobeCatalog: Ref<WardrobeCatalog>
  currentSlots: Ref<Record<string, any>>
  globalConfig: Ref<any>
  compositionOptions: Ref<Array<{ label: string; value: string }>>
  activeCategoryMap: Record<VisualSlotKey, string>
  visualSearchQuery: Ref<string>
  tracesPopoverOpen: Ref<boolean>
  dyePopoverSlot: Ref<DyeableWardrobeSlot | null>
  refImages: Ref<string[]>
  clearPriorOverride: () => void
  packSession: PackSessionState
  /** 画布底部 / 归档类轻提示 */
  showImportReplayMsg: (msg: string) => void
  /** 进入创作台视图 */
  enterWorkbench: () => void
}

export interface ArchiveReplayApi {
  importArchiveInputRef: Ref<HTMLInputElement | null>
  triggerImportArchive: () => void
  handleImportArchiveFile: (e: Event) => Promise<void>
  applyArchiveRecord: (
    record: any,
    options?: { skipWardrobe?: boolean; skipScene?: boolean }
  ) => void
  applyPackReplayToFormState: () => void
}

export function useArchiveReplay(deps: ArchiveReplayDeps): ArchiveReplayApi {
  const {
    formState,
    wardrobeCatalog,
    currentSlots,
    globalConfig,
    compositionOptions,
    activeCategoryMap,
    visualSearchQuery,
    tracesPopoverOpen,
    dyePopoverSlot,
    refImages,
  } = deps

  const importArchiveInputRef = ref<HTMLInputElement | null>(null)

  const triggerImportArchive = () => importArchiveInputRef.value?.click()

  const resolveSlotValueByLabelOrValue = (
    slotKey: string,
    labelHint?: string,
    valueHint?: string
  ): string | null =>
    resolveSlotValueFromOptions(currentSlots.value?.[slotKey]?.options || [], labelHint, valueHint)

  const applyArchiveRecord = (
    record: any,
    options: { skipWardrobe?: boolean; skipScene?: boolean } = {}
  ) => {
    if (!record || typeof record !== "object") {
      throw new Error("无效的归档 JSON 结构")
    }
    const meta = (record.metadata && typeof record.metadata === "object" ? record.metadata : {}) as Record<string, any>
    const snap = (meta.state_snapshot && typeof meta.state_snapshot === "object" ? meta.state_snapshot : {}) as Record<string, any>

    // 1. 基础画幅、模型、写实档位
    const targetModel = String(snap.model || record.model || "").trim()
    if (targetModel) formState.model = targetModel

    const targetRealism = String(snap.realism_mode || meta.realism_mode || "").trim()
    if (targetRealism === "candid" || targetRealism === "raw" || targetRealism === "editorial") {
      formState.realism_mode = targetRealism
    }
    const targetCapture = String(snap.capture_mode || meta.capture_mode || "third_person").trim()
    formState.capture_mode =
      targetCapture === "mirror_selfie" ||
        targetCapture === "glass_reflection" ||
        targetCapture === "through_glass"
        ? targetCapture
        : "third_person"
    const targetRatio = String(snap.aspect_ratio || record.aspect_ratio || "").trim()
    if (targetRatio) formState.aspect_ratio = targetRatio

    const targetSize = String(snap.image_size || record.image_size || "").trim()
    if (targetSize === "1K" || targetSize === "1.5K" || targetSize === "2K") {
      formState.image_size = targetSize
    }

    // 2. 景别、构图、体型、罩杯、机位、微表情、发型开关
    const shotVal = resolveStaticOptionValue(globalConfig.value?.shot_types, meta.shot_type_label, snap.shot_type)
    if (shotVal !== null) formState.shot_type = shotVal

    const compVal = resolveStaticOptionValue(compositionOptions.value, meta.composition_label, snap.composition)
    if (compVal !== null) formState.composition = compVal

    const bodyVal = resolveStaticOptionValue(
      globalConfig.value?.body_types,
      meta.body_type_label,
      snap.body_type,
      (o, lbl) => {
        const ol = String(o.label || "")
        if (lbl.includes("丰满") && ol.includes("柔美丰盈")) return true
        if (lbl.includes("健壮") && ol.includes("普拉提紧致")) return true
        if ((lbl.includes("默认") || lbl.includes("纤细")) && ol.includes("纤细匀称")) return true
        return false
      }
    )
    if (bodyVal !== null) formState.body_type = bodyVal

    const cupVal = resolveStaticOptionValue(
      globalConfig.value?.cup_sizes,
      meta.cup_size_label,
      snap.cup_size,
      (o, lbl) => {
        const ol = String(o.label || "")
        if (getCupBadgeLabel(ol) === lbl) return true
        const letterMatch = lbl.match(/\b([A-G])\s*(?:cup|\+)?\b/i)
        if (letterMatch) {
          const letter = letterMatch[1].toUpperCase()
          if ((letter === "F" || letter === "G") && ol.includes("约 F+")) return true
          if (ol.includes(`约 ${letter}`)) return true
        }
        return false
      }
    )
    if (cupVal !== null) formState.cup_size = cupVal

    const heightVal = String(snap.camera_height || meta.camera_height || "").trim()
    if (CAMERA_HEIGHT_OPTIONS.some(h => h.value === heightVal)) {
      formState.camera_height = heightVal
    }

    const dirVal = resolveArchiveCameraDirection(snap, meta)
    if (dirVal !== null) {
      formState.camera_direction = dirVal
    }

    const exprVal = resolveStaticOptionValue(EXPRESSION_OPTIONS, meta.expression_label, snap.expression)
    if (exprVal !== null) formState.expression = exprVal

    if (typeof snap.unlock_hairstyle === "boolean") {
      formState.unlock_hairstyle = snap.unlock_hairstyle
    } else if (typeof meta.unlock_hairstyle === "boolean") {
      formState.unlock_hairstyle = meta.unlock_hairstyle
    }

    // 3. 左栏 03 光学插槽与右栏姿态/场景（优先按标签匹配最新词库，自动吃进最新补丁）
    const makeupVal = resolveSlotValueByLabelOrValue("makeup", meta.makeup_label, snap.makeup)
    if (makeupVal !== null) formState.makeup = makeupVal

    const lightVal = resolveSlotValueByLabelOrValue("lighting", meta.lighting_label, snap.lighting)
    if (lightVal !== null) formState.lighting = lightVal

    const camVal = resolveSlotValueByLabelOrValue("camera", meta.camera_label, snap.camera)
    if (camVal !== null) formState.camera = camVal

    // P-FC2：片场实拍档位白名单回填（缺省不覆盖；photography 归档不写这些键，行为零变化）
    const opticsReplay = String(meta.cinema_optics_value ?? snap.cinema_optics_value ?? "").trim()
    if (
      opticsReplay === "epic_35mm" ||
      opticsReplay === "anamorphic_blockbuster" ||
      opticsReplay === "gritty_location"
    ) {
      formState.cinema_optics = opticsReplay
    }
    const heroReplay = String(meta.hero_shot ?? snap.hero_shot ?? "").trim()
    if (heroReplay === "none" || heroReplay === "cut_in" || heroReplay === "wide_hero") {
      formState.hero_shot = heroReplay
    }

    const poseVal = resolveSlotValueByLabelOrValue("pose", meta.pose_label, snap.pose)
    if (poseVal !== null) formState.pose = poseVal

    if (!options.skipScene) {
      const sceneVal = resolveSlotValueByLabelOrValue("scene", meta.scene_label, snap.scene)
      if (sceneVal !== null) formState.scene = sceneVal
    }

    // 4. 服装双轨复现（整套高定 / 自由纸娃娃）
    const mode = (snap.wardrobe_mode || meta.wardrobe_mode) === "modular" ? "modular" : "preset"
    if (!options.skipWardrobe) {
      formState.wardrobe_mode = mode

      if (mode === "modular") {
        const slots = wardrobeCatalog.value.slots
        const mw = formState.modular_wardrobe as ModularWardrobeSelection
        const mwSnap = snap.modular_wardrobe

        if (mwSnap && typeof mwSnap === "object") {
          // 新版无损快照精确还原（含 modular_wardrobe.color_overrides 染色）
          applyModularWardrobeReplay(mw, replayModularWardrobeSnapshot(mwSnap, slots))
        } else {
          // 兼容旧版 v1 归档：按中文名 + final_prompt 穿搭段智能回填
          applyModularWardrobeReplay(mw, replayLegacyModularWardrobe(record, meta, slots))
        }
      } else {
        const clothVal = resolveSlotValueByLabelOrValue("clothing", meta.clothing_label, snap.clothing)
        if (clothVal !== null) formState.clothing = clothVal
      }

      // 无论 modular 还是 preset 归档，导入后都关闭可能残留的调色盘
      dyePopoverSlot.value = null
    }

    // 风格特效：归档里没有该字段（历史图）时回落「原片直出」，不污染旧图复现
    formState.prompt_effect = findPromptEffect(snap.prompt_effect || meta.prompt_effect)
      ? String(snap.prompt_effect || meta.prompt_effect)
      : NO_EFFECT_ID

    // 拟真痕迹：历史归档缺失时安全回落为空选择
    formState.environmental_traces = normalizeEnvironmentalTraces(snap.environmental_traces)
    tracesPopoverOpen.value = false

    activeCategoryMap.clothing = "ALL"
    activeCategoryMap.pose = "ALL"
    activeCategoryMap.scene = "ALL"
    visualSearchQuery.value = ""
    deps.clearPriorOverride()

    const hints: string[] = ["✅ 已复现搭配（已按最新词库重编）"]
    if (mode === "modular" && meta.used_deepseek_prior) {
      hints.push("可点「🧠 物理仲裁」按新规则重算")
    }
    if (Number(meta.ref_image_count || 0) > 0 && refImages.value.length === 0) {
      hints.push("提醒：左栏 04 尚未上传参考脸")
    }
    deps.showImportReplayMsg(hints.join(" · "))

    nextTick(() => {
      const selectedEl = document.querySelector(".right-options-scroll .option-card.selected")
      if (selectedEl) {
        selectedEl.scrollIntoView({ behavior: "smooth", block: "nearest" })
      }
    })
  }

  // ARC-1：把包会话的复现结果写回当前工作台表单（套装/场景选择保留在 packSession，供 UI-1 工作台消费）
  const applyPackReplayToFormState = () => {
    const { packSession } = deps
    formState.wardrobe_mode = packSession.wardrobe_mode.value === "modular" ? "modular" : "preset"
    const target = formState.modular_wardrobe as ModularWardrobeSelection
    const source = packSession.modular_wardrobe.value
    applyModularWardrobeReplay(target, {
      ...source,
      color_overrides: source.color_overrides || {},
    })
    // 套组态整段描述与原子元数据不属于六槽，单独透传，避免套组复现丢失 set_value
    target.set_value = source.set_value ?? null
    if (typeof source.atomic_set === "boolean") target.atomic_set = source.atomic_set
    else delete target.atomic_set
    if (Array.isArray(source.replaces_slots)) target.replaces_slots = [...source.replaces_slots]
    else delete target.replaces_slots
  }

  const handleImportArchiveFile = async (e: Event) => {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ""
    if (!file) return

    try {
      let parsed: any = null
      if (file.name.toLowerCase().endsWith(".png") || file.type === "image/png") {
        const buf = await file.arrayBuffer()
        parsed = extractAigcMetaFromPngBuffer(buf)
        if (!parsed) {
          deps.showImportReplayMsg("⚠️ 该 PNG 未包含 AIGC-M 元数据，请导入 output/ 下的原图或同名 .json")
          return
        }
      } else {
        const text = await file.text()
        parsed = JSON.parse(text)
      }
      // Phase 3B：统一走 archiveReplay v2（跨包复现）；v1 归档给非阻断提示，绝不抛错
      const outcome = await replayArchiveRecord(parsed, {
        pack: deps.packSession,
        // Core 底座照常回填，纸娃娃六槽交给包会话水合
        applyCoreState: rec => applyArchiveRecord(rec, { skipWardrobe: true }),
        enterWorkbench: () => {
          deps.enterWorkbench()
        },
      })
      if (outcome.status === "replayed") {
        applyPackReplayToFormState()
        deps.showImportReplayMsg(
          `✅ 已复现「${deps.packSession.manifest.value?.name || outcome.pack_id}」的作品参数`
        )
      } else if (outcome.status === "legacy-unsupported") {
        deps.showImportReplayMsg(LEGACY_ARCHIVE_REPLAY_MESSAGE)
      } else {
        deps.showImportReplayMsg(outcome.message)
      }
    } catch (err: any) {
      deps.showImportReplayMsg(`⚠️ 导入解析失败：${err?.message || err}`)
    }
  }

  return {
    importArchiveInputRef,
    triggerImportArchive,
    handleImportArchiveFile,
    applyArchiveRecord,
    applyPackReplayToFormState,
  }
}

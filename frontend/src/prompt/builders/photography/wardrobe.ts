import {
  detectBustGravityPosture,
  getBustImpactLevel,
  isFullBodyShot,
  isMidThighOrUpperShot,
  isRecliningOrSupinePose,
  type RealismMode,
} from "./engine"

import {
  resolveDyedWardrobeItem,
  type DyeableWardrobeSlot,
  type GarmentColorOverride,
  type WardrobeColorOverrides,
} from "./colorDye"

export type { DyeableWardrobeSlot, GarmentColorOverride, WardrobeColorOverrides }

export type WardrobeSlotKey =
  | "inner_top"
  | "outerwear"
  | "bottom"
  | "hosiery"
  | "footwear"
  | "accessories"

export type VisibilityStatus = "visible" | "partial" | "occluded" | "off_frame" | "none"
export type SupportMode = "default" | "structured_lift" | "unstructured_drape"
export type OuterwearState = "none" | "open" | "draped" | "closed"
export type TuckState = "auto" | "tucked" | "untucked"

export interface WardrobeItem {
  id: string
  label: string
  value: string
  peek?: string
  category?: string
  tags?: string[]
  favorite?: boolean
  thumb?: string
  meta?: Record<string, any>
}

export interface WardrobeOutfitPreset {
  id: string
  label: string
  category?: string
  favorite?: boolean
  thumb?: string
  support_mode: SupportMode
  outerwear_state: OuterwearState
  tuck_state: TuckState
  inner_top_id: string | null
  outerwear_id: string | null
  bottom_id: string | null
  hosiery_id: string | null
  footwear_id: string | null
  accessory_ids: string[]
  color_overrides?: WardrobeColorOverrides
  created_at?: string
}

export interface WardrobeCatalog {
  version: string
  slots: Record<WardrobeSlotKey, WardrobeItem[]>
  categories?: Record<WardrobeSlotKey, string[]>
  outfits?: WardrobeOutfitPreset[]
}

export interface ModularWardrobeSelection {
  support_mode: SupportMode
  inner_top: WardrobeItem | null
  outerwear: WardrobeItem | null
  outerwear_state: OuterwearState
  tuck_state: TuckState
  bottom: WardrobeItem | null
  hosiery: WardrobeItem | null
  footwear: WardrobeItem | null
  accessories: WardrobeItem[]
  color_overrides?: WardrobeColorOverrides
}

export interface OcclusionEntry {
  status: VisibilityStatus
  reason_zh: string
}

export type OcclusionMap = Record<
  "support" | "inner_top" | "outerwear" | "bottom" | "hosiery" | "footwear" | "accessories",
  OcclusionEntry
>

export interface CompiledWardrobeResult {
  occlusionMap: OcclusionMap
  isClosedChest: boolean
  hasHeadwearOverride: boolean
  attireProse: string
  visibleClothingForPose: string
}

function isCloseUp(shotType: string): boolean {
  const s = String(shotType || "").toLowerCase()
  return s.includes("close-up") || s.includes("close up") || s.includes("shoulders up") || s.includes("特写")
}

function isWaistUp(shotType: string): boolean {
  if (isCloseUp(shotType)) return false
  const s = String(shotType || "").toLowerCase()
  return s.includes("medium shot") || s.includes("waist-up") || s.includes("waist up") || s.includes("半身")
}

/**
 * 确定性 0ms 纸娃娃遮挡树编译器（前端实时草稿预览 & DeepSeek 门禁回退兜底）
 */
export function compileModularWardrobe(
  sel: ModularWardrobeSelection,
  shotType: string,
  cupSizeDesc: string,
  bodyTypeDesc: string,
  poseText: string,
  realismMode: RealismMode = "candid"
): CompiledWardrobeResult {
  const isLivedIn = realismMode !== "editorial"
  const closeUp = isCloseUp(shotType)
  const waistUp = isWaistUp(shotType)
  const midThighOrUpper = isMidThighOrUpperShot(shotType)
  const fullBody = isFullBodyShot(shotType)
  const cupImpact = cupSizeDesc ? getBustImpactLevel(cupSizeDesc) : "broad"
  const isLargeCup = cupImpact === "broad" || cupImpact === "dominant"
  const isPlump = /plump|voluptuous|gravure|full-figured|fleshy/i.test(bodyTypeDesc || "")
  const isReclining = isRecliningOrSupinePose(poseText)

  const outState: OuterwearState = sel.outerwear
    ? sel.outerwear_state === "none"
      ? "open"
      : sel.outerwear_state
    : "none"

  const occlusionMap: OcclusionMap = {
    support: { status: "none", reason_zh: "默认自然承托" },
    inner_top: sel.inner_top
      ? { status: "visible", reason_zh: "内搭主体可见" }
      : { status: "none", reason_zh: "未选内搭" },
    outerwear: sel.outerwear
      ? {
          status: "visible",
          reason_zh:
            outState === "closed"
              ? "外套闭合穿着"
              : outState === "draped"
              ? "外套披于双肩"
              : "外套敞开穿着",
        }
      : { status: "none", reason_zh: "未选外套" },
    bottom: sel.bottom
      ? { status: "visible", reason_zh: "下装主体可见" }
      : { status: "none", reason_zh: "未选下装" },
    hosiery: sel.hosiery
      ? { status: "visible", reason_zh: "丝袜可见" }
      : { status: "none", reason_zh: "未选丝袜" },
    footwear: sel.footwear
      ? { status: "visible", reason_zh: "全身照鞋履可见" }
      : { status: "none", reason_zh: "未选鞋履" },
    accessories:
      sel.accessories.length > 0
        ? { status: "visible", reason_zh: `已选 ${sel.accessories.length} 件配饰` }
        : { status: "none", reason_zh: "未选配饰" },
  }

  // ==================== 阶段 1：视锥裁切 (Frustum Culling) ====================
  if (closeUp) {
    if (sel.bottom) occlusionMap.bottom = { status: "off_frame", reason_zh: "特写景别裁切在画外" }
    if (sel.hosiery) occlusionMap.hosiery = { status: "off_frame", reason_zh: "特写景别裁切在画外" }
    if (sel.footwear) occlusionMap.footwear = { status: "off_frame", reason_zh: "特写景别裁切在画外" }
  } else if (waistUp) {
    if (sel.bottom) occlusionMap.bottom = { status: "partial", reason_zh: "半身像仅露出腰头衔接" }
    if (sel.hosiery) occlusionMap.hosiery = { status: "off_frame", reason_zh: "半身景别裁切在画外" }
    if (sel.footwear) occlusionMap.footwear = { status: "off_frame", reason_zh: "半身景别裁切在画外" }
  } else if (midThighOrUpper && !fullBody) {
    if (sel.footwear) occlusionMap.footwear = { status: "off_frame", reason_zh: "七分身画幅鞋履在画外" }
    const hosCov = String(sel.hosiery?.meta?.coverage || "")
    if (sel.hosiery && (hosCov === "knee_high" || hosCov === "ankle")) {
      occlusionMap.hosiery = { status: "off_frame", reason_zh: "七分身画幅中短袜在画外" }
    }
  }

  // ==================== 阶段 2：Z-Index 层级遮挡 ====================
  const outMeta = sel.outerwear?.meta || {}
  const topMeta = sel.inner_top?.meta || {}
  const botMeta = sel.bottom?.meta || {}

  // 2.1 外套闭合对内搭与短裙的遮挡
  if (sel.outerwear && outState === "closed") {
    if (sel.inner_top) {
      if (outMeta.closedNeckline === "high_closed") {
        occlusionMap.inner_top = { status: "occluded", reason_zh: "高领外套闭合完全遮挡内搭" }
      } else {
        occlusionMap.inner_top = { status: "partial", reason_zh: "外套闭合，仅领口露出内搭边缘" }
      }
    }
    if (
      sel.bottom &&
      occlusionMap.bottom.status === "visible" &&
      outMeta.length === "long" &&
      (botMeta.kind === "mini_skirt" || botMeta.kind === "shorts")
    ) {
      occlusionMap.bottom = { status: "partial", reason_zh: "长外套闭合遮盖大部分下装，仅露下摆边缘" }
    }
  }

  // 2.2 长裤/瑜伽裤/无开叉长裙对丝袜的遮挡
  if (sel.hosiery && occlusionMap.hosiery.status === "visible" && sel.bottom) {
    const botKind = String(botMeta.kind || "")
    if (botKind === "pants" || botKind === "leggings") {
      occlusionMap.hosiery = { status: "occluded", reason_zh: "长裤/瑜伽裤完全遮挡丝袜" }
    } else if (botKind === "long_skirt" && !botMeta.hasSlit && !fullBody) {
      occlusionMap.hosiery = { status: "occluded", reason_zh: "非开叉长裙在七分身下遮挡丝袜" }
    }
  }

  // 2.3 内衣承托态的物理衰减矩阵（厚重宽松衣物在 A-C Cup 下完全静默）
  const activeChestLayer = outState === "closed" && sel.outerwear ? sel.outerwear : sel.inner_top
  const activeChestMeta = activeChestLayer?.meta || {}
  const isHeavyLooseChest =
    activeChestMeta.thickness === "heavy" &&
    (activeChestMeta.fit === "loose" || outState === "closed")

  if (sel.support_mode !== "default") {
    if (!activeChestLayer) {
      occlusionMap.support = { status: "none", reason_zh: "未选择上装" }
    } else if (isHeavyLooseChest && !isLargeCup) {
      occlusionMap.support = {
        status: "occluded",
        reason_zh: "厚重宽松外层完全遮蔽承托形态",
      }
    } else if (isHeavyLooseChest && isLargeCup) {
      occlusionMap.support = {
        status: "partial",
        reason_zh: "厚重面料下仅显柔和自然体积轮廓",
      }
    } else if (outState === "closed") {
      occlusionMap.support = {
        status: "partial",
        reason_zh: "闭合外套弱化内层胸型结构细节",
      }
    } else {
      occlusionMap.support = {
        status: "visible",
        reason_zh:
          sel.support_mode === "unstructured_drape"
            ? "轻薄贴身层呈现无内衬自然重力垂坠"
            : "轻薄贴身层呈现聚拢上托轮廓",
      }
    }
  }

  // 2.4 判定可见胸口是否为封闭领口（真空穿闭合 V 领外套，或闭合 V 领外套配深/开放/抹胸内搭，均属开放领口）
  const isClosedChest =
    outState === "closed" && sel.outerwear
      ? outMeta.closedNeckline === "high_closed"
        ? true
        : outMeta.closedNeckline === "v_lapel"
          ? !sel.inner_top
            ? false
            : topMeta.neckline === "deep" ||
                topMeta.neckline === "open" ||
                topMeta.neckline === "strapless"
              ? false
              : true
          : true
      : sel.inner_top
        ? topMeta.neckline === "closed"
        : false

  // 2.5 配饰按景别过滤
  const visibleAccessories = sel.accessories.filter(acc => {
    const z = String(acc.meta?.zone || "")
    if (closeUp && (z === "waist" || z === "hand")) return false
    if (waistUp && z === "waist") return false
    return true
  })
  if (sel.accessories.length > 0 && visibleAccessories.length === 0) {
    occlusionMap.accessories = { status: "off_frame", reason_zh: "当前景别配饰位于画外" }
  } else if (visibleAccessories.length < sel.accessories.length) {
    occlusionMap.accessories = {
      status: "partial",
      reason_zh: `当前景别显示 ${visibleAccessories.length}/${sel.accessories.length} 件配饰`,
    }
  }

  // ==================== 阶段 3：空间分桶自然语言合成（应用可视化染色覆写，零修改原库） ====================
  const colorOverrides = sel.color_overrides || {}
  const innerTop = resolveDyedWardrobeItem(sel.inner_top, colorOverrides.inner_top)
  const outerwear = resolveDyedWardrobeItem(sel.outerwear, colorOverrides.outerwear)
  const bottom = resolveDyedWardrobeItem(sel.bottom, colorOverrides.bottom)
  const hosiery = resolveDyedWardrobeItem(sel.hosiery, colorOverrides.hosiery)
  const footwear = resolveDyedWardrobeItem(sel.footwear, colorOverrides.footwear)

  const parts: string[] = []

  // 桶 1：上半身（外套 + 内搭 + 承托重力物理）
  if (outerwear && outState === "closed") {
    const peekClause =
      occlusionMap.inner_top.status === "partial" && innerTop
        ? ` with a subtle ${innerTop.peek || "neckline edge"} peeking at the collar`
        : ""
    parts.push(`She wears a closed ${outerwear.value}${peekClause}.`)
  } else if (outerwear && innerTop) {
    const layerVerb =
      outState === "draped"
        ? "draped loosely over her shoulders (with empty sleeves hanging at her sides) above"
        : "worn properly with her arms through the sleeves and front left open over"
    parts.push(`She wears a ${outerwear.value} ${layerVerb} a ${innerTop.value}.`)
  } else if (innerTop) {
    parts.push(`She wears a ${innerTop.value}.`)
  } else if (outerwear) {
    parts.push(`She wears a ${outerwear.value}.`)
  }

  // 承托与上身布料响应句（胸型重力已由 Para 1 compileBustPhysics 单点声明，此处只描述面料随形物理并彻底移除 push-up 负向词）
  const isUprightGravity = detectBustGravityPosture(poseText) === "upright"
  if (occlusionMap.support.status === "visible" && isUprightGravity) {
    if (sel.support_mode === "unstructured_drape") {
      parts.push(
        "Unlined lightweight fabric settles softly with gravity and relaxed natural folds across the bodice."
      )
    } else if (sel.support_mode === "structured_lift") {
      parts.push(
        "Fitted upper-body fabric draws smoothly over the structured contour with crisp fold definition."
      )
    }
  } else if (occlusionMap.support.status === "partial" && isUprightGravity) {
    parts.push(
      isLivedIn
        ? "The outer layer drapes naturally over the upper body with soft everyday folds."
        : "The outer layer drapes naturally over the upper body with clean fold depth."
    )
  }

  // 桶 2：腰线衔接 + 下装 + 可见丝袜 + 全身鞋履
  if (bottom && (occlusionMap.bottom.status === "visible" || occlusionMap.bottom.status === "partial")) {
    if (occlusionMap.bottom.status === "partial" && outState === "closed" && outMeta.length === "long") {
      parts.push(`A narrow edge of her ${bottom.value} peeks beneath the coat hem.`)
    } else if (waistUp) {
      parts.push(`The top meets the waistband of her ${bottom.value} at the lower frame edge.`)
    } else {
      const isCropped = topMeta.length === "cropped" && outState !== "closed"
      const waistGlue = isCropped
        ? "Below the bare midriff, she wears"
        : sel.tuck_state === "tucked"
          ? isLivedIn
            ? "Tucked casually into"
            : "Tucked cleanly into"
          : sel.tuck_state === "untucked"
            ? "Falling naturally over"
            : "Paired with"
      if (waistGlue.startsWith("Below")) {
        parts.push(`${waistGlue} ${bottom.value}.`)
      } else {
        const hipFitPhrase = isLivedIn
          ? `settling naturally across the ${isPlump ? "plush hips" : "hips"} with soft everyday wear creases`
          : `fitting cleanly across the ${isPlump ? "plush hips" : "hips"}`
        parts.push(`${waistGlue} ${bottom.value}, ${hipFitPhrase}.`)
      }
    }
  }

  if (hosiery && occlusionMap.hosiery.status === "visible") {
    let hosText = hosiery.value
    if (midThighOrUpper && !fullBody) {
      hosText = hosText
        .replace(
          /over-the-knee socks gripping gently above the knees/gi,
          "thigh-high knit socks with the top band gripping gently on the upper thighs"
        )
        .replace(/\b(?:above|below|over|at)\s+the\s+knees?\b/gi, "on the upper thighs")
        .replace(/\bknee-high\b/gi, "upper-thigh")
    }
    parts.push(`Her legs are styled in ${hosText}.`)
  }

  if (footwear && occlusionMap.footwear.status === "visible") {
    parts.push(`Finished with ${footwear.value} grounded naturally on the surface.`)
  }

  // 桶 3：可见头面与身体配饰
  if (visibleAccessories.length > 0) {
    const accText = visibleAccessories.map(a => a.value).join(", ")
    parts.push(`Accessorized with ${accText}.`)
  }

  const hasHeadwearOverride = visibleAccessories.some(a => a.meta?.zone === "headwear")
  const visibleClothingForPose = [
    occlusionMap.outerwear.status === "visible" ? outerwear?.value : "",
    occlusionMap.inner_top.status === "visible" ? innerTop?.value : "",
    occlusionMap.bottom.status === "visible" ? bottom?.value : "",
  ]
    .filter(Boolean)
    .join(", ")

  return {
    occlusionMap,
    isClosedChest,
    hasHeadwearOverride,
    attireProse: parts.join(" ").trim(),
    visibleClothingForPose,
  }
}
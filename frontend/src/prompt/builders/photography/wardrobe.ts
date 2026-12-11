import {
  detectBustGravityPosture,
  getBustImpactLevel,
  isFullBodyShot,
  isMidThighOrUpperShot,
  isNonEmpty,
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
  /** 一体件标记：承载槽固定为 inner_top，命中后 replaces_slots 独立单品休眠 */
  atomic_set?: boolean
  /** 一体件接管、需进入 dormant 的独立单品槽位 */
  replaces_slots?: WardrobeSlotKey[]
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
  /**
   * 套组态整段描述（PackSet.value）。非空时 attireProse 只取该值，
   * 严禁逐槽 parts.join 拼接（防重复描写下装/外套）。
   */
  set_value?: string | null
  /** 套组级一体件标记（与承载槽 inner_top 单品标记取并集） */
  atomic_set?: boolean
  /** 套组级接管槽位（与承载槽单品 replaces_slots 取并集） */
  replaces_slots?: WardrobeSlotKey[]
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

/** 一体件的承载槽固定为 inner_top（连体衣/连衣裙/战袍等） */
export const ATOMIC_CARRIER_SLOT: WardrobeSlotKey = "inner_top"

/** atomic 接管槽位的统一遮蔽原因（lint/UI 与 occlusionMap 共用同一口径） */
export const ATOMIC_LOCK_REASON = "由一体件覆盖占用，独立单品锁定"

export const WARDROBE_SLOT_ORDER: WardrobeSlotKey[] = [
  "inner_top",
  "outerwear",
  "bottom",
  "hosiery",
  "footwear",
  "accessories",
]

export interface AtomicSuppression {
  active: boolean
  /** 被一体件接管、需休眠的槽位（不含承载槽） */
  lockedSlots: WardrobeSlotKey[]
  reason: string
}

/**
 * 推导 atomic 互斥态：承载槽（inner_top）单品标记 与 选择态标记取并集，
 * 接管槽位同样取并集并去重；承载槽自身永不进入 lockedSlots。
 */
export function resolveAtomicSuppression(
  sel: ModularWardrobeSelection | null | undefined
): AtomicSuppression {
  if (!sel) return { active: false, lockedSlots: [], reason: "" }
  const carrier = sel.inner_top
  const carrierAtomic = Boolean(carrier?.atomic_set) || Boolean(sel.atomic_set)
  const declared = [
    ...(Array.isArray(sel.replaces_slots) ? sel.replaces_slots : []),
    ...(Array.isArray(carrier?.replaces_slots) ? carrier!.replaces_slots! : []),
  ]
  const lockedSlots = Array.from(
    new Set(
      declared.filter(
        (slot): slot is WardrobeSlotKey =>
          WARDROBE_SLOT_ORDER.includes(slot) && slot !== ATOMIC_CARRIER_SLOT
      )
    )
  )
  return {
    active: carrierAtomic,
    lockedSlots: carrierAtomic ? lockedSlots : [],
    reason: carrierAtomic ? ATOMIC_LOCK_REASON : "",
  }
}

const GARMENT_TOKEN_SPLIT_RE = /[^a-z0-9]+/i

const garmentTokens = (text: string): Set<string> =>
  new Set(
    String(text || "")
      .toLowerCase()
      .split(GARMENT_TOKEN_SPLIT_RE)
      .filter(token => token.length > 2)
  )

/** token 级语义重复检查：共享 >=2 个有效词即判定为重复描写 */
const sharesGarmentTokens = (a: string, b: string): boolean => {
  const ta = garmentTokens(a)
  const tb = garmentTokens(b)
  if (ta.size === 0 || tb.size === 0) return false
  let hits = 0
  for (const token of tb) {
    if (ta.has(token)) hits += 1
    if (hits >= 2) return true
  }
  return false
}

const FOOTWEAR_MENTION_RE =
  /\b(?:shoes?|sneakers?|heels?|boots?|sandals?|mules?|loafers?|pumps?|flats?|slippers?|socks?|trainers?|stilettos?|espadrilles?|oxfords?|brogues?|footwear)\b/i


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

  // ==================== 阶段 0：atomic 一体件互斥（承载槽 inner_top） ====================
  const atomic = resolveAtomicSuppression(sel)
  const isSlotLocked = (slot: WardrobeSlotKey) => atomic.lockedSlots.includes(slot)
  // 被接管的槽位一律视为 dormant：桶合成与遮挡推演都不再读取其独立单品
  const activeInnerTop = isSlotLocked("inner_top") ? null : sel.inner_top
  const activeOuterwear = isSlotLocked("outerwear") ? null : sel.outerwear
  const activeBottom = isSlotLocked("bottom") ? null : sel.bottom
  const activeHosiery = isSlotLocked("hosiery") ? null : sel.hosiery
  const activeFootwear = isSlotLocked("footwear") ? null : sel.footwear
  const activeAccessories = isSlotLocked("accessories") ? [] : sel.accessories
  // set.value 保真：整段描述只走 modularAttireProse，禁止逐槽拼接
  const setProse = isNonEmpty(sel.set_value) ? String(sel.set_value).trim() : ""

  const outState: OuterwearState = activeOuterwear
    ? sel.outerwear_state === "none"
      ? "open"
      : sel.outerwear_state
    : "none"

  const occlusionMap: OcclusionMap = {
    support: { status: "none", reason_zh: "默认自然承托" },
    inner_top: activeInnerTop
      ? { status: "visible", reason_zh: "内搭主体可见" }
      : { status: "none", reason_zh: "未选内搭" },
    outerwear: activeOuterwear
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
    bottom: activeBottom
      ? { status: "visible", reason_zh: "下装主体可见" }
      : { status: "none", reason_zh: "未选下装" },
    hosiery: activeHosiery
      ? { status: "visible", reason_zh: "丝袜可见" }
      : { status: "none", reason_zh: "未选丝袜" },
    footwear: activeFootwear
      ? { status: "visible", reason_zh: "全身照鞋履可见" }
      : { status: "none", reason_zh: "未选鞋履" },
    accessories:
      activeAccessories.length > 0
        ? { status: "visible", reason_zh: `已选 ${activeAccessories.length} 件配饰` }
        : { status: "none", reason_zh: "未选配饰" },
  }

  // ==================== 阶段 1：视锥裁切 (Frustum Culling) ====================
  if (closeUp) {
    if (activeBottom) occlusionMap.bottom = { status: "off_frame", reason_zh: "特写景别裁切在画外" }
    if (activeHosiery) occlusionMap.hosiery = { status: "off_frame", reason_zh: "特写景别裁切在画外" }
    if (activeFootwear) occlusionMap.footwear = { status: "off_frame", reason_zh: "特写景别裁切在画外" }
  } else if (waistUp) {
    if (activeBottom) occlusionMap.bottom = { status: "partial", reason_zh: "半身像仅露出腰头衔接" }
    if (activeHosiery) occlusionMap.hosiery = { status: "off_frame", reason_zh: "半身景别裁切在画外" }
    if (activeFootwear) occlusionMap.footwear = { status: "off_frame", reason_zh: "半身景别裁切在画外" }
  } else if (midThighOrUpper && !fullBody) {
    if (activeFootwear) occlusionMap.footwear = { status: "off_frame", reason_zh: "七分身画幅鞋履在画外" }
    const hosCov = String(activeHosiery?.meta?.coverage || "")
    if (activeHosiery && (hosCov === "knee_high" || hosCov === "ankle")) {
      occlusionMap.hosiery = { status: "off_frame", reason_zh: "七分身画幅中短袜在画外" }
    }
  }

  // 阶段 1 后：被一体件接管的槽位统一计入 occluded，禁止误标 visible
  for (const slot of atomic.lockedSlots) {
    occlusionMap[slot] = { status: "occluded", reason_zh: ATOMIC_LOCK_REASON }
  }

  // ==================== 阶段 2：Z-Index 层级遮挡 ====================
  const outMeta = activeOuterwear?.meta || {}
  const topMeta = activeInnerTop?.meta || {}
  const botMeta = activeBottom?.meta || {}

  // 2.1 外套闭合对内搭与短裙的遮挡
  if (activeOuterwear && outState === "closed") {
    if (activeInnerTop) {
      if (outMeta.closedNeckline === "high_closed") {
        occlusionMap.inner_top = { status: "occluded", reason_zh: "高领外套闭合完全遮挡内搭" }
      } else {
        occlusionMap.inner_top = { status: "partial", reason_zh: "外套闭合，仅领口露出内搭边缘" }
      }
    }
    if (
      activeBottom &&
      occlusionMap.bottom.status === "visible" &&
      outMeta.length === "long" &&
      (botMeta.kind === "mini_skirt" || botMeta.kind === "shorts")
    ) {
      occlusionMap.bottom = { status: "partial", reason_zh: "长外套闭合遮盖大部分下装，仅露下摆边缘" }
    }
  }

  // 2.2 长裤/瑜伽裤/无开叉长裙对丝袜的遮挡
  if (activeHosiery && occlusionMap.hosiery.status === "visible" && activeBottom) {
    const botKind = String(botMeta.kind || "")
    if (botKind === "pants" || botKind === "leggings") {
      occlusionMap.hosiery = { status: "occluded", reason_zh: "长裤/瑜伽裤完全遮挡丝袜" }
    } else if (botKind === "long_skirt" && !botMeta.hasSlit && !fullBody) {
      occlusionMap.hosiery = { status: "occluded", reason_zh: "非开叉长裙在七分身下遮挡丝袜" }
    }
  }

  // 2.3 内衣承托态的物理衰减矩阵（厚重宽松衣物在 A-C Cup 下完全静默）
  const activeChestLayer = outState === "closed" && activeOuterwear ? activeOuterwear : activeInnerTop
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
    outState === "closed" && activeOuterwear
      ? outMeta.closedNeckline === "high_closed"
        ? true
        : outMeta.closedNeckline === "v_lapel"
          ? !activeInnerTop
            ? false
            : topMeta.neckline === "deep" ||
                topMeta.neckline === "open" ||
                topMeta.neckline === "strapless"
              ? false
              : true
          : true
      : activeInnerTop
        ? topMeta.neckline === "closed"
        : false

  // 2.5 配饰按景别过滤
  const visibleAccessories = activeAccessories.filter(acc => {
    const z = String(acc.meta?.zone || "")
    if (closeUp && (z === "waist" || z === "hand")) return false
    if (waistUp && z === "waist") return false
    return true
  })
  if (activeAccessories.length > 0 && visibleAccessories.length === 0) {
    occlusionMap.accessories = { status: "off_frame", reason_zh: "当前景别配饰位于画外" }
  } else if (visibleAccessories.length < activeAccessories.length) {
    occlusionMap.accessories = {
      status: "partial",
      reason_zh: `当前景别显示 ${visibleAccessories.length}/${activeAccessories.length} 件配饰`,
    }
  }

  // ==================== 阶段 3：空间分桶自然语言合成（应用可视化染色覆写，零修改原库） ====================
  const colorOverrides = sel.color_overrides || {}
  const innerTop = resolveDyedWardrobeItem(activeInnerTop, colorOverrides.inner_top)
  const outerwear = resolveDyedWardrobeItem(activeOuterwear, colorOverrides.outerwear)
  const bottom = resolveDyedWardrobeItem(activeBottom, colorOverrides.bottom)
  const hosiery = resolveDyedWardrobeItem(activeHosiery, colorOverrides.hosiery)
  const footwear = resolveDyedWardrobeItem(activeFootwear, colorOverrides.footwear)

  const parts: string[] = []

  if (setProse) {
    // 套组态：整段 value 为唯一主描述，严禁逐槽拼接；仅鞋履做「未覆盖且 token 不重复」单槽补链
    if (
      footwear &&
      occlusionMap.footwear.status === "visible" &&
      !FOOTWEAR_MENTION_RE.test(setProse) &&
      !sharesGarmentTokens(setProse, footwear.value)
    ) {
      parts.push(`${setProse} Finished with ${footwear.value} grounded naturally on the surface.`)
    } else {
      parts.push(setProse)
    }
  } else {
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
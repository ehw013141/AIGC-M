// frontend/src/prompt/lint.ts
import { resolveViewTier, detectPoseFacing, isStrongFrontPoseText } from "./builders/photography/viewVisibility"
import {
  resolveAtomicSuppression,
  type ModularWardrobeSelection,
  type WardrobeSlotKey,
} from "./builders/photography/wardrobe"

export type LintIssue = {
  id: string
  level: "error" | "warn" | "info"
  message: string
  suggestion?: string
}

export type LintContext = {
  styleId: string
  aspectRatio?: string
  shotType?: string
  pose?: string
  clothing?: string
  wardrobeMode?: "preset" | "modular"
  modularWardrobe?: {
    inner_top?: {
      id?: string
      label?: string
      value?: string
      meta?: Record<string, any>
      atomic_set?: boolean
      replaces_slots?: string[]
    } | null
    outerwear?: {
      id?: string
      label?: string
      value?: string
      meta?: Record<string, any>
      atomic_set?: boolean
      replaces_slots?: string[]
    } | null
    outerwear_state?: string
    bottom?: { id?: string; label?: string; value?: string; meta?: Record<string, any> } | null
    footwear?: { id?: string; label?: string; value?: string; meta?: Record<string, any> } | null
    /** 套组态整段描述（atomic 套组以 value 覆盖，无需逐槽选择） */
    set_value?: string | null
    /** 套组级一体件标记 */
    atomic_set?: boolean
    /** 套组级接管槽位 */
    replaces_slots?: string[]
  } | null
  scene?: string
  lighting?: string
  makeup?: string
  expression?: string
  realismMode?: string
  hasImages?: boolean
  captureMode?: string
  cameraHeight?: string
  cameraDirection?: string
  environmentalTraces?: { items?: string[]; intensity?: string } | null
  suppressedTraces?: string[]
}

export function lintPrompt(prompt: string, ctx: LintContext): LintIssue[] {
  const issues: LintIssue[] = []
  const p = (prompt || "").toLowerCase()
  const shot = (ctx.shotType || "").toLowerCase()
  const scene = (ctx.scene || "").toLowerCase()
  const light = (ctx.lighting || "").toLowerCase()
  const rawPose = (ctx.pose || "").toLowerCase()
  const cloth = (ctx.clothing || "").toLowerCase()
  const makeup = (ctx.makeup || "").toLowerCase()
  const expr = (ctx.expression || "").toLowerCase()
  const ar = String(ctx.aspectRatio || "")
  const mw = ctx.wardrobeMode === "modular" ? ctx.modularWardrobe : null
  const traceItems = Array.isArray(ctx.environmentalTraces?.items)
    ? ctx.environmentalTraces!.items!.filter((x): x is string => typeof x === "string")
    : []
  const hasTrace = (id: string) => traceItems.includes(id)

  const isCloseUp = shot.includes("close-up") || shot.includes("shoulders up")
  const isWaistUp = !isCloseUp && (shot.includes("medium shot") || shot.includes("waist-up") || shot.includes("waist up"))
  const isMidThigh = !isCloseUp && !isWaistUp && (shot.includes("mid-thigh") || shot.includes("american") || shot.includes("cowboy"))
  const isNonFullBody = isCloseUp || isWaistUp || isMidThigh
  const isFullBody = !isNonFullBody && (shot.includes("full body") || shot.includes("head-to-toe"))
  const isReclining = /lying|reclining|supine|prone|sheets|mattress|pillows|chaise|sofa/.test(rawPose)

  // ==================== 1. 告警级冲突 (Error / Warn，点亮底部黄色提醒) ====================
  if (isNonFullBody && p.includes("full-body lock")) {
    issues.push({
      id: "crop-fullbody-conflict",
      level: "error",
      message: "检测到非全身景别与 FULL-BODY LOCK 冲突，可能导致画面拉远出脚。",
      suggestion: "请切回「实时组合提示词」或移除手动添加的 FULL-BODY LOCK。",
    })
  }

  if (mw) {
    // atomic 一体件接管态：被覆盖的槽位视为 dormant，交叉规则与空槽告警都先判槽是否被屏蔽
    const atomic = resolveAtomicSuppression(mw as unknown as ModularWardrobeSelection)
    const isSlotLocked = (slot: WardrobeSlotKey) => atomic.lockedSlots.includes(slot)
    const activeInner = isSlotLocked("inner_top") ? null : mw.inner_top
    const activeOuter = isSlotLocked("outerwear") ? null : mw.outerwear
    const activeBottom = isSlotLocked("bottom") ? null : mw.bottom
    const hasSetProse =
      typeof mw.set_value === "string" && mw.set_value.trim() !== ""

    if (!activeInner && !activeOuter && !activeBottom && !hasSetProse) {
      issues.push({
        id: "modular-empty-wardrobe",
        level: "warn",
        message: "自由纸娃娃尚未选择主服装单品（内搭/外套/下装均为空）。",
        suggestion: "请在右栏至少点选一件上装或下装单品。",
      })
    }

    const inMeta = activeInner?.meta || {}
    const outMeta = activeOuter?.meta || {}
    if (
      activeInner &&
      activeOuter &&
      (inMeta.thickness === "heavy" || inMeta.fit === "loose") &&
      outMeta.thickness === "thin"
    ) {
      issues.push({
        id: "heavy-inner-thin-outer",
        level: "warn",
        message: "厚重/宽松内搭叠穿轻薄修身外套易显臃肿或穿模。",
        suggestion: "建议将内搭换成修身轻薄款式，或将外套换成大衣/西装/风衣。",
      })
    }

    if (activeOuter?.id === "out_wrap_cardigan" && mw.outerwear_state === "draped") {
      issues.push({
        id: "wrap-cardigan-draped",
        level: "warn",
        message: "交叉绑带开衫设为「披肩上」易产生前襟结构畸变。",
        suggestion: "建议将外套状态切换为「闭合扣紧」或「敞开穿」。",
      })
    }
  }

  if (isFullBody && !isReclining && (ar === "16:9" || ar === "21:9")) {
    issues.push({
      id: "fullbody-ultrawide-risk",
      level: "warn",
      message: `站立全身照搭配 ${ar} 超宽横屏易导致切脚或人物偏小。`,
      suggestion: "建议切换至 3:4 / 2:3 / 4:5 / 9:16 竖屏画幅，或改选「远景环境人像」。",
    })
  }

  const isCryingMakeup = /\b(tear-stained|crying|heartbreaking)\b/.test(makeup)
  const isSmilingExpr = /\b(smile|laugh|amusement|playful|dimple)\b/.test(expr)
  if (isCryingMakeup && isSmilingExpr) {
    issues.push({
      id: "crying-smile-conflict",
      level: "warn",
      message: "哭泣妆与微笑表情冲突（引擎已自动静默微笑）。",
      suggestion: "建议将微表情切为「默认」或「清冷松弛」以贴合妆容情绪。",
    })
  }

  const isTubOrOnsen = /\b(bathtub|onsen)\b/.test(scene)
  const isStreetHeavyCloth = /\b(jeans|denim|leather|hoodie|jacket|blazer|trench|overcoat|boots|sneakers|loafers)\b/.test(cloth)
  if (isTubOrOnsen && isStreetHeavyCloth) {
    issues.push({
      id: "streetwear-in-tub",
      level: "warn",
      message: "街头/厚重穿搭搭配浴缸或温泉场景存在穿帮风险。",
      suggestion: "建议切换为泳装/睡裙，或将场景更换为室内/街拍。",
    })
  }

  if (
    hasTrace("sweat_damp_marks") &&
    /\b(gown|evening|silk|satin|velvet|qipao|cheongsam|leather|blazer|trench|overcoat)\b/.test(cloth)
  ) {
    issues.push({
      id: "sweat-stain-formal-conflict",
      level: "warn",
      message: "礼服/正装搭配「运动汗渍」可能产生违和感。",
      suggestion: "建议取消「运动汗渍」，或切换为运动/日常休闲穿搭。",
    })
  }

  // ==================== 2. 自动兜底回执 (Info，优先展示具体生效的自动修正) ====================
  const hasNaturalSunCue = scene.includes("sunlight") || scene.includes("morning") || scene.includes("daylight")
  const isNightOrArtIndoor =
    !hasNaturalSunCue &&
    /\b(night|midnight|dark|speakeasy|jazz bar|fireplace|ballroom|cabaret|opera|foyer|chandelier|palace|gallery|study|library|dressing salon|bathroom|bathtub)\b/.test(scene)
  const isRainyScene = /\b(rainy|rain-streaked|misty rain)\b/.test(scene)
  const isTreelessOutdoor = /\b(desert|dune|beach|ocean|infinity pool|overwater|santorini|sundeck|yacht|rooftop|tennis|court|avenue)\b/.test(scene)
  const isDayOrGodRays = /\b(sunlight|daylight|overcast|noon|outdoor|golden hour|god rays|volumetric|through leaves)\b/.test(light)

  if (
    (isNightOrArtIndoor && isDayOrGodRays) ||
    (isRainyScene && /\b(sunlight|golden hour|noon|through leaves|god rays)\b/.test(light)) ||
    (isTreelessOutdoor && light.includes("through leaves"))
  ) {
    issues.push({
      id: "lighting-auto-adapted",
      level: "info",
      message: "光影与当前场景天气/时段不一致，引擎已自动转为实景自然环境光。",
    })
  }

  const hasHarmonizedProp =
    ((rawPose.includes("tennis net") || rawPose.includes("racket")) && !/\b(tennis|court)\b/.test(scene)) ||
    (rawPose.includes("ballet barre") && !/\b(pilates|ballet|studio)\b/.test(scene)) ||
    (/(silk sheets|mattress|plush bed)/.test(rawPose) && !/\b(bedroom|penthouse|hotel|sheets)\b/.test(scene)) ||
    (rawPose.includes("grand staircase") && !/\b(staircase|opera|ballroom|palace|gallery|hotel)\b/.test(scene)) ||
    (rawPose.includes("bar stool") && !/\b(bar|speakeasy|kitchen|island|cafe|coffee|penthouse)\b/.test(scene)) ||
    (/(coffee cup|smartphone)/.test(rawPose) && /\b(bathtub|onsen|infinity pool|plunge pool)\b/.test(scene))

  if (hasHarmonizedProp) {
    issues.push({
      id: "pose-prop-scene-harmonized",
      level: "info",
      message: "姿态道具与当前场景不一致，引擎已自动替换为贴合实景的支撑互动。",
    })
  }

  if (
    (isCloseUp || isWaistUp) &&
    /(gown slit|legs crossed|lower legs|grand staircase|near waist level|near her lap)/.test(rawPose)
  ) {
    issues.push({
      id: "upper-crop-pose-adapted",
      level: "info",
      message: "当前为特写/半身裁切，引擎已自动收敛画外腿脚与腰下动作。",
    })
  }

  const footwearSuppressed = Array.isArray(ctx.suppressedTraces)
    ? ctx.suppressedTraces.includes("footwear_everyday_wear")
    : isNonFullBody ||
      isTubOrOnsen ||
      /\b(bed|bedroom|sheets|mattress|pillows)\b/.test(scene) ||
      isReclining

  if (hasTrace("footwear_everyday_wear") && footwearSuppressed) {
    issues.push({
      id: "footwear-wear-suppressed",
      level: "info",
      message: "当前景别或场景下鞋履不可见，引擎已自动静默「鞋履微脏磨损」。",
    })
  }

  if (
    hasTrace("light_rain_damp") &&
    /\b(sunlight|sun-drenched|sunny|bedroom|studio|gym|elevator|office)\b/.test(scene) &&
    !/\b(rain|wet|mist)\b/.test(scene)
  ) {
    issues.push({
      id: "rain-trace-dry-scene",
      level: "info",
      message: "当前场景偏干燥室内/日光，搭配「雨后微湿」可能不够自然。",
      suggestion: "建议切换至雨天、湿地或户外场景。",
    })
  }

  const captureModeLabel =
    ctx.captureMode === "mirror_selfie"
      ? "对镜自拍"
      : ctx.captureMode === "glass_reflection"
        ? "玻璃对影"
        : ctx.captureMode === "through_glass"
          ? "隔玻璃拍"
          : "朋友随手拍"

  const modeLabel =
    ctx.realismMode === "raw"
      ? `📱 生图抓拍（强去 AI · 允许自然曝光妥协与暗部颗粒）· ${captureModeLabel}`
      : ctx.realismMode === "editorial"
        ? `📸 精致写真（保留高张力曲线与细腻妆光）· ${captureModeLabel}`
        : `📱 原相机生活照（${captureModeLabel} · 标准模式中等景深）`

  if (p.includes("standard photo mode (not portrait mode)")) {
    issues.push({
      id: "smartphone-friend-pipeline",
      level: "info",
      message: modeLabel,
    })
  }

  // ==================== 3. 相机方向 × 姿态一致性（Phase 1 背面视野） ====================
  const cameraDirection = String(ctx.cameraDirection || "")
  const viewTier = resolveViewTier(cameraDirection)
  const dirLower = cameraDirection.toLowerCase()
  const strongFrontPose = isStrongFrontPoseText(rawPose)
  const poseFacing = detectPoseFacing(rawPose)

  if (viewTier === "pure_back" && strongFrontPose) {
    issues.push({
      id: "back-view-front-pose-conflict",
      level: "warn",
      message: "纯背影机位与姿态中的正面直视/眼神接触描述冲突，可能把画面拉回正脸。",
      suggestion: "建议将人物朝向切为「越肩回眸」/「正面直视」，或把姿态换成背身/侧身动作。",
    })
  }

  // 纯背影 × 侧脸/头转：编译期已剥离 profile 措辞，此处仅做兜底回执
  if (
    viewTier === "pure_back" &&
    /\b(?:in|into|to)\s+profile\b|\bside[-\s]profile\b|90[-\s]degree\s+profile\b/i.test(rawPose)
  ) {
    issues.push({
      id: "back-view-profile-pose-cleaned",
      level: "info",
      message: "纯背影机位下姿态中的侧脸/头转（profile）描述已在编译期剥离，避免背身轮廓与侧脸互搏。",
    })
  }

  if (viewTier === "over_shoulder" && strongFrontPose) {
    issues.push({
      id: "over-shoulder-front-pose-conflict",
      level: "warn",
      message: "越肩回眸机位与姿态中的强正面直视/眼神接触描述冲突，可能把画面拉成完整正脸转身。",
      suggestion: "建议保留越肩回眸（仅头肩轻转），或把姿态中的正脸直视改成背身/侧身动作。",
    })
  }

  if (
    dirLower.includes("front") &&
    !strongFrontPose &&
    (poseFacing === "pure_back" || poseFacing === "over_shoulder")
  ) {
    issues.push({
      id: "front-view-back-pose-conflict",
      level: "warn",
      message: "正面直视机位与背对/回眸姿态冲突，正脸与背影可能互搏。",
      suggestion: "建议把人物朝向切为「越肩回眸」/「纯背影」，或换成正脸朝前的姿态。",
    })
  }

  if (
    String(ctx.cameraHeight || "").toLowerCase().includes("ground") &&
    (isCloseUp || isWaistUp)
  ) {
    issues.push({
      id: "ground-level-close-auto-downgraded",
      level: "info",
      message: "贴地仰拍在特写/半身景别下易显鼻孔，引擎已自动降级为腰腹微仰。",
    })
  }

  if (
    (ctx.captureMode === "mirror_selfie" || ctx.captureMode === "glass_reflection") &&
    viewTier === "pure_back"
  ) {
    issues.push({
      id: "back-view-reflection-info",
      level: "info",
      message: "对镜/玻璃反拍采用纯背影，镜中仅呈现背影，手机镜头朝向反射面，面部不进入画面。",
    })
  }

  return issues
}

// frontend/src/prompt/builders/cinemaSet.ts
// 片场实拍（render_profile === "cinema_set"）编译支路：五段式电影片场提示词。
// 纯 TS：只 import photography 的纯函数（禁 compileBustPhysics / getSmartphonePipelineSpec）。

import type { BuildContext, PromptBuildResult } from "./types"
import {
  getBustImpactLevel,
  isCloseUpShot,
  isFullBodyShot,
  isEstablishingShot,
  isMediumWaistUpShot,
  isMidThighShot,
} from "./photography/engine"
import {
  compileEnvironmentalTraces,
  normalizeEnvironmentalTraces,
} from "./photography/traces"
import {
  BUST_TAILORING_PHRASES,
  BUST_VOLUME_ONLY_PHRASES,
  CUT_IN_CROP_BOUNDARY,
  DEFAULT_CINEMA_OPTICS,
  DEFAULT_HERO_SHOT,
  getCinemaOpticsOption,
  getHeroShotOption,
  getBustTailoringPhraseCutIn,
  scrubAntiEuropeanTraits,
  scrubBannedTokens,
  scrubCameraFacing,
  type BustImpactLevel,
  type CinemaOpticsId,
  type HeroShotId,
} from "./cinemaSetPresets"

/* ============================ 下装剥离（Cut-In 专用） ============================ */

/** 下装/腿部 token：Cut-In 正文一律不得出现（含否句） */
const LOWER_BODY_TOKEN_RE =
  /\b(?:skirts?|leggings|trousers|pants|boots?|greaves|leg armor|lower garment|floor-length|thighs?|knees?|calves?|calf|hems?|gowns?)\b/i

/** 上装/披风/甲片保护词：切段前先护出，避免连带丢失 */
const UPPER_PROTECT_RE =
  /\b(?:pauldrons?|capes?|cloaks?|collars?|clasp-belt|clasps?|gorget|tiara|arm guards?|breastplates?|cuirass|shoulder armor|shoulders?|helmets?|chest plate|chest panel|bodice)\b/gi

/** 引导下装的介词短语起点 */
const LOWER_BODY_PREP_RE = /\b(?:over|into|down to|down over|beneath|draped over)\b[\s\S]*$/i

/**
 * Cut-In 两段式剥离：
 * (a) 删尾随下装介词短语（over/into/down to 引导的 skirt|leggings|... 短语，不吞上装）；
 * (b) 按 , ; 切段丢弃含下装词的整段后重拼。
 * 上装/披风/甲片词先占位保护，剥离后原样还原。
 */
export function stripLowerBodyForCutIn(text: string): string {
  let s = String(text || "").trim()
  if (!s) return ""

  const protectedWords: string[] = []
  s = s.replace(UPPER_PROTECT_RE, match => {
    protectedWords.push(match)
    return `@@P${protectedWords.length - 1}@@`
  })

  const segments = s
    .split(/[,;]/)
    .map(segment => segment.trim())
    .filter(Boolean)

  const kept: string[] = []
  for (const segment of segments) {
    if (!LOWER_BODY_TOKEN_RE.test(segment)) {
      kept.push(segment)
      continue
    }
    // (a) 先尝试只删介词引导的下装尾巴，保住同段上装
    const prep = segment.match(LOWER_BODY_PREP_RE)
    if (prep && typeof prep.index === "number" && LOWER_BODY_TOKEN_RE.test(prep[0])) {
      const head = segment.slice(0, prep.index).replace(/[\s,;]+$/g, "").trim()
      if (head && !LOWER_BODY_TOKEN_RE.test(head)) {
        kept.push(head)
        continue
      }
    }
    // (b) 整段丢弃
  }

  let out = kept.join(", ")
  out = out.replace(/@@P(\d+)@@/g, (_match, index: string) => protectedWords[Number(index)] || "")
  out = out
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,;:.])/g, "$1")
    .replace(/[,;]\s*(?=[,;.])/g, "")
    .replace(/^[\s,;.]+|[\s,;]+$/g, "")
    .trim()
  return out
}

/** Cut-In 姿态剥离：丢弃含腿/脚/全身动作的整段 */
const POSE_LOWER_RE =
  /\b(?:legs?|feet|foot|toes?|heels?|thighs?|knees?|calves?|full body|head-to-toe|mid-stride|stride|steps?)\b/i

function stripLowerBodyFromPose(poseText: string): string {
  const segments = String(poseText || "")
    .split(/[,;]/)
    .map(segment => segment.trim())
    .filter(Boolean)
  const kept = segments.filter(segment => !POSE_LOWER_RE.test(segment))
  return kept
    .join(", ")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,;:.])/g, "$1")
    .replace(/^[\s,;.]+|[\s,;]+$/g, "")
    .trim()
}

/**
 * Cut-In 姿态兜底清洗：剥离低机位仰拍 / 地面远景 / 全身 / 迈步等不适用语义，
 * 保留「上举施法」类核心动作。正则均带词边界，避免误伤。
 */
export function sanitizeCutInPose(poseText: string): string {
  return poseText
    // 只吃掉低机位引导短语（可选 as），保留其后的核心动作，避免吞整段
    .replace(/\b(?:(?:from\s+)?a\s+)?low\s+camera\s+angle\s+looking\s+up(?:\s+as)?[,.;]?\s*/gi, "")
    .replace(/\b(?:rises?|lifting)\s+midair\b/gi, "lifts into an extended upward invocation")
    .replace(/\bmidair\b/gi, "")
    .replace(/\b(?:distant\s+)?temple(?:\s+terrace)?\s+(?:far\s+)?below\b/gi, "")
    .replace(/\btemple terrace\b/gi, "")
    .replace(/\bfull body\b|\bhead-to-toe\b|\bhead to toe\b/gi, "")
    .replace(/\bmid-stride\b/gi, "")
    // 短语剔除后可能留下悬空介词（"swirling over a ;"），一并收掉
    .replace(/\b(?:over|across|along|near|above|beneath|below|through|within)\s+(?:a\s+|an\s+|the\s+)?(?=[;,.]|$)/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim()
}

/* ============================ 必杀 / 技能识别 ============================ */

const ULTIMATE_RE =
  /\b(arcs?|electrical|frost|arcane|shadow|holy|sacred light|searing-white|light-blade|mana|spell|charged|surge|glowing runes?)\b/i
const CHARGE_RE =
  /\b(chain of|coil|wind-up|drawing a recurve bow|thrust|swing|overhead)\b/i

function isSkillOrUltimate(poseText: string): boolean {
  return ULTIMATE_RE.test(poseText) || CHARGE_RE.test(poseText)
}

/* ============================ 工具 ============================ */

function readForm(ctx: BuildContext): Record<string, unknown> {
  return (ctx.form || {}) as Record<string, unknown>
}

function asText(value: unknown): string {
  if (value == null) return ""
  return String(value)
}

function trimSentence(text: string): string {
  return text.replace(/[\s,;.]+$/g, "").trim()
}

/* ============================ 戏服材质判定（硬边界自适应） ============================ */

const SOFT_MATERIALS = new Set([
  "silk",
  "satin",
  "chiffon",
  "brocade",
  "velvet",
  "lace",
  "tulle",
  "organza",
  "cotton",
  "linen",
])
const ARMOR_TEXT_RE =
  /\b(?:armor|armour|plate|cuirass|pauldrons?|breastplate|mail|greaves?|wrought-iron|spiked|forged|steel)\b/i

/** 判断是否为柔软高定系（无真实甲片）：material 命中软材质优先，否则按去否定后的文本判甲 */
function isSoftCouture(attire: string, material?: string): boolean {
  if (material && SOFT_MATERIALS.has(material.toLowerCase())) return true
  const stripped = attire.replace(
    /\b(?:no|without|never|not)\b[^.;]*\b(?:steel|iron|metal|plate|pauldrons?|armor|armour|greaves?)\b[^.;]*/gi,
    " "
  )
  return !ARMOR_TEXT_RE.test(stripped)
}

/** 从 form.modular_wardrobe 各槽单品 meta.material 解析面料；拿不到返回空串 */
function resolveAttireMaterial(form: Record<string, unknown>): string {
  const wardrobe = form.modular_wardrobe
  if (!wardrobe || typeof wardrobe !== "object") return ""
  const slots = wardrobe as Record<string, unknown>
  const candidates: unknown[] = [
    slots.inner_top,
    slots.outerwear,
    slots.bottom,
    slots.hosiery,
    slots.footwear,
    ...(Array.isArray(slots.accessories) ? slots.accessories : []),
  ]
  for (const slot of candidates) {
    if (!slot || typeof slot !== "object") continue
    const meta = (slot as Record<string, unknown>).meta
    if (!meta || typeof meta !== "object") continue
    const material = (meta as Record<string, unknown>).material
    if (typeof material === "string" && material.trim()) return material.trim()
  }
  return ""
}

/* ============================ 编译器主体 ============================ */

export const cinemaSetBuilder = {
  id: "cinema",
  version: "1.0.0-cinema",
  build(ctx: BuildContext): PromptBuildResult {
    const form = readForm(ctx)

    const shotType = asText(form.shot_type)
    const rawExpression = asText(form.expression)
    const rawScene = asText(form.scene)
    const rawPose = asText(form.pose)
    const cinematicOpticsId: CinemaOpticsId =
      (asText(form.cinema_optics) as CinemaOpticsId) || DEFAULT_CINEMA_OPTICS
    const heroShotId: HeroShotId =
      (asText(form.hero_shot) as HeroShotId) || DEFAULT_HERO_SHOT

    const optics = getCinemaOpticsOption(cinematicOpticsId)
    const heroShot = getHeroShotOption(heroShotId)
    const isCutIn = heroShotId === "cut_in"
    const isWideHero = heroShotId === "wide_hero"

    // 套组整段定装：预设模式写入 form.clothing；模块套组态回落 set_value
    const modularWardrobe = form.modular_wardrobe as
      | { set_value?: unknown }
      | null
      | undefined
    const rawAttire =
      asText(form.clothing).trim() || asText(modularWardrobe?.set_value).trim()
    const attire = scrubAntiEuropeanTraits(
      isCutIn ? stripLowerBodyForCutIn(rawAttire) : rawAttire
    )

    const rawBodyType = scrubAntiEuropeanTraits(asText(form.body_type))
    const cleanBodyType = rawBodyType.replace(/\bEast Asian\s+/gi, "").trim()
    const cupSize = asText(form.cup_size)
    const bustLevel: BustImpactLevel = getBustImpactLevel(cupSize)

    const expression = scrubCameraFacing(
      scrubAntiEuropeanTraits(isCutIn ? stripLowerBodyForCutIn(rawExpression) : rawExpression)
    )
    const scene = scrubAntiEuropeanTraits(isCutIn ? stripLowerBodyForCutIn(rawScene) : rawScene)

    // 姿态：cut_in 优先用 pose_cut_in（已是肩上安全语义）；否则走剥离+低机位/远景地面词兜底清洗
    const poseCutInText = String(form.pose_cut_in ?? "").trim()
    let pose: string
    if (isCutIn && poseCutInText) {
      pose = poseCutInText
    } else if (isCutIn) {
      pose = sanitizeCutInPose(stripLowerBodyFromPose(rawPose))
    } else {
      pose = rawPose
    }
    pose = scrubCameraFacing(scrubAntiEuropeanTraits(pose))

    const isCloseUp = isCloseUpShot(shotType)
    const isWaistUp = !isCloseUp && isMediumWaistUpShot(shotType)
    const isMidThigh = !isCloseUp && !isWaistUp && isMidThighShot(shotType)
    const isFullBody = isFullBodyShot(shotType)
    const isEstablishing = isEstablishingShot(shotType)

    // 环境痕迹：Cut-In 强制不露鞋履（suppress footwear_everyday_wear）
    const tracesSel = normalizeEnvironmentalTraces(form.environmental_traces)
    const hasHeadwear = /\b(helmet|tiara|crown|hood|headdress|circlet|horned helm)\b/i.test(attire)
    const tracesCompiled = compileEnvironmentalTraces(tracesSel, {
      footwearVisible: !isCutIn && isFullBody,
      isBarefootContext: false,
      hasHeadwear,
      realismMode: "cinematic",
    })

    const isSkill = isSkillOrUltimate(rawPose)

    /* ---------------- ① Shot & Optics ---------------- */

    let framingPhrase: string
    if (isCutIn) {
      framingPhrase =
        "Framed as a tight film-still close-up from the shoulders up, her armor and face filling the frame"
    } else if (isEstablishing) {
      framingPhrase =
        "Framed as a wide establishing film-still with her full figure held inside the expansive scenery"
    } else if (isFullBody) {
      framingPhrase =
        "Framed as a full head-to-toe film-still with her whole figure grounded on the surface"
    } else if (isCloseUp) {
      framingPhrase =
        "Framed as a tight film-still close-up from the shoulders and upper chest up"
    } else if (isWaistUp) {
      framingPhrase =
        "Framed as a medium waist-up film-still from the natural waist up"
    } else if (isMidThigh) {
      framingPhrase =
        "Framed as a mid-thigh film-still cut cleanly above the knee line"
    } else {
      framingPhrase =
        "Framed as a medium film-still portrait holding her upper body and expression"
    }

    const perspectiveLine = isWideHero
      ? "The camera drops low and tilts upward, thrusting the foreground toward the lens with a heightened sense of scale."
      : isCutIn
        ? "The camera holds at her eye level and cants a few degrees off plumb to unsteady the frame."
        : "Shot from a natural eye-level three-quarter angle with a grounded, human sense of scale."

    const opticalLead = heroShot.opticalBlock
      ? heroShot.opticalBlock
      : optics.opticalLine

    const refLockSentence = ctx.hasImages
      ? "Keep the exact original facial features, eye shape, eyebrow-to-eye proportions, and spirit of the reference image, grounded in authentic East Asian bone structure, with real skin texture and visible pores, no skin smoothing, no deepened eye sockets, and no heavy contouring."
      : ""

    const expressionSentence = expression ? `Facial expression: ${trimSentence(expression)}.` : ""

    const bodySummary = cleanBodyType
      ? `She is an East Asian woman with a ${trimSentence(cleanBodyType)}.`
      : "She is an East Asian woman with a natural, grounded build."

    const para1 = [
      `${framingPhrase}, ${perspectiveLine}`,
      opticalLead,
      refLockSentence,
      expressionSentence,
      bodySummary,
    ]
      .filter(Boolean)
      .join(" ")

    /* ---------------- ② Attire & Physique ---------------- */

    const para2Parts: string[] = []
    if (attire) {
      const attireSentence = trimSentence(attire)
      para2Parts.push(
        /^[A-Z]/.test(attireSentence)
          ? `${attireSentence}.`
          : `She wears ${attireSentence}.`
      )
    }

    // 新版资产用 "her natural upper torso/upper-body silhouette cleanly" 表达贴合；
    // 只在此处判重，body_type 整句仍由 Shot & Optics 段 bodySummary 唯一承载。
    const attireAlreadyTailored = /her natural upper[- ](?:torso|body)\s+silhouette cleanly/i.test(attire)
    const bodyLabel = "frame"
    if (isCutIn && cupSize.trim()) {
      para2Parts.push(
        `Built for her ${bodyLabel}: ${getBustTailoringPhraseCutIn(bustLevel)}.`
      )
    } else if (cupSize.trim() && attireAlreadyTailored) {
      para2Parts.push(
        `Built for her ${bodyLabel}: ${BUST_VOLUME_ONLY_PHRASES[bustLevel]}.`
      )
    } else if (cupSize.trim()) {
      const tailoringPhrase = BUST_TAILORING_PHRASES[bustLevel]
      para2Parts.push(
        `Built for her ${bodyLabel}: ${tailoringPhrase}, meeting the waist with clean structural seam lines.`
      )
    }
    if (tracesCompiled.garmentCue) {
      para2Parts.push(tracesCompiled.garmentCue)
    }
    const para2 = para2Parts.join(" ")

    /* ---------------- ③ Pose & Ultimate VFX ---------------- */

    const para3Parts: string[] = []
    if (pose) {
      para3Parts.push(`Pose: ${trimSentence(pose)}.`)
    }

    if (isSkill) {
      if (isWideHero) {
        para3Parts.push(
          "A cone of volumetric spell-light and scattered glowing motes read as genuine in-scene VFX, with floating dust, damp air, and thin smoke caught inside the beam."
        )
      } else if (isCutIn) {
        para3Parts.push(
          "Only the nearest light arcs and drifting glowing motes graze her cheek and brow inside the tight frame."
        )
      } else {
        para3Parts.push(
          "A soft cone of in-scene spell-light and drifting particles wraps the effect in real volumetric glow."
        )
      }
    } else if (heroShotId === "none") {
      para3Parts.push(
        "A 50mm feel keeps the key light soft and directional across her face, with no frozen splashes or spark bursts."
      )
    }

    if (!/directed away from the lens/i.test(pose)) {
      para3Parts.push(
        "Her gaze is directed away from the lens, staying off-frame and never meeting the viewer's eye."
      )
    }
    if (tracesCompiled.skinHairCue) {
      para3Parts.push(tracesCompiled.skinHairCue)
    }
    const para3 = para3Parts.join(" ")

    /* ---------------- ④ Scene & Dramatic Light ---------------- */

    const para4Parts: string[] = []
    if (scene) {
      para4Parts.push(`Setting: ${trimSentence(scene)}.`)
    }
    para4Parts.push(
      `Lit by ${optics.lightLine}, exposed in a single pass with true in-scene light falloff and full-frame coverage.`
    )
    const para4 = para4Parts.join(" ")

    /* ---------------- ⑤ Hard Boundaries ---------------- */

    const cropBoundary = isCutIn
      ? CUT_IN_CROP_BOUNDARY
      : isEstablishing
        ? "Keep the full figure naturally integrated inside the expansive environment with no cropped head or feet"
        : isFullBody
          ? "Keep the full head-to-toe figure completely inside the frame with no cropped head or feet"
          : isCloseUp
            ? "Crop cleanly at the shoulders and upper chest with the waist and everything below it strictly out of frame"
            : isWaistUp
              ? "Crop cleanly at the natural waist with everything below it strictly out of frame"
              : isMidThigh
                ? "Crop cleanly above the knee line with everything lower strictly out of frame"
                : "Keep natural film framing intact"

    const boundaryParts = [
      isSoftCouture(attire, resolveAttireMaterial(form))
        ? "Every garment is real in-scene costume craft with true fabric weight, genuine silk sheen, soft ribbon-like folds, fine gold-and-silver openwork trim, and natural shadowed creases, never a costume-shop imitation or a plastic toy prop"
        : "Every armor plate is physically forged in-scene with real metal weight, dents, scratches, and worn leather, never a costume-shop imitation or a plastic toy prop",
      "All magic light is volumetric in-scene illumination with real light particles and genuine falloff, never a two-dimensional game-UI effect sticker",
      "The frame is filled edge to edge at full height with no matte bars of any kind",
      cropBoundary,
    ]
    if (ctx.hasImages) {
      boundaryParts.push(
        "Keep her face locked to the reference image with no drift in features or proportions"
      )
    }
    const para5 = `${boundaryParts.join("; ")}.`

    /* ---------------- 组装 + 全量二次过滤 ---------------- */

    let prompt = [
      `Shot & Optics: ${para1}`,
      `Attire & Physique: ${para2}`,
      `Pose & Ultimate VFX: ${para3}`,
      `Scene & Dramatic Light: ${para4}`,
      `Hard Boundaries: ${para5}`,
    ].join("\n\n")

    prompt = scrubBannedTokens(prompt)

    const negativeParts = [
      "costume-shop foam armor",
      "plastic toy prop",
      "flat 2d game ui effect sticker",
      "letterbox",
      "black bars",
      "phone",
      "mirror",
      "watermark",
      "text",
      "airbrushed skin",
      "smooth doll skin",
    ]
    if (isCutIn) {
      negativeParts.push("skirt visible", "leggings visible", "boots in frame", "knees in frame")
    }

    return {
      prompt,
      negative: negativeParts.join(", "),
      meta: {
        styleId: ctx.styleId,
        version: "1.0.0-cinema",
        debug: {
          renderProfile: ctx.renderProfile || "cinema_set",
          cinemaOptics: cinematicOpticsId,
          heroShot: heroShotId,
          bustImpactLevel: bustLevel,
          skillDetected: isSkill,
          hasReferenceImage: ctx.hasImages,
          environmentalTraces: tracesSel.items,
          suppressedTraces: tracesCompiled.suppressedIds,
          attireStrippedForCutIn: isCutIn,
        },
      },
    }
  },
}

// frontend/src/prompt/builders/cinemaSetPresets.ts
// 片场实拍（cinema_set）编译支路预设常量：纯 TS，无 Vue / 无 DOM / 无外部依赖。
// 口径来源：TEAM LEAD 裁决（cinema_optics 3 档 / hero_shot 2 档 / 禁词表 / 合身短语 / 欧化词黑名单）。

/* ============================ 1. 镜头档位 cinema_optics ============================ */

export type CinemaOpticsId = "epic_35mm" | "anamorphic_blockbuster" | "gritty_location"

export const DEFAULT_CINEMA_OPTICS: CinemaOpticsId = "epic_35mm"

export interface CinemaOpticsOption {
  value: CinemaOpticsId
  label: string
  /** 光学载体 / 质感语感（进 ① Shot & Optics） */
  opticalLine: string
  /** 该档对应的主光 / 辅光 / 轮廓光语感（进 ④ Scene & Dramatic Light） */
  lightLine: string
}

export const CINEMA_OPTICS_PROFILES: CinemaOpticsOption[] = [
  {
    value: "epic_35mm",
    label: "史诗 35mm 胶片",
    opticalLine:
      "Shot on 35mm film stock with a shallow depth of field, warm amber highlights rolling softly into lifted shadows, and fine organic grain woven through the frame.",
    lightLine:
      "a single dramatic key light with warm practical bounce and a soft fill, a cool rim light tracing her shoulder plate, and gentle volumetric haze catching the beam",
  },
  {
    value: "anamorphic_blockbuster",
    label: "变形宽幕大片",
    opticalLine:
      "Shot on anamorphic widescreen glass rendered edge-to-edge across the whole frame, horizontal blue lens streak flares and oval bokeh, gentle barrel distortion and fine film grain.",
    lightLine:
      "a hard horizontal key light with cold blue edge flare, deep shadow falloff on the far side of her face, and volumetric haze drifting through the beam",
  },
  {
    value: "gritty_location",
    label: "写实外景硬调",
    opticalLine:
      "Shot on a fast prime lens under hard natural location light, deep contrast with dense shadowed blacks, coarse handheld grain and floating dust motes across the frame.",
    lightLine:
      "hard directional natural light with a faint bounce fill, deep shadowed contrast, and drifting dust and motes suspended in the beam",
  },
]

export function getCinemaOpticsOption(raw: unknown): CinemaOpticsOption {
  const id = String(raw || "").trim()
  return (
    CINEMA_OPTICS_PROFILES.find(option => option.value === id) ||
    CINEMA_OPTICS_PROFILES[0]
  )
}

/* ============================ 2. 必杀机位 hero_shot ============================ */

export type HeroShotId = "none" | "cut_in" | "wide_hero"

export const DEFAULT_HERO_SHOT: HeroShotId = "none"

export interface HeroShotOption {
  value: HeroShotId
  label: string
  /** UI 侧对齐说明：写 hero_shot 的同时把 shot_type 对齐到该现有合法值 */
  alignedShotTypeLabel: string
  /** 专属光学块（none 为空，走普通景别语法） */
  opticalBlock: string
}

/**
 * 宿命特写（Cut-In）：Dutch angle + 硬侧掠主光 + 双瞳亮斑 + 前景虚化。
 * UI 侧同时把 shot_type 对齐到现有「特写 (Close-up)」值。
 */
export const CUT_IN_OPTICAL_BLOCK =
  "85mm wide-aperture fateful cut-in, the camera tilted 8–12° into a Dutch angle; a hard side-angled key light casts wet specular highlights down the near half of her face with twin bright catchlights glowing in both irises while the far side falls into deep shadow; drifting feathers, embers, or shimmering spark motes blur out of focus in the extreme foreground."

/**
 * 24mm 广角英雄机位（Wide Hero）：低机位强透视 + 1/125s 冻结飘尘/发丝 + 硬轮廓光 + 接地防脚崩。
 * UI 侧同时把 shot_type 对齐到现有「全身照 (Full Body)」值。
 */
export const WIDE_HERO_OPTICAL_BLOCK =
  "24mm ultra-wide low-angle hero view with forced perspective, the near foreground drawn large while her figure recedes into the depth of the environment; a fast 1/125s shutter freezes drifting haze, floating dust motes, and the trailing edges of loose hair and fabric with only the faintest natural motion blur; a hard rim light separates her from the background haze, and her footing stays grounded with the full lower silhouette kept inside the bottom edge, never crushed or clipped by the ultra-wide lens."

/** Cut-In 固定裁剪边界句（不含任何下装名词，禁止回填 skirt/boots 等 token） */
export const CUT_IN_CROP_BOUNDARY =
  "Crop close at the upper chest and sculpted shoulder armor; the frame closes within the upper torso so no lower-body region enters the shot."

export const HERO_SHOT_OPTIONS: HeroShotOption[] = [
  {
    value: "none",
    label: "无（普通景别）",
    alignedShotTypeLabel: "沿用当前景别，不加荷兰角/强透视",
    opticalBlock: "",
  },
  {
    value: "cut_in",
    label: "宿命特写 Cut-In",
    alignedShotTypeLabel: "特写 (Close-up)",
    opticalBlock: CUT_IN_OPTICAL_BLOCK,
  },
  {
    value: "wide_hero",
    label: "24mm 广角英雄机位",
    alignedShotTypeLabel: "全身照 (Full Body)",
    opticalBlock: WIDE_HERO_OPTICAL_BLOCK,
  },
]

export function getHeroShotOption(raw: unknown): HeroShotOption {
  const id = String(raw || "").trim()
  return HERO_SHOT_OPTIONS.find(option => option.value === id) || HERO_SHOT_OPTIONS[0]
}

/* ============================ 3. 禁词全量过滤 ============================ */

/**
 * 禁词表（覆盖大小写变体）：最终 prompt 全量二次过滤用。
 * 注意 "cinematic lighting" 属定向改写，由 BANNED_TOKEN_REWRITES 先处理。
 */
export const BANNED_TOKEN_SCRUB: RegExp[] = [
  /\biphone\b/i,
  /\bsmartphone\b/i,
  /\bselfie\b/i,
  /\bmirror\b/i,
  /\bcosplay\b/i,
  /\bmasterpiece\b/i,
  /\b8k\b/i,
  /\bphotorealistic\b/i,
  /\bcinematic\b/i,
  /\bletterbox(?:ed|ing)?\b/i,
  /\bblack bars\b/i,
]

/** 定向改写：先保语感再清词（cinematic lighting → dramatic single key light） */
const BANNED_TOKEN_REWRITES: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bcinematic lighting\b/gi, replacement: "dramatic single key light" },
  { pattern: /\bfilm-still lighting\b/gi, replacement: "film-still key light" },
  { pattern: /\bcinematic\b/gi, replacement: "filmic" },
  { pattern: /\bphotorealistic\b/gi, replacement: "true-to-life" },
  { pattern: /\bcosplay\b/gi, replacement: "costume-shop imitation" },
  { pattern: /\bmasterpiece\b/gi, replacement: "meticulously crafted frame" },
  { pattern: /\b8k\b/gi, replacement: "fine detail" },
  { pattern: /\bletterbox(?:ed|ing)?\b/gi, replacement: "matte edges" },
  { pattern: /\bblack bars\b/gi, replacement: "matte bars" },
  { pattern: /\bmirror\b/gi, replacement: "reflective surface" },
  { pattern: /\b(?:an?\s+)?(?:iphone|smartphone|cell ?phone)\b/gi, replacement: "handheld device" },
  { pattern: /\bselfie\b/gi, replacement: "handheld frame" },
  // P2 防御网：高危词定向改写，全程 \b 词边界，避免误伤 relaxed/skill/staff/bow/arrow/arcs/sacred/searing/halberd/pauldron/quiver 等安全词
  { pattern: /\bweapons?\b/gi, replacement: "implement" },
  { pattern: /\bswords?\b/gi, replacement: "energy construct" },
  { pattern: /\bblades?\b/gi, replacement: "energy construct" },
  { pattern: /\bspears?\b/gi, replacement: "ceremonial polearm" },
  { pattern: /\baxe\b/gi, replacement: "ceremonial polearm" },
  { pattern: /\bcarv(?:e|es|ing)\b/gi, replacement: "casts" },
  { pattern: /\brak(?:e|es|ing)\b/gi, replacement: "sweeping" },
  { pattern: /\bcrushed\b/gi, replacement: "shadowed" },
  { pattern: /\bblazing\b/gi, replacement: "glowing" },
  // young（女性语境）吞并入冠词：a young East Asian → an East Asian
  { pattern: /\ba\s+young\b/gi, replacement: "an" },
]

function tidyText(text: string): string {
  return text
    .split("\n")
    .map(line =>
      line
        .replace(/[ \t]{2,}/g, " ")
        .replace(/[ \t]+([,;:.])/g, "$1")
        .replace(/,\s*,/g, ",")
        .replace(/;\s*;/g, ";")
        .trim()
    )
    .join("\n")
    .trim()
}

/** 全量禁词清洗（污染输入就地清洗，绝不把禁词带进正文） */
export function scrubBannedTokens(text: string): string {
  let s = String(text || "")
  if (!s) return ""
  for (const rule of BANNED_TOKEN_REWRITES) {
    s = s.replace(rule.pattern, rule.replacement)
  }
  // 残留兜底：正则清单命中一律剔除
  for (const pattern of BANNED_TOKEN_SCRUB) {
    s = s.replace(pattern, "")
  }
  return tidyText(s)
}

/* ============================ 4. 视线朝向清洗 ============================ */

const CAMERA_FACING_REWRITES: Array<{ pattern: RegExp; replacement: string }> = [
  {
    pattern:
      /\b(?:gazing|glancing|looking|staring|peering)\s+(?:directly\s+|softly\s+|slightly\s+|quietly\s+)?(?:at|toward|into|towards)\s+the\s+(?:camera|lens|viewer)\b/gi,
    replacement: "directed away from the lens",
  },
  { pattern: /\b(?:at|toward|towards|into)\s+the\s+(?:camera|lens)\b/gi, replacement: "away from the lens" },
  { pattern: /\beye[-\s]?contact\b/gi, replacement: "an off-frame gaze" },
  { pattern: /\boff-camera\b/gi, replacement: "off-frame" },
  { pattern: /\btoward\s+the viewer\b/gi, replacement: "away from the viewer" },
]

/**
 * expression / pose 专用朝向清洗：最终正文不得出现
 * "at the camera" / "eye contact" / "looking into the lens" 口径。
 */
export function scrubCameraFacing(text: string): string {
  let s = String(text || "")
  if (!s) return ""
  for (const rule of CAMERA_FACING_REWRITES) {
    s = s.replace(rule.pattern, rule.replacement)
  }
  return tidyText(s)
}

/* ============================ 5. 胸甲合身剪裁短语（按罩杯档位） ============================ */

export type BustImpactLevel = "minimal" | "compact" | "moderate" | "broad" | "dominant"

/**
 * 正向描述胸甲贴合自然胸型；禁用 flat chest / flattened bust / flat slope / busty / heavy breasts。
 */
export const BUST_TAILORING_PHRASES: Record<BustImpactLevel, string> = {
  minimal:
    "the fitted chest panel skims her naturally low-profile bust in quiet rounded curves",
  compact:
    "the fitted chest panel follows her compact bust into a tidy rounded contour",
  moderate:
    "the fitted chest panel follows her natural medium bust into a clean rounded contour",
  broad:
    "the segmented chest plate wraps her fuller bust in rounded convex volume without pinching",
  dominant:
    "the sculpted chest plate carries her deep high-volume bust in rounded convex armor form",
}

export function getBustTailoringPhrase(level: BustImpactLevel): string {
  return BUST_TAILORING_PHRASES[level] || BUST_TAILORING_PHRASES.moderate
}

/**
 * 合身态体量句：attire 已自带 torso 合身句时使用。无 waist、无 flat、无 plate/panel，材质中性。
 * 键与 BUST_TAILORING_PHRASES 的 bustLevel 一致。
 */
export const BUST_VOLUME_ONLY_PHRASES: Record<BustImpactLevel, string> = {
  minimal:
    "her bust holds a quiet but genuine rounded contour with subtle real volume across the upper chest",
  compact:
    "her compact bust holds a tidy rounded contour with true three-dimensional presence across the upper chest",
  moderate:
    "her natural bust carries a clean rounded contour with real three-dimensional volume across the upper chest",
  broad:
    "her fuller bust carries real rounded convex volume, standing out in genuine three-dimensional relief across the upper chest",
  dominant:
    "her deep high-volume bust carries a full rounded convex form in genuine three-dimensional relief across the upper chest",
}

/**
 * Cut-In 专用体量短语：仅描述上半身/肩胸，禁止出现 waist / 下半身词（cut_in 画框只到上胸）。
 * 键与 BUST_TAILORING_PHRASES 的 bustLevel 一致。
 */
export const BUST_TAILORING_PHRASES_CUT_IN: Record<BustImpactLevel, string> = {
  minimal:
    "the fitted upper-chest panel and shoulder pauldrons carry her bust in quiet rounded convex contour, clean relief across the shoulders and upper chest",
  compact:
    "the fitted upper-chest panel and shoulder pauldrons follow her compact bust into a tidy rounded contour, clean relief across the shoulders and upper chest",
  moderate:
    "the fitted upper-chest panel and shoulder pauldrons follow her natural bust into a rounded contour, clean relief across the shoulders and upper chest",
  broad:
    "the segmented upper-chest plate and shoulder pauldrons wrap her fuller bust in rounded convex volume, bold relief across the shoulders and upper chest",
  dominant:
    "the sculpted upper-chest plate and shoulder pauldrons carry her deep high-volume bust in rounded convex armor form, dramatic relief across the shoulders and upper chest",
}

export function getBustTailoringPhraseCutIn(level: string): string {
  const key = String(level || "").trim() as BustImpactLevel
  return BUST_TAILORING_PHRASES_CUT_IN[key] || BUST_TAILORING_PHRASES_CUT_IN.moderate
}

/* ============================ 6. 欧化诱导词黑名单 ============================ */

export const ANTI_EUROPEAN_TRAITS: RegExp[] = [
  /\bchiseled\b/gi,
  /\bsculpted bone structure\b/gi,
  /\bdeep-set\b/gi,
  /\bhigh-fashion sculpted jawline\b/gi,
  /\bEuropean\b/gi,
  /\bCaucasian\b/gi,
  /\bhollow cheeks\b/gi,
]

/** 剔除易诱导欧化五官的输入词（只清洗输入，不新增风格指令） */
export function scrubAntiEuropeanTraits(text: string): string {
  let s = String(text || "")
  if (!s) return ""
  for (const pattern of ANTI_EUROPEAN_TRAITS) {
    s = s.replace(pattern, "")
  }
  return tidyText(s)
}

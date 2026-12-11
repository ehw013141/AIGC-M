// frontend/src/prompt/builders/photography/viewVisibility.ts
/* ==========================================================================
 * 背面视野过滤器（Phase 1 · 批次 A）
 * 将 5 档 camera_direction 收敛为 4 档编译期视野层级，并提供统一的姿态
 * 朝向识别与「纯背影」正脸词剥离工具。
 *
 * 铁律：camera_direction 为最高硬约束。本模块只做只读分类与文本清洗，
 * 绝不回写、绝不覆盖调用方传入的方向，也不改动任何表单状态。
 * ========================================================================== */

export type ViewTier = "front" | "side" | "over_shoulder" | "pure_back"

/** 5 档方向 → 4 档视野层级的显式映射；未收录值按正面处理（与旧默认一致）。 */
const VIEW_TIER_BY_DIRECTION: Record<string, ViewTier> = {
  "front-facing": "front",
  "three-quarter": "front",
  "side-profile": "side",
  "over-shoulder": "over_shoulder",
  "back-facing": "pure_back",
}

/** 5 档方向 → 4 档编译期视野层级（Front-Facing / Three-Quarter → front）。 */
export function resolveViewTier(cameraDirection: string): ViewTier {
  const key = String(cameraDirection || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
  return VIEW_TIER_BY_DIRECTION[key] ?? "front"
}

// 强正面姿态：直视镜头 / 眼神接触，以及必须露出正脸的托腮、捂嘴、捧脸手势。
// 与 camera_direction 冲突时用于姿态收敛与 lint 提示，纯函数、无副作用。
const STRONG_FRONT_POSE_RE =
  /\b(?:facing\s+(?:the\s+)?(?:camera|lens)\s+(?:directly|squarely)|facing\s+forward|front[-\s]facing|looking\s+(?:directly\s+|squarely\s+)?(?:into|at|toward)\s+the\s+(?:lens|camera)|meeting\s+the\s+(?:lens|camera)|eye[-\s]?contact|toward\s+the\s+lens|squarely\s+(?:to|toward)\s+the\s+(?:lens|camera)|chin\s+(?:resting|propped|cupped|cradled)\s+(?:on|in)\s+(?:both|her)\s+(?:hands|palms|fists)|resting\s+her\s+chin\s+on\s+(?:both|her)\s+(?:hands|palms|fists)|cover(?:ing|s)?\s+her\s+mouth|mouth\s+(?:hidden|covered|partly\s+hidden)\s+(?:behind|by)\s+her\s+(?:fingertips|fingers|hands?|palm)|cupping\s+her\s+(?:face|cheeks?)|hands?\s+cupping\s+her\s+(?:face|cheeks?)|palms?\s+(?:framing|cupping)\s+her\s+(?:face|cheeks?)|framing\s+her\s+face)\b/i

/** 判定姿态文本是否属于「必须露正脸」的强正面姿态。 */
export function isStrongFrontPoseText(poseText: string): boolean {
  return STRONG_FRONT_POSE_RE.test(String(poseText || ""))
}

export interface ViewBadge {
  tier: "pure_back" | "over_shoulder"
  label: string
  detail: string
}

// 全身/远景景别下越肩回眸不会产生面部裁切，无需提示
const CROP_FREE_SHOT_RE = /full body|head-to-toe|establishing/i

/**
 * 提示条的视野裁剪徽标：纯背影恒显（任意景别面部都转开），
 * 越肩回眸仅在实际产生面部裁剪的景别下显示；正面/侧身不显示。
 */
export function resolveViewBadge(cameraDirection: string, shotType: string): ViewBadge | null {
  const tier = resolveViewTier(cameraDirection)
  if (tier === "pure_back") {
    return {
      tier,
      label: "纯背影 · 裁剪",
      detail: "背影机位下面部出画，编译期已移除正脸/眼神/妆容与回眸/头转描述",
    }
  }
  if (tier !== "over_shoulder") return null
  if (CROP_FREE_SHOT_RE.test(String(shotType || ""))) return null
  return {
    tier,
    label: "越肩回眸 · 裁剪",
    detail: "越肩机位在当前景别下仅保留回眸侧脸，编译期已收敛正面描述",
  }
}

// 回眸/越肩线索：优先于「纯背」判定，避免把回眸姿态误判为完全背影
const GLANCE_BACK_RE =
  /\b(?:glanc(?:e|es|ed|ing)|look(?:s|ed|ing)?|turn(?:s|ed|ing)?)\b[\s\S]{0,40}?\bover\s+(?:one|her|the)\s+shoulder\b|\bover[-\s]shoulder\b|\bmid-walk\s+turn\b/i

// 纯背影线索
const PURE_BACK_RE =
  /\b(?:back[-\s]facing|seen\s+from\s+behind|viewed\s+from\s+behind|from\s+behind|rear\s+view|back\s+squared\s+to\s+(?:the\s+)?(?:camera|lens)|back\s+(?:fully\s+)?turned\s+to\s+(?:the\s+)?(?:camera|lens)|her\s+back\s+turned|back\s+to\s+(?:the\s+)?(?:camera|lens))\b/i

// 正侧轮廓线索（含 90-degree profile / head turned to profile 等头转表述）
const SIDE_RE =
  /\b(?:side[-\s]profile|(?:in|into|to)\s+profile|90[-\s]degree|pure\s+side|single[-\s]side)\b/i

// 正面直视线索
const FRONT_RE =
  /\b(?:facing\s+(?:the\s+)?(?:camera|lens)\s+(?:directly|squarely)|front[-\s]facing|front\s+view|facing\s+forward)\b/i

/**
 * 统一姿态朝向识别。识别顺序：回眸（over_shoulder）优先于纯背（pure_back），
 * 再退到正侧与正面；无法识别时返回 "unknown"。仅用于分类，不参与 direction 决策。
 */
export function detectPoseFacing(poseText: string): ViewTier | "unknown" {
  const p = String(poseText || "").toLowerCase()
  if (!p) return "unknown"
  if (GLANCE_BACK_RE.test(p)) return "over_shoulder"
  if (PURE_BACK_RE.test(p)) return "pure_back"
  if (SIDE_RE.test(p)) return "side"
  if (FRONT_RE.test(p)) return "front"
  return "unknown"
}

/**
 * 纯背影专用：剥离姿态中残留的「正脸/直视镜头/回眸」措辞，避免与背影机位互搏。
 * 仅清洗视角朝向词，不触碰服装、体态、道具与场景信息。
 */
export function stripFrontFacingViewClauses(text: string): string {
  let out = String(text || "")

  // 回眸 / 越肩
  out = out
    .replace(
      /,?\s*to\s+glance\s+back\s+over\s+(?:one|her)\s+shoulder(?:\s+as\s+if\s+called\s+by\s+a\s+friend)?/gi,
      ""
    )
    .replace(/\b(?:glanc(?:e|es|ed|ing)|look(?:s|ed|ing)?)\s+back\s+over\s+(?:one|her|the)\s+shoulder\b/gi, "")
    .replace(/\bover[-\s]shoulder\b/gi, "")
    .replace(/,?\s*as\s+if\s+called\s+by\s+a\s+friend\b/gi, "")
    .replace(/,?\s*as\s+she\s+turns\s+naturally\s+toward\s+a\s+friend\s+calling\s+her\s+name\b/gi, "")
    .replace(
      /,?\s*with\s+her\s+upper\s+torso\s+angled\s+casually\s+toward\s+the\s+reflection\b/gi,
      ""
    )
    .replace(/over\s+(?:one|her|the|a)\s+(?:bare\s+)?shoulder\b/gi, "")
    .replace(/\b(?:looking|glancing|gazing)\s+back\b/gi, "")
    .replace(
      /,?\s*(?:turning|twisting)\s+(?:her\s+)?(?:head|neck|chin)\b[^,.]{0,40}?\binto\s+(?:a\s+)?(?:sharp\s+|full\s+|soft\s+)?(?:side\s+)?profile\b/gi,
      ""
    )
    // 头转 / 侧脸残留：strict 90-degree profile to the camera、side-profile、in / to profile
    .replace(
      /,?\s*(?:(?:with|in|showing|presenting)\s+)?(?:a\s+|an\s+|the\s+)?(?:strict\s+|sharp\s+|full\s+|soft\s+|clean\s+|clear\s+)?(?:90[-\s]degree\s+(?:side\s+)?profile|side[-\s]?profile)\b(?:\s+(?:to|toward)\s+the\s+(?:camera|lens))?/gi,
      ""
    )
    .replace(
      /,?\s*\b(?:in|into|to)\s+(?:a\s+|an\s+|the\s+)?(?:strict\s+|sharp\s+|full\s+|soft\s+)?(?:side\s+)?profile\b(?:\s+(?:to|toward)\s+the\s+(?:camera|lens))?/gi,
      ""
    )
    .replace(/,?\s*toward\s+the\s+reflection\b/gi, "")

  // 正面直视 / 凝视镜头 / 眼神接触
  out = out
    .replace(/\b(?:facing|turned\s+to\s+face|looking\s+squarely\s+at)\s+(?:the\s+)?(?:camera|lens)\b/gi, "")
    .replace(
      /\b(?:looking|glancing|gazing|staring)\s+(?:directly\s+|casually\s+|straight\s+|up\s+|back\s+|down\s+)?(?:at|toward|into)\s+(?:the\s+)?(?:camera|lens)\b/gi,
      ""
    )
    .replace(/\b(?:meeting|toward)\s+the\s+(?:camera|lens)(?:'s\s+gaze)?\b/gi, "")
    .replace(
      /\b(?:direct\s+|soft\s+|relaxed\s+)?eye[-\s]?contact(?:\s+with\s+the\s+(?:camera|lens))?\b/gi,
      ""
    )
    .replace(/\bfacing\s+forward\b/gi, "")
    .replace(/\bfacing\s+the\s+camera\s+directly\b/gi, "")

  return out
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/([,;])\s*(?=[,.;]|$)/g, "")
    .replace(/,\s*\./g, ".")
    .replace(/,?\s*(?:while|and|with)\s*(?=[.,;]|$)/gi, "")
    .trim()
}

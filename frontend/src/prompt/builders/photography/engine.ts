// frontend/src/prompt/builders/photography/engine.ts
export function isNonEmpty(x: any) {
  return typeof x === "string" && x.trim().length > 0
}

/**
 * 严格判定是否为半身 / 七分身 / 特写（绝不能出现膝盖以下与脚部）
 */
export function isMidThighOrUpperShot(framing: string): boolean {
  const s = String(framing || "").toLowerCase()
  return (
    s.includes("mid-thigh") ||
    s.includes("mid thigh") ||
    s.includes("mid-calf") ||
    s.includes("mid calf") ||
    s.includes("american") ||
    s.includes("cowboy") ||
    s.includes("七分") ||
    s.includes("medium shot") ||
    s.includes("waist up") ||
    s.includes("waist-up") ||
    s.includes("close-up") ||
    s.includes("close up") ||
    s.includes("shoulders up") ||
    s.includes("feet out of frame") ||
    s.includes("outside the bottom frame")
  )
}

/**
 * 严格判定是否为真正的全身 / 远景镜头
 * 关键修复：绝对禁止用裸 .includes("full")（否则会误判 "full torso" / "full bust"）
 */
export function isFullBodyShot(framing: string): boolean {
  if (isMidThighOrUpperShot(framing)) return false
  const s = String(framing || "").toLowerCase()
  return (
    /\bfull[- ]body\b/.test(s) ||
    /\bfull[- ]length\b/.test(s) ||
    /\bfull figure\b/.test(s) ||
    s.includes("head-to-toe") ||
    s.includes("head to toe") ||
    s.includes("feet visible") ||
    s.includes("feet in frame") ||
    s.includes("wide establishing") ||
    s.includes("establishing shot")
  )
}

/**
 * 皮肤微纹理与反AI磨皮增强 (Anti-Airbrush Skin Realism)
 * 根据景别动态注入毛孔、绒毛、皮脂高光与自然光学颗粒
 */
export function getAdaptiveFacePrompt(originalFacePrompt: string, framing: string) {
  const base =
    originalFacePrompt ||
    "Balanced facial proportions, natural skin tone, realistic human features"

  // 仅在真正的全身/大远景时减少面部高频微细节，防噪点与脸崩
  if (isFullBodyShot(framing)) {
    return base
      .replace(
        /pores|pore|skin texture|freckles|eyelash detail|micro|high-frequency|specular|eye reflections|crisp/gim,
        ""
      )
      .replace(/\s+/g, " ")
      .trim()
  }

  // 特写 / 半身 / 七分身 (American shot)：强制保留真实毛孔、细微绒毛与光学皮肤质感
  return `${base}, authentic unretouched skin micro-texture, visible fine epidermal pores on cheeks and nose bridge, subtle natural vellus facial fuzz catching the light, realistic subsurface scattering (SSS), natural T-zone skin sheen, zero beauty-filter smoothing, zero plastic or wax airbrushing`
}

/**
 * 地面/床榻/沙发动作识别
 */
export function isGroundAction(moveText: string) {
  const t = String(moveText || "").toLowerCase()
  return (
    t.includes("sitting") ||
    t.includes("seated") ||
    t.includes("kneeling") ||
    t.includes("lying") ||
    t.includes("reclining") ||
    t.includes("lounging") ||
    t.includes("prone") ||
    t.includes("supine") ||
    t.includes("floor") ||
    t.includes("ground") ||
    t.includes("bed") ||
    t.includes("mattress") ||
    t.includes("sofa") ||
    t.includes("chaise") ||
    t.includes("rug")
  )
}

export function recommendLens(cameraHeight: string, framing: string, moveText: string) {
  const f = String(framing || "").toLowerCase()
  const m = String(moveText || "").toLowerCase()

  if (m.includes("selfie") || m.includes("holding a phone") || m.includes("mirror")) {
    return null
  }

  if (cameraHeight === "Ground-Level") {
    return "Shot on 35mm–50mm lens (controlled perspective, avoid extreme wide-angle distortion), f/8 aperture."
  }

  if (cameraHeight === "Overhead") {
    if (isFullBodyShot(framing)) {
      return "Shot on 28mm–35mm lens (clean top-down geometry), f/8 aperture."
    }
    return "Shot on 35mm–50mm lens (clean top-down geometry), f/5.6 aperture."
  }

  if (cameraHeight === "Low-Angle" && isFullBodyShot(framing)) {
    return "Shot on 28mm–35mm lens (mild perspective emphasis), f/8 aperture."
  }

  if (
    isMidThighOrUpperShot(framing) ||
    f.includes("close") ||
    f.includes("face") ||
    f.includes("portrait")
  ) {
    return "Shot on 50mm–85mm prime lens (natural portrait perspective, shallow depth of field), f/1.4–f/2.8 aperture."
  }

  return null
}

export function lightingNeedsAdaptation(cameraHeight: string, lightingText: string) {
  if (!lightingText) return false
  if (cameraHeight === "Eye-Level") return false
  const t = lightingText.toLowerCase()
  return t.includes("rembrandt")
}

export function isMirrorPOV(moveText: string) {
  const m = String(moveText || "").toLowerCase()
  return m.includes("selfie") || m.includes("holding a phone") || m.includes("mirror")
}

export function isExtremePose(moveText: string) {
  const m = String(moveText || "")
  return (
    m.includes("Twist") ||
    m.includes("Spiral") ||
    m.includes("Split") ||
    m.includes("Arch") ||
    m.includes("Vacuum")
  )
}

export function getBustImpactLevel(
  desc: string
): "minimal" | "compact" | "moderate" | "broad" | "dominant" {
  const t = (desc || "").toLowerCase()
  if (
    t.includes("a-cup") ||
    t.includes("petite") ||
    t.includes("small") ||
    t.includes("faint") ||
    t.includes("minimal") ||
    t.includes("flat")
  ) {
    return "minimal"
  }
  if (t.includes("b-cup") || t.includes("modest")) {
    return "compact"
  }
  if (
    t.includes("g-cup") ||
    t.includes("e-cup") ||
    t.includes("extraordinarily") ||
    t.includes("very large") ||
    t.includes("extremely large") ||
    t.includes("dominates") ||
    t.includes("0.42") ||
    t.includes("0.46")
  ) {
    return "dominant"
  }
  if (
    t.includes("d-cup") ||
    t.includes("prominent") ||
    t.includes("medium-large") ||
    t.includes("0.52") ||
    (t.includes("large") && !t.includes("very"))
  ) {
    return "broad"
  }
  if (t.includes("c-cup") || t.includes("0.62") || t.includes("medium")) {
    return "moderate"
  }
  return "broad"
}

export function buildBustPhysics(cupSizeDesc: string) {
  const t = String(cupSizeDesc || "").trim()
  if (!t) return ""

  const lines: string[] = []
  const impact = getBustImpactLevel(t)

  lines.push(`- Baseline Geometry: ${t}`)

  if (impact === "minimal" || impact === "compact") {
    lines.push(
      `- Load distribution: compact mass stays close to the ribcage profile; shallow curvature remains distinct from the torso plane.`
    )
    lines.push(
      `- Interaction: smaller compression footprint, short contact shadow/occlusion, minimal seam deviation and strap indentation; silhouette shows a gentle but distinct profile break from the torso plane.`
    )
  } else if (impact === "moderate") {
    lines.push(
      `- Load distribution (Standard Slim C-Cup Benchmark): clear forward hemispherical projection relative to the narrow ribcage (waist-to-chest depth ratio ~0.62); curvature must be 3D and unmistakable, never flattened by wide necklines.`
    )
    lines.push(
      `- Interaction: crisp underbust contact shadow/occlusion, directional vertical and horizontal fabric stretch across the chest apex, clean separation between the rounded bust lower boundary and the slender waist.`
    )
  } else if (impact === "broad") {
    lines.push(
      `- Load distribution (Asian Voluptuous D/E-Cup Benchmark): high-contrast hourglass torso ratio (waist-to-chest depth ratio ~0.52) with prominent forward projection and subtle lateral fullness extending beyond the narrow ribcage boundary.`
    )
    lines.push(
      `- Interaction: deep underbust fold occlusion shadow, pronounced gravity-driven soft-tissue mass, strong outward tension stretching garment seams and knit ribs across the chest apex before tapering sharply into the cinched waist.`
    )
    lines.push(
      `- Weight cues: authentic downward gravitational load visible in upper-chest slope, subtle strap indentation on shoulders, and deep shadow hierarchy between the bust and torso.`
    )
  } else {
    lines.push(
      `- Load distribution (Commanding Voluptuous E/G-Cup): extreme top-heavy hourglass geometry (waist-to-chest depth ratio ~0.42–0.46) dominating the upper torso silhouette with unmistakable lateral and forward hemispherical overflow.`
    )
    lines.push(
      `- Interaction: deep gravitational sag and heavy underbust contact occlusion, maximum radial fabric strain, button/seam gap tension, and bridged fabric suspension between the chest apex and narrow waist.`
    )
    lines.push(
      `- Weight cues: heavy downward load remains unmistakably legible in all postures via shoulder strap indentation, deep central and underbust shadows, and taut garment deformation.`
    )
  }

  return lines.join("\n")
}

export function buildMaterialPhysics(clothingText: string) {
  const t = String(clothingText || "").trim()
  if (!t) return ""

  const lower = t.toLowerCase()
  const lines: string[] = []
  let matchFound = false

  // 0. 东方旗袍与新中式高定 (Qipao / Cheongsam / Pankou / Xiangyunsha / Brocade)
  if (
    [
      "qipao",
      "cheongsam",
      "pankou",
      "pipa",
      "xiangyunsha",
      "gambiered",
      "shuangzhou",
      "song brocade",
      "mandarin collar",
      "ruqun",
      "moxiong"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Qipao & Oriental Couture Tailoring: custom-darted bodice sculpting the 3D bust hemispheres and tapering sharply into the cinched waist; render subtle horizontal pull tension across the handmade pankou frog buttons and chest keyhole cutout, luminous silk/velvet/brocade specular roll-off along the bust apex, and crisp high-slit drape along the hip curve.`
    )
    matchFound = true
  }

  // 0.5 泳装、比基尼与湿身水光物理 (Swimwear, Bikini & Wet-Skin Hydro-Optics)
  if (
    [
      "bikini",
      "monokini",
      "swimsuit",
      "swimwear",
      "one-piece",
      "rashguard",
      "micro-triangle",
      "micro-kini",
      "sarong",
      "water-soaked"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Swimwear & Hydro-Surface Physics: high-elasticity Lycra/spandex compression stretching tautly over the 3D bust hemispheres with crisp elastic strap indentation along the shoulders, underbust, and hip bones; render realistic hydrophobic micro-water droplets beading on sun-kissed skin, wet-fabric skin clinging, and sharp specular water-sheen highlights.`
    )
    matchFound = true
  }

  if (
    [
      "knit",
      "sweater",
      "cardigan",
      "wool",
      "cashmere",
      "merino",
      "ribbed",
      "angora",
      "mohair",
      "fleece",
      "tweed"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Knit & Ribbed Physics: visible 2x2 rib-knit gauge expansion where fabric stretches tautly over the 3D bust apex and contracts tightly into the narrow waist; render fine cashmere/wool halo fibers, micro-fuzz subsurface scattering, and deep underbust fold shadows.`
    )
    matchFound = true
  }

  if (
    [
      "silk",
      "satin",
      "charmeuse",
      "slip dress",
      "camisole",
      "viscose",
      "chiffon",
      "lamé",
      "liquid",
      "brocade",
      "cheongsam",
      "qipao",
      "kimono"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Silk & Satin Drape: liquid-like specular highlights along the highest curvature of the bust hemispheres, bias-cut fluid clinging against the waist indentation, and sharp dark shadow transitions in the underbust crease.`
    )
    matchFound = true
  }

  if (
    [
      "corset",
      "bustier",
      "underwire",
      "boned",
      "boning",
      "latex",
      "leather",
      "tight",
      "bodycon",
      "ruched",
      "yoga",
      "swimsuit",
      "leotard",
      "bikini",
      "spandex",
      "lycra",
      "compression",
      "piqué"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Structural Compression & Tension: high-tension stretch and compression gradients; render visible upward lift at the bustline, cinched structural waist compression, subtle strap/edge skin indentation, and radial pull creases originating from the bust apex.`
    )
    matchFound = true
  }

  if (
    [
      "lace",
      "chantilly",
      "sheer",
      "semi-sheer",
      "translucent",
      "tulle",
      "mesh",
      "organza",
      "stockings",
      "denier",
      "linen"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Sheer & Lace Translucency: physically accurate skin-tone warm glow showing through semi-sheer fabric layers, crisp floral embroidery relief shadows on the skin, and delicate opacity gradients over body curves.`
    )
    matchFound = true
  }

  if (
    [
      "velvet",
      "velveteen",
      "sequin",
      "crystal",
      "rhinestone",
      "swarovski",
      "gown",
      "mermaid",
      "blazer",
      "double-breasted",
      "suit",
      "skirt",
      "shirt",
      "blouse"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Couture Tailoring & Surface Optics: structured darts and tailored seams hugging the bust-to-waist transition; render realistic button/lapel pull tension across the chest, rich light-absorbing velvet depth or micro-sequin specular sparkle following the 3D body topography.`
    )
    matchFound = true
  }

  if (
    [
      "necklace",
      "pendant",
      "choker",
      "chain",
      "pearl",
      "diamond",
      "earrings",
      "bracelet",
      "cuff",
      "glasses",
      "jade",
      "anklet"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Accessory & Jewelry Contact: render crisp metallic/gemstone specular reflections and realistic gravity contact where necklaces, pendants, or chokers rest directly against the collarbone and dip into the upper bust shadow contour.`
    )
  }

  if (!matchFound) {
    lines.push(
      `- Fabric Physics: respect gravity-driven folds, natural material weight, and realistic shadow occlusion across the bust and waist.`
    )
  }

  return lines.join("\n")
}

export function buildPoseBiomechanics(poseText: string, cupSizeDesc: string) {
  const p = String(poseText || "").trim()
  if (!p) return ""

  const lower = p.toLowerCase()
  const lines: string[] = []

  if (
    [
      "leaning forward",
      "leaning 15 degrees",
      "inclined at 30 degrees",
      "forearm",
      "window sill",
      "bar top",
      "table edge",
      "under-bust",
      "beneath the underbust"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Anterior Gravity & Contact: Forward torso inclination shifts soft-tissue mass anteriorly; render pronounced downward gravitational fullness, deepened central and underbust contact shadows against supporting forearms or surface edges, and taut collarbone tension.`
    )
  }

  if (
    [
      "lying",
      "reclining",
      "prone",
      "supine",
      "chaise",
      "mattress",
      "sheets",
      "pillow",
      "sofa",
      "stomach"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Reclining Gravity Shift: Non-upright posture induces natural lateral or supine gravitational drape; soft chest anatomy must respond organically to gravity and cushion contact rather than remaining artificially rigid.`
    )
  }

  if (
    [
      "three-quarter",
      "45-degree",
      "90-degree",
      "profile",
      "contrapposto",
      "s-curve",
      "hip tilt",
      "hip-rotation",
      "twist",
      "side-bust",
      "spine groove",
      "hourglass"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Torsional S-Curve Projection: Opposing rotation between the thoracic ribcage and tilted pelvis maximizes 3D silhouette contrast; clearly project the outer hemisphere contour against the background while carving a sharp waist indentation.`
    )
  }

  if (
    [
      "elbows lifted",
      "arms raised",
      "overhead",
      "through long hair",
      "ponytail",
      "swan arch",
      "retracted"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Scapular & Ribcage Elevation: Lifted arms and retracted shoulder blades naturally elevate the ribcage and bust apex, pulling garment fabric vertically taut and elongating the lateral waist-to-hip line.`
    )
  }

  if (lines.length === 0) {
    lines.push(
      `- Posture Integration: Maintain natural spinal alignment, realistic weight transfer through the hips, and authentic garment tension matching the pose.`
    )
  }

  return lines.join("\n")
}

export function buildUnifiedPhysics(
  cupSizeDesc: string,
  clothingText: string,
  poseText: string = ""
) {
  const bustSpecifics = buildBustPhysics(cupSizeDesc)
  const materialSpecifics = buildMaterialPhysics(clothingText)
  const poseSpecifics = buildPoseBiomechanics(poseText, cupSizeDesc)

  if (!bustSpecifics && !materialSpecifics && !poseSpecifics) return ""

  const blocks: string[] = []

  const commonRules = [
    `- Legibility Rule: Physical attributes must be legible through interaction (contact, tension, shadow, silhouette), not just implied by labels.`,
    `- Anti-Hallucination & Anti-Flattening: Do not rely on exposure or cleavage alone; express 3D bust volume via forward/lateral silhouette projection, deep underbust shadow occlusion, and directional fabric stretch across the apex.`,
    `- Fabric Logic: Respect gravity, seam tension, and displacement. No floating cloth, no mannequin-smooth gradients, and never flatten the chest contour under wide or draped necklines.`,
    `- Non-Negotiable Readability: Physics cues and waist-to-chest depth ratios must be clearly readable at normal viewing distance; do not over-smooth or average away distinct mass distribution.`,
    `- Tasteful Integration: Keep cues realistic, architectural, and photographic.`
  ].join("\n")

  blocks.push(`**Physics & Material Logic:**\n${commonRules}`)

  if (bustSpecifics) {
    blocks.push(`*Anatomy / Mass:*\n${bustSpecifics}`)
  }

  if (materialSpecifics) {
    blocks.push(`*Material & Accessory Response:*\n${materialSpecifics}`)
  }

  if (poseSpecifics) {
    blocks.push(`*Pose & Biomechanical Interaction:*\n${poseSpecifics}`)
  }

  return blocks.join("\n\n").trim()
}

export function splitCameraAndLens(cameraText: string) {
  const raw = String(cameraText || "").trim()
  if (!raw) return { cameraBody: "", lensHint: "" }

  let t = raw.replace(/^shot on\s+/i, "").trim()
  const parts = t
    .split(",")
    .map(s => s.trim())
    .filter(Boolean)

  if (parts.length === 0) return { cameraBody: "", lensHint: "" }

  const cameraBody = parts[0] || ""
  let lensHint = ""

  for (let i = 1; i < parts.length; i++) {
    const p = parts[i]
    const pl = p.toLowerCase()
    if (
      pl.includes(" lens") ||
      pl.includes("mm") ||
      pl.includes("f/") ||
      pl.includes("prime") ||
      pl.includes("zoom")
    ) {
      lensHint = p
      break
    }
  }

  if (!lensHint) {
    const m = t.match(/(\b\d{2,3}\s*mm\b[^,;]*\b(?:lens|prime|zoom)\b[^,;]*)/i)
    if (m?.[1]) lensHint = m[1].trim()
  }

  return { cameraBody, lensHint }
}

export function normalizeFilmText(filmText: string) {
  const raw = String(filmText || "").trim()
  if (!raw) return ""

  let t = raw
    .replace(/\bfilm stock\b/gi, "film")
    .replace(/\s+/g, " ")
    .trim()

  t = t.replace(/^shot on\s+/i, "").trim()
  return t
}

export const FRAME_INTEGRITY_FULLBODY = `
### FRAME INTEGRITY (FULL-BODY LOCK)
CRITICAL FRAMING RULES:
- Full body must be visible from head to toe.
- Entire subject must be fully inside the frame.
- Feet must be visible, shoes visible, and ground/floor visible under the feet.
- No cropping: do not cut off head, feet, legs, arms, hands, or any part of the body.
- Leave comfortable margin around the full figure (do not frame too tight).
`.trim()

/**
 * 【v1.1.7 新增】七分身 (Mid-Thigh / American Shot) 硬性裁切锁
 * 专门针对 3:4 竖构图 + 长裙/和服时模型容易退远画全身/画脚的通病进行强约束
 */
export const FRAME_INTEGRITY_MIDTHIGH = `
### FRAME INTEGRITY (MID-THIGH / AMERICAN SHOT CROP LOCK)
CRITICAL FRAMING & CROPPING RULES:
- Frame the subject strictly from the top of the head down to the mid-thighs (classic 3/4 American portrait shot).
- The bottom edge of the canvas MUST cut horizontally across the mid-thighs (above the knees).
- Knees, calves, ankles, feet, shoes, and the floor beneath the feet MUST be 100% outside the bottom edge of the frame (strictly cropped out).
- Do NOT zoom out to show the full length of a long dress/kimono or the ground plane; let the lower skirt extend past the bottom edge of the frame.
- Subject fills 75%–85% of the vertical frame height to showcase facial skin micro-texture, bust-to-waist S-curve, and fabric tension at close-to-medium range.
`.trim()

export const LIGHT_SOURCE_LEGITIMACY = `
### LIGHT SOURCE LEGITIMACY (DIEGETIC LIGHTING ONLY)
CRITICAL LIGHTING RULES:
- All lighting must come from realistic, scene-justified sources (diegetic lighting).
- No studio lighting, no invisible rim light, no artificial backlight placed behind the subject.
- If a strong backlight exists, it must be clearly explainable (e.g., visible interior lamp, visible signboard reflection, visible streetlight glow).
- Moonlight is soft and low-intensity: it cannot create a powerful studio-like rim light.
- Night city windows should show plausible light behavior: soft ambient bounce, subtle reflections, and realistic intensity falloff.
`.trim()

export function lintLightingForDiegeticSources(lightingText: string, sceneText: string) {
  if (!lightingText) return lightingText

  let t = lightingText
  const lowerScene = (sceneText || "").toLowerCase()
  const isNight =
    lowerScene.includes("night") ||
    lowerScene.includes("city") ||
    lowerScene.includes("midnight") ||
    lowerScene.includes("speakeasy") ||
    lowerScene.includes("jazz bar")

  // 将“影棚柔光箱 (studio softbox)”转化为符合场景真实光源的大面积柔光，消除与 No studio lighting 的自相矛盾
  t = t
    .replace(
      /\bprofessional studio softbox lighting\b/gi,
      "soft large-source diffused key light from scene-justified window or warm interior fixtures"
    )
    .replace(/\bstudio softbox\b/gi, "large-source diffused ambient light")
    .replace(/\bstudio-style\b/gi, "clean diffused")
    .replace(/\brim light\b[^,;]*/gi, "")
    .replace(/\bstrong backlighting\b[^,;]*/gi, "")
    .replace(/\bbacklighting\b[^,;]*/gi, "")
    .replace(/\bback light\b[^,;]*/gi, "")

  if (isNight && t.match(/silhouette/gi)) {
    t = t.replace(
      /silhouette( effect)?/gi,
      "subject silhouetted against distant city lights and interior ambient reflections"
    )
  }

  t = t
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[,\s]+/g, "")
    .replace(/[,\s]+$/g, "")
    .replace(/,\s*,+/g, ",")
    .trim()

  if (!t || !/[a-zA-Z]/.test(t)) return ""
  return t
}

export function lintCinematicLighting(styleText: string, shotType: string) {
  if (!styleText) return styleText

  if (isFullBodyShot(shotType)) {
    return styleText.replace(/\bcinematic lighting\b/gi, "cinematic mood with realistic lighting")
  }

  return styleText
}
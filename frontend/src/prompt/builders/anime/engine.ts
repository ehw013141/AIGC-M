// frontend/src/prompt/builders/anime/engine.ts
import type { BuildContext, PromptBuildResult } from "../types"
import {
  isMidThighOrUpperShot,
  isFullBodyShot,
  getBustImpactLevel,
  FRAME_INTEGRITY_FULLBODY,
  FRAME_INTEGRITY_MIDTHIGH,
} from "../photography/engine"

function s(v: any): string {
  if (v === undefined || v === null) return ""
  return String(v).trim()
}

function isNonEmpty(v: any): boolean {
  return s(v).length > 0
}

/**
 * 二次元 2D/2.5D 胸部与腰臀几何张力引擎
 * 将校准后的 C罩杯 (苗条立体) 与 D/E/G罩杯 (丰满肉感) 转化为画师级二/二点五次元立体光影描述
 */
export function buildAnimeBustPhysics(cupSizeDesc: string): string {
  const t = s(cupSizeDesc)
  if (!t) return ""

  const impact = getBustImpactLevel(t)
  const lines: string[] = []

  lines.push(`- Stylized Proportion Baseline: ${t}`)

  if (impact === "minimal" || impact === "compact") {
    lines.push(
      `- 2D/2.5D Silhouette & Shading: slender, delicate upper-body contour staying close to the ribcage line; subtle cel/soft-gradient highlight on the upper chest with minimal fabric distortion.`
    )
  } else if (impact === "moderate") {
    lines.push(
      `- 2D/2.5D Silhouette & Shading (Slim 3D C-Cup Benchmark): clear, perky hemispherical bust projection contrasting against a slender ribcage and narrow waist (waist-to-chest ratio ~0.60); render a crisp cel/painterly shadow plane beneath the underbust and distinct vertical fabric stretch lines.`
    )
  } else if (impact === "broad") {
    lines.push(
      `- 2D/2.5D Silhouette & Shading (Voluptuous Anime D/E-Cup Benchmark): lush, top-heavy anime hourglass proportions (waist-to-chest depth ratio ~0.50) with prominent forward and lateral bust swell extending slightly beyond the narrow ribcage outline.`
    )
    lines.push(
      `- Linework & Occlusion Cues: deep, well-defined cleavage and underbust occlusion shadow planes, pronounced curved contour lines, luminous specular highlights on the upper bust hemisphere, and strong fabric tension tapering sharply into a tiny cinched waist.`
    )
  } else {
    lines.push(
      `- 2D/2.5D Silhouette & Shading (Hyper-Curvy E/G-Cup Masterpiece): commanding, hyper-voluptuous anime proportions (waist-to-chest ratio ~0.42–0.45) dominating the upper torso silhouette with dramatic hemispherical overflow and gravity-driven fullness.`
    )
    lines.push(
      `- Linework & Occlusion Cues: maximum garment strain (button-gap pull creases, stretched knit ribs, or bridged fabric suspension between chest apex and waist), deep multi-layered shadow planes in the underbust fold, and glossy highlight arcs.`
    )
  }

  return lines.join("\n")
}

/**
 * 二次元专属材质与“绝对领域 (Zettai Ryouiki / Skindentation)”光学反馈引擎
 */
export function buildAnimeMaterialPhysics(clothingText: string): string {
  const t = s(clothingText)
  if (!t) return ""

  const lower = t.toLowerCase()
  const lines: string[] = []

  // 1. 制服衬衫 / 体操服 / 半透明棉质 (Seifuku / Blouse / Wet / Gym Shirt)
  if (
    [
      "seifuku",
      "sailor",
      "blouse",
      "school",
      "shirt",
      "buruma",
      "gym",
      "translucent",
      "damp",
      "soaked"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Seifuku & Translucent Cotton Logic: render crisp anime wrinkle clusters at the waist tuck and radial tension folds pulling between the chest buttons; where fabric is thin or damp, blend a soft warm pinkish skin blush through the cloth over the bust apex and collarbones.`
    )
  }

  // 2. 乳胶 / 漆皮 / 兔女郎 / 战斗服 / 死库水 (Latex / Vinyl / Bunny / Plugsuit / Sukumizu)
  if (
    [
      "latex",
      "vinyl",
      "bunny",
      "plugsuit",
      "catsuit",
      "sukumizu",
      "swimsuit",
      "race queen",
      "nurse",
      "leather"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Glossy Anime Specular & Second-Skin Tension: render razor-sharp anisotropic white specular highlight arcs and secondary environment color reflections along the curved bust hemispheres, ribcage, and hip bones; emphasize vacuum-tight contour wrapping.`
    )
  }

  // 3. 绝对领域 / 丝袜 / 吊带袜勒肉感 (Stockings / Zettai Ryouiki / Garter / Skindentation)
  if (
    [
      "stockings",
      "pantyhose",
      "fishnet",
      "garter",
      "zettai ryouiki",
      "skindentation",
      "thigh-high",
      "over-knee",
      "socks"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Zettai Ryouiki & Skindentation Detail: render tactile soft-flesh indentation where stocking tops, garter straps, or ribbons gently squeeze the supple thigh skin, with realistic denier translucency gradients across the knees and thighs.`
    )
  }

  // 4. 毛衣 / 罗纹针织 / 巫女缠胸布 / 束胸衣 (Sweater / Ribbed / Corset / Bustier / Sarashi)
  if (
    [
      "sweater",
      "knit",
      "ribbed",
      "virgin killer",
      "corset",
      "bustier",
      "sarashi",
      "bikini",
      "maid"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Knit Expansion & Structural Lift: render visible vertical rib-knit expansion over the bust apex and structural upward lift from corsetry, underwire cups, or sarashi wraps, accentuating the sharp contrast between chest fullness and cinched waist.`
    )
  }

  // 5. 旗袍 / 汉服 / 偶像蕾丝薄纱 (Qipao / Cheongsam / Hanfu / Lace / Chiffon / Idol)
  if (
    [
      "qipao",
      "cheongsam",
      "hanfu",
      "kimono",
      "furisode",
      "lace",
      "chiffon",
      "organza",
      "idol",
      "magical girl",
      "gothic"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Ornate Drape & Filigree Detail: render intricate embroidery, metallic gold/silver trim, and multi-layered translucent ruffles that frame and accentuate the 3D torso silhouette without obscuring the waist-to-hip curve.`
    )
  }

  if (lines.length === 0) {
    lines.push(
      `- Anime Garment Dynamics: render expressive anime cloth folds, clear tension lines across body curves, and clean shadow separation.`
    )
  }

  return lines.join("\n")
}

/**
 * 二次元姿态与动态透视引擎 (Pose & Foreshortening Mechanics)
 */
export function buildAnimePoseMechanics(poseText: string): string {
  const p = s(poseText)
  if (!p) return ""

  const lower = p.toLowerCase()
  const lines: string[] = []

  if (
    [
      "leaning",
      "forward",
      "behind her lower back",
      "under-bust",
      "beneath the underbust",
      "desk",
      "bending"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Forward-Lean & Arm-Frame Mechanics: Forward torso inclination projects the collarbones and bust silhouette toward the viewer; render deepened shadow planes beneath the chest and subtle soft-tissue compression where arms or desk surfaces contact the bust.`
    )
  }

  if (
    [
      "three-quarter",
      "45-degree",
      "s-curve",
      "hips",
      "twist",
      "over-shoulder",
      "side-bust",
      "hourglass"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Heroine S-Curve Silhouette: Emphasize the dynamic opposing angles of the shoulders/ribcage and tilted pelvis (contrapposto S-line), ensuring the outer bust hemisphere projects cleanly into negative space.`
    )
  }

  if (
    [
      "lying",
      "prone",
      "supine",
      "side-lying",
      "bed",
      "sheets",
      "floating"
    ].some(k => lower.includes(k))
  ) {
    lines.push(
      `- Reclining & POV Perspective: Render natural gravity-driven soft-tissue drape against the bedding/pillows and expressive anime foreshortening from the camera angle.`
    )
  }

  if (lines.length === 0) {
    lines.push(
      `- Expressive Anime Line of Action: Maintain a fluid, dynamic line of action through the spine, clear silhouette readability, and graceful hand/finger anatomy.`
    )
  }

  return lines.join("\n")
}

function stripFootwearForMidThigh(clothingText: string): string {
  return (clothingText || "")
    .replace(/,?\s*and classic white ribbed loose socks/gi, "")
    .replace(/,?\s*and thigh-high white boots[^,;]*/gi, "")
    .replace(/,?\s*and asymmetrical thigh-high racing boots/gi, "")
    .replace(/,?\s*high heels,?/gi, "")
    .trim()
}

export function buildAnimePrompt(ctx: BuildContext): PromptBuildResult {
  const manifest = ctx.manifest ?? {}
  const controller = manifest.controller ?? {}
  const form = ctx.form ?? {}

  const f = (key: string, fallback = "") => {
    const v = form[key]
    return v == null || v === "" ? fallback : String(v).trim()
  }

  const shotType = f("shot_type", "")
  const bodyType = f("body_type", "")
  const cupSize = f("cup_size", "")
  const artistTone = f("artist_tone", "")
  const brushstroke = f("brushstroke", "")
  const pose = f("pose", "")
  const clothing = f("clothing", "")
  const accHead = f("acc_head", "")
  const weapon = f("weapon", "")
  const scene = f("scene", "")
  const vfx = f("vfx", "")
  const triggers =
    f("trigger_words") ||
    s(manifest?.dictionaries?.trigger_words?.value) ||
    "masterpiece anime illustration, ultra-detailed, vibrant colors, crisp lineart, high resolution"

  const roleStr =
    s(controller.role) ||
    "You are an elite anime concept artist and 2.5D illustration director specializing in expressive character design, voluptuous yet anatomically grounded silhouettes, and dynamic fabric/lighting rendering."

  const isFullBody = isFullBodyShot(shotType)
  const isMidThigh = isMidThighOrUpperShot(shotType)

  let prompt = `**Role:** ${roleStr}\n`
  prompt += `**Task:** Create a masterpiece 2D/2.5D anime illustration. ${triggers}\n`

  if (ctx.hasImages) {
    prompt += `**Render Priority:** Reference character identity & upper-body silhouette geometry first (preserve reference facial/hair traits and strictly adhere to specified bust-to-waist ratio); expressive anime eye & skin shading next; garment tension & VFX next.\n`
  } else {
    prompt += `**Render Priority:** Character silhouette geometry (strict adherence to specified bust-to-waist ratio) & framing crop lock first; expressive anime eye & skin shading next; garment tension & VFX next.\n`
  }

  if (isFullBody) {
    prompt += `**Framing:** ${shotType}. (CRITICAL: head-to-toe full figure inside canvas, do not crop feet.)\n`
    prompt += `${FRAME_INTEGRITY_FULLBODY}\n`
  } else if (isMidThigh) {
    prompt += `**Framing:** ${shotType}. (CRITICAL CROP RULE: Cut the bottom edge of the frame horizontally across the mid-thighs above the knees; NEVER show knees, calves, ankles, feet, or shoes.)\n`
    prompt += `${FRAME_INTEGRITY_MIDTHIGH}\n`
  } else if (isNonEmpty(shotType)) {
    prompt += `**Framing:** ${shotType}\n`
  }

  /* ========= Art Direction & Technique ========= */
  if (isNonEmpty(artistTone) || isNonEmpty(brushstroke)) {
    prompt += `\n**Art Direction & Rendering Style:**\n`
    if (isNonEmpty(artistTone)) prompt += `- Artist Tone & Aesthetic: ${artistTone}\n`
    if (isNonEmpty(brushstroke)) prompt += `- Brushstroke & Shading Technique: ${brushstroke}\n`
  }

  /* ========= 1. Subject & Stylized Proportions ========= */
  prompt += `\n### 1. Subject Description\n`
  prompt += `**Identity:** A captivating anime female character.\n`
  if (ctx.hasImages) {
    prompt += `**Reference Lock:** Preserve the core facial features, hairstyle, and character identity from the reference image while rendering in the specified anime illustration style.\n`
  }
  prompt += `**Facial & Eye LOD:** Expressive, luminous anime eyes with intricate iris reflections and crisp upper eyelashes, delicate nose and glossy lip shading, smooth porcelain skin with subtle warm subsurface blush on cheeks and collarbones.\n`

  if (isNonEmpty(bodyType) || isNonEmpty(cupSize)) {
    const combinedPhysique = [bodyType, cupSize].filter(Boolean).join(" | ")
    prompt += `**Physique & Stylized Silhouette (Hard Geometry Constraint):** ${combinedPhysique}\n`
    const impact = getBustImpactLevel(cupSize)
    if (impact === "broad" || impact === "dominant") {
      prompt += `CRITICAL ANIME SILHOUETTE RULE: The character has a voluptuous, top-heavy hourglass anime figure with a prominent, heavy bustline contrasting sharply against a slender ribcage and tiny cinched waist. Garments MUST visibly stretch outward over the 3D bust hemispheres and indent sharply at the waist with clear underbust shadow planes and tension creases.\n`
    } else if (impact === "moderate") {
      prompt += `ANIME SILHOUETTE RULE: Maintain a clear, well-defined 3D C-cup bust contour projecting from a slender ribcage and narrow waist; do not flatten the chest plane.\n`
    }
  }

  /* ========= 2. Attire, Props & Pose Dynamics ========= */
  prompt += `\n### 2. Attire & Styling\n`
  if (isNonEmpty(clothing)) {
    const safeCloth = isMidThigh ? stripFootwearForMidThigh(clothing) : clothing
    prompt += `**Clothing & Accessories:** ${safeCloth}\n`
  }
  if (isMidThigh) {
    prompt += `**Lower Frame Crop (Hard Rule):** Strictly cropped at mid-thigh above the knees (showcasing upper-thigh zettai ryouiki if wearing stockings); knees, lower legs, ankles, and shoes are completely outside the bottom frame edge.\n`
  }
  if (isNonEmpty(accHead)) {
    prompt += `**Headwear / Hair Ornament:** ${accHead}\n`
  }
  if (isNonEmpty(weapon)) {
    prompt += `**Weapon / Prop:** ${weapon}\n`
  }
  if (isNonEmpty(pose)) {
    prompt += `**Pose & Action Line:** ${pose}\n`
  }

  /* ========= 3. Environment, Lighting & VFX ========= */
  prompt += `\n### 3. Environment & Cinematography\n`
  if (isNonEmpty(scene)) {
    prompt += `**Scene & Background:** ${scene}\n`
  }
  if (isNonEmpty(vfx)) {
    prompt += `**Lighting & Visual Effects (VFX):** ${vfx}\n`
  }

  /* ========= 3.5 Anime 2D/2.5D Form & Fabric Tension ========= */
  const bustPhys = buildAnimeBustPhysics(cupSize)
  const matPhys = buildAnimeMaterialPhysics(clothing)
  const posePhys = buildAnimePoseMechanics(pose)

  if (bustPhys || matPhys || posePhys) {
    prompt += `\n### 3.5 Realism Enhancers (2D/2.5D Form, Fabric Tension & Shading)\n`
    if (bustPhys) prompt += `*Stylized Anatomy & Volume:*\n${bustPhys}\n\n`
    if (matPhys) prompt += `*Garment & Stocking Tension:*\n${matPhys}\n\n`
    if (posePhys) prompt += `*Pose & Perspective Mechanics:*\n${posePhys}\n`
  }

  /* ========= 4. Constraints & 5. Negative Constraints ========= */
  prompt += `\n### 4. Constraints\n`
  prompt += `- Masterpiece 2D/2.5D anime illustration aesthetic only; no live-action photorealism.\n`
  prompt += `- Clean anatomical proportions, expressive hands with 5 fingers, crisp lineart and luminous color grading.\n`
  if (isMidThigh) {
    prompt += `- STRICT MID-THIGH CROP: Bottom edge of canvas cuts across the mid-thighs above the knees; never show knees, calves, feet, or shoes.\n`
  }

  const baseNeg =
    s(controller.negative_prompt) ||
    "photorealistic, real life photo, 3d render, lowres, low quality, worst quality, grayscale, bad anatomy, bad hands, extra fingers, missing fingers, mutated hands, deformed, blurry, watermark, text, signature"

  const impact = getBustImpactLevel(cupSize)
  const volumeNeg =
    impact === "broad" || impact === "dominant"
      ? "flat chest, small breasts, A-cup, B-cup, boyish figure, compressed chest, baggy shapeless torso"
      : impact === "moderate"
        ? "flat chest, A-cup, compressed chest"
        : ""

  const cropNeg = isMidThigh
    ? "full body, full-length shot, head-to-toe, knees in frame, calves in frame, ankles in frame, feet in frame, visible shoes, visible footwear, wide shot, distant figure"
    : ""

  const finalNeg = [baseNeg, volumeNeg, cropNeg].filter(Boolean).join(", ")
  prompt += `\n### 5. Negative Constraints\nAvoid: ${finalNeg}\n`

  return {
    prompt,
    negative: finalNeg,
    meta: {
      styleId: ctx.styleId,
      version: "1.2.0",
      debug: {
        isMidThigh,
        isFullBody,
        bustImpactLevel: impact,
      },
    },
  }
}

// frontend/src/prompt/builders/photography/index.ts
import type { BuildContext, PromptBuildResult } from "../types"
import {
  getAdaptiveFacePrompt,
  getBustImpactLevel,
  isNonEmpty,
  isGroundAction,
  isMidThighOrUpperShot,
  isFullBodyShot,
  recommendLens,
  lightingNeedsAdaptation,
  isMirrorPOV,
  isExtremePose,
  buildUnifiedPhysics,
  splitCameraAndLens,
  normalizeFilmText,
  FRAME_INTEGRITY_FULLBODY,
  FRAME_INTEGRITY_MIDTHIGH,
  LIGHT_SOURCE_LEGITIMACY,
  lintLightingForDiegeticSources,
  lintCinematicLighting,
} from "./engine"

export const photographyBuilder = {
  id: "photography",
  version: "1.1.7",
  build(ctx: BuildContext): PromptBuildResult {
    const f = (key: string, fallback = "") => {
      const v = (ctx.form as any)?.[key]
      return v == null || v === "" ? fallback : String(v)
    }

    const shotType = f("shot_type", "")
    const pose = f("pose", "")
    const makeup = f("makeup", "")
    const clothing = f("clothing", "")
    const scene = f("scene", "")
    const lighting = f("lighting", "")
    const camera = f("camera", "")
    const filmType = f("film_type", "")
    const bodyType = f("body_type", "")
    const cupSize = f("cup_size", "")

    const cameraHeight = f("camera_height", "Eye-Level")
    const cameraDirection = f("camera_direction", "Three-Quarter")
    const lensPolicy = f("lens_policy", "suggest")
    const baseLens = f(
      "lens",
      "Shot on 50mm–85mm portrait prime lens with shallow depth of field."
    )

    const identity = f("character_identity", "An East Asian female model")
    const baseFace = f(
      "face_prompt",
      "Balanced facial proportions, natural skin tone, realistic human features"
    )

    const roleStr =
      ctx.manifest?.controller?.role ||
      "You are a world-class photographer using high-end equipment like Leica and Hasselblad. Your goal is to capture award-winning, photorealistic images with perfect lighting and composition."

    let styleDesc =
      ctx.manifest?.dictionaries?.trigger_words?.value ||
      "award-winning photography, highly detailed, sharp focus, cinematic lighting, 8k resolution, raw unretouched optical texture"

    styleDesc = lintCinematicLighting(styleDesc, shotType)

    let prompt = `**Role:** ${roleStr}\n`
    prompt += `**Task:** Capture a photorealistic photograph. ${styleDesc}\n`

    if (ctx.hasImages) {
      prompt += `**Render Priority:** Reference identity & upper-body silhouette geometry first (identity and specified bust-to-waist ratio must not be altered or downscaled); framing crop lock next; authentic unretouched skin micro-texture next; lighting realism next.\n`
    } else {
      prompt += `**Render Priority:** Subject silhouette geometry (strict adherence to specified bust-to-waist ratio) & framing crop lock first; authentic unretouched skin micro-texture next; lighting realism next.\n`
    }

    const footwearMode = getFootwearMode(shotType)
    const hasFootwearRequest = footwearMode !== ""
    const isFullBody = isFullBodyShot(shotType)
    const isMidThigh =
      shotType.toLowerCase().includes("mid-thigh") ||
      shotType.toLowerCase().includes("american") ||
      shotType.toLowerCase().includes("cowboy") ||
      shotType.includes("七分")

    if (isFullBody) {
      if (isGroundAction(pose)) {
        prompt += `**Framing:** ${shotType}. Feet visible only if physically plausible.\n`
      } else {
        prompt += `**Framing:** ${shotType}. (CRITICAL: head-to-toe, do not crop feet.)\n`
      }
      prompt += `${FRAME_INTEGRITY_FULLBODY}\n`
    } else if (isMidThigh) {
      prompt += `**Framing:** ${shotType}. (CRITICAL CROP RULE: Cut the bottom edge of the frame at the mid-thighs above the knees; NEVER show knees, lower legs, feet, shoes, or floor under feet.)\n`
      prompt += `${FRAME_INTEGRITY_MIDTHIGH}\n`
    } else if (isNonEmpty(shotType)) {
      prompt += `**Framing:** ${shotType}\n`
    }

    /* ========= Equipment ========= */
    prompt += `\n**Equipment:**\n`
    const { cameraBody, lensHint } = splitCameraAndLens(camera)

    if (isNonEmpty(cameraBody)) {
      prompt += `- Camera: ${cameraBody}\n`
    } else if (isNonEmpty(camera)) {
      prompt += `- Camera: ${camera}\n`
    }

    const filmNormalized = normalizeFilmText(filmType)
    if (isNonEmpty(filmNormalized)) {
      prompt += `- Film / Color Science: ${filmNormalized}\n`
    }

    const recommendedLens = recommendLens(cameraHeight, shotType, pose)
    const useAutoLens =
      lensPolicy === "auto" &&
      typeof recommendedLens === "string" &&
      recommendedLens.length > 0

    let lensLine = baseLens
    if (isNonEmpty(lensHint)) lensLine = lensHint
    if (useAutoLens) lensLine = recommendedLens!

    lensLine = guardLensVsFraming(shotType, lensLine)
    prompt += `- Lens: ${lensLine}\n`

    if (lensPolicy !== "auto" && recommendedLens) {
      prompt += `- Recommended lens for this framing: ${recommendedLens}\n`
    }

    if (!isMirrorPOV(pose)) {
      prompt += `- Camera Angle: ${cameraHeight}; ${cameraDirection}\n`
    }

    /* ========= 1. Subject Description ========= */
    prompt += `\n### 1. Subject Description\n`
    prompt += `(Statement: Anatomical diversity is encouraged across different subjects, but within a single subject the body proportions must remain consistent. Do not normalize or downscale distinct body proportions into generic slender fashion-model defaults.)\n`
    prompt += `**Identity:** ${identity}.\n`
    prompt += `Body proportions and mass distribution are identity-defining and must remain consistent across generations; do not vary or conservative-average the subject's bust-to-waist ratio.\n`

    const adaptiveFace = getAdaptiveFacePrompt(baseFace, shotType)
    if (ctx.hasImages) {
      prompt += `**Face Identity (Hard Constraint):**
Preserve the reference facial identity exactly as provided.
Do not alter facial structure, feature relationships, or proportions derived from the reference.
Do not replace, idealize, beautify, or apply AI beauty-filter smoothing to the face.
Only allow minimal corrective adjustments strictly for anatomical plausibility.
Reference identity takes absolute priority over all inferred, aesthetic, or realism-based facial traits.
**Facial & Skin Micro-Texture LOD:** ${adaptiveFace}
`
    } else if (isNonEmpty(adaptiveFace)) {
      prompt += `**Facial & Skin Micro-Texture LOD:** ${adaptiveFace}\n`
    }

    const hasBody = isNonEmpty(bodyType)
    const hasCup = isNonEmpty(cupSize)
    if (hasBody || hasCup) {
      const combinedPhysique = [bodyType, cupSize].filter(Boolean).join(" | ")
      prompt += `**Physique & Upper-Body Silhouette (Hard Geometry Constraint):** ${combinedPhysique}\n`
      const impact = getBustImpactLevel(cupSize)
      if (impact === "broad" || impact === "dominant") {
        prompt += `CRITICAL SILHOUETTE RULE: The subject has a distinctly full, heavy bustline contrasting against a narrow ribcage and cinched waist. Even when wearing structured, draped, or high-coverage garments, the garment MUST visibly project outward over the bust apex and indent into the waist, with clear underbust shadow depth and radial fabric stretch lines.\n`
      } else if (impact === "moderate") {
        prompt += `SILHOUETTE RULE: Maintain a clear, well-defined 3D C-cup bust contour projecting from a slender ribcage and narrow waist; do not flatten the chest plane.\n`
      }
    }

    const subjectDeemphasis = guardSubjectVsEstablishing(
      shotType,
      bodyType,
      clothing,
      pose
    )
    if (subjectDeemphasis) {
      prompt += `(${subjectDeemphasis})\n`
    }

    const physicsBlock = buildUnifiedPhysics(cupSize, clothing, pose)

    if (isExtremePose(pose)) {
      prompt += `(Hyper-flexible anatomy:1.2), (dynamic contortion:1.1). (Maintain anatomical continuity, no broken limbs.)\n`
    }

    /* ========= 2. Attire & Styling ========= */
    prompt += `\n### 2. Attire & Styling\n`
    if (isNonEmpty(clothing)) {
      // 当七分身/半身裁切时，自动剥离服装描述里可能诱发画脚的鞋袜词汇（如 anklet, heels, stockings 等）
      const safeClothing =
        footwearMode === "off-frame"
          ? stripFootwearFromClothing(clothing)
          : clothing
      prompt += `**Clothing & Accessories:** ${safeClothing}\n`
      if (hasCup) {
        const impact = getBustImpactLevel(cupSize)
        if (impact === "broad" || impact === "dominant") {
          prompt += `- Garment-to-Bust Interaction: The outfit is worn over a prominent, heavy bustline; render visible outward fabric expansion at the chest apex, deep underbust crease shadows, subtle shoulder-strap or neckline tension, and a sharp taper into the narrow waist.\n`
        } else if (impact === "moderate") {
          prompt += `- Garment-to-Bust Interaction: The outfit cleanly follows the rounded 3D C-cup bust contour and narrow waist with natural knit/fabric stretch and underbust shadow definition.\n`
        }
      }
    }

    if (hasFootwearRequest) {
      const sceneLower = scene.toLowerCase()
      const clothingLowerForFootwear = clothing.toLowerCase()
      const clothingHasFootwear = clothingMentionsFootwear(clothingLowerForFootwear)

      if (footwearMode === "off-frame") {
        // 关键修复：七分身/半身绝对不提任何鞋袜名称，直接下达画幅底部裁切禁令
        prompt += `**Lower Frame Crop (Hard Rule):** Cropped strictly at mid-thigh above the knees; lower legs, ankles, and feet are completely outside the bottom frame edge.\n`
      } else {
        if (clothingHasFootwear) {
          prompt += `**Footwear:** feet covered, footwear visible, no bare feet\n`
        } else if (isTatamiScene(sceneLower)) {
          prompt += `**Footwear:** white tabi socks or minimal woven indoor slippers, indoor appropriate, feet covered\n`
        } else if (isBoudoirOrWaterScene(sceneLower)) {
          prompt += `**Footwear:** delicate silk boudoir heeled mules or resort-appropriate strappy sandals, elegant silhouette\n`
        } else {
          const kind = classifyOutfit(clothingLowerForFootwear, sceneLower)
          if (kind === "swimwear") {
            prompt += `**Footwear:** minimalist metallic-strap resort sandals or bare feet with a delicate gold chain anklet, beach and poolside appropriate\n`
          } else if (kind === "sport") {
            prompt += `**Footwear:** sleek athletic trainers with clean white crew socks, feet covered\n`
          } else if (kind === "formal") {
            prompt += `**Footwear:** Sling Back Strass & Grosgrain stiletto heels, elegant silhouette, feet covered\n`
          } else {
            prompt += `**Footwear:** minimalist strappy heeled sandals, elegant silhouette, feet covered\n`
          }
        }
      }
    }

    if (isNonEmpty(makeup)) prompt += `**Makeup:** ${makeup}\n`
    prompt += `**Skin & Face Fidelity (Hard Optical Rule):** Render genuine human skin with microscopic pores, subtle vellus hair, and natural light scattering. Strictly forbid plastic smoothing, digital airbrushing, or doll-like skin shaders.\n`

    if (isNonEmpty(pose)) prompt += `**Pose & Biomechanical Action:** ${pose}\n`

    /* ========= 3. Environment & Cinematography ========= */
    prompt += `\n### 3. Environment & Cinematography\n`
    if (isNonEmpty(scene)) prompt += `**Scene & Spatial Depth:** ${scene}\n`
    const lightingGuarded = guardLightingVsScene(scene, lighting)

    const lightingFixed = lintLightingForDiegeticSources(lightingGuarded, scene)
    if (isNonEmpty(scene) || isNonEmpty(lightingFixed)) {
      prompt += `${LIGHT_SOURCE_LEGITIMACY}\n`
    }

    if (isNonEmpty(lightingFixed)) {
      prompt += `**Lighting:** ${lightingFixed}`
      if (lightingNeedsAdaptation(cameraHeight, lightingFixed)) {
        prompt += ` (adapt lighting geometry to camera angle while preserving natural shadow depth on face and torso)`
      }
      prompt += "\n"
    }

    if (isMirrorPOV(pose)) {
      prompt += `**Perspective Logic:** Mirror selfie composition. Single correct reflection only. No duplicated body parts. No warped mirror geometry.\n`
      if (isFullBody) {
        prompt += `(OOTD mirror shot: shoes must be visible in reflection.)\n`
      }
    }

    /* ========= 3.5 Realism Enhancers (Physics & Material) ========= */
    if (physicsBlock) {
      prompt += `\n### 3.5 Realism Enhancers (Physics, Material & Posture)\n`
      prompt += `${physicsBlock}\n`
    }

    /* ========= 4. Constraints & Negative ========= */
    prompt += `\n### 4. Constraints\n`
    prompt += `- Strict photorealism only; authentic optical depth of field and natural film grain.\n`
    prompt += `- No anime, cartoon, illustration, CGI, or 3D render style.\n`
    prompt += `- No plastic airbrushed skin, no beauty-filter face smoothing, no flattened chest contour.\n`
    if (footwearMode === "off-frame") {
      prompt += `- STRICT MID-THIGH CROP: Bottom frame edge cuts at mid-thighs; knees, calves, ankles, feet, and shoes must NEVER appear in frame.\n`
    }
    prompt += `- No blur, distortion, extra limbs, text, or watermark.\n`

    const baseNegative = ctx.manifest?.controller?.negative_prompt || ""
    const extraNegative =
      "studio lighting, rim light, hard rimlight, spotlight backlight, invisible light source, fake backlight behind subject"
    const antiAirbrushNegative =
      "airbrushed skin, plastic skin, wax figure, silicone doll, overly smooth face, beauty filter, poreless skin, CGI, 3D render"

    const cupImpact = getBustImpactLevel(cupSize)
    const bodyVolumeNegative =
      cupImpact === "broad" || cupImpact === "dominant"
        ? "flat chest, small breasts, A-cup, B-cup, boyish figure, compressed chest, boxy torso, shapeless baggy fit"
        : cupImpact === "moderate"
          ? "flat chest, A-cup, compressed chest, boxy torso"
          : ""

    const isSwimwearClothing = /bikini|monokini|swimsuit|swimwear|one-piece|rashguard|micro-kini/i.test(clothing)
    const footwearNegative = hasFootwearRequest
      ? footwearMode === "off-frame"
        ? "full body, full-length shot, head-to-toe, knees in frame, calves in frame, ankles in frame, feet in frame, visible shoes, visible footwear, sneakers, slippers, tabi socks, visible floor under feet, long shot, wide shot, distant figure"
        : isSwimwearClothing
          ? ""
          : "barefoot, bare feet, no shoes, missing footwear"
      : ""

    const mergedExtraNegative = [
      extraNegative,
      antiAirbrushNegative,
      bodyVolumeNegative,
      footwearNegative,
    ]
      .filter(Boolean)
      .join(", ")

    const negative = baseNegative
      ? `${baseNegative}, ${mergedExtraNegative}`
      : mergedExtraNegative

    if (isNonEmpty(negative)) {
      prompt += `\n### 5. Negative Constraints\nAvoid: ${negative}\n`
    }

    return {
      prompt,
      negative,
      meta: {
        styleId: ctx.styleId,
        version: "1.1.7",
        debug: {
          cameraHeight,
          cameraDirection,
          lensPolicy,
          usedRecommendedLens: useAutoLens,
          hasReferenceImage: ctx.hasImages,
          bustImpactLevel: cupImpact,
          footwearMode,
        },
      },
    }

    /**
     * 关键修复：优先检测 off-frame (七分身/半身)，再检测 visible (全身)
     * 彻底杜绝 "full torso" 等词误触发 visible 模式
     */
    function getFootwearMode(shotType: string): "" | "visible" | "off-frame" {
      if (isMidThighOrUpperShot(shotType)) return "off-frame"
      if (isFullBodyShot(shotType)) return "visible"
      return ""
    }

    function stripFootwearFromClothing(clothingText: string): string {
      return (clothingText || "")
        .replace(/,?\s*and\s+Sling Back Strass & Grosgrain heels/gi, "")
        .replace(/,?\s*paired with Sling Back Strass & Grosgrain heels[^,;]*/gi, "")
        .replace(/,?\s*and stiletto heel straps/gi, "")
        .replace(/,?\s*and sheer (?:15-denier )?(?:black |knee-high )?stockings/gi, "")
        .replace(/,?\s*a thin gold chain anklet,?/gi, "")
        .replace(/,?\s*and (?:gold |cowrie-shell )?anklets/gi, "")
        .trim()
    }

    function isTatamiScene(sceneLower: string): boolean {
      const s = sceneLower || ""
      return (
        s.includes("tatami") ||
        s.includes("shoji") ||
        s.includes("washitsu") ||
        s.includes("ryokan") ||
        s.includes("teahouse") ||
        s.includes("tea room") ||
        s.includes("machiya") ||
        s.includes("榻榻米") ||
        s.includes("障子") ||
        s.includes("和室") ||
        s.includes("茶室")
      )
    }

    function isBoudoirOrWaterScene(sceneLower: string): boolean {
      const s = sceneLower || ""
      return (
        s.includes("bedroom") ||
        s.includes("sheets") ||
        s.includes("bathtub") ||
        s.includes("bathroom") ||
        s.includes("chaise") ||
        s.includes("fireside") ||
        s.includes("rug") ||
        s.includes("infinity pool") ||
        s.includes("beach") ||
        s.includes("overwater") ||
        s.includes("onsen")
      )
    }

    function classifyOutfit(
      clothingLower: string,
      sceneLower: string
    ): "swimwear" | "sport" | "formal" | "other" {
      const c = clothingLower || ""
      const s = sceneLower || ""

      const isSwimwear =
        c.includes("bikini") ||
        c.includes("monokini") ||
        c.includes("swimsuit") ||
        c.includes("swimwear") ||
        c.includes("one-piece") ||
        c.includes("rashguard") ||
        c.includes("micro-kini") ||
        c.includes("micro-triangle")

      if (isSwimwear) return "swimwear"

      const isSport =
        c.includes("athletic") ||
        c.includes("sport") ||
        c.includes("gym") ||
        c.includes("workout") ||
        c.includes("running") ||
        c.includes("tennis") ||
        c.includes("pilates") ||
        c.includes("yoga") ||
        c.includes("ballet") ||
        s.includes("court") ||
        s.includes("pilates studio") ||
        s.includes("gym")

      if (isSport) return "sport"

      const isFormal =
        c.includes("gown") ||
        c.includes("evening") ||
        c.includes("formal") ||
        c.includes("sequin") ||
        c.includes("velvet") ||
        c.includes("mermaid") ||
        c.includes("cheongsam") ||
        c.includes("qipao") ||
        c.includes("blazer") ||
        c.includes("corset") ||
        c.includes("bustier") ||
        c.includes("slip dress") ||
        c.includes("bodycon") ||
        c.includes("halter")

      if (isFormal) return "formal"

      return "other"
    }

    function clothingMentionsFootwear(clothingLower: string): boolean {
      const c = clothingLower || ""
      return (
        c.includes("shoe") ||
        c.includes("shoes") ||
        c.includes("sneaker") ||
        c.includes("sneakers") ||
        c.includes("heel") ||
        c.includes("heels") ||
        c.includes("pump") ||
        c.includes("pumps") ||
        c.includes("boot") ||
        c.includes("boots") ||
        c.includes("slipper") ||
        c.includes("slippers") ||
        c.includes("sock") ||
        c.includes("socks") ||
        c.includes("stockings") ||
        c.includes("sling back") ||
        c.includes("grosgrain") ||
        c.includes("strass")
      )
    }

    function guardLensVsFraming(shotType: string, lensLine: string) {
      const l = (lensLine || "").toLowerCase()
      const wantsWide = isFullBodyShot(shotType)

      const isTeleOrStandard =
        l.includes("50mm") ||
        l.includes("85mm") ||
        l.includes("f/1.2") ||
        l.includes("f/1.4")

      if (wantsWide && isTeleOrStandard) {
        return "A lens suitable for wide environmental coverage (resolve conflicting focal-length cues)."
      }
      return lensLine
    }

    function guardLightingVsScene(scene: string, lighting: string) {
      const sc = (scene || "").toLowerCase()
      const li = (lighting || "").toLowerCase()

      const isNightOrDarkIndoor =
        sc.includes("night") ||
        sc.includes("midnight") ||
        sc.includes("dark") ||
        sc.includes("speakeasy") ||
        sc.includes("jazz bar") ||
        sc.includes("fireplace") ||
        sc.includes("ballroom")

      const isDaytimeLight =
        li.includes("golden hour") ||
        li.includes("sunlight") ||
        li.includes("low angle sun") ||
        li.includes("daylight") ||
        li.includes("overcast") ||
        li.includes("noon") ||
        li.includes("blue sky")

      if (isNightOrDarkIndoor && isDaytimeLight) {
        return "Cinematic warm ambient lighting from scene-justified practical lamps, neon reflections, or firelight, maintaining natural shadow depth."
      }

      return lighting
    }

    function guardSubjectVsEstablishing(
      shotType: string,
      bodyType: string,
      clothing: string,
      pose: string
    ) {
      const s = (shotType || "").toLowerCase()

      const isEstablishing =
        s.includes("establishing") ||
        s.includes("ultra wide") ||
        s.includes("extreme wide") ||
        s.includes("very wide") ||
        s.includes("far shot") ||
        s.includes("long shot")

      if (!isEstablishing) return ""

      const hasStrongSubjectFocus =
        Boolean(bodyType?.trim()) ||
        Boolean(clothing?.trim()) ||
        Boolean(pose?.trim())

      if (hasStrongSubjectFocus) {
        return "Subject remains secondary in scale; prioritize environmental composition and spatial context over body or outfit emphasis."
      }

      return ""
    }
  },
}
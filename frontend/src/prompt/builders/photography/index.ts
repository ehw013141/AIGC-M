// frontend/src/prompt/builders/photography/index.ts
import type { BuildContext, PromptBuildResult } from "../types"
import {
  getBustImpactLevel,
  detectBustGravityPosture,
  compileBustPhysics,
  resolveReflectiveSurfaceProfile,
  harmonizePoseWithCaptureMode,
  harmonizeSceneWithCaptureMode,
  isNonEmpty,
  isGroundAction,
  isCloseUpShot,
  isMediumWaistUpShot,
  isMidThighShot,
  isMidThighOrUpperShot,
  isFullBodyShot,
  isEstablishingShot,
  lightingNeedsAdaptation,
  isMirrorPOV,
  normalizeMakeupForRealism,
  isOffCenterComposition,
  harmonizePoseWithContext,
  harmonizeCameraAngleWithPose,
  getCameraAngleOpeningPrefix,
  buildCameraPerspectiveNote,
  getSmartphonePipelineSpec,
  translateCompositionForSmartphone,
  humanizePoseForFriendSnapshot,
  lintLightingForDiegeticSources,
  buildSeedreamEyeAndSkinCue,
  buildSeedreamBackSkinCue,
  buildSeedreamMaterialCue,
  isClosedChestGarment,
  stripPoseExpressionClauses,
  type CaptureMode,
  type RealismMode,
} from "./engine"

import { resolveViewTier, detectPoseFacing, stripFrontFacingViewClauses } from "./viewVisibility"

import {
  compileModularWardrobe,
  type ModularWardrobeSelection,
} from "./wardrobe"

import {
  compileEnvironmentalTraces,
  normalizeEnvironmentalTraces,
} from "./traces"

// 鞋履语境的「露背词 + 鞋型」不构成露背（真实目录项如 foot_pointed_mules 的 "backless closed toe"）
const FOOTWEAR_BACK_CONTEXT_RE =
  /\b(?:open[-\s]?back|backless|low[-\s]?back|bare[-\s]?back)\s+(?:loafer|loafers|mule|mules|heel|heels|heeled|flat|flats|slide|slides|clog|clogs|shoe|shoes|sneaker|sneakers|sandal|sandals|slingback|slingbacks|pump|pumps|boot|boots|stiletto|stilettos|closed[-\s]?toe|open[-\s]?toe|peep[-\s]?toe)\b/gi

// 鞋履/丝袜/配饰/下装整句：modular attire_prose 的露背取源必须先剔除这些桶
const NON_UPPER_ATTIRE_SENTENCE_RE =
  /(^|[.!?]\s+)(?:Finished with|Her legs are styled in|Accessorized with|Paired with|Tucked casually into|Tucked cleanly into|Falling naturally over|Below the bare midriff, she wears|A narrow edge of her|The top meets the waistband of her)[^.!?]*[.!?]/gi

// 配饰从句（含逗号/分号内嵌的 "... , accessorized with ..."）：从露背取源剥离，防止 backless 饰品词误判露背
const ACCESSORY_CLAUSE_RE = /(^|[.!?;,]\s*)accessorized with [^.!?]*/gi

/** 露背取源：剔除鞋履/下身/配饰句子 → 剥离鞋履语境露背词 → 小写。preset 与 prior 路径共用。 */
function buildBackExposureText(text: string): string {
  return String(text || "")
    .replace(NON_UPPER_ATTIRE_SENTENCE_RE, "$1")
    .replace(ACCESSORY_CLAUSE_RE, "$1")
    .replace(FOOTWEAR_BACK_CONTEXT_RE, " ")
    .toLowerCase()
}

export const photographyBuilder = {
  id: "photography",
  version: "2.0.0-seedream",
  build(ctx: BuildContext): PromptBuildResult {
    const f = (key: string, fallback = "") => {
      const v = (ctx.form as any)?.[key]
      return v == null || v === "" ? fallback : String(v)
    }

    const shotType = f("shot_type", "")
    const composition = f("composition", "")
    const rawPose = f("pose", "")
    const rawMakeup = f("makeup", "")
    const clothing = f("clothing", "")
    const scene = f("scene", "")
    const lighting = f("lighting", "")
    const camera = f("camera", "")
    const realismMode = (f("realism_mode", "candid") as RealismMode) || "candid"
    const makeup = normalizeMakeupForRealism(rawMakeup, ctx.hasImages, realismMode)
    const expression = f("expression", "")
    const isCryingMakeup = /\b(tear-stained|crying|heartbreaking)\b/i.test(rawMakeup)
    const isSmilingExpr = /\b(smile|laugh|amusement|playful|dimple)\b/i.test(expression)
    let effectiveExpression = isCryingMakeup && isSmilingExpr ? "" : expression
    const unlockHairstyle = Boolean((ctx.form as any)?.unlock_hairstyle)
    let bodyType = f("body_type", "")
    let cupSize = f("cup_size", "")

    const isModularMode =
      (ctx.form as any)?.wardrobe_mode === "modular" &&
      Boolean((ctx.form as any)?.modular_wardrobe)
    const modularSel = isModularMode
      ? ((ctx.form as any).modular_wardrobe as ModularWardrobeSelection)
      : null
    // 套组态整段描述：由 COM-1 hydrateSet 写入 modular_wardrobe.set_value。
    // 影楼套组在预设模式下走 preset + clothing = set.value（UI-1b 拍板口径），
    // 镜像守卫的 set_value 读取必须与 wardrobe_mode 解耦，否则 set.value 原词会被软化替换。
    const rawModularWardrobe = (ctx.form as any)?.modular_wardrobe as
      | ModularWardrobeSelection
      | null
      | undefined
    const modularSetValue =
      rawModularWardrobe && isNonEmpty(rawModularWardrobe.set_value)
        ? String(rawModularWardrobe.set_value).trim()
        : ""
    const modularCompiled = modularSel
      ? compileModularWardrobe(modularSel, shotType, cupSize, bodyType, rawPose, realismMode)
      : null
    const priorOverride = isModularMode
      ? (ctx.form as any)?.deepseek_prior_override || null
      : null

    const effectiveClothingForContext = modularCompiled
      ? modularCompiled.visibleClothingForPose
      : clothing

    // 单一真相源去重：显式选择了罩杯时，剥离体型词中的重复胸围放大描述，交由 cupSize 独立控体量
    if (isNonEmpty(bodyType) && isNonEmpty(cupSize)) {
      bodyType = bodyType
        .replace(/a prominently heavy, full bustline and /gi, "balanced curves and ")
        .replace(/prominently heavy, full bustline/gi, "balanced upper-body curves")
    }

    const activeSupportStatus =
      priorOverride?.occlusion_map?.support?.status ||
      modularCompiled?.occlusionMap?.support?.status ||
      "none"
    const isClosedChest = modularCompiled
      ? typeof priorOverride?.is_closed_chest === "boolean"
        ? priorOverride.is_closed_chest
        : modularCompiled.isClosedChest
      : isClosedChestGarment(clothing)

    const rawCaptureMode = f("capture_mode", "third_person")
    let captureMode: CaptureMode =
      rawCaptureMode === "mirror_selfie" ||
        rawCaptureMode === "glass_reflection" ||
        rawCaptureMode === "through_glass"
        ? rawCaptureMode
        : "third_person"
    if (captureMode === "third_person" && isMirrorPOV(rawPose)) {
      captureMode = "mirror_selfie"
    }

    // 1. 跨维度消解姿态道具、持机手部冲突、机位高度与人物朝向
    const contextPose = harmonizePoseWithContext(
      rawPose,
      scene,
      effectiveClothingForContext,
      ctx.hasImages,
      shotType,
      isClosedChest
    )
    const pose = harmonizePoseWithCaptureMode(contextPose, captureMode)

    const rawCameraHeight = f("camera_height", "Eye-Level")
    const rawCameraDirection = f("camera_direction", "Three-Quarter")
    let { height: cameraHeight, direction: cameraDirection } =
      harmonizeCameraAngleWithPose(rawCameraHeight, rawCameraDirection, pose, shotType)
    if (
      (captureMode === "mirror_selfie" || captureMode === "glass_reflection") &&
      cameraHeight === "Ground-Level"
    ) {
      cameraHeight = "Low-Angle"
    }

    // 方案 A：camera_direction 为最高硬约束，收敛为编译期视野层级；仅用于文本约束，绝不回写表单。
    const viewTier = resolveViewTier(cameraDirection)
    const isPureBack = viewTier === "pure_back"
    const poseFacing = detectPoseFacing(pose)
    if (isPureBack) {
      // 纯背影：面部不可见，表情不参与编译
      effectiveExpression = ""
    } else if (viewTier === "side") {
      // 侧脸视角：抑制正面双眼/眼神接触/直视镜头描述，保留侧脸轮廓与 smile
      effectiveExpression = effectiveExpression
        .replace(/\b(?:both|her)\s+eyes?\b/gi, "one eye")
        .replace(/\beye[-\s]?contact\b/gi, "")
        .replace(/\b(?:direct|directly|straight)\s+(?:gaze|looking)\b/gi, "a soft gaze")
        .replace(
          /\b(?:looking|gazing|glancing|staring)\s+(?:directly\s+|straight\s+)?(?:at|toward|into)\s+the\s+(?:camera|lens)\b/gi,
          "gazing off to the side"
        )
        .replace(/\btoward\s+the\s+(?:camera|lens)\b/gi, "off to the side")
        .replace(/\s{2,}/g, " ")
        .replace(/\s+([,.])/g, "$1")
        .trim()
    }

    const identity = f("character_identity", "a young East Asian woman").replace(
      /^an\s+east asian female model$/i,
      "a young East Asian woman"
    )
    const phoneSpec = getSmartphonePipelineSpec(camera)
    const reflectiveProfile = resolveReflectiveSurfaceProfile(
      scene,
      captureMode,
      phoneSpec.shortName,
      shotType,
      isNonEmpty(effectiveExpression),
      cameraDirection
    )

    const footwearMode = getFootwearMode(shotType)
    const hasFootwearRequest = footwearMode !== ""
    const rawEstablishing = isEstablishingShot(shotType)
    const effectiveEstablishing =
      rawEstablishing && !reflectiveProfile?.convergeEstablishingToFullBody
    const effectiveFullBody =
      !effectiveEstablishing &&
      (isFullBodyShot(shotType) ||
        (rawEstablishing && Boolean(reflectiveProfile?.convergeEstablishingToFullBody)))
    const isCloseUp = isCloseUpShot(shotType)
    const isWaistUp = !isCloseUp && isMediumWaistUpShot(shotType)
    const isMidThigh = !isCloseUp && !isWaistUp && isMidThighShot(shotType)

    // 2. 景别裁切与构图描述（方案 C 高密度精简）
    let framingPhrase = shotType || "mid-thigh portrait shot"
    if (effectiveEstablishing) {
      framingPhrase =
        "wide establishing environmental shot where her full figure occupies half to two-thirds of the frame height with generous surrounding scenery"
    } else if (effectiveFullBody) {
      framingPhrase =
        captureMode === "glass_reflection"
          ? "full-length reflected figure positioned in the lower-middle portion of the reflective panel, leaving generous reflected tree canopy, buildings, and sky above her head"
          : isGroundAction(pose)
            ? "full body shot with the entire figure comfortably inside the frame"
            : "full head-to-toe body shot with feet grounded on the surface"
    } else if (isCloseUp) {
      framingPhrase = "tight close-up portrait from the shoulders and upper chest up"
    } else if (isWaistUp) {
      framingPhrase = "medium waist-up portrait from the natural waist up"
    } else if (isMidThigh) {
      framingPhrase = "mid-thigh American shot from above the knees up"
    }

    const friendComp = translateCompositionForSmartphone(composition, captureMode)
      .replace(/\s*from conversational distance\s*\(~?1\.5m\)/gi, "")
      .replace(/\s{2,}/g, " ")
      .replace(/\s+,/g, ",")
      .trim()
    const friendCompCap = friendComp
      ? friendComp.charAt(0).toUpperCase() + friendComp.slice(1)
      : ""
    const isStandingFullBody = effectiveFullBody && !isGroundAction(pose)
    const shotDistancePhrase = isCloseUp
      ? "~0.8m close portrait distance"
      : isWaistUp
        ? "~1.2m conversational distance"
        : effectiveEstablishing
          ? "~5–8m wide environmental distance"
          : effectiveFullBody
            ? isStandingFullBody
              ? "~2.8m full-length distance"
              : "~2.4m full-figure distance"
            : "~1.6m conversational distance"
    const perspectiveNote = buildCameraPerspectiveNote(
      cameraHeight,
      cameraDirection,
      shotDistancePhrase,
      pose,
      shotType,
      captureMode
    )

    // 3. 东亚体型 + 纯 3D 物理体量 × 5 态重力 × 3 态承托（单点真相源，零字母罩杯）
    const isDrapedOrFluidOutfit =
      /\bcowl\b|\bbias-cut\b|\bbias cut\b|\bslip dress\b|\bdrape\b|\bkimono\b|\byukata\b|\bhanfu\b|\bcardigan\b|\boversized\b/i.test(
        effectiveClothingForContext
      )
    const cupImpact = getBustImpactLevel(cupSize)
    const isPlumpBuild = /plump|voluptuous|gravure|full-figured|fleshy/i.test(bodyType)
    const gravityPosture = detectBustGravityPosture(pose)

    // 仅清洗历史旧归档里的写真/大码词，不再把东亚体型反向改写成欧美 "curvy hourglass"
    if (realismMode !== "editorial" && isNonEmpty(bodyType)) {
      bodyType = bodyType
        .replace(/voluptuous Japanese-Korean gravure hourglass physique/gi, "soft feminine East Asian physique")
        .replace(/creating high-contrast 3D upper-body curvature without excess body fat/gi, "without excess body fat")
        .replace(
          /—lush, healthy soft-tissue fullness with clear gravitational weight and zero skinny or rail-thin limbs/gi,
          ", soft feminine fullness with natural weight"
        )
        .replace(/\bgravure\b/gi, "feminine")
    }

    const effectiveSupportMode = isModularMode
      ? modularSel?.support_mode || "default"
      : /\b(unlined|braless|sheer negligee|thin silk slip)\b/i.test(effectiveClothingForContext)
        ? "unstructured_drape"
        : "default"
    const isSupportVisible = isModularMode
      ? activeSupportStatus === "visible"
      : true

    const bustPhrase = compileBustPhysics(cupSize, {
      poseText: pose,
      supportMode: effectiveSupportMode,
      supportVisible: isSupportVisible,
      isClosedChest,
      isDrapedOrFluidOutfit,
      isFullBodyOrEstablishing: effectiveFullBody || effectiveEstablishing,
      realismMode,
    })
    const cleanBodyType = identity.toLowerCase().includes("east asian")
      ? bodyType.replace(/\bEast Asian\s+/gi, "")
      : bodyType
    
      let physiqueSentence = ""
    if (isNonEmpty(bodyType) && isNonEmpty(bustPhrase)) {
      physiqueSentence = `She is ${identity} with a ${cleanBodyType}, and a ${bustPhrase}.`
    } else if (isNonEmpty(bodyType)) {
      physiqueSentence = `She is ${identity} with a ${cleanBodyType}.`
    } else if (isNonEmpty(bustPhrase)) {
      physiqueSentence = `She is ${identity} with a ${bustPhrase}.`
    } else {
      physiqueSentence = `She is ${identity}.`
    }

    // ==================== 段落 2 前置上下文：场景 / 姿态 / 服装（供痕迹物理自适应） ====================
    const sceneLower = scene.toLowerCase()
    const poseLower = pose.toLowerCase()
    const clothingLower = clothing.toLowerCase()
    const isBedOrWaterContext =
      isBoudoirOrWaterScene(sceneLower) ||
      poseLower.includes("sheets") ||
      poseLower.includes("mattress") ||
      poseLower.includes("pillows") ||
      poseLower.includes("sun-lounger")
    const isSlipLoungeOutfit = /slip dress|camisole slip|negligee/i.test(effectiveClothingForContext)
    const isBarefootNaturalContext =
      isBedOrWaterContext ||
      isSlipLoungeOutfit ||
      /bikini|monokini|swimsuit|swimwear|one-piece|rashguard|micro-kini/i.test(
        effectiveClothingForContext
      )

    // 外界物理干扰与拟真痕迹：按景别 / 赤足 / 帽饰做物理自适应
    const tracesSel = normalizeEnvironmentalTraces(
      (ctx.form as any)?.environmental_traces
    )
    const hasHeadwear =
      Boolean(modularCompiled?.hasHeadwearOverride) ||
      /\b(hat|cap|beret|beanie|visor|headband|headpiece)\b/i.test(
        effectiveClothingForContext
      )
    const tracesCompiled = compileEnvironmentalTraces(tracesSel, {
      footwearVisible: footwearMode === "visible",
      isBarefootContext: isBarefootNaturalContext,
      hasHeadwear,
      realismMode,
    })

    const hasHairOrHatOverride =
      unlockHairstyle ||
      (modularCompiled?.hasHeadwearOverride ?? false) ||
      tracesCompiled.affectsHair ||
      /\b(ponytail|wet-look tousled hair|sun hat|visor cap|head scarf|hair crown|tiara|headdress)\b/i.test(
        `${pose} ${effectiveClothingForContext}`
      )
    const refBaseLock = hasHairOrHatOverride
      ? "Strictly preserve the exact facial identity and bone structure of the person in the reference image (allowing her hairstyle to adapt naturally to the scene, wind, or styling)"
      : "Strictly preserve the exact facial identity, features, and hairstyle of the person in the reference image"
    const refLockSentence = ctx.hasImages
      ? isPureBack
        ? `Strictly preserve the exact physique, body proportions, and build of the person in the reference image, as her back is squared to the camera and her face is naturally turned away.`
        : isNonEmpty(effectiveExpression)
          ? `${refBaseLock}, while freely animating her facial expression away from the reference photo's neutral face and reshaping the entire body below the neck to match the physique described below.`
          : `${refBaseLock}, while reshaping the entire body below the neck to match the physique described below.`
      : ""
    const expressionSentence = isNonEmpty(effectiveExpression)
      ? `Facial Expression: ${effectiveExpression}.`
      : ""

    // ==================== 段落 1：主体、光学载体、景别、神态与身材置顶 ====================
    const cameraTraitLine =
      realismMode === "raw"
        ? "unedited single-exposure camera-roll capture with mild shadow grain and restrained sharpening"
        : phoneSpec.computationalTrait
    const cameraOpeningPrefix = getCameraAngleOpeningPrefix(cameraHeight, pose, captureMode, cameraDirection)
    const para1Parts = [
      `${cameraOpeningPrefix} on ${phoneSpec.deviceLine}—${cameraTraitLine}, moderately deep depth of field preserving background detail.`,
      reflectiveProfile?.opticsLine || "",
      reflectiveProfile?.holdCue || "",
      `Framed as a ${framingPhrase}, ${perspectiveNote}. ${friendCompCap}`,
      refLockSentence,
      expressionSentence,
      physiqueSentence,
    ].filter(Boolean)

    // ==================== 段落 2：服装物理、肤质眼神与自然动作 ====================
    let safeClothing =
      footwearMode === "off-frame"
        ? stripFootwearFromClothing(clothing, isCloseUp || isWaistUp)
        : clothing
    if (realismMode !== "editorial" && safeClothing) {
      // 反静默降级红线：套组态 set_value 若被镜像进 safeClothing，禁止被 vacuum-fitted→closely fitted 等软化替换触碰
      const isSetValueMirror =
        isNonEmpty(modularSetValue) && safeClothing.trim() === modularSetValue
      if (!isSetValueMirror) {
        safeClothing = safeClothing
          .replace(/\bvacuum-fitted\b/gi, "closely fitted")
          .replace(/\bsecond-skin\b/gi, "closely fitted")
          .replace(/\bextreme hourglass ratio\b/gi, "fitted waist silhouette")
          .replace(/\bgravure-editorial\b/gi, "minimalist")
          .replace(/\bethereal\b/gi, "delicate")
      }
    }

    let footwearLine = ""
    if (hasFootwearRequest && footwearMode === "visible") {
      const clothingHasFootwear = clothingMentionsFootwear(clothingLower)
      const kind = classifyOutfit(clothingLower, sceneLower)
      if (clothingHasFootwear && !isBedOrWaterContext) {
        footwearLine = "Footwear fully visible and grounded on the surface."
      } else if (isTatamiScene(sceneLower)) {
        footwearLine = "Wearing white tabi socks or minimal woven indoor slippers."
      } else if (kind === "oriental") {
        footwearLine =
          clothingLower.includes("kimono") || clothingLower.includes("yukata")
            ? "Wearing traditional wooden geta sandals with white tabi socks."
            : "Wearing delicate embroidered traditional silk flats matching the attire."
      } else if (isBedOrWaterContext || isSlipLoungeOutfit) {
        footwearLine =
          kind === "swimwear" || sceneLower.includes("bathtub") || sceneLower.includes("onsen") || sceneLower.includes("beach")
            ? "Bare feet or minimalist resort sandals."
            : "Bare feet or delicate silk indoor mules."
      } else {
        footwearLine =
          kind === "swimwear"
            ? "Wearing minimalist metallic-strap resort sandals or bare feet."
            : kind === "sport"
              ? "Wearing footwear naturally matching the outfit and style, with natural ground contact shadow."
              : kind === "formal"
                ? "Wearing elegant strappy stiletto heels."
                : "Wearing footwear naturally matching the outfit and style, with natural ground contact shadow."
      }
    }

    const modularAttireProse = modularCompiled
      ? String(priorOverride?.attire_prose || modularCompiled.attireProse || "").trim()
      : ""
    // 纯背肤色提示：仅在服装/attire_prose 确实露背时才允许裸背表达（preset 与 modular 两条路径统一取源）
    // modular：只从上身/连身槽位取原文，attire_prose 侧剔除鞋履/丝袜/配饰/下装句子，杜绝鞋履词误判
    const modularUpperAttireText = modularSel
      ? [modularSel.inner_top?.value, modularSel.outerwear?.value].filter(Boolean).join(" ")
      : ""
    const backExposureText = modularCompiled
      ? buildBackExposureText(`${modularUpperAttireText} ${modularAttireProse}`)
      : buildBackExposureText(safeClothing)
    const backExposed =
      /\b(?:open[-\s]?back|backless|low[-\s]?back|bare[-\s]?back|back\s+cutout|cutout\s+back|halter(?:[-\s]?neck)?|racerback|criss[-\s]?cross\s+back|keyhole\s+back)\b/.test(
        backExposureText
      )
    const materialCue = modularCompiled
      ? ""
      : buildSeedreamMaterialCue(safeClothing, pose, cupSize, bodyType, viewTier)
    const eyeAndSkinCue = isPureBack
      ? buildSeedreamBackSkinCue(scene, lighting, shotType, realismMode, backExposed)
      : buildSeedreamEyeAndSkinCue(
        scene,
        lighting,
        shotType,
        realismMode,
        effectiveExpression,
        modularCompiled ? modularAttireProse : safeClothing,
        viewTier
      )
    let rawEffectivePose =
      modularCompiled && priorOverride?.pose_prose
        ? harmonizePoseWithCaptureMode(
          harmonizePoseWithContext(
            String(priorOverride.pose_prose),
            scene,
            effectiveClothingForContext,
            ctx.hasImages,
            shotType,
            isClosedChest
          ),
          captureMode
        )
        : pose
    // 防止「高体量 + 紧身装 + S型深凹姿态」叠加导致 Seedream 胯腰畸变
    if (isPlumpBuild || cupImpact === "broad" || cupImpact === "dominant" || effectiveFullBody) {
      rawEffectivePose = rawEffectivePose
        .replace(
          /pronounced lateral hip tilt carving a deep (?:hourglass )?waist indentation/gi,
          "relaxed natural weight shift onto one hip with a gentle waist curve"
        )
        .replace(
          /creating (?:a )?continuous S-curve tension from (?:the )?bust apex to (?:the )?hip/gi,
          "forming a natural, unforced S-curve stance"
        )
    }
    let effectivePose = humanizePoseForFriendSnapshot(
      rawEffectivePose,
      realismMode,
      captureMode,
      cameraDirection
    )
    if (isPureBack) {
      // 纯背影：剥离姿态中残留的正脸/直视/回眸措辞（pose 与 prior pose_prose 均走此路径）
      effectivePose = stripFrontFacingViewClauses(effectivePose)
    }
    if (isNonEmpty(effectiveExpression) || isPureBack) {
      // 纯背影下 effectiveExpression 已清空，但仍需清理姿态/prior pose_prose 中残留的表情措辞
      effectivePose = stripPoseExpressionClauses(effectivePose, effectiveExpression, isPureBack)
    }
    const establishingNote = guardSubjectVsEstablishing(
      effectiveEstablishing ? shotType : "",
      bodyType,
      effectiveClothingForContext,
      pose
    )

    const para2Parts = modularCompiled
      ? [
        modularAttireProse,
        tracesCompiled.garmentCue,
        !isPureBack && isNonEmpty(makeup) ? `Makeup: ${makeup}.` : "",
        eyeAndSkinCue,
        tracesCompiled.skinHairCue,
        isNonEmpty(effectivePose) ? `Pose: ${effectivePose}.` : "",
        establishingNote,
      ].filter(Boolean)
      : [
        isNonEmpty(safeClothing) ? `She wears ${safeClothing}.` : "",
        footwearLine,
        materialCue,
        tracesCompiled.garmentCue,
        !isPureBack && isNonEmpty(makeup) ? `Makeup: ${makeup}.` : "",
        eyeAndSkinCue,
        tracesCompiled.skinHairCue,
        isNonEmpty(effectivePose) ? `Pose: ${effectivePose}.` : "",
        establishingNote,
      ].filter(Boolean)

    // ==================== 段落 3：场景与单次曝光自然光（方案 C 去重） ====================
    const lightingGuarded = guardLightingVsScene(scene, lighting)
    const lightingFixed = lintLightingForDiegeticSources(lightingGuarded, scene, realismMode)
    const lightAdapt = lightingNeedsAdaptation(cameraHeight, lightingFixed)
      ? " adapted naturally to the camera angle"
      : ""
    const contactAnchor = isMidThighOrUpperShot(shotType)
      ? "crisp contact shadows where hands or body meet surfaces"
      : "crisp contact shadows where hands and feet meet surfaces"

    const exposureLine =
      realismMode === "raw"
        ? `Unedited single-exposure capture allowing slight highlight blowout in bright sky or windows, darker unlifted ambient shadows with fine grain, ambient color cast, and ${contactAnchor}.`
        : realismMode === "candid"
          ? `Single-exposure lighting with natural highlight clipping in bright areas, unlifted shadow depth on skin, ambient color bounce, and ${contactAnchor}.`
          : `Single-exposure lighting with natural dynamic range, subtle ambient color bounce on skin and fabric, natural shadow depth, and ${contactAnchor}.`

    const effectiveScene = harmonizeSceneWithCaptureMode(scene, captureMode)
    const para3Parts = [
      isNonEmpty(effectiveScene) ? `Setting: ${effectiveScene}.` : "",
      isNonEmpty(lightingFixed) ? `Lit by ${lightingFixed}${lightAdapt}.` : "",
      exposureLine,
    ].filter(Boolean)

    // ==================== 段落 4：精炼硬边界（方案 C 去重 + 反射防穿帮） ====================
    const cropBoundary = isCloseUp
      ? "crop cleanly at shoulders/upper chest with waist, legs, and feet strictly out of frame"
      : isWaistUp
        ? "crop cleanly at the waist/upper hip with thighs, knees, and feet strictly out of frame"
        : isMidThigh
          ? "crop cleanly at mid-thighs above the knees with knees, calves, feet, and shoes strictly out of frame"
          : effectiveEstablishing
            ? "keep full figure naturally integrated within the expansive environment with no cropped head or feet"
            : effectiveFullBody
              ? "keep full head-to-toe figure completely inside the frame with no cropped head or feet"
              : "keep natural handheld framing"

    const fullnessBoundaryParts: string[] = []
    if (isPlumpBuild) {
      fullnessBoundaryParts.push("no skinny limbs", "no gaunt bony shoulders")
    }
    if (cupImpact === "broad" || cupImpact === "dominant") {
      fullnessBoundaryParts.push("no flattened bust")
    } else if (cupImpact === "moderate") {
      fullnessBoundaryParts.push("no flattened chest")
    }
    const fullnessBoundary =
      fullnessBoundaryParts.length > 0 ? `, ${fullnessBoundaryParts.join(", ")}` : ""

    const reflectiveBoundary = reflectiveProfile
      ? reflectiveProfile.boundaryCue
      : isMirrorPOV(pose)
        ? ", no duplicated reflection or warped mirror"
        : ""
    const offCenterBoundary = isOffCenterComposition(composition)
      ? ", avoid stiff dead-center passport symmetry"
      : ""

    const hardBoundaries =
      `Unretouched raw camera-roll look—no fake bokeh, no beauty-filter smoothing, no studio flash, no CGI${fullnessBoundary}${reflectiveBoundary}${offCenterBoundary}; ${cropBoundary}.`

    const prompt = [
      `Shot & Subject: ${para1Parts.join(" ")}`,
      `Attire, Skin & Pose: ${para2Parts.join(" ")}`,
      `Scene & Lighting: ${para3Parts.join(" ")}`,
      `Hard Boundaries: ${hardBoundaries}`,
    ].join("\n\n")

    const negative = [
      "portrait mode fake blur",
      "beauty filter",
      "airbrushed plastic skin",
      "studio lighting",
      "CGI",
      "3d render",
      ...(isPlumpBuild ? ["skinny frame", "rail-thin arms"] : []),
      ...(cupImpact === "broad" || cupImpact === "dominant" || cupImpact === "moderate"
        ? ["flat chest"]
        : []),
      ...(footwearMode === "off-frame"
        ? ["knees in frame", "feet in frame", "visible shoes"]
        : effectiveFullBody && !isBarefootNaturalContext
          ? ["cropped feet", "barefoot"]
          : []),
    ].join(", ")

    return {
      prompt,
      negative,
      meta: {
        styleId: ctx.styleId,
        version: "2.1.0-seedream",
        debug: {
          captureMode,
          gravityPosture,
          cameraHeight,
          cameraDirection,
          viewTier,
          poseFacing,
          isSmartphonePipeline: true,
          hasReferenceImage: ctx.hasImages,
          bustImpactLevel: cupImpact,
          footwearMode,
          environmentalTraces: tracesSel.items,
          suppressedTraces: tracesCompiled.suppressedIds,
          tracesPreview: [tracesCompiled.skinHairCue, tracesCompiled.garmentCue]
            .filter(Boolean)
            .join(" "),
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

    function stripFootwearFromClothing(
      clothingText: string,
      stripLowerBodyDetails = false
    ): string {
      let s = (clothingText || "")
        .replace(/,?\s*and\s+Sling Back Strass & Grosgrain heels/gi, "")
        .replace(/,?\s*paired with Sling Back Strass & Grosgrain heels[^,;]*/gi, "")
        .replace(/,?\s*and stiletto heel straps/gi, "")
        .replace(/,?\s*and sheer (?:15-denier )?(?:black |knee-high )?stockings/gi, "")
        .replace(/,?\s*and white Pilates grip socks/gi, "")
        .replace(/,?\s*a thin gold chain anklet,?/gi, "")
        .replace(/,?\s*and (?:gold |cowrie-shell )?anklets/gi, "")
      if (stripLowerBodyDetails) {
        s = s
          .replace(/,?\s*(?:with )?(?:dual )?(?:thigh-high|high hip-bone|high diagonal front-side|high) (?:side )?slits?/gi, "")
          .replace(/,?\s*floor-length mermaid hem/gi, "")
          .replace(/,?\s*high-cut French leg line/gi, "")
          .replace(/,?\s*(?:a )?(?:sleek metallic|delicate gold|double-strand platinum|dainty 18k gold) (?:waist|belly) chain[^,;]*/gi, "")
          .replace(/,?\s*ruby navel pendant/gi, "")
      }
      return s.replace(/[,;\s]+$/g, "").trim()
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
    ): "swimwear" | "sport" | "oriental" | "formal" | "other" {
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

      const isOrientalTraditional =
        c.includes("hanfu") ||
        c.includes("ruqun") ||
        c.includes("moxiong") ||
        c.includes("dunhuang") ||
        c.includes("kimono") ||
        c.includes("yukata") ||
        c.includes("hanbok") ||
        c.includes("sari") ||
        c.includes("miao")
      if (isOrientalTraditional) return "oriental"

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
        /\bcourt\b/.test(s) ||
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
        c.includes("bodycon") ||
        c.includes("halter") ||
        c.includes("runway") ||
        c.includes("gala") ||
        c.includes("red carpet") ||
        c.includes("angel wings") ||
        c.includes("feather wings")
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

    function guardLightingVsScene(scene: string, lighting: string) {
      const sc = (scene || "").toLowerCase()
      const li = (lighting || "").toLowerCase()

      const hasNaturalSunCue =
        sc.includes("sunlight") || sc.includes("morning") || sc.includes("daylight")
      const isDaytimeOrGodRays =
        li.includes("golden hour") ||
        li.includes("sunlight") ||
        li.includes("low angle sun") ||
        li.includes("daylight") ||
        li.includes("overcast") ||
        li.includes("noon") ||
        li.includes("blue sky") ||
        li.includes("outdoor") ||
        li.includes("god rays") ||
        li.includes("volumetric")

      // 1. 户外宫灯雪廊（排除误塞“室内水晶吊灯”）
      const isOutdoorLanternCorridor =
        sc.includes("corridor") && (sc.includes("lantern") || sc.includes("snow"))
      if (isOutdoorLanternCorridor && (isDaytimeOrGodRays || li.includes("through leaves"))) {
        return "soft cool twilight snow ambient light mixed with warm red silk lantern glow along the corridor, maintaining natural single-exposure shadow depth"
      }

      // 2. 暗夜/纯人工灯场室内：屏蔽一切白昼光、树影与阳光丁达尔光束
      const isNightOrArtificialIndoor =
        !hasNaturalSunCue &&
        !isOutdoorLanternCorridor &&
        (sc.includes("night") ||
          sc.includes("midnight") ||
          sc.includes("dark") ||
          sc.includes("speakeasy") ||
          sc.includes("jazz bar") ||
          sc.includes("fireplace") ||
          sc.includes("ballroom") ||
          sc.includes("cabaret") ||
          sc.includes("opera") ||
          sc.includes("foyer") ||
          sc.includes("chandelier") ||
          sc.includes("palace") ||
          sc.includes("gallery") ||
          sc.includes("study") ||
          sc.includes("library") ||
          sc.includes("dressing salon") ||
          sc.includes("bathroom") ||
          sc.includes("bathtub"))

      if (isNightOrArtificialIndoor && (isDaytimeOrGodRays || li.includes("through leaves"))) {
        return "warm ambient lighting from scene-justified chandeliers, practical lamps, or interior fixtures, maintaining natural single-exposure shadow depth"
      }

      // 3. 雨天场景（雨天咖啡馆/江南烟雨茶室）：屏蔽一切阳光、黄金时刻、正午硬光与树影斑驳
      const isRainyScene =
        sc.includes("rainy") || sc.includes("rain-streaked") || sc.includes("misty rain")
      if (
        isRainyScene &&
        (li.includes("sunlight") ||
          li.includes("golden hour") ||
          li.includes("low angle sun") ||
          li.includes("noon") ||
          li.includes("through leaves") ||
          li.includes("god rays"))
      ) {
        return "soft overcast rainy daylight filtering naturally into the scene, balanced with subtle warm interior ambient light and authentic single-exposure shadow depth"
      }

      // 4. 纯室内或空旷无树户外：禁用「树影斑驳光」(through leaves)
      const isPureIndoor =
        (sc.includes("bedroom") ||
          sc.includes("bathroom") ||
          sc.includes("bathtub") ||
          sc.includes("kitchen") ||
          sc.includes("studio") ||
          sc.includes("ryokan") ||
          sc.includes("penthouse") ||
          sc.includes("salon") ||
          sc.includes("study") ||
          sc.includes("teahouse") ||
          sc.includes("coffee shop") ||
          sc.includes("opera") ||
          sc.includes("gallery") ||
          sc.includes("runway") ||
          sc.includes("catwalk") ||
          sc.includes("backstage") ||
          sc.includes("convention") ||
          sc.includes("exhibition") ||
          sc.includes("photo studio")) &&
        !sc.includes("conservatory") &&
        !sc.includes("terrace") &&
        !sc.includes("bistro")
      const isTreelessOutdoor =
        /\b(desert|dune|beach|ocean|infinity pool|overwater|santorini|sundeck|yacht|rooftop|tennis|court|avenue)\b/.test(
          sc
        )

      if (isPureIndoor && li.includes("through leaves")) {
        return "soft natural window daylight and subtle warm interior ambient fill matching the room"
      }
      if (isTreelessOutdoor && li.includes("through leaves")) {
        return "natural direct outdoor ambient light matching the open environment, with authentic single-exposure shadow depth"
      }

      // 5. 日落/暮色/清晨场景：禁用正午硬光与阴天无反差光
      const isSunsetOrTwilight =
        sc.includes("sunset") ||
        sc.includes("golden hour") ||
        sc.includes("dusk") ||
        sc.includes("twilight") ||
        sc.includes("dawn")
      if (isSunsetOrTwilight && (li.includes("noon") || li.includes("overcast"))) {
        return "warm low-angle sunset and twilight ambient light matching the sky in the scene, with authentic single-exposure shadow depth"
      }

      // 6. 晴朗日照场景：禁用阴天光
      const isBrightSunlightScene =
        sc.includes("bright resort sunlight") ||
        sc.includes("sun-drenched") ||
        sc.includes("bright sunlight") ||
        sc.includes("golden morning sunlight")
      if (isBrightSunlightScene && li.includes("overcast")) {
        return isPureIndoor
          ? "warm natural sunlight streaming through the windows matching the room, clean directional warmth and authentic single-exposure shadow depth"
          : "natural bright outdoor sunlight matching the scene, clean directional warmth and authentic single-exposure shadow depth"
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
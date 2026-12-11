// frontend/src/prompt/builders/photography/engine.ts
import { resolveViewTier, type ViewTier } from "./viewVisibility"

export function isNonEmpty(x: any) {
  return typeof x === "string" && x.trim().length > 0
}

/**
 * 精确判定：特写 / 胸像（肩部或上胸以上）
 */
export function isCloseUpShot(framing: string): boolean {
  const s = String(framing || "").toLowerCase()
  return (
    s.includes("close-up") ||
    s.includes("close up") ||
    s.includes("shoulders up") ||
    s.includes("chest up") ||
    s.includes("特写") ||
    s.includes("胸像")
  )
}

/**
 * 精确判定：半身像（腰部 / 上胯以上）
 */
export function isMediumWaistUpShot(framing: string): boolean {
  if (isCloseUpShot(framing)) return false
  const s = String(framing || "").toLowerCase()
  return (
    s.includes("medium shot") ||
    s.includes("medium waist-up") ||
    s.includes("waist up") ||
    s.includes("waist-up") ||
    s.includes("半身")
  )
}

/**
 * 精确判定：七分身（大腿中部 / 膝盖以上）
 */
export function isMidThighShot(framing: string): boolean {
  if (isCloseUpShot(framing) || isMediumWaistUpShot(framing)) return false
  const s = String(framing || "").toLowerCase()
  return (
    s.includes("mid-thigh") ||
    s.includes("mid thigh") ||
    s.includes("mid-calf") ||
    s.includes("mid calf") ||
    s.includes("american") ||
    s.includes("cowboy") ||
    s.includes("七分")
  )
}

/**
 * 聚合判定：任意非全身的截断景别（供 isFullBodyShot / recommendLens / 鞋履剥离共用）
 */
export function isMidThighOrUpperShot(framing: string): boolean {
  const s = String(framing || "").toLowerCase()
  return (
    isCloseUpShot(framing) ||
    isMediumWaistUpShot(framing) ||
    isMidThighShot(framing) ||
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
 * 精确判定：远景环境人像（环境优先，与 ~2.8m 全身近人像解耦）
 */
export function isEstablishingShot(framing: string): boolean {
  const s = String(framing || "").toLowerCase()
  return (
    s.includes("establishing") ||
    s.includes("ultra wide") ||
    s.includes("extreme wide") ||
    s.includes("very wide") ||
    s.includes("far shot") ||
    s.includes("long shot")
  )
}
/**
 * 【v0.3.1 新增】判定是否为卧姿/仰卧/俯卧/斜躺姿态（需要覆写站立挺胸重力场）
 */
export function isRecliningOrSupinePose(poseText: string): boolean {
  const t = String(poseText || "").toLowerCase()
  return (
    t.includes("lying") ||
    t.includes("reclining") ||
    t.includes("supine") ||
    t.includes("prone") ||
    t.includes("on her back") ||
    t.includes("on her stomach") ||
    t.includes("side-lying") ||
    t.includes("amidst soft down pillows") ||
    t.includes("into soft bedsheets") ||
    t.includes("rumpled silk sheets") ||
    t.includes("sun-lounger")
  )
}

export type CaptureMode =
  | "third_person"
  | "mirror_selfie"
  | "glass_reflection"
  | "through_glass"

export type BustGravityPosture =
  | "upright"
  | "forward_lean"
  | "supine"
  | "side_lying"
  | "prone"

export interface BustPhysicsOptions {
  poseText: string
  supportMode?: "default" | "structured_lift" | "unstructured_drape"
  supportVisible?: boolean
  isClosedChest?: boolean
  isDrapedOrFluidOutfit?: boolean
  isFullBodyOrEstablishing?: boolean
  realismMode?: RealismMode
}

export interface ReflectiveSurfaceProfile {
  opticsLine: string
  holdCue: string
  boundaryCue: string
  isSelfieCamera: boolean
  convergeEstablishingToFullBody: boolean
}

/**
 * 5 态重力向量识别：将仰卧、侧躺、俯卧、前倾与常规站/坐姿解耦
 */
export function detectBustGravityPosture(poseText: string): BustGravityPosture {
  const t = String(poseText || "").toLowerCase()
  if (!t) return "upright"
  if (/\b(side-lying|lying on (?:her|one) side|on her side)\b/.test(t)) {
    return "side_lying"
  }
  if (/\b(prone|on her stomach|propped on (?:her )?elbows)\b/.test(t)) {
    return "prone"
  }
  if (isRecliningOrSupinePose(t)) {
    return "supine"
  }
  if (
    /\b(leaning forward|leaning 15 degrees|inclined at|leaning over|forearm resting on|window sill|bar top|table edge)\b/.test(
      t
    )
  ) {
    return "forward_lean"
  }
  return "upright"
}

/**
 * 解析 1–6 级纯物理体量档位（同时兼容新版纯物理词与旧归档 A–G cup 词条）
 */
export function resolveBustVolumeTier(desc: string): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  const t = String(desc || "").toLowerCase().trim()
  if (!t) return 0
  if (
    t.includes("low-profile") ||
    t.includes("a-cup") ||
    t.includes("petite") ||
    t.includes("minimal") ||
    t.includes("flat")
  ) {
    return 1
  }
  if (t.includes("compact") || t.includes("b-cup") || t.includes("modest") || t.includes("0.72")) {
    return 2
  }
  if (t.includes("medium-full") || t.includes("c-cup") || t.includes("0.62") || t.includes("medium")) {
    return 3
  }
  if (
    t.includes("generous") ||
    t.includes("d-cup") ||
    t.includes("0.52") ||
    (t.includes("prominent") && !t.includes("0.46") && !t.includes("0.42"))
  ) {
    return 4
  }
  if (
    t.includes("abundant") ||
    t.includes("e-cup") ||
    t.includes("0.46")
  ) {
    return 5
  }
  if (
    t.includes("ultra-voluminous") ||
    t.includes("very large") ||
    t.includes("g-cup") ||
    t.includes("f-cup") ||
    t.includes("0.42") ||
    t.includes("extraordinarily") ||
    t.includes("dominates")
  ) {
    return 6
  }
  return 4
}

/**
 * 统一纯 3D 物理体量 × 5 态重力 × 3 态承托状态机（去字母罩杯、去负向词泄漏、单点真相源）
 */
export function compileBustPhysics(
  cupSizeDesc: string,
  opts: BustPhysicsOptions
): string {
  const tier = resolveBustVolumeTier(cupSizeDesc)
  if (tier === 0) return ""

  const gravity = detectBustGravityPosture(opts.poseText)
  const supportMode = opts.supportMode || "default"
  const supportVisible = opts.supportVisible !== false
  const isClosed = Boolean(opts.isClosedChest)
  const isFluid = Boolean(opts.isDrapedOrFluidOutfit)
  const isFar = Boolean(opts.isFullBodyOrEstablishing)
  const isEditorial = opts.realismMode === "editorial"

  const volumeHead: Record<1 | 2 | 3 | 4 | 5 | 6, string> = {
    1: "minimal, low-profile chest volume",
    2: "modest, compact chest volume",
    3: "medium-full bust volume",
    4: "generous, high-volume bust",
    5: "abundant, heavy-volume bust",
    6: "very large, ultra-voluminous bust",
  }

  const head = volumeHead[tier]
  const closedNote = isClosed ? " beneath the unbroken opaque fabric" : ""

  // 1. 小体量（档位 1–2）：贴合骨骼自然起伏，不强加多余重力变形
  if (tier === 1) {
    return `${head} staying close to the narrow ribcage with a gentle flat slope and smooth relaxed fabric drape`
  }
  if (tier === 2) {
    if (gravity === "supine") {
      return `${head} softening naturally flat against the ribcage under supine gravity with smooth fabric drape`
    }
    return `${head} with a gentle rounded forward contour${closedNote} and soft natural fabric drape`
  }

  // 2. 卧姿 / 侧躺 / 俯卧 / 前倾（重力优先级高于站姿承托）
  if (gravity === "side_lying") {
    return `${head} obeying side-lying gravity—soft tissue settling asymmetrically toward the lower surface with the upper contour sloping gently inward${closedNote}, fabric following the asymmetric curve`
  }
  if (gravity === "prone") {
    return `${head} gently compressed against the supporting surface under prone gravity with soft lateral fullness${closedNote} and crisp contact shadow`
  }
  if (gravity === "supine") {
    const spread = tier >= 5 ? "wide, relaxed lateral fullness" : "soft lateral settling"
    return `${head} obeying supine gravity—vertical height softening as volume spreads gently outward into ${spread} with relaxed center spacing${closedNote}, fabric draping softly over the chest`
  }
  if (gravity === "forward_lean") {
    const leanDrop =
      supportVisible && supportMode === "unstructured_drape"
        ? "shifting clearly forward and downward with relaxed natural gravity drape"
        : "shifting naturally forward and downward with the torso lean"
    return `${head} ${leanDrop}${closedNote}, fabric drawing cleanly along the forward curve`
  }

  // 3. 远景 / 全身站姿：只保留剪影级 3D 前突与胸腰收敛，省词且防局部形变
  if (isFar) {
    const proj =
      tier === 3
        ? "projecting cleanly forward from the narrow ribcage"
        : tier === 4
          ? "with pronounced forward projection extending slightly past the narrow ribcage"
          : "with deep forward and lateral projection clearly extending beyond the narrow torso line"
    return `${head} ${proj}${closedNote}, tapering cleanly into the narrow waist`
  }

  // 4. 常规站/坐姿：按承托形态分化质心、上胸坡度与布料力学（零 push-up 负向词）
  if (supportVisible && supportMode === "unstructured_drape") {
    const weightPhrase =
      tier >= 5
        ? "noticeable natural downward and lateral gravitational weight"
        : "soft downward and lateral natural weight"
    const drapeFabric = isFluid
      ? "fluid fabric draping organically along the lower curve"
      : "relaxed fabric following the lower curve with soft natural underbust folds"
    return `${head} with relaxed natural gravity drape—gentle teardrop upper-chest slope, slightly lower apex, relaxed natural center spacing, ${weightPhrase}${closedNote}, and ${drapeFabric}`
  }

  if (supportVisible && supportMode === "structured_lift") {
    const liftProj =
      tier === 3
        ? "elevated, rounded forward projection from the narrow ribcage"
        : tier === 4
          ? "elevated, concentrated forward projection extending slightly past the narrow ribcage"
          : "elevated, high-projection upper fullness extending clearly beyond the narrow torso line"
    const fabricTension = isFluid
      ? "fluid fabric draping cleanly over the lifted upper contour"
      : isEditorial
        ? "taut directional fabric stretch tapering sharply into the narrow waist"
        : "clean fabric tension over the chest tapering smoothly into the narrow waist"
    return `${head} with ${liftProj}, rounded upper-chest fullness, crisp underbust shadow${closedNote}, and ${fabricTension}`
  }

  // 默认自然态（日常薄衬）
  const defaultProj =
    tier === 3
      ? "projecting cleanly forward from the narrow ribcage with a soft underbust shadow"
      : tier === 4
        ? "with pronounced forward projection and visible side-chest fullness extending slightly past the narrow ribcage, natural weight, and a crisp underbust shadow"
        : tier === 5
          ? "with deep forward and lateral projection beyond the narrow torso line, distinct natural weight, and a clear underbust shadow fold"
          : "dominating the upper-body profile with deep forward and lateral projection well beyond the narrow ribcage and heavy natural weight with a deep underbust shadow"

  const defaultFabric = isFluid
    ? "fluid fabric draping organically over the 3D chest volume"
    : tier >= 5
      ? "clear fabric tension drawing smoothly into the narrow waist"
      : "fabric following the chest contour neatly into the narrow waist"

  return `${head} ${defaultProj}${closedNote}, ${defaultFabric}`
}

/**
 * 多面反射空间与玻璃幕墙防穿帮光学引擎（方案 C 高密度压缩版）
 * 覆盖：电梯三面拉丝降级 / 健身舞蹈大镜墙竖缝 / 卫生间镜 / 居家穿衣镜 / 写字楼幕墙对影 / 隔玻璃斜拍
 */
export function resolveReflectiveSurfaceProfile(
  sceneText: string,
  captureMode: CaptureMode,
  phoneShortName: string,
  shotType: string,
  hasCustomExpression: boolean = false,
  cameraDirection: string = ""
): ReflectiveSurfaceProfile | null {
  if (captureMode === "third_person") return null

  const sc = String(sceneText || "").toLowerCase()
  const isCloseOrWaist = isCloseUpShot(shotType) || isMediumWaistUpShot(shotType)
  const isNightScene = /\b(night|midnight|neon|after hours|dark street|evening street)\b/.test(sc)
  const tier = resolveViewTier(cameraDirection)
  const isBack = tier === "pure_back"
  const gazePart = isBack ? "" : hasCustomExpression ? "" : " and eyes glancing toward the screen"
  // 纯背影对镜：手机与持机手允许自然出现在镜中并轻遮该侧局部肩线/手臂，其余背部与另一侧肩颈保持清晰；
  // 玻璃反拍保持第三人称环境反射语义，手机与手持自拍几何不得进入反射描述。
  const mirrorPhoneClause = isBack
    ? "phone and holding hand allowed to overlap one shoulder edge or upper arm only, never covering the centre back or nape line"
    : "phone never blocking face"
  const glassPhoneClause = isBack
    ? "no phone, hand, or shooter intruding into the reflected frame"
    : "phone never blocking face"
  const glareClause = isBack
    ? "keep bright sky glare off her back and nape"
    : "keep bright sky glare off face"

  if (captureMode === "mirror_selfie") {
    const faceTail = isBack
      ? ", her back squared to the mirror so only her rear silhouette and back appear in the reflection, face turned fully away from the mirror"
      : ", face completely unobstructed"
    const holdCue = isBack
      ? `She shoots into the mirror with ${phoneShortName} held low at her hip beside one shoulder, the rear camera lenses facing the mirror while her back stays squared to it; the phone and the holding hand both appear naturally in the reflection and overlap only that one shoulder edge or upper arm, keeping the rest of her back, her nape, and the far shoulder line clearly visible.`
      : `She holds ${phoneShortName} slightly off-axis near chest or collarbone height with rear camera lenses facing the mirror${gazePart}${faceTail}.`

    if (/\b(elevator|lift cabin|elevator interior)\b/.test(sc) || sc.includes("电梯")) {
      return {
        opticsLine:
          "Single reflection in an elevator's clear front wall mirror with a horizontal stainless handrail crossing the lower foreground (casting a tight parallel reflection behind it); side walls and closed elevator doors behind her are matte brushed hairline stainless steel with a dim floor indicator, reflecting only soft blurred streaks with zero infinite mirror tunnel.",
        holdCue,
        boundaryCue:
          `, single accurate mirror reflection only, no infinite mirror recursion, no duplicated twin person, ${mirrorPhoneClause}`,
        isSelfieCamera: true,
        convergeEstablishingToFullBody: true,
      }
    }

    if (/\b(gym|pilates|yoga|dance|ballet|fitness|studio)\b/.test(sc)) {
      return {
        opticsLine:
          "Single reflection in a flat coplanar wall-to-wall studio mirror divided by clean vertical glass panel seams (no angled corner mirror); subtle glass wipe sheen and overhead ceiling-light reflections trace the mirror plane, revealing the opposite studio space behind her.",
        holdCue,
        boundaryCue:
          `, single accurate mirror reflection only, no angled split twin reflection, no warped mirror, ${mirrorPhoneClause}`,
        isSelfieCamera: true,
        convergeEstablishingToFullBody: true,
      }
    }

    if (/\b(bathroom|vanity|washroom|restroom|sink|bathtub)\b/.test(sc)) {
      return {
        opticsLine:
          "Single reflection in a clean bathroom vanity mirror with subtle glass edge sheen and natural ambient fixture glare, revealing the bathroom wall behind her.",
        holdCue,
        boundaryCue:
          `, single accurate mirror reflection only, no duplicated twin person, ${mirrorPhoneClause}`,
        isSelfieCamera: true,
        convergeEstablishingToFullBody: true,
      }
    }

    return {
      opticsLine:
        "Single reflection in a flat full-length mirror (no angled multi-panel mirror), faint glass sheen tracing the mirror plane with the surrounding room reflected cleanly behind her.",
      holdCue,
      boundaryCue:
        `, single accurate mirror reflection only, no duplicated twin person, no warped mirror, ${mirrorPhoneClause}`,
      isSelfieCamera: true,
      convergeEstablishingToFullBody: true,
    }
  }

  if (captureMode === "glass_reflection") {
    const faceTail = isBack
      ? ", her back squared to the glass so only her rear silhouette appears in the reflection, face turned fully away from the glass"
      : ", face unobstructed"
    const holdCue = isBack
      ? `Inside the reflection, she stands a couple of steps back with her back squared to the glass and only her rear silhouette in view; the frame reads as a plain environmental reflection of the room behind her, her face turned fully away from the glass, with no phone or hand sitting inside the reflected image.`
      : `Inside the reflection, she stands a couple of steps back holding ${phoneShortName} slightly off-axis near chest height with rear lenses facing the glass${gazePart}${faceTail}.`
    const isIndoorVenue =
      /\b(salon|dressing|boutique|bedroom|living room|hotel|bathroom|studio|gym|cafe|coffee|convenience store|lobby|interior|indoor|teahouse|noodle shop|kitchen|study|library|ballroom|speakeasy|elevator)\b/.test(
        sc
      ) && !/\b(exterior|facade|curtain wall|plaza|sidewalk|street|avenue|stucco|plaster wall)\b/.test(sc)

    if (isIndoorVenue) {
      return {
        opticsLine:
          "Photographed off a flat dark-framed reflective glass panel mounted within real non-reflective interior wall surfaces visible around the outer edges of the photo. Everything inside the frame border is a flat 2D reflection of the room behind her back, with her figure and the reflected room sharing the exact same slightly dimmed, lower-contrast glass-reflection tone and subtle surface sheen.",
        holdCue,
        boundaryCue:
          `, unmistakably a flat 2D reflection inside a wall-mounted glass frame (never a transparent glass booth or cutout standing inside a room), single reflection only, no twin figure, ${glassPhoneClause}`,
        isSelfieCamera: true,
        convergeEstablishingToFullBody: true,
      }
    }

    const borderCue = isCloseOrWaist
      ? "a flat dark-tinted exterior glass panel bordered on at least one outer edge by real solid matte building wall or dark stone cladding"
      : "a flat rectangular dark-framed exterior tinted glass or mirror panel recessed into a real matte architectural wall (solid stone/concrete facade and subtle real foreground edges or foliage visible outside the frame border to separate the real wall from the reflected image)"
    const reflectedWorld = isNightScene
      ? "everything inside the glass border is a slightly dimmer, lower-contrast 2D reflection of the twilight/night street behind her back—overhanging street trees, opposite apartment buildings, parked cars, and dim sky filling the upper glass above her"
      : "everything inside the glass border is a slightly dimmer, lower-contrast cool-tinted 2D reflection of the outdoor street behind her back—street trees, opposite city buildings, parked bikes, and bright sky filling the upper glass above her, never an interior room behind her"

    return {
      opticsLine: `Photographed off ${borderCue}; ${reflectedWorld}. Her reflected figure shares the exact same muted brightness, subtle glass tint, and faint surface sheen as the reflected street around her.`,
      holdCue,
      boundaryCue:
        `, unmistakably a flat 2D reflection on an exterior glass/mirror panel set into a solid wall (never a transparent glass box or person standing inside a booth), single reflection only, no twin figure, ${glareClause}, ${glassPhoneClause}`,
      isSelfieCamera: true,
      convergeEstablishingToFullBody: true,
    }
  }

  const isPureExteriorFacade =
    /\b(exterior|facade|curtain wall|plaza|sidewalk|street|avenue|walkway|overpass|bus shelter|rooftop)\b/.test(
      sc
    ) &&
    !/\b(lobby|interior|indoor|cafe|coffee|convenience store|living room|bedroom|balcony|window seat|study|kitchen|restaurant|teahouse|noodle shop|studio|gym)\b/.test(
      sc
    )

  if (isPureExteriorFacade) {
    return {
      opticsLine:
        "Shot candidly by a friend at an oblique grazing angle alongside a dark-framed tinted glass curtain wall receding diagonally behind her; the glass beside her catches only a dimmer, green-tinted, softly blurred side reflection of her shoulder and hair broken by vertical mullions (never a second front face) plus faint ghost reflections of the street and sky.",
      holdCue: "",
      boundaryCue:
        ", authentic tinted glass reflection with no competing second front face, no photographer reflection in glass",
      isSelfieCamera: false,
      convergeEstablishingToFullBody: false,
    }
  }

  const viewingPocket = isBack
    ? "keeping a clear, low-glare viewing pocket over her back, nape, and shoulder line"
    : "keeping a clear, low-glare viewing pocket directly over her face and eyes"
  const sharpBody = isBack
    ? "keep her entire figure cleanly behind the glass plane and her back, nape, and garment sharp and unobstructed"
    : "keep her entire body cleanly behind the glass plane and her face sharp and unobstructed"

  return {
    opticsLine:
      `Shot candidly by a friend from outside at an oblique 35-degree angle through a floor-to-ceiling architectural glass window (dark aluminum frame edge along one near foreground border): faint low-opacity translucent reflection of opposite buildings and sky glides across darker interior shadows while ${viewingPocket}, with a subtle cool-green glass tint.`,
    holdCue: "",
    boundaryCue:
      `, restrained low-opacity window reflection (never heavy artistic double-exposure), no photographer reflection, ${sharpBody}`,
    isSelfieCamera: false,
    convergeEstablishingToFullBody: false,
  }
}

/**
 * 消除场景文本中的“三面镜/多面次级反射”与单像对镜/玻璃自拍的直接冲突
 */
export function harmonizeSceneWithCaptureMode(
  sceneText: string,
  captureMode: CaptureMode
): string {
  const s = String(sceneText || "").trim()
  if (!s) return ""
  if (captureMode !== "mirror_selfie" && captureMode !== "glass_reflection") {
    return s
  }
  return s
    .replace(
      /three-way mirrors?\s+creating\s+subtle\s+secondary\s+reflections/gi,
      "a single flat full-length mirror"
    )
    .replace(/\bthree-way mirrors?\b/gi, "a flat wall mirror")
    .replace(/\bcreating subtle secondary reflections\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+,/g, ",")
    .trim()
}

/**
 * 自拍持机模式下的姿态冲突消解：自动腾出一只手持机，防长出第三只手或手机悬浮
 */
export function harmonizePoseWithCaptureMode(
  poseText: string,
  captureMode: CaptureMode
): string {
  let p = String(poseText || "").trim()
  if (!p) return ""
  if (captureMode !== "mirror_selfie" && captureMode !== "glass_reflection") {
    return p
  }

  p = p
    .replace(/\bboth hands\b/gi, "her free hand")
    .replace(/\bboth elbows\b/gi, "her free elbow")
    .replace(/\bboth arms\b/gi, "her free arm")
    .replace(/\barms relaxed at (?:her )?sides\b/gi, "her free arm relaxed at her side")
    .replace(/\bhands relaxed at (?:her )?sides\b/gi, "her free hand relaxed at her side")
    .replace(/\bwith forearms loosely folded across her midriff\b/gi, "with her free hand resting lightly near her waist")
    .replace(/\bfolded arms\b/gi, "her free arm relaxed at her side")
    .replace(
      /,?\s*(?:(?:while|and)\s+)?(?:the\s+)?other\s+(?:arm|hand)[^.,;]*/gi,
      ""
    )
    .replace(/\bone hand\b/gi, m => (m[0] === "O" ? "Her free hand" : "her free hand"))
    .replace(/\bholding (?:a |an )?(?:titanium )?(?:iphone 17 pro )?smartphone[^.,;]*/gi, "her free hand relaxed naturally near her hip")
    .replace(/\bglancing (?:back )?toward a friend calling her name\b/gi, "glancing naturally toward the reflection")
    .replace(/\bas she turns naturally toward a friend calling her name\b/gi, "with her torso angled casually toward the reflection")
    .replace(/\b(?:to|toward) the (?:lens|camera)\b/gi, "toward the reflection")
    .replace(/,\s*,+/g, ",")
    .replace(/\s+([.,;])/g, "$1")

  return p.replace(/\s{2,}/g, " ").trim()
}
/**
 * 【v1.1.9 新增】素颜与妆容真实感光学增强器 (Anti-Skincare-Ad Airbrush Fix)
 * 根因修复：
 * 1. 原版「完全素颜 (Raw Skin)」含 "clean and fresh aesthetic" 与 "unstyled eyebrows"，在扩散模型中极易触发护肤品广告柔焦蛋白肌偏置，且缺乏眉/眼/唇微对比度锚点，导致比「伪素颜」更像 AI 磨皮。
 * 2. 当用户未选妆容 (空字符串) 时，自动注入带有原生眉部毛流、真实唇纹微光泽、睫毛根部清晰度与毛孔皮脂高光的原生裸肌描述。
 */
export function normalizeMakeupForRealism(
  makeupText: string,
  hasImages: boolean = false,
  realismMode: RealismMode = "candid"
): string {
  const raw = String(makeupText || "").trim()
  const lower = raw.toLowerCase()

  // 与 buildSeedreamEyeAndSkinCue 分工互补，避免毛孔/绒毛/T区高光同段重复两遍
  const RAW_BARE_SKIN_ANCHOR =
    "authentic bare face with zero foundation, natural feathery brows, unpainted lashes, natural lip creases, and zero airbrushing"

  // 未选妆容或选中了新旧版「完全素颜」
  if (
    !raw ||
    lower.includes("no makeup look") ||
    lower.includes("bare skin look") ||
    lower.includes("bare skin texture") ||
    lower.includes("unstyled eyebrows")
  ) {
    return RAW_BARE_SKIN_ANCHOR
  }

  // 其他带妆风格：剔除可能诱发磨皮或商业味的词，有参考图时剥离强改发型的 slicked back hair
  let cleaned = raw
    .replace(/,\s*clean and fresh aesthetic/gi, "")
    .replace(/\bunstyled eyebrows\b/gi, "distinct natural feathery eyebrow hairs")
  if (realismMode !== "editorial") {
    cleaned = cleaned.replace(/\bcinematic allure\b/gi, "classic evening warmth")
  }
  if (hasImages) {
    cleaned = cleaned.replace(/,?\s*\bslicked back hair\b/gi, "")
  }
  cleaned = cleaned.replace(/\s*,\s*,+/g, ",").trim()

  if (!cleaned.toLowerCase().includes("pore") && !cleaned.toLowerCase().includes("unretouched")) {
    return `${cleaned}, letting natural skin pores show through`
  }
  return cleaned
}

/**
 * 【v1.1.9 新增】判定是否选择了非居中（打破死板居中）的构图法则
 */
export function isOffCenterComposition(compositionText: string): boolean {
  const c = String(compositionText || "").toLowerCase()
  if (!c) return false
  return (
    c.includes("off-center") ||
    c.includes("rule-of-thirds") ||
    c.includes("rule of thirds") ||
    c.includes("asymmetric") ||
    c.includes("lead-room") ||
    c.includes("lead room") ||
    c.includes("foreground") ||
    c.includes("diagonal") ||
    c.includes("golden ratio") ||
    c.includes("fibonacci") ||
    c.includes("negative-space") ||
    c.includes("negative space") ||
    c.includes("leading-lines") ||
    c.includes("leading lines")
  )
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

/**
 * 【v1.1.8 新增】姿态内置道具、家具表面与服装动作的跨维度冲突消解器
 * 解决：当姿态自带「网球网/球拍、芭蕾把杆、瑜伽垫、真丝床单、大理石阶梯、吧台高脚凳、掀开叉裙摆、勾细吊带」
 * 但场景或服装不匹配时出现的超现实反逻辑拼贴现象（如威士忌酒吧里出现网球网、穿比基尼却掀礼服开叉裙摆）
 */
export function harmonizePoseWithContext(
  poseText: string,
  sceneText: string,
  clothingText: string,
  hasImages: boolean = false,
  shotType: string = "",
  isClosedChestOverride?: boolean
): string {
  let p = String(poseText || "").trim()
  if (!p) return ""

  const sc = String(sceneText || "").toLowerCase()
  const cl = String(clothingText || "").toLowerCase()

  const isTennisScene = sc.includes("tennis") || sc.includes("court")
  const isStudioScene =
    sc.includes("pilates") ||
    sc.includes("ballet") ||
    sc.includes("studio") ||
    sc.includes("gym")
  const isBedScene =
    sc.includes("bedroom") ||
    sc.includes("sheets") ||
    sc.includes("mattress") ||
    sc.includes("penthouse") ||
    sc.includes("hotel") ||
    sc.includes("boudoir") ||
    sc.includes("pillow")
  const isSofaOrLoungeScene =
    isBedScene ||
    sc.includes("chaise") ||
    sc.includes("sofa") ||
    sc.includes("speakeasy") ||
    sc.includes("lounge") ||
    sc.includes("fireplace") ||
    sc.includes("rug") ||
    sc.includes("living") ||
    sc.includes("villa")
  const isBarOrCounterScene =
    /\bbar\b/.test(sc) ||
    sc.includes("speakeasy") ||
    sc.includes("kitchen") ||
    sc.includes("island") ||
    sc.includes("cafe") ||
    sc.includes("coffee") ||
    sc.includes("lounge") ||
    sc.includes("penthouse")
  const isStairScene =
    sc.includes("staircase") ||
    sc.includes("stairs") ||
    sc.includes("ballroom") ||
    sc.includes("opera") ||
    sc.includes("palace") ||
    sc.includes("gallery") ||
    sc.includes("hotel") ||
    sc.includes("terrace") ||
    sc.includes("mansion")
  const isOpenNatureOrWaterScene =
    sc.includes("beach") ||
    sc.includes("ocean") ||
    sc.includes("desert") ||
    sc.includes("dune") ||
    sc.includes("bamboo") ||
    sc.includes("forest") ||
    sc.includes("meadow") ||
    sc.includes("field") ||
    sc.includes("infinity pool") ||
    sc.includes("bathtub") ||
    sc.includes("onsen")
  const isDarkOrNightIndoor =
    sc.includes("night") ||
    sc.includes("midnight") ||
    sc.includes("speakeasy") ||
    sc.includes("jazz bar") ||
    sc.includes("dark") ||
    sc.includes("neon") ||
    sc.includes("fireplace") ||
    sc.includes("candle")

  // 1. 网球网与网球拍冲突消解 (Pose 5.2)
  if (!isTennisScene && (p.toLowerCase().includes("tennis net") || p.toLowerCase().includes("racket"))) {
    const fallbackSupport = isBarOrCounterScene
      ? "the polished edge of a counter or railing in the scene, one hand resting casually at her side"
      : isOpenNatureOrWaterScene
        ? "a natural wooden railing or poolside edge, one hand resting casually at her side"
        : "a sleek architectural railing or ledge in the scene, one hand resting casually at her side"
    p = p
      .replace(
        /the white top cord of a tennis net,\s*holding a racket casually at her side/gi,
        fallbackSupport
      )
      .replace(/a tennis net/gi, "an architectural railing")
      .replace(/holding a racket casually at her side/gi, "one hand resting casually at her side")
      .replace(/post-match breathing/gi, "relaxed deep breathing")
  }

  // 2. 芭蕾把杆冲突消解 (Pose 5.0)
  if (!isStudioScene && p.toLowerCase().includes("ballet barre")) {
    p = p.replace(
      /a wooden ballet barre/gi,
      isBarOrCounterScene
        ? "a polished bar counter rail"
        : "a smooth architectural handrail or balustrade in the scene"
    )
  }

  // 3. 瑜伽垫冲突消解 (Pose 5.1)
  if (!isStudioScene && !isBedScene && p.toLowerCase().includes("studio yoga mat")) {
    const surfaceReplacement = sc.includes("tatami") || sc.includes("machiya")
      ? "woven tatami mats"
      : sc.includes("beach")
        ? "warm coastal sand"
        : isSofaOrLoungeScene
          ? "a plush lounge rug"
          : "the ground surface"
    p = p.replace(/a studio yoga mat/gi, surfaceReplacement)
  }

  // 4. 卧室床单/床垫/枕头在非卧室场景的冲突消解 (Pose 2.2, 3.0, 3.1, 3.2, 3.3)
  if (!isBedScene) {
    const reclineSurface =
      sc.includes("beach") || sc.includes("infinity pool") || sc.includes("overwater")
        ? "a cushioned resort sun-lounger"
        : sc.includes("tatami") || sc.includes("machiya") || sc.includes("teahouse")
          ? "soft woven tatami mats"
          : isSofaOrLoungeScene
            ? "a plush upholstered lounge sofa"
            : "a comfortable cushioned lounge surface"

    p = p
      .replace(/on rumpled silk sheets/gi, `on ${reclineSurface}`)
      .replace(/into soft bedsheets/gi, `against ${reclineSurface}`)
      .replace(/on the edge of a soft mattress/gi, `on the edge of ${reclineSurface}`)
      .replace(/on the sheets behind her hips/gi, "on the surface behind her hips")
      .replace(/off the mattress/gi, `off ${reclineSurface}`)
      .replace(/amidst soft down pillows/gi, "against soft lounge cushions")
      .replace(/on a plush bed/gi, `on ${reclineSurface}`)
  }

  // 5. 室内沙发/贵妃榻/长绒地毯在户外自然/水景中的冲突消解 (Pose 2.1, 2.4, 3.4)
  if (!isSofaOrLoungeScene && isOpenNatureOrWaterScene) {
    const outdoorSeat =
      sc.includes("beach") || sc.includes("pool") || sc.includes("overwater")
        ? "a teak resort daybed"
        : "a natural stone or wooden lounge bench"
    p = p
      .replace(/(?:into|against) plush sofa cushions/gi, `onto ${outdoorSeat}`)
      .replace(/on a vintage chaise longue/gi, `on ${outdoorSeat}`)
      .replace(/on a thick rug/gi, `on ${outdoorSeat}`)
      .replace(/on a plush velvet sofa/gi, `on ${outdoorSeat}`)
  }

  // 6. 吧台高脚凳在无吧台场景中的冲突消解 (Pose 4.2)
  if (!isBarOrCounterScene && p.toLowerCase().includes("tall bar stool")) {
    p = p.replace(
      /perched on a tall bar stool/gi,
      sc.includes("tatami") || sc.includes("teahouse")
        ? "seated gracefully on a low wooden bench"
        : "perched on an elevated architectural seat"
    )
  }

  // 7. 大理石阶梯在无阶梯室内/海滩场景中的冲突消解 (Pose 4.3)
  if (!isStairScene && p.toLowerCase().includes("grand staircase")) {
    p = p
      .replace(
        /pausing on a grand staircase with one foot placed (?:a|one) step higher(?: than the other)?/gi,
        "pausing in a poised asymmetric step stance with one knee slightly bent"
      )
      .replace(
        /one hand resting (?:lightly )?on the marble balustrade/gi,
        "one hand resting lightly on a nearby architectural support"
      )
  }

  // 8. 桌沿/窗台/吧台在纯户外自然场景或街头马路场景中的冲突消解（排除含桌椅的室内茶馆/面馆/便利店等）
  const isIndoorWithTables =
    sc.includes("teahouse") ||
    sc.includes("tea room") ||
    sc.includes("indoor") ||
    sc.includes("interior") ||
    sc.includes("table") ||
    sc.includes("counter") ||
    sc.includes("noodle shop") ||
    sc.includes("convenience store") ||
    sc.includes("living room") ||
    sc.includes("cafe") ||
    sc.includes("coffee") ||
    sc.includes("restaurant") ||
    sc.includes("bedroom") ||
    sc.includes("hotel") ||
    sc.includes("study") ||
    sc.includes("kitchen") ||
    sc.includes("salon") ||
    sc.includes("machiya") ||
    sc.includes("ryokan")

  const isOutdoorStreetOrCourtyard =
    !isIndoorWithTables &&
    (sc.includes("street") ||
      sc.includes("alley") ||
      sc.includes("crosswalk") ||
      sc.includes("neon") ||
      sc.includes("road") ||
      sc.includes("bridge") ||
      sc.includes("courtyard") ||
      sc.includes("lantern") ||
      sc.includes("garden") ||
      sc.includes("palace") ||
      sc.includes("shrine"))

  const isNoTableVenue = /\b(tennis|court|pilates|ballet|gallery|opera|ballroom|conservatory|staircase|corridor)\b/.test(sc)
  if (isOpenNatureOrWaterScene || isOutdoorStreetOrCourtyard || isNoTableVenue) {
    const railSupport =
      sc.includes("pool") || sc.includes("overwater")
        ? "the smooth infinity pool coping edge"
        : sc.includes("street") || sc.includes("alley") || sc.includes("neon")
          ? "a damp street-side metal guardrail"
          : sc.includes("courtyard") || sc.includes("lantern") || sc.includes("garden") || sc.includes("palace") || sc.includes("opera") || sc.includes("staircase")
            ? "a carved stone balustrade or wooden veranda rail"
            : "a nearby railing or architectural ledge"

    p = p
      .replace(/a wooden window sill or marble bar top/gi, railSupport)
      .replace(/seated and leaning forward with one forearm resting on (?:the|a polished) table edge/gi, `leaning forward with one forearm resting on ${railSupport}`)
      .replace(/seated casually at a table with one elbow resting lightly on the tabletop/gi, `pausing casually with one forearm resting lightly on ${railSupport}`)
      .replace(/(?:the|a polished) table edge|the tabletop/gi, railSupport)
  }

  // 8b. 空旷户外无墙场景（沙漠/海滩/竹林/泳池）消解墙柱倚靠与悬空坐，水景/浴缸消解手机与外带咖啡
  const isOpenBarrenOutdoor = /\b(beach|desert|dune|bamboo|forest|meadow|field|ocean)\b/.test(sc)
  const isWaterTubOrPool = /\b(bathtub|onsen|infinity pool|plunge pool)\b/.test(sc)
  if (isOpenBarrenOutdoor) {
    p = p
      .replace(/leaning one shoulder and hip lightly against an architectural wall or column/gi, "standing casually with weight shifted onto one hip")
      .replace(/leaning one shoulder or lower back lazily against a nearby wall, railing, or ledge/gi, "pausing casually in the open setting with weight shifted onto one leg")
  }
  if (isOpenBarrenOutdoor || isOutdoorStreetOrCourtyard) {
    p = p.replace(/^seated comfortably with torso angled slightly off-axis/i, "standing comfortably with torso angled slightly off-axis")
  }
  if (isWaterTubOrPool) {
    p = p
      .replace(/holding a takeaway iced coffee cup loosely in one hand near waist level/gi, "resting one hand lightly along the pool or tub edge")
      .replace(
        /holding (?:a |an )?(?:titanium )?(?:iphone 17 pro )?smartphone[^.]*?as if pausing mid-message/gi,
        "resting her hands lightly along the warm stone or porcelain edge"
      )
  }

  // 9. 服装部件动作冲突消解：
  // 9a. 姿态要求「掀开高开叉礼服裙摆 (high gown slit / silk skirt edge)」，但所选服装根本没有裙子（如比基尼、连体泳衣、瑜伽裤、短裤、紧身连体衣）
  const hasSkirtOrSlit =
    cl.includes("dress") ||
    cl.includes("gown") ||
    cl.includes("skirt") ||
    cl.includes("qipao") ||
    cl.includes("cheongsam") ||
    cl.includes("sarong") ||
    cl.includes("kimono") ||
    cl.includes("yukata") ||
    cl.includes("hanfu") ||
    cl.includes("negligee") ||
    cl.includes("slit")
  if (!hasSkirtOrSlit && (p.toLowerCase().includes("gown slit") || p.toLowerCase().includes("skirt edge"))) {
    p = p.replace(
      /through a high gown slit while fingertips delicately pinch and lift the silk skirt edge/gi,
      "in a poised full-length stride while fingertips lightly graze her outer thigh contour"
    )
  }

  // 9b. 姿态要求「勾挑细吊带 (thin shoulder strap)」，但服装不含吊带（涵盖圆领 T 恤、卫衣、毛衣、外套等）
  const hasVisibleThinStrap = /\b(strap|camisole|slip dress|bikini|monokini|halter|tank|sports bra|negligee)\b/i.test(cl)
  const isNoStrapGarment =
    !hasVisibleThinStrap &&
    /\b(strapless|bandeau|turtleneck|mandarin collar|high-neck|high neck|rashguard|blazer|trench|kimono|t-shirt|crew-neck|hoodie|sweater|cardigan|jacket|overcoat|shirt|blouse)\b/i.test(
      cl
    )
  if (isNoStrapGarment && p.toLowerCase().includes("thin shoulder strap")) {
    p = p.replace(
      /hooking a thin shoulder strap at the collarbone/gi,
      "lightly grazing the neckline along the collarbone"
    )
  }

  // 9c. 姿态写死「athletic crop top」，但服装并非运动短背心
  const isCropTopOutfit =
    cl.includes("crop top") || cl.includes("sports bra") || cl.includes("athletic") || cl.includes("pilates")
  if (!isCropTopOutfit && p.toLowerCase().includes("athletic crop top")) {
    p = p.replace(/the athletic crop top/gi, "the fitted bodice fabric")
  }
  // 9d. 姿态要求「整理袖口 (sleeve cuff)」，但服装为七分袖/短袖/无袖（手腕无布料，防模型生成断开的悬浮假袖口）
  const hasWristSleeve =
    /\b(long-sleeve|long sleeve|thumbhole|blazer|jacket|trench|overcoat|hoodie|sweater|turtleneck|button-down)\b/i.test(cl) &&
    !/\b(three-quarter|3\/4|short-sleeve|short sleeve|sleeveless|cap sleeve|tank|camisole|strapless|bikini|bralette)\b/i.test(cl)
  if (!hasWristSleeve && /\bsleeve cuff\b/i.test(p)) {
    p = p
      .replace(/fingers casually adjusting her sleeve cuff or smoothing (?:the )?fabric near her lap/gi, "one hand resting loosely over the other near her lap with fingers lightly grazing the fabric")
      .replace(/adjusting her sleeve cuff/gi, "resting her hand loosely near her lap")
  }

  // 10. 暗室/夜景下姿态自带 "sunlit"（阳光照耀）词汇冲突消解
  if (isDarkOrNightIndoor && p.toLowerCase().includes("sunlit")) {
    p = p.replace(/\bsunlit\b/gi, "warmly illuminated")
  }

  // 11. 封闭胸口/有袖服装消解姿态自带的裸露乳沟与裸肩词（优先采纳纸娃娃 isClosedChestOverride）
  const closedChest =
    typeof isClosedChestOverride === "boolean"
      ? isClosedChestOverride
      : isClosedChestGarment(clothingText)
  if (closedChest) {
    p = p
      .replace(
        /grazing the collarbone and resting fingertips near the necklace pendant dipping into the upper cleavage shadow/gi,
        "resting fingertips lightly near the closed upper neckline"
      )
      .replace(/with deep natural cleavage shadow/gi, "with natural clothed upper-body contour")
  }
  const hasCoveredShoulder =
    /\b(long-sleeve|short-sleeve|cap sleeves|puff sleeves|wide-sleeved|blazer|jacket|sweater|blouse|shirt|rashguard)\b/i.test(
      cl
    ) && !/\b(off-one-shoulder|off-shoulder|off one shoulder|sleeveless|halter)\b/i.test(cl)
  if (hasCoveredShoulder && p.toLowerCase().includes("bare shoulder")) {
    p = p.replace(/over a bare shoulder/gi, "over her shoulder")
  }

  // 12. 锁参考图时，不强行指定“长发”（避免短发/中发参考图被强行接长）
  if (hasImages) {
    p = p.replace(/through long hair near the nape/gi, "through her hair near the nape")
  }

  // 13. 非全身裁切时，按景别分层剥离画外膝盖/脚部/腰腹动作（防模型强行拉远破裁切）
  if (isMidThighOrUpperShot(shotType)) {
    p = p
      .replace(/\bknees and posture comfortably relaxed\b/gi, "posture comfortably relaxed")
      .replace(/,?\s*outer knee slightly bent/gi, "")
      .replace(/\bonto one foot\b/gi, "onto one side")
  }

  if (isCloseUpShot(shotType) || isMediumWaistUpShot(shotType)) {
    p = p
      .replace(
        /extending one long, toned leg forward through a high gown slit while fingertips delicately pinch and lift the silk skirt edge, forming an alluring triangular composition that accentuates hip flare and thigh definition/gi,
        "poised in a graceful upper-body turn with shoulders relaxed and an expressive gaze toward the lens"
      )
      .replace(/with legs crossed high at the thigh and toes pointed downward to elongate leg lines,\s*/gi, "")
      .replace(/,?\s*lower legs bent playfully upward in the air, highlighting the arched lower back/gi, "")
      .replace(/with legs swept gracefully to one side, one arm lightly resting across the knee while /gi, "with relaxed posture, ")
      .replace(/legs extended with one knee slightly raised,\s*/gi, "")
      .replace(/with one foot placed (?:a|one) step higher(?: than the other)?, naturally tilting the pelvis to accentuate hip and glute curvature,\s*/gi, "with weight shifted gently, ")
      .replace(/with a crossed-line runway stride,\s*/gi, "at a relaxed pace, ")
      .replace(/,?\s*and thigh curves/gi, "")
  }

  if (isCloseUpShot(shotType)) {
    p = p
      .replace(/\bnear waist level\b/gi, "near upper-chest level")
      .replace(/\bone hand resting lightly near her hip\b/gi, "shoulders relaxed naturally")
      .replace(/one hand resting loosely over the other near her lap with fingers lightly grazing the fabric edge/gi, "relaxed upper-body posture")
      .replace(/and the other hand resting near her lap/gi, "in a relaxed seated upper-body posture")
      .replace(/with forearms loosely folded across her midriff/gi, "with relaxed upper-body posture")
  }

  return p
}

/**
 * 【v1.1.8 新增】机位高度与人物朝向 vs 姿态内置视角消解器
 * 避免姿态写明「俯拍仰卧 (viewed from a high angle)」但机位选了「Ground-Level (贴地仰拍)」，
 * 或姿态写明「90度纯正侧颜」但人物朝向选了「Front-Facing (正对镜头)」
 */
export function harmonizeCameraAngleWithPose(
  cameraHeight: string,
  cameraDirection: string,
  poseText: string,
  shotType: string
): { height: string; direction: string } {
  const p = String(poseText || "").toLowerCase()
  let height = cameraHeight || "Eye-Level"
  // direction 为最高硬约束：进入函数即锁定，后续只消解高度，绝不回写方向
  const direction = cameraDirection || "Three-Quarter"

  // 1. 机位高度冲突消解
  if (p.includes("from a high angle") || p.includes("overhead")) {
    height = "Overhead"
  } else if (
    height === "Ground-Level" &&
    (isCloseUpShot(shotType) || isMediumWaistUpShot(shotType))
  ) {
    // 特写/半身像禁用蹲姿贴地仰拍（防止极端仰视鼻孔），平滑降级为腰腹微仰
    height = "Low-Angle"
  }

  // 2. 人物朝向：camera_direction 为最高硬约束，绝不被姿态改写（方案 A 解耦）。
  //    机位高度仍按上方规则随姿态消解，但 direction 原样透传（含 Over-Shoulder / Back-Facing）。

  return { height, direction }
}

/**
 * 将核心拍摄视角前置到整段提示词的黄金前 10 词，避免 "taken by a friend" 先入为主锁死站立平视
 */
export function getCameraAngleOpeningPrefix(
  cameraHeight: string,
  poseText: string,
  captureMode: CaptureMode = "third_person",
  cameraDirection: string = ""
): string {
  if (captureMode === "mirror_selfie" || isMirrorPOV(poseText)) {
    return "Candid handheld mirror selfie"
  }
  if (captureMode === "glass_reflection") {
    // 纯背影机位为第三人称环境反射，绝不使用自拍/手持语义
    return resolveViewTier(cameraDirection) === "pure_back"
      ? "Candid environmental glass-reflection photograph taken from behind"
      : "Candid handheld glass-reflection selfie"
  }
  if (captureMode === "through_glass") {
    return "Candid handheld through-glass photograph"
  }

  const tier = resolveViewTier(cameraDirection)
  if (tier === "pure_back") {
    return "Candid handheld photograph taken from directly behind her by a friend, with her back squared to the camera"
  }
  if (tier === "over_shoulder") {
    return "Candid handheld photograph captured from just behind and over her shoulder by a friend"
  }

  const isSeatedOrReclining = isGroundAction(poseText) || isRecliningOrSupinePose(poseText)

  if (cameraHeight === "Low-Angle") {
    return "Candid low-angle handheld photograph shot from waist height looking slightly upward by a friend"
  }
  if (cameraHeight === "Ground-Level") {
    return "Candid low-angle handheld photograph shot from a crouched knee-level position looking upward by a friend"
  }
  if (cameraHeight === "Overhead") {
    return isSeatedOrReclining
      ? "Candid high-angle handheld photograph shot from standing height looking gently downward by a friend"
      : "Candid slightly high-angle handheld photograph shot from just above eye level looking gently downward by a friend"
  }
  return "Candid eye-level handheld photograph by a friend"
}

/**
 * 将机位高度转译为模型可直接绘制的「镜头仰俯 + 地平线落点 + 背景纵深结果」
 */
export function buildCameraPerspectiveNote(
  cameraHeight: string,
  cameraDirection: string,
  shotDistancePhrase: string,
  poseText: string,
  shotType: string,
  captureMode: CaptureMode = "third_person"
): string {
  const tier = resolveViewTier(cameraDirection)
  const isPureBack = tier === "pure_back"
  const dirLabel =
    tier === "pure_back"
      ? "directly behind her, back squared to the camera with her face naturally turned away"
      : tier === "over_shoulder"
        ? "from just behind and over her shoulder, body angled away with only a partial over-shoulder profile visible"
        : cameraDirection.toLowerCase().replace(/-/g, " ")
  // 纯背 / 越肩用自然从句收尾，避免拼出「at a ... body angle」「profile visible angle」病句
  const dirTail = isPureBack
    ? "shot from directly behind her with her back squared to the camera and face turned away"
    : tier === "over_shoulder"
      ? dirLabel
      : `${dirLabel} angle`

  if (captureMode === "mirror_selfie" || captureMode === "glass_reflection" || isMirrorPOV(poseText)) {
    const heightHint = isPureBack
      ? captureMode === "glass_reflection"
        ? "camera kept clear of the reflection so no phone or hand appears inside it"
        : "phone held low at her hip beside one shoulder with the rear lenses facing the surface"
      : cameraHeight === "Low-Angle"
        ? "phone held slightly low near lower-chest height angling subtly upward"
        : cameraHeight === "Overhead"
          ? "phone held slightly above chest height angling subtly downward"
          : "natural chest-to-collarbone handheld angle"
    if (isPureBack) return `${heightHint}, ${dirTail}`
    // 越肩 + 镜面/反射：单独走自然从句，避开「at a from just behind ... body angle」拼接
    if (tier === "over_shoulder") {
      return `${heightHint}, with her body angled away and only a partial over-shoulder profile visible in the reflection`
    }
    return `${heightHint} at a ${dirLabel} body angle`
  }

  const isSeatedOrReclining = isGroundAction(poseText) || isRecliningOrSupinePose(poseText)

  if (cameraHeight === "Low-Angle") {
    return `camera held low at waist height angled gently upward (horizon low near her hips, background rising above her), ${shotDistancePhrase}, ${dirTail}`
  }

  if (cameraHeight === "Overhead") {
    if (isSeatedOrReclining) {
      const seatedSurfaceCue = isCloseUpShot(shotType)
        ? "camera angled gently downward from slightly above eye level toward her face and shoulders"
        : "camera angled gently downward from standing height toward her seated or reclining posture, showing the surface beneath her"
      return `${seatedSurfaceCue}, ${shotDistancePhrase}, ${dirTail}`
    }
    const standingDesc = isFullBodyShot(shotType)
      ? "camera held slightly above eye level tilted softly downward (horizon slightly above shoulders, natural proportions)"
      : "camera held slightly above eye level tilted softly downward (horizon above shoulders, ground receding behind her)"
    return `${standingDesc}, ${shotDistancePhrase}, ${dirTail}`
  }

  if (cameraHeight === "Ground-Level") {
    return `camera positioned low near knee height angled clearly upward (horizon low near her calves, background structures rising tall behind her), ${shotDistancePhrase}, ${dirTail}`
  }

  return `camera level at eye height with neutral horizon, ${shotDistancePhrase}, ${dirTail}`
}

export function lightingNeedsAdaptation(cameraHeight: string, lightingText: string) {
  if (!lightingText) return false
  if (cameraHeight === "Eye-Level") return false
  const t = lightingText.toLowerCase()
  return t.includes("rembrandt")
}

export function isMirrorPOV(moveText: string) {
  const m = String(moveText || "").toLowerCase()
  return (
    m.includes("mirror selfie") ||
    (m.includes("mirror") && (m.includes("selfie") || m.includes("phone") || m.includes("reflection")))
  )
}

export function getBustImpactLevel(
  desc: string
): "minimal" | "compact" | "moderate" | "broad" | "dominant" {
  const tier = resolveBustVolumeTier(desc)
  if (tier === 1) return "minimal"
  if (tier === 2) return "compact"
  if (tier === 3) return "moderate"
  if (tier === 4) return "broad"
  if (tier === 5 || tier === 6) return "dominant"
  return "broad"
}
/**
 * 解析所选智能手机的具体品牌与计算摄影性格特征（方案 C 高密度精简版）
 */
export function getSmartphonePipelineSpec(cameraText: string): {
  shortName: string
  deviceLine: string
  computationalTrait: string
} {
  const c = String(cameraText || "").toLowerCase()
  if (c.includes("xperia")) {
    return {
      shortName: "a Sony Xperia 1 VI smartphone",
      deviceLine: "Sony Xperia 1 VI rear 24mm Exmor T main camera in Standard Photo Mode (NOT Portrait Mode)",
      computationalTrait: "restrained micro-DSLR optical contrast, true-to-life color science",
    }
  }
  if (c.includes("galaxy") || c.includes("samsung") || c.includes("s25")) {
    return {
      shortName: "a Samsung Galaxy S25 Ultra smartphone",
      deviceLine: "Samsung Galaxy S25 Ultra rear 24mm main camera in Standard Photo Mode (NOT Portrait Mode)",
      computationalTrait: "crisp everyday snapshot clarity, balanced highlight-and-shadow dynamic range",
    }
  }
  return {
    shortName: "an iPhone 17 Pro",
    deviceLine: "iPhone 17 Pro rear 24mm main camera in Standard Photo Mode (NOT Portrait Mode)",
    computationalTrait: "natural Smart HDR tone-mapping, restrained sharpening, authentic color science",
  }
}

/**
 * 将构图指令压缩为高密度手机随手取景词（适配他拍与自拍/隔玻璃模式）
 */
export function translateCompositionForSmartphone(
  compositionText: string,
  captureMode: CaptureMode = "third_person"
): string {
  const c = String(compositionText || "").toLowerCase()
  if (!c) {
    return captureMode === "third_person"
      ? "casual slightly off-center handheld framing."
      : "natural off-center framing."
  }
  if (c.includes("foreground")) {
    return captureMode === "through_glass"
      ? "off-center framing with natural foreground window edge depth."
      : "casual off-center framing shooting past a soft out-of-focus foreground edge."
  }
  if (c.includes("diagonal") || c.includes("dutch")) {
    return "subtle handheld diagonal tilt with off-center framing."
  }
  if (c.includes("lead-room") || c.includes("lead room")) {
    return "off-center framing with open breathing space in the direction she faces."
  }
  if (c.includes("negative-space") || c.includes("negative space")) {
    return "asymmetric off-center framing with generous environmental negative space."
  }
  if (c.includes("leading-lines") || c.includes("leading lines")) {
    return "off-center framing guided by natural architectural lines in the surroundings."
  }
  if (c.includes("golden ratio") || c.includes("fibonacci")) {
    return "naturally balanced off-center focal framing."
  }
  if (c.includes("rule-of-thirds") || c.includes("rule of thirds") || isOffCenterComposition(compositionText)) {
    return "casual off-center rule-of-thirds framing."
  }
  return "casual centered framing with natural breathing room."
}

/**
 * 剥离商业模特刻意炫耀目的状语，按模式输出紧凑自然姿态后缀
 */
export function humanizePoseForFriendSnapshot(
  poseText: string,
  realismMode: RealismMode = "candid",
  captureMode: CaptureMode = "third_person",
  cameraDirection: string = ""
): string {
  let p = String(poseText || "").trim()
  if (!p) return ""

  if (realismMode === "editorial") {
    return p
  }

  const tier = resolveViewTier(cameraDirection)
  // 背面视野下脊柱沟与肩胛骨恰是可见主体，最小豁免该去写真化改写
  const preserveBackAnatomy = tier === "pure_back" || tier === "over_shoulder"

  const turnReplacement =
    captureMode === "mirror_selfie" || captureMode === "glass_reflection"
      ? "with her upper torso angled casually toward the reflection"
      : tier === "pure_back"
        ? "with her posture kept squared away from the camera"
        : tier === "over_shoulder"
          ? "as she only turns her head and shoulder slightly back toward the camera while her torso stays turned away"
          : "as she turns naturally toward a friend calling her name"

  if (!preserveBackAnatomy) {
    p = p.replace(
      /\bto showcase a deep spine groove and sculpted shoulder blades,\s*/gi,
      "in a natural relaxed turn, "
    )
  }

  p = p
    .replace(/\bso the outer side-bust curvature is visibly silhouetted\b/gi, turnReplacement)
    .replace(
      /\bto accentuate the dramatic bust-to-waist-to-hip S-curve\b/gi,
      "with weight resting naturally on one hip"
    )
    .replace(/\bcreating strong upward push and deep cleavage shadow\b/gi, "in a relaxed, unposed posture")
    .replace(/\bto emphasize the hourglass waist-to-hip ratio\b/gi, "with natural weight transfer")
    .replace(/\bmaximizing\b/gi, "naturally following")
    .replace(/\bshowcasing\b/gi, "revealing")

  const suffix =
    realismMode === "raw"
      ? "(unscripted mid-moment posture, lived-in fabric folds)"
      : "(relaxed unposed posture, organic fabric folds)"

  return `${p.replace(/\.+$/, "")} ${suffix}`
}
export type RealismMode = "candid" | "raw" | "editorial"

export function lintLightingForDiegeticSources(
  lightingText: string,
  sceneText: string,
  realismMode: RealismMode = "candid"
) {
  if (!lightingText) return lightingText

  let t = lightingText
  const lowerScene = (sceneText || "").toLowerCase()
  const isNight =
    lowerScene.includes("night") ||
    lowerScene.includes("city") ||
    lowerScene.includes("midnight") ||
    lowerScene.includes("speakeasy") ||
    lowerScene.includes("jazz bar")

  const isPureOutdoor =
    /\b(beach|desert|dune|tennis|court|avenue|alley|street corner|rooftop|parking deck|open-air|embankment|footpath|walkway|overpass|bus shelter|cliffside|infinity pool|overwater|sundeck|yacht|bamboo|forest|sidewalk|bistro terrace|palace corridor)\b/.test(
      lowerScene
    ) &&
    !/\b(bedroom|bathroom|bathtub|kitchen|studio|ryokan|penthouse|salon|study|teahouse|coffee shop|noodle shop|convenience store|living room|balcony|stairwell|opera|ballroom|speakeasy|jazz bar|gallery)\b/.test(
      lowerScene
    )

  // 将“影棚柔光箱 (studio softbox)”按室内外转化为真实环境光，杜绝沙漠/海滩凭空长出窗户
  t = t.replace(
    /\bprofessional studio softbox lighting\b/gi,
    isPureOutdoor
      ? "soft natural diffused ambient outdoor light matching the open environment"
      : "soft large-source diffused key light from scene-justified window or warm interior fixtures"
  )
  if (realismMode !== "editorial") {
    t = t
      .replace(/,?\s*even illumination across face and body,?\s*minimal shadow contrast/gi, ", gentle directional ambient falloff with subtle shadow depth")
      .replace(/,?\s*minimal shadow contrast/gi, ", subtle natural shadow depth")
      .replace(/,?\s*controlled shadow shaping,?\s*enhanced facial and body contours,?\s*cinematic depth without harsh contrast/gi, ", natural directional shadow falloff without artificial fill")
      .replace(/,?\s*cinematic depth/gi, ", natural shadow depth")
      .replace(/,?\s*reduced facial shadows/gi, "")
      .replace(/,?\s*balanced and flattering outdoor look/gi, "")
      .replace(/,?\s*flattering\b/gi, "")
  }
  if (realismMode !== "editorial") {
    t = t.replace(
      /,?\s*subtle lift in darker areas without artificial feel/gi,
      realismMode === "raw" ? ", preserving authentic unlifted shadow depth" : ""
    )
  }

  t = t
    .replace(/\bstudio softbox\b/gi, "large-source diffused ambient light")
    .replace(/\bclean and controllable studio-style\b/gi, "natural diffused")
    .replace(/\bstudio-style\b/gi, "diffused")
    .replace(/,?\s*perfect beauty lighting/gi, "")
    .replace(/,?\s*catchlights in eyes/gi, "")
    .replace(
      /pronounced,\s*subject separation from background,\s*soft silhouette emphasis/gi,
      "authentic single-exposure backlight falloff with natural solar hair-rim highlights, occasional clipped background highlights, and unlifted shadow depth on the non-lit side"
    )
    .replace(
      /subject separation from background/gi,
      "natural single-exposure contrast falloff without artificial front fill"
    )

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
/**
 * 【Seedream 5.5 专用】将眼部光学反射、真实皮肤微纹理与环境色温融合为 1–2 句自然视觉描述
 * 避免使用医学/CG 术语，直接描述画面可见的物理现象
 */
export function buildSeedreamEyeAndSkinCue(
  sceneText: string,
  lightingText: string,
  framing: string,
  realismMode: RealismMode = "candid",
  expressionText: string = "",
  clothingText: string = "",
  viewTier: ViewTier | "" = ""
): string {
  const sc = String(sceneText || "").toLowerCase()
  const li = String(lightingText || "").toLowerCase()
  const hasCustomExpr = isNonEmpty(expressionText)
  // 正侧轮廓只有朝向镜头的一只眼可见：抑制「双眼/直视镜头/眼神接触」，保留侧脸与表情
  const isSideProfile = viewTier === "side"

  const isOutdoorDayOrSunset =
    /\b(avenue|streetlamp|streetlamps|street lamp|pole lamps?|open-air|rooftop|parking|dusk|twilight|embankment|footpath|walkway|overpass|bus shelter|golden hour|sunset|daylight|outdoor|beach|court|terrace|sidewalk)\b/.test(
      sc
    )
  const isWarmIndoor =
    /\b(fireplace|candle|speakeasy|hotel|bedroom)\b/.test(sc) ||
    (/\blamps?\b/.test(sc) && !isOutdoorDayOrSunset)
  const isNeonNightStreet =
    /\b(neon|cyberpunk)\b/.test(sc) ||
    (/\b(street|alley)\b/.test(sc) && /\b(night|midnight|rainy|wet)\b/.test(sc))
  const isBacklitOrSideSun =
    /\b(golden hour|sunset|backlit|backlight|rim light|sunlight|sun-drenched|window)\b/.test(`${sc} ${li}`)

  let catchlight = "soft irregular ambient catchlights"
  if (sc.includes("window") || sc.includes("curtain") || sc.includes("balcony") || li.includes("window")) {
    catchlight = "soft curved window-pane catchlights"
  } else if (isWarmIndoor) {
    catchlight = "warm amber lamp-light catchlights"
  } else if (isNeonNightStreet) {
    catchlight = "irregular neon street reflection streaks"
  }

  const warmEnv = isWarmIndoor
    ? "skin organically tinted by ambient interior light"
    : isNeonNightStreet
      ? "skin and hair absorbing ambient street color bounce"
      : "skin tone naturally tinted by ambient light"

  // 全身图不注入微距皮下细节，保持自然远距清晰度并省词
  if (isFullBodyShot(framing)) {
    const bodySkinTrait =
      realismMode === "raw"
        ? `${warmEnv}, slight natural tonal unevenness across limbs, loose stray hairs`
        : `${warmEnv}, subtle stray hairs`
    const fullGaze = isSideProfile
      ? hasCustomExpr
        ? `expressive profile eye matching her mood with asymmetric ${catchlight}`
        : `relaxed gaze following her profile line with asymmetric ${catchlight}`
      : hasCustomExpr
        ? `expressive eyes matching her mood with asymmetric ${catchlight}`
        : `relaxed gaze toward the lens with asymmetric ${catchlight}`
    return `Natural unretouched skin across face and limbs (${bodySkinTrait}), ${fullGaze}.`
  }

  const cl = String(clothingText || "").toLowerCase()
  const isDrapedJacket = /\b(draped loosely over her shoulders|empty sleeves)\b/.test(cl)
  const isOffShoulder = /\b(off-shoulder|off-one-shoulder|off one shoulder)\b/.test(cl)
  const hasLongOuterOrSleeves =
    !isDrapedJacket &&
    !isOffShoulder &&
    /\b(arms through the sleeves|long-sleeves?|long sleeves?|three-quarter sleeves?|button-up|button-down|dress shirt|trucker jacket|biker jacket|jacket|blazer|trench|overcoat|hoodie|cardigan|sweater|turtleneck|rashguard)\b/.test(
      cl
    )
  const hasShortSleeves =
    !hasLongOuterOrSleeves &&
    !isOffShoulder &&
    /\b(short-sleeve|short sleeve|t-shirt|tee|cap sleeves|puff sleeves|crew-neck)\b/.test(cl)

  const skinZones = isCloseUpShot(framing)
    ? hasLongOuterOrSleeves || hasShortSleeves
      ? "face and neck"
      : "face, neck, and shoulders"
    : isMediumWaistUpShot(framing)
      ? hasLongOuterOrSleeves
        ? "face, neck, and hands"
        : hasShortSleeves
          ? "face, neck, and arms"
          : "face, shoulders, and arms"
      : hasLongOuterOrSleeves
        ? "face, neck, hands, and any visible lower-body skin"
        : hasShortSleeves
          ? "face, neck, arms, and exposed limbs"
          : "face, shoulders, arms, and exposed limbs"

  const organicSubsurfaceCue = isBacklitOrSideSun
    ? "subtle warm undertone variation around nose and cheeks, faint warm translucent glow along backlit ear edges"
    : "subtle warm undertone variation around nose and cheeks"

  const rawExtra =
    realismMode === "raw"
      ? ", faint natural under-eye creases, unstyled stray hairs"
      : ", stray flyaway hairs"

  const eyeCue = isSideProfile
    ? hasCustomExpr
      ? `only the eye facing the camera is visible in profile, expressive with asymmetric ${catchlight}, soft upper-eyelid shadow, and slight natural eyelid asymmetry`
      : `only the eye facing the camera is visible in profile, calm and directed along her profile line with asymmetric ${catchlight}, soft upper-eyelid shadow, and slight natural eyelid asymmetry`
    : hasCustomExpr
      ? `living expressive eyes with asymmetric ${catchlight}, soft upper-eyelid shadow over the iris, and slight natural eyelid asymmetry`
      : `natural gaze toward the lens with asymmetric ${catchlight}, soft upper-eyelid shadow over the iris, and slight natural eyelid asymmetry`

  return `Unretouched natural skin across ${skinZones} (${warmEnv}, fine pores, ${organicSubsurfaceCue}, light T-zone sheen${rawExtra}); ${eyeCue}.`
}

/**
 * 【Phase 1 背面视野】纯背影专用皮肤/头发提示。
 * 严格只描述颈后、肩胛、脊柱、背部皮肤与发丝轮廓/光线，绝不出现
 * face / eye / gaze / cheek / lip / eyelash 等正脸词，避免与背影机位互搏。
 */
export function buildSeedreamBackSkinCue(
  sceneText: string,
  lightingText: string,
  framing: string,
  realismMode: RealismMode = "candid",
  backExposed: boolean = false
): string {
  const sc = String(sceneText || "").toLowerCase()
  const li = String(lightingText || "").toLowerCase()

  const isWarmIndoor =
    /\b(fireplace|candle|speakeasy|hotel|bedroom)\b/.test(sc) ||
    (/\blamps?\b/.test(sc) &&
      !/\b(outdoor|street|daylight|sunset|golden hour|dusk|window)\b/.test(sc))
  const isNeonNightStreet =
    /\b(neon|cyberpunk)\b/.test(sc) ||
    (/\b(street|alley)\b/.test(sc) && /\b(night|midnight|rainy|wet)\b/.test(sc))
  const isBacklit = /\b(golden hour|sunset|backlit|backlight|rim light|sunlight|sun-drenched|window)\b/.test(
    `${sc} ${li}`
  )

  // 仅在服装确实露背时才允许裸背表达，否则用服装覆盖下的中性背向描述
  const warmEnv = backExposed
    ? isWarmIndoor
      ? "back skin organically tinted by ambient interior light"
      : isNeonNightStreet
        ? "back skin absorbing ambient street color bounce"
        : "back skin naturally tinted by ambient light"
    : isWarmIndoor
      ? "fabric across the shoulder blades tinted by ambient interior light"
      : isNeonNightStreet
        ? "fabric across the shoulder blades absorbing ambient street color bounce"
        : "fabric across the shoulder blades naturally tinted by ambient light"

  const backZones = backExposed
    ? isFullBodyShot(framing)
      ? "nape, shoulder blades, spine, and exposed back"
      : "nape, shoulder blades, and upper spine"
    : isFullBodyShot(framing)
      ? "nape above the collar, shoulder blades, and upper back"
      : "nape above the collar and shoulder blades"

  const rimCue = isBacklit
    ? ", faint warm translucent rim brightness tracing the shoulder blades and nape"
    : ""
  const rawExtra =
    realismMode === "raw"
      ? backExposed
        ? ", faint natural skin texture variation and unstyled flyaway strands"
        : ", faint natural fabric texture variation and unstyled flyaway strands"
      : ", loose flyaway strands"

  const skinSubject = backExposed
    ? `Natural unretouched back skin across ${backZones} (${warmEnv}, fine pores, subtle tonal variation, light sheen along the shoulder blades${rimCue})`
    : `Back contours beneath the garment across ${backZones} (${warmEnv}, fine fabric weave and natural drape, subtle tonal variation along the shoulder blades${rimCue})`
  return `${skinSubject}; natural hairline and nape silhouette${rawExtra}.`
}

/**
 * 当用户显式选择了独立表情时，剥离姿态描述末尾残留的泛泛神态词，防止“姿态高冷 vs 表情大笑”互搏
 */
export function stripPoseExpressionClauses(
  poseText: string,
  expressionText: string = "",
  pureBack: boolean = false
): string {
  const isOffCameraExpr = /\b(away from the lens|off-camera)\b/i.test(expressionText)
  let p = String(poseText || "")
    .replace(/,?\s*calm unposed eye contact/gi, "")
    .replace(/,?\s*relaxed everyday expression/gi, "")
    .replace(/\s*with a calm,?\s*slightly caught-off-guard everyday expression/gi, "")
    .replace(/\s*and effortless expression/gi, "")
    .replace(/,?\s*candid breathing moment with parted lips/gi, "")
    .replace(/,?\s*and dewy gaze/gi, "")
    .replace(/\s*and a playful,?\s*intimate bedroom gaze/gi, "")
    .replace(/\s*with a sleepy morning gaze/gi, "")
    .replace(/,?\s*unposed conversational presence/gi, "")
    .replace(/,?\s*(?:(?:while|and)\s+)?glancing\s+(?:back\s+)?(?:up\s+)?toward\s+the\s+(?:lens|camera)/gi, "")
    .replace(/,?\s*(?:(?:while|and)\s+)?looking\s+(?:casually\s+|down\s+|back\s+)?(?:toward|at)\s+the\s+(?:lens|camera)/gi, "")
    .replace(/,?\s*meeting\s+the\s+(?:lens|camera)(?:'s gaze)?/gi, "")
    .replace(/,?\s*(?:with\s+)?(?:direct\s+|soft\s+|relaxed\s+)?eye\s+contact(?:\s+with\s+the\s+(?:lens|camera))?/gi, "")

  if (pureBack) {
    // 纯背下无面部可见：无条件清除裸词唇部表情残留（parted lips / lips parted），不影响正面行为
    p = p
      .replace(/,?\s*(?:with\s+her\s+)?(?:softly\s+|slightly\s+)?lips\s+(?:softly\s+|slightly\s+)?parted\b/gi, "")
      .replace(/,?\s*(?:softly\s+|slightly\s+)?parted\s+lips\b/gi, "")
  }

  if (isOffCameraExpr) {
    p = p
      .replace(/\s*as she turns naturally toward a friend calling her name/gi, "")
      .replace(/,?\s*as if called by a friend/gi, "")
      .replace(/,?\s*turning (?:her )?(?:head|chin|gaze) (?:slightly )?toward the (?:lens|camera)/gi, "")
      .replace(/,?\s*facing the camera directly/gi, "")
  }

  return p
    .replace(/\s+\b(?:and|while|with)\s*(?=[.,]|$)/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .replace(/,\s*\./g, ".")
    .trim()
}

/**
 * 判定当前服装是否为“胸口全包覆/无前胸镂空”款式（如封闭立领旗袍、系扣衬衫、学院衬衫领带等）
 * 严格放行方领/斜肩/半解和服/连体泳衣等明确露肤领口，避免误判
 */
export function isClosedChestGarment(clothingText: string): boolean {
  const fullLower = String(clothingText || "").toLowerCase()
  const garmentLower =
    fullLower.split(/\b(?:accessorized with|paired with|finished with|complemented by)\b/i)[0] ||
    fullLower
  if (!garmentLower.trim()) return false

  const hasExplicitChestOpening =
    /\b(cleavage|keyhole|cutout|cut-out|waterdrop|plunging|deep\s*v|deep-v|sweetheart|bikini|monokini|one-piece|micro-kini|bustier|corset|demi-cup|bralette|strapless|bandeau|undone|unbuttoned|worn open|bare-skin|zipper pulled|slit window|cowl|moxiong|draped off|reveal the collarbone|framing the collarbones|scooped neckline|scoop-neck)\b/i.test(
      garmentLower
    )
  if (hasExplicitChestOpening) return false

  return /\b(qipao|cheongsam|mandarin[- ]collar|stand collar|turtleneck|mock-turtleneck|button-down|fitted shirt|silk tie|sweater|rashguard|kimono)\b/i.test(
    garmentLower
  )
}

/**
 * 【Seedream 5.5 专用】将服装材质、弹力勒肉感与姿态重力压缩为高密度视觉物理描述
 * 根据当前选中的罩杯 (cupSizeDesc) 与体型 (bodyTypeDesc) 动态缩放物理措辞，避免与纤细/小罩杯冲突
 */
export function buildSeedreamMaterialCue(
  clothingText: string,
  poseText: string,
  cupSizeDesc: string = "",
  bodyTypeDesc: string = "",
  viewTier: ViewTier | "" = ""
): string {
  const raw = String(clothingText || "").trim()
  if (!raw) return ""

  const fullLower = raw.toLowerCase()
  const garmentLower =
    fullLower.split(/\b(?:accessorized with|paired with|finished with|complemented by)\b/i)[0] ||
    fullLower
  const poseLower = String(poseText || "").toLowerCase()
  const isClosedChest = isClosedChestGarment(raw)
  const isPureBack = viewTier === "pure_back"

  // 纯背影：把正胸/罩杯词改写为背部/肩胛/服装垂坠中性表达，材质、剪裁、透明度原样保留
  const neutralizeForBack = (text: string): string =>
    text
      .replace(/\bcollarbone\s+and\s+upper\s+cleavage\s+shadow\b/gi, "nape and upper-back line")
      .replace(/\b(?:soft|heavy)\s+soft\s+chest\s+tissue\b/gi, "soft fabric drape across the upper back")
      .replace(/\bsoft\s+chest\s+contour\b/gi, "soft fabric drape across the upper back")
      .replace(/\bupper[-\s]+chest\b/gi, "upper back")
      .replace(/\b(?:natural|full|heavy)\s+bust(?:\s+contour)?\b/gi, "upper-back and shoulder-blade contour")
      .replace(/\bchest(?:-\s*|\s+)?contour\b/gi, "upper-back contour")
      .replace(/\bdeep\s+cleavage\s+shadow\b/gi, "deep back drape shadow")
      .replace(/\bcleavage\s+shadow\b/gi, "back drape shadow")
      .replace(/\bcleavage\b/gi, "upper back")
      .replace(/\bunderbust\b/gi, "mid-back")
      .replace(/\bcollarbone\b/gi, "nape")
      .replace(/\bclings?\s+to\s+the\s+chest\b/gi, "drapes across the upper back")
      .replace(/\bchest\b/gi, "upper back")

  const cupImpact = cupSizeDesc ? getBustImpactLevel(cupSizeDesc) : "broad"
  const isPetiteBust = cupImpact === "minimal" || cupImpact === "compact"
  const isPlumpBody = /plump|voluptuous|gravure|full-figured|fleshy/i.test(bodyTypeDesc)

  const bustPhrase = isPetiteBust
    ? "natural bust contour"
    : cupImpact === "moderate"
      ? "full bust contour"
      : "heavy bust"
  const hipPhrase = isPlumpBody ? "plush hips" : "natural hips"
  const tissuePhrase = isPetiteBust ? "soft chest contour" : "heavy soft chest tissue"

  const cues: string[] = []

  const isSwim = ["bikini", "monokini", "swimsuit", "swimwear", "one-piece", "rashguard", "micro-triangle", "micro-kini", "water-soaked"].some(k => garmentLower.includes(k))
  const isKnit = !isSwim && ["knit", "sweater", "cardigan", "wool", "cashmere", "merino", "ribbed", "angora", "mohair"].some(k => garmentLower.includes(k))
  const isQipao = ["qipao", "cheongsam", "pankou", "pipa", "xiangyunsha", "brocade", "mandarin collar", "mandarin-collar", "moxiong"].some(k => garmentLower.includes(k))
  const isLatexOrLeather = /\b(latex|leather|corset|bustier|bodycon|ruched|tight|spandex|lycra|compression)\b/i.test(garmentLower)
  const isSilk = !isSwim && !isLatexOrLeather && !isQipao && ["silk", "satin", "charmeuse", "slip dress", "camisole", "chiffon", "kimono"].some(k => garmentLower.includes(k))
  const isLaceOrSheer = ["lace", "chantilly", "sheer", "semi-sheer", "translucent", "organza", "mesh", "tulle"].some(k => garmentLower.includes(k))

  if (isSwim) {
    cues.push(
      `high-elasticity swimwear pulls tautly over the ${bustPhrase} and ${hipPhrase} with tactile soft-flesh contact along thin straps, ties, and cutouts, directional surface sheen along curved fabric preserving crisp material texture, and realistic water droplets or wet-skin sheen where appropriate`
    )
  }
  if (isKnit) {
    const isFluffyKnit = /\b(angora|mohair|fluffy)\b/i.test(garmentLower)
    cues.push(
      isFluffyKnit
        ? `soft fluffy angora-mohair knit drapes organically over the ${bustPhrase} and gathers cleanly at the waist with realistic fuzzy halo fibers, natural fold depth, and gentle directional light roll-off`
        : `fine rib-knit stretches naturally across the ${bustPhrase} and contracts smoothly into the curved waist with crisp underbust fold shadows, visible knit grain, and subtle directional highlight roll-off`
    )
  }
  if (isQipao) {
    const hasFrogClasps = /\b(pankou|pipa|frog|button|clasp)\b/i.test(garmentLower)
    if (isClosedChest) {
      cues.push(
        hasFrogClasps
          ? `tailored closed-front bodice darts pull smoothly across the ${bustPhrase} with unbroken opaque fabric from the high collar across the chest, subtle horizontal tension at the traditional frog clasps, crisp trim edges separating fabric cleanly from skin, and luminous silk or velvet highlight roll-off`
          : `tailored closed-front bodice drapes smoothly over the ${bustPhrase} with unbroken opaque fabric from the high mandarin collar across the entire upper chest, crisp stitched armhole and collar seams clearly separating the luminous silk fabric from skin, and soft natural shadow folds in the underbust and waist creases`
      )
    } else {
      cues.push(
        hasFrogClasps
          ? `tailored bodice darts pull cleanly across the ${bustPhrase} with subtle horizontal tension at the frog clasps, crisp cutout border edges cleanly separating fabric from skin, and luminous highlight roll-off`
          : `tailored bodice darts pull cleanly across the ${bustPhrase} with crisp neckline trim separating fabric cleanly from skin and luminous highlight roll-off`
      )
    }
  }
  if (isLatexOrLeather && !isSwim) {
    cues.push(
      `fitted stretch fabric or structured bodice holds taut tension across the ${bustPhrase} and curved waist with crisp directional highlights and subtle strap-edge skin contact`
    )
  }
  if (isSilk) {
    cues.push(
      "fluid silk drapes organically with gravity, showing liquid sheen along primary curves and soft natural shadow folds in the underbust and waist creases"
    )
  }
  if (isLaceOrSheer) {
    cues.push(
      "warm skin tone glows softly through semi-sheer fabric or lace with fine relief texture against the curves"
    )
  }

  const hasNeckJewelry = ["necklace", "pendant", "choker", "lariat", "collarbone chain"].some(k =>
    fullLower.includes(k)
  )
  const hasOtherJewelry = ["earrings", "ear drops", "ear cuffs", "ear studs", "bracelet", "cuff", "bangle"].some(k =>
    fullLower.includes(k)
  )
  if (hasNeckJewelry) {
    const hasHighCollar = /\b(mandarin[- ]collar|stand collar|turtleneck|mock-turtleneck|qipao|cheongsam)\b/i.test(garmentLower)
    cues.push(
      isClosedChest
        ? hasHighCollar
          ? "delicate neck jewelry catches crisp highlights and rests neatly over the closed collar"
          : "delicate neck jewelry catches crisp highlights and rests neatly along the upper neckline"
        : "delicate neck jewelry catches crisp highlights and rests naturally by gravity along the collarbone and upper cleavage shadow"
    )
  } else if (hasOtherJewelry) {
    cues.push("delicate metallic and gemstone jewelry catches crisp natural highlights")
  }

  if (isRecliningOrSupinePose(poseText)) {
    cues.push(`${tissuePhrase} settles naturally outward by gravity against the supporting surface with relaxed upper-chest slope`)
  } else if (["leaning forward", "leaning 15 degrees", "inclined at 30 degrees", "forearm", "window sill", "bar top", "table edge"].some(k => poseLower.includes(k))) {
    cues.push(
      isClosedChest
        ? "forward torso lean shifts soft-tissue mass anteriorly beneath the unbroken bodice with realistic weight settling through palms and forearms"
        : "forward torso lean shifts soft-tissue mass anteriorly with deeper cleavage shadow and realistic weight settling through palms and forearms"
    )
  }

  if (cues.length === 0) {
    const fallback =
      "Natural garment weight, authentic tension across curves, and crisp shadow depth at fabric folds."
    return isPureBack ? neutralizeForBack(fallback) : fallback
  }
  const merged = cues.join("; ")
  const sentence = merged.charAt(0).toUpperCase() + merged.slice(1) + "."
  // 纯背影：正胸/罩杯词统一改写为背向表达（材质/剪裁/透明度不变）
  return isPureBack ? neutralizeForBack(sentence) : sentence
}
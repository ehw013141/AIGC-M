import {
  resolveAtomicSuppression,
  type ModularWardrobeSelection,
  type SupportMode,
  type WardrobeCatalog,
} from "../prompt/builders/photography/wardrobe"
import { EXPRESSION_OPTIONS } from "../config/studioOptions"
import { resolveViewTier, isStrongFrontPoseText } from "../prompt/builders/photography/viewVisibility"

/* ==========================================================================
 * 全域上下文感知智能随机灵感（纯 TS，依赖由调用方注入）
 * 从 App.vue 抽离：不直接持有组件状态，便于单测与复用。
 * ========================================================================== */

/** 从候选池中随机抽取一个与当前选中值不同的选项。 */
export const pickRandomDifferent = (pool: string[], currentVal: string): string => {
  const valid = pool.filter(Boolean)
  if (valid.length === 0) return currentVal
  if (valid.length === 1) return valid[0]
  const diff = valid.filter(v => v !== currentVal)
  const candidates = diff.length > 0 ? diff : valid
  return candidates[Math.floor(Math.random() * candidates.length)]
}

/**
 * 纸娃娃六槽独立单品随机（可注入 rand 便于单测）：
 * 1. 随机前清空套组态整段描述与套组级 atomic 标记；
 * 2. 先抽承载槽 inner_top，命中 atomic 一体件时派生锁定槽；
 * 3. 被 locked 的槽位（bottom/outerwear/hosiery/footwear/accessories）一律置空，杜绝 atomic 连衣裙 + 独立下装并存。
 */
export const randomizeModularWardrobeSlots = (
  mw: ModularWardrobeSelection,
  slots: WardrobeCatalog["slots"],
  rand: () => number = Math.random
): void => {
  mw.set_value = null
  mw.atomic_set = false
  mw.replaces_slots = []

  const pickObj = <T extends { id: string }>(arr: T[] | undefined, cur: T | null): T | null => {
    if (!arr || arr.length === 0) return null
    const diff = arr.filter(x => x.id !== cur?.id)
    const pool = diff.length > 0 ? diff : arr
    return pool[Math.floor(rand() * pool.length)]
  }

  // 先抽承载槽 inner_top：命中 atomic 一体件时派生锁定槽，被接管槽位一律置空
  mw.inner_top = pickObj(slots.inner_top, mw.inner_top)
  const locked = new Set(resolveAtomicSuppression(mw).lockedSlots)

  mw.outerwear =
    !locked.has("outerwear") && rand() < 0.55 ? pickObj(slots.outerwear, mw.outerwear) : null
  mw.outerwear_state = mw.outerwear ? (rand() < 0.75 ? "open" : "draped") : "none"
  mw.bottom = locked.has("bottom") ? null : pickObj(slots.bottom, mw.bottom)
  mw.hosiery = locked.has("hosiery")
    ? null
    : rand() < 0.65
      ? pickObj(slots.hosiery, mw.hosiery)
      : null
  mw.footwear = locked.has("footwear") ? null : pickObj(slots.footwear, mw.footwear)
  mw.accessories = locked.has("accessories")
    ? []
    : slots.accessories?.length
      ? [slots.accessories[Math.floor(rand() * slots.accessories.length)]]
      : []

  const modes: SupportMode[] = ["default", "structured_lift", "unstructured_drape"]
  mw.support_mode = modes[Math.floor(rand() * modes.length)]
}

/**
 * 判定姿态 (pose) 的内置道具、支撑表面、服装动作是否与所选场景 (scene)
 * 和服装 (clothing) 100% 逻辑自洽。
 */
export const isPoseCompatibleWithSceneAndCloth = (
  poseVal: string,
  sceneVal: string,
  clothVal: string
): boolean => {
  const p = (poseVal || "").toLowerCase()
  const sc = (sceneVal || "").toLowerCase()
  const cl = (clothVal || "").toLowerCase()

  const isNightOrDarkScene =
    sc.includes("night") ||
    sc.includes("midnight") ||
    sc.includes("speakeasy") ||
    sc.includes("jazz bar") ||
    sc.includes("dark") ||
    sc.includes("neon") ||
    sc.includes("fireplace")

  // 1. 网球网与球拍姿态 -> 仅限网球场场景
  if (p.includes("tennis net") || p.includes("racket")) {
    return sc.includes("tennis") || sc.includes("court")
  }

  // 2. 芭蕾把杆姿态 -> 仅限芭蕾/普拉提/舞蹈室场景
  if (p.includes("ballet barre")) {
    return sc.includes("pilates") || sc.includes("ballet") || sc.includes("studio")
  }

  // 3. 瑜伽垫姿态 -> 仅限普拉提室/卧室/阳台/客厅且不能穿晚礼服或旗袍
  if (p.includes("yoga mat")) {
    const isFormalOrOriental =
      cl.includes("gown") ||
      cl.includes("qipao") ||
      cl.includes("cheongsam") ||
      cl.includes("velvet") ||
      cl.includes("sequin") ||
      cl.includes("blazer") ||
      cl.includes("trench")
    if (isFormalOrOriental) return false
    return (
      sc.includes("pilates") ||
      sc.includes("studio") ||
      sc.includes("gym") ||
      sc.includes("balcony") ||
      sc.includes("bedroom") ||
      sc.includes("living")
    )
  }

  // 4. 卧室床单/床垫/枕头姿态 -> 仅限带床铺的卧室/顶层套房/奢华酒店场景
  if (
    p.includes("silk sheets") ||
    p.includes("bedsheets") ||
    p.includes("mattress") ||
    p.includes("down pillows") ||
    p.includes("plush bed") ||
    p.includes("soft pillows")
  ) {
    return (
      sc.includes("bedroom") ||
      sc.includes("sheets") ||
      sc.includes("penthouse") ||
      sc.includes("hotel") ||
      sc.includes("boudoir") ||
      sc.includes("room")
    )
  }

  // 5. 室内沙发/贵妃榻/厚地毯姿态 -> 仅限室内软装休息区（严禁出现在海滩、泳池、网球场、街头、竹林、沙漠）
  if (p.includes("sofa") || p.includes("chaise") || p.includes("thick rug")) {
    return (
      sc.includes("bedroom") ||
      sc.includes("penthouse") ||
      sc.includes("hotel") ||
      sc.includes("fireplace") ||
      sc.includes("chaise") ||
      sc.includes("speakeasy") ||
      sc.includes("living") ||
      sc.includes("lounge") ||
      sc.includes("villa") ||
      sc.includes("room")
    )
  }

  // 6. 吧台高脚凳姿态 -> 仅限酒吧/厨房岛台/咖啡馆/顶层酒廊（词边界 \bbar\b 防止误匹配 ballet barre）
  if (p.includes("bar stool")) {
    return (
      /\bbar\b/.test(sc) ||
      sc.includes("speakeasy") ||
      sc.includes("kitchen") ||
      sc.includes("island") ||
      sc.includes("cafe") ||
      sc.includes("coffee") ||
      sc.includes("penthouse")
    )
  }

  // 7. 大理石旋转阶梯姿态 -> 仅限阶梯/宴会厅/歌剧院/美术馆/宫殿/露台/神社
  if (p.includes("grand staircase") || p.includes("balustrade")) {
    return (
      sc.includes("staircase") ||
      sc.includes("ballroom") ||
      sc.includes("palace") ||
      sc.includes("gallery") ||
      sc.includes("hotel") ||
      sc.includes("terrace") ||
      sc.includes("shrine") ||
      sc.includes("castle")
    )
  }

  // 7.5 日常抓拍道具与地形过滤（外带咖啡/看手机/漫步/靠墙/裸坐姿）
  if (p.includes("coffee cup")) {
    if (
      /\b(bathtub|onsen|pool|bedroom|sheets|opera|ballroom|desert|dune|bamboo|tennis|court)\b/.test(sc) ||
      /\b(gown|hanfu|dunhuang|kimono|yukata|bikini|swimsuit|monokini)\b/.test(cl)
    ) {
      return false
    }
  }
  if (p.includes("smartphone")) {
    if (
      /\b(bathtub|onsen|pool|desert|dune|bamboo)\b/.test(sc) ||
      /\b(hanfu|dunhuang|kimono|yukata)\b/.test(cl)
    ) {
      return false
    }
  }
  if (p.includes("walking at an unhurried") || p.includes("walking confidently")) {
    if (/\b(bathtub|onsen|pool|bedroom|sheets|window seat|study|library)\b/.test(sc)) {
      return false
    }
  }
  if (p.includes("wall or column") || p.includes("wall, railing, or ledge")) {
    if (/\b(beach|desert|dune|bamboo|ocean|meadow|bathtub|onsen)\b/.test(sc)) {
      return false
    }
  }
  if (p.includes("seated comfortably")) {
    if (/\b(street|alley|crosswalk|avenue|beach|desert|dune|bamboo|tennis|court|bathtub|onsen)\b/.test(sc)) {
      return false
    }
  }

  // 8. 窗台/吧台/桌沿/桌面/课桌倚靠姿态 -> 排除无桌椅的户外自然/街头/浴缸/运动场馆
  if (
    p.includes("window sill") ||
    p.includes("bar top") ||
    p.includes("table edge") ||
    p.includes("tabletop") ||
    p.includes("wooden desk")
  ) {
    const isNoTableVenue =
      /\b(beach|desert|dune|bamboo|ocean|meadow|waterfall|bathtub|onsen|street|alley|crosswalk|avenue|tennis|court|pilates|ballet|gallery|opera|ballroom)\b/.test(
        sc
      )
    if (isNoTableVenue) return false
  }

  // 9. 掀高开叉礼服裙摆姿态 -> 服装必须带有裙摆/开叉（排除比基尼、连体泳衣、瑜伽裤、短裤、紧身连体衣）
  if (p.includes("gown slit") || p.includes("skirt edge")) {
    const hasSkirtOrSlit =
      cl.includes("dress") ||
      cl.includes("gown") ||
      cl.includes("skirt") ||
      cl.includes("qipao") ||
      cl.includes("cheongsam") ||
      cl.includes("sarong") ||
      cl.includes("kimono") ||
      cl.includes("yukata") ||
      cl.includes("hanfu")
    if (!hasSkirtOrSlit) return false
  }

  // 10. 指尖勾挑细吊带姿态 -> 服装必须带肩带/吊带（排除抹胸、高领、立领旗袍、西装、风衣、长袖冲浪服）
  if (p.includes("thin shoulder strap")) {
    const isStraplessOrHighNeck =
      cl.includes("strapless") ||
      cl.includes("bandeau") ||
      cl.includes("turtleneck") ||
      cl.includes("mandarin collar") ||
      cl.includes("high-neck") ||
      cl.includes("rashguard") ||
      cl.includes("blazer") ||
      cl.includes("trench") ||
      cl.includes("kimono")
    if (isStraplessOrHighNeck) return false
    const hasStrap =
      cl.includes("strap") ||
      cl.includes("camisole") ||
      cl.includes("slip") ||
      cl.includes("bikini") ||
      cl.includes("monokini") ||
      cl.includes("halter") ||
      cl.includes("sundress") ||
      cl.includes("bra") ||
      cl.includes("tank") ||
      cl.includes("negligee")
    if (!hasStrap) return false
  }

  // 11. 运动背心高扎马尾姿态 -> 仅限运动/网球/普拉提/比基尼/日常背心穿搭
  if (p.includes("athletic crop top")) {
    const isSportOrCasual =
      cl.includes("athletic") ||
      cl.includes("tennis") ||
      cl.includes("pilates") ||
      cl.includes("yoga") ||
      cl.includes("crop top") ||
      cl.includes("sports bra") ||
      cl.includes("bikini") ||
      cl.includes("tank") ||
      cl.includes("buruma")
    if (!isSportOrCasual) return false
  }

  // 14. 暗夜室内场景排除自带 "sunlit"（阳光直射）描述的姿态
  if (isNightOrDarkScene && p.includes("sunlit")) {
    return false
  }

  return true
}

export interface SmartRandomizerDeps {
  currentStyleId: string
  wardrobeMode: "preset" | "modular"
  formState: Record<string, any>
  modularWardrobe: ModularWardrobeSelection
  wardrobeSlots: WardrobeCatalog["slots"]
  globalConfig: any
  compositionOptions: Array<{ label: string; value: string }>
  allClothOpts: string[]
  allSceneOpts: string[]
  allPoseOpts: string[]
  regularSlots: Array<{ key: string; slot: any }>
  activeCategoryMap: Record<string, string>
  clothingRecommendedSceneMap?: Record<string, string>
  /** 清空纸娃娃染色覆盖并关闭染色浮层。 */
  onDyeOverridesReset: () => void
  /** 清空 DeepSeek 仲裁缓存与状态提示。 */
  onPriorReset: () => void
  /** 随机完成后的收尾：重置搜索/下拉/编译态并滚动到选中卡片。 */
  onAfterRandomize: () => void
}

/**
 * 按「1.服装定调 -> 2.场景匹配 -> 3.无冲突姿态过滤 -> 4.景别与画幅对齐
 * -> 5.机位朝向对齐 -> 6.光影相机胶片适配」6 步级联随机。
 * 严格锁定体型 (body_type)、罩杯 (cup_size)、妆容 (makeup) 不变。
 */
export const randomizeVisualCombo = (deps: SmartRandomizerDeps): void => {
  const { formState, modularWardrobe: mw, wardrobeSlots: slots } = deps

  // ==================== Step 1: 随机抽取服装 (clothing / 纸娃娃单品) 并识别风格域 ====================
  const isModularPhoto =
    deps.currentStyleId === "photography" && deps.wardrobeMode === "modular"
  let effectiveClothForRandom = formState.clothing || ""

  if (isModularPhoto) {
    randomizeModularWardrobeSlots(mw, slots)
    deps.onDyeOverridesReset()
    deps.onPriorReset()
    effectiveClothForRandom = [
      mw.inner_top?.value,
      mw.outerwear?.value,
      mw.bottom?.value,
      mw.hosiery?.value,
    ]
      .filter(Boolean)
      .join(", ")
  } else {
    const chosenCloth =
      deps.allClothOpts.length > 0
        ? pickRandomDifferent(deps.allClothOpts, formState.clothing)
        : formState.clothing
    if (chosenCloth) {
      formState.clothing = chosenCloth
      deps.activeCategoryMap.clothing = "ALL"
      effectiveClothForRandom = chosenCloth
    }
  }
  const cl = effectiveClothForRandom.toLowerCase()

  const isSwimwear =
    /bikini|monokini|swimsuit|swimwear|one-piece|rashguard|micro-kini|micro-triangle|sarong|water-soaked|sukumizu/i.test(
      cl
    )
  const isTennis = cl.includes("tennis")
  const isStudioSport =
    !isTennis &&
    /pilates|yoga|ballet|athletic|sports bra|gym|buruma|workout/i.test(cl)
  const isOriental =
    /qipao|cheongsam|pankou|xiangyunsha|brocade|hanfu|kimono|yukata|miko|ruqun|mandarin collar|hanbok|sari|miao|ethnic|tartan|flamenco/i.test(
      cl
    )
  const hasStreetOrOuterWear =
    /jeans|pants|denim|leather|jacket|blazer|trench|overcoat|hoodie|boots|sneakers|loafers|pleated/i.test(
      cl
    )
  const isBoudoir =
    !hasStreetOrOuterWear &&
    /negligee|camisole|off-shoulder|oversized|virgin killer|cardigan|lingerie|maid|bunny/i.test(
      cl
    )
  const isEveningGown =
    /evening gown|velvet|mermaid|sequin|strass|ballroom|gothic|runway|gala|red carpet|angel wings|victoria|couture/i.test(
      cl
    )
  const isCosplay =
    /cosplay|armor|knight|mecha|steampunk|vampire|witch|miko/i.test(cl)

  // ==================== Step 2: 根据服装风格域过滤并随机抽取合理场景 (scene) ====================
  let compatibleScenes = deps.allSceneOpts.filter(sVal => {
    const sc = sVal.toLowerCase()
    if (isSwimwear) {
      return /pool|beach|ocean|overwater|bathtub|onsen|water|resort|terrace|waterfall/i.test(
        sc
      )
    }
    if (isTennis) {
      return /tennis|court|garden|street|cafe|terrace|balcony|rooftop/i.test(sc)
    }
    if (isStudioSport) {
      return /pilates|studio|gym|balcony|kitchen|living|terrace|rooftop|classroom|garden/i.test(
        sc
      )
    }
    if (isOriental) {
      return /teahouse|machiya|tatami|bamboo|lantern|palace|shrine|onsen|speakeasy|penthouse|hotel|staircase|courtyard|bridge|ancient|temple|red wall|corridor|snow|dunhuang|desert|silk road|garden/i.test(
        sc
      )
    }
    if (isBoudoir) {
      if (/bathtub|onsen/i.test(sc) && !/negligee|swim|bikini/i.test(cl)) return false
      return /bedroom|penthouse|hotel|fireplace|chaise|kitchen|balcony|window|room|sofa|cafe/i.test(
        sc
      )
    }
    if (isEveningGown) {
      return /staircase|ballroom|penthouse|speakeasy|jazz|gallery|hotel|alley|cathedral|throne|castle|city|runway|catwalk|fashion show|gala|red carpet|theater|opera|studio backdrop/i.test(
        sc
      )
    }
    if (isCosplay) {
      return /convention|exhibition|photo studio|backstage|comic|crowd|neon|urban|theater|warehouse|rooftop/i.test(
        sc
      )
    }
    // 日常/都市穿搭：排除浴缸、温泉、深海等特殊水景
    return !/bathtub|onsen|underwater|abyss/i.test(sc)
  })

  // 若选到网球裙且当前不在网球场，优先提高网球场与阳光花园的命中率
  if (isTennis) {
    const courtScenes = compatibleScenes.filter(sVal =>
      /tennis|court|garden|terrace/i.test(sVal)
    )
    if (courtScenes.length > 0 && Math.random() < 0.75) {
      compatibleScenes = courtScenes
    }
  }

  const recommendedSceneValue =
    !isModularPhoto && deps.clothingRecommendedSceneMap
      ? deps.clothingRecommendedSceneMap[String(formState.clothing || "")]
      : undefined
  const useRecommendedScene =
    Boolean(recommendedSceneValue) &&
    deps.allSceneOpts.includes(recommendedSceneValue as string) &&
    Math.random() < 0.65

  const chosenScene = useRecommendedScene
    ? (recommendedSceneValue as string)
    : deps.allSceneOpts.length > 0
      ? pickRandomDifferent(
        compatibleScenes.length > 0 ? compatibleScenes : deps.allSceneOpts,
        formState.scene
      )
      : formState.scene
  if (chosenScene) {
    formState.scene = chosenScene
    deps.activeCategoryMap.scene = "ALL"
  }
  const scLower = (chosenScene || "").toLowerCase()

  // ==================== Step 3: 过滤与当前场景+服装 100% 兼容的姿态 (pose) ====================
  const compatiblePoses = deps.allPoseOpts.filter(pVal =>
    isPoseCompatibleWithSceneAndCloth(pVal, chosenScene, effectiveClothForRandom)
  )
  const chosenPose =
    deps.allPoseOpts.length > 0
      ? pickRandomDifferent(
        compatiblePoses.length > 0 ? compatiblePoses : deps.allPoseOpts,
        formState.pose
      )
      : formState.pose
  if (chosenPose) {
    formState.pose = chosenPose
    deps.activeCategoryMap.pose = "ALL"
  }
  const pLower = (chosenPose || "").toLowerCase()

  // ==================== Step 4: 联动镜头景别 (shot_type) 与画幅比例 (aspect_ratio) ====================
  const allShots = (deps.globalConfig?.shot_types || [])
    .map((s: any) => s?.value)
    .filter(Boolean)
  if (allShots.length > 0) {
    // 随机灵感优先抽取能完整展示服装、身材比例与姿态的景别（半身 Medium / 七分身 Mid-Thigh / 全身 Full Body）
    // 排除仅拍肩膀以上的 Close-up 与人物极小的 Wide Establishing Shot
    let mainShots = allShots.filter((sVal: string) => {
      const sl = sVal.toLowerCase()
      return !sl.includes("close-up") && !sl.includes("establishing")
    })
    if (mainShots.length === 0) mainShots = allShots

    // 若姿态强调修长双腿、脚踝交叠、高开叉裙或阶梯步态，优先匹配七分身或全身景别
    const needsLowerBody =
      pLower.includes("toned leg") ||
      pLower.includes("crossed at the ankles") ||
      pLower.includes("bar stool") ||
      pLower.includes("staircase") ||
      pLower.includes("kneeling")
    if (needsLowerBody) {
      const lowerBodyShots = mainShots.filter((sVal: string) => {
        const sl = sVal.toLowerCase()
        return sl.includes("mid-thigh") || sl.includes("full body")
      })
      if (lowerBodyShots.length > 0) mainShots = lowerBodyShots
    }

    formState.shot_type = pickRandomDifferent(mainShots, formState.shot_type)
  }

  // 联动构图法则 (composition)：优先从非死板居中的动态构图法则（三分法、视线留白、前景虚化、对角线、黄金螺旋等）中随机抽取
  const allComps = deps.compositionOptions.map(c => c.value).filter(Boolean)
  if (allComps.length > 0) {
    const dynamicComps = allComps.filter(
      c => !c.toLowerCase().includes("center balanced")
    )
    const compPool =
      dynamicComps.length > 0 && Math.random() < 0.85 ? dynamicComps : allComps
    formState.composition = pickRandomDifferent(compPool, formState.composition)
  }

  const shotLower = (formState.shot_type || "").toLowerCase()
  const isFullBodySelected = shotLower.includes("full body")
  const isRecliningPose =
    /lying|reclining|prone|supine|chaise|mattress|sheets|pillows|sofa|rug/i.test(
      pLower
    )

  const allRatios = (deps.globalConfig?.aspect_ratios || [])
    .map((r: any) => r?.value)
    .filter(Boolean)
  if (allRatios.length > 0) {
    let compatibleRatios = allRatios
    if (isFullBodySelected && !isRecliningPose) {
      // 站立全身照严格匹配竖屏画幅 (3:4, 2:3, 4:5, 9:16)，彻底杜绝 16:9 / 21:9 超宽横屏导致切脚或人物缩成火柴人
      const verticalRatios = allRatios.filter((r: string) =>
        ["3:4", "2:3", "4:5", "9:16"].includes(r)
      )
      if (verticalRatios.length > 0) compatibleRatios = verticalRatios
    } else if (isRecliningPose) {
      // 卧姿/斜倚姿态兼容竖屏与电影横屏 (3:4, 2:3, 4:5, 4:3, 16:9)
      const reclineRatios = allRatios.filter((r: string) =>
        ["3:4", "2:3", "4:5", "4:3", "16:9"].includes(r)
      )
      if (reclineRatios.length > 0) compatibleRatios = reclineRatios
    } else {
      // 半身/七分身优先匹配经典人像画幅 (排除极端 21:9)
      const portraitRatios = allRatios.filter((r: string) => r !== "21:9")
      if (portraitRatios.length > 0) compatibleRatios = portraitRatios
    }
    formState.aspect_ratio = pickRandomDifferent(
      compatibleRatios,
      formState.aspect_ratio
    )
  }

  // ==================== Step 5: 联动机位高度 (camera_height) 与人物朝向 (camera_direction) ====================
  if (pLower.includes("from a high angle") || pLower.includes("overhead")) {
    formState.camera_height = "Overhead"
  } else if (isFullBodySelected && !isRecliningPose) {
    // 站立全身照以平视为主 (65%)、腰腹微仰为辅 (35%)
    formState.camera_height = Math.random() < 0.65 ? "Eye-Level" : "Low-Angle"
  } else {
    // 日常抓拍以平视为主 (60%)，温和穿插腰腹微仰与抬手微俯
    const r = Math.random()
    formState.camera_height = r < 0.6 ? "Eye-Level" : r < 0.82 ? "Low-Angle" : "Overhead"
  }

  if (
    pLower.includes("over her shoulder") ||
    pLower.includes("over-shoulder") ||
    pLower.includes("over one shoulder") ||
    pLower.includes("glance back")
  ) {
    // 回眸优先于纯背：避免「from behind + glancing back」被误判为完全背影
    formState.camera_direction = "Over-Shoulder"
  } else if (
    pLower.includes("from behind") ||
    pLower.includes("back-facing") ||
    pLower.includes("back squared") ||
    pLower.includes("back to the camera")
  ) {
    formState.camera_direction = "Back-Facing"
  } else if (pLower.includes("45-degree") || pLower.includes("three-quarter")) {
    formState.camera_direction = "Three-Quarter"
  } else if (pLower.includes("90-degree") || pLower.includes("side-profile")) {
    formState.camera_direction = "Side-Profile"
  } else if (
    pLower.includes("facing the camera directly") ||
    pLower.includes("facing forward")
  ) {
    formState.camera_direction = "Front-Facing"
  } else {
    formState.camera_direction = pickRandomDifferent(
      ["Three-Quarter", "Front-Facing", "Side-Profile", "Over-Shoulder", "Back-Facing"],
      formState.camera_direction
    )
  }

  // 按当前/随机后的方向收敛：Back 过滤强正面手势姿态，Over 优先回眸/侧身/通用姿态
  const chosenTier = resolveViewTier(formState.camera_direction)
  const isStrongFrontPose = isStrongFrontPoseText
  if (chosenTier === "pure_back" && isStrongFrontPose(formState.pose || "")) {
    const backPoses = deps.allPoseOpts.filter(v => !isStrongFrontPose(v))
    if (backPoses.length > 0) {
      formState.pose = pickRandomDifferent(backPoses, formState.pose)
    }
  } else if (chosenTier === "over_shoulder" && !isStrongFrontPose(formState.pose || "")) {
    const overPreferred = compatiblePoses.filter(v =>
      /over\s+(?:one|her|the)\s+shoulder|over[-\s]shoulder|glance\s+back|side[-\s]profile|90-degree|three-quarter/i.test(
        v
      )
    )
    if (overPreferred.length > 0 && !overPreferred.includes(formState.pose)) {
      formState.pose = pickRandomDifferent(overPreferred, formState.pose)
    }
  }

  // Step 5.5: 按当前妆容与朝向智能联动自然微表情
  const isMoodyMakeup = /\b(tear-stained|crying|soft gothic)\b/i.test(formState.makeup || "")
  if (isMoodyMakeup) {
    formState.expression = ""
  } else if (chosenTier === "pure_back") {
    // 纯背影无面部可见，不叠加正面表情，避免无意义正脸情绪冲突
    formState.expression = ""
  } else {
    const exprPool = EXPRESSION_OPTIONS.map(e => e.value).filter(Boolean)
    let compatibleExprs = exprPool
    if (formState.camera_direction === "Side-Profile") {
      compatibleExprs = exprPool.filter(v => /\b(off-camera|away from the lens|neutral|smile)\b/i.test(v))
    } else if (chosenTier === "over_shoulder") {
      compatibleExprs = exprPool.filter(v =>
        /\b(off-camera|away from the lens|glance|over the shoulder|neutral|smile)\b/i.test(v)
      )
    }
    formState.expression = pickRandomDifferent(
      compatibleExprs.length > 0 ? compatibleExprs : exprPool,
      formState.expression
    )
  }

  // ==================== Step 6: 联动左栏 03 光学、相机、胶片（严格跳过 makeup / body_type / cup_size） ====================
  const lockedSlots = new Set(["makeup", "body_type", "cup_size"])
  const isNightScene =
    /night|midnight|speakeasy|jazz bar|fireplace|neon|candle|alley|ballroom|cabaret|opera|foyer|chandelier|study|library|dressing salon|bathroom|bathtub|dark/i.test(
      scLower
    )
  const isRainyScene = /rainy|rain-streaked|misty rain/i.test(scLower)
  const isTreelessOutdoor =
    /desert|dune|beach|ocean|infinity pool|overwater|santorini|sundeck|yacht|rooftop|tennis|court|avenue/i.test(
      scLower
    )

  deps.regularSlots.forEach(({ key, slot }) => {
    if (lockedSlots.has(key) || slot?.disabled) return
    const opts = slot?.options || []
    const allValues: string[] = []
    if (opts.length > 0 && "options" in opts[0]) {
      opts.forEach((g: any) => {
        ; (g.options || []).forEach((o: any) => {
          if (!o?.disabled && o?.value) allValues.push(o.value)
        })
      })
    } else {
      opts.forEach((o: any) => {
        if (!o?.disabled && o?.value) allValues.push(o.value)
      })
    }
    if (allValues.length === 0) return

    let filteredValues = allValues

    if (key === "lighting") {
      if (isNightScene) {
        const nightLights = allValues.filter(v => {
          const vl = v.toLowerCase()
          return (
            !vl.includes("noon") &&
            !vl.includes("overcast") &&
            !vl.includes("through leaves") &&
            !vl.includes("sunlight") &&
            !vl.includes("golden hour") &&
            !vl.includes("god rays")
          )
        })
        if (nightLights.length > 0) filteredValues = nightLights
      } else if (isRainyScene) {
        const rainyLights = allValues.filter(v => {
          const vl = v.toLowerCase()
          return (
            !vl.includes("noon") &&
            !vl.includes("sunlight") &&
            !vl.includes("golden hour") &&
            !vl.includes("through leaves") &&
            !vl.includes("god rays")
          )
        })
        if (rainyLights.length > 0) filteredValues = rainyLights
      } else if (isTreelessOutdoor) {
        const openLights = allValues.filter(v => {
          const vl = v.toLowerCase()
          return !vl.includes("through leaves") && !vl.includes("softbox")
        })
        if (openLights.length > 0) filteredValues = openLights
      }
    }

    formState[key] = pickRandomDifferent(filteredValues, formState[key])
  })

  deps.onAfterRandomize()
}

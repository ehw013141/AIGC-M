import { describe, it, expect } from "vitest"
import { getBuilder } from "../src/prompt/builders/registry"
import { cinemaSetBuilder, stripLowerBodyForCutIn } from "../src/prompt/builders/cinemaSet"
import type { BuildContext } from "../src/prompt/builders/types"

/** 片场实拍内联夹具（不依赖真实包） */
const SYLVANAS_ATTIRE =
  "A live-action fantasy film frame of a dark ranger in a fitted dark purple-black wrought-iron embossed cuirass with sharply flared spiked pauldrons, a slim dark-grey leather waist-belt over fitted leather leggings and tall boots, a weathered torn deep-violet hooded cloak, a recurve shadow longbow and quiver at her back, and cold silver-white hair; the contoured plate cuirass follows her natural upper torso silhouette cleanly."

const JAINA_ATTIRE =
  "A live-action fantasy film frame of a young archmage in a fitted deep-violet and pure-white heavy brocade girdled robe, a high-necked corset-laced tailored bodice cinching the waist over a floor-length woven skirt, sculptural openwork gilded pauldrons framing the shoulders, a gilded clavicle clasp-belt across the collarbone, and a gilded ancient-wood staff crowned with a glowing deep-blue crystal; the tailored bodice follows her natural upper torso silhouette cleanly."

const WOW_POSE =
  "Mid-cast with one arm thrust forward and the other drawn back, a jagged chain of brilliant violet-white electrical arcs leaping between the hands and the metal shoulder armor; gaze cast off-frame, the eyes clearly directed away from the lens."

const SYLVANAS_ATTIRE_UNTRIMMED = SYLVANAS_ATTIRE.replace(
  /; the contoured plate cuirass follows her natural upper torso silhouette cleanly\.$/,
  ""
)

const COMMON_POSE =
  "Pausing in the wind, one hand resting on a gilded runic staff shaft while the other hangs relaxed, shoulders squared, chin slightly lowered, gaze cast off-frame."

/** nibelung 原 value（含低机位仰拍 + 地面远景，cut_in 必须清洗掉） */
const NIBELUNG_POSE =
  "Low camera angle looking up as the Valkyrie lifts in an open, extended upward invocation, one hand raised high bearing a slender radiant lance of searing-white overexposed core wrapped in pale-blue ionized sacred light — a single luminous energy lance only; intense cold-white light sweeps across her upturned profile and the curved polished-silver cuirass; dozens of pure-white feathers with real downy barb texture and cool-blue subsurface scattering spiral slowly down through the updraft, the nearest feathers out of focus with true motion blur, faint energy-lifted dust and haze swirling over a distant temple terrace below; gaze cast off-frame, the eyes clearly directed away from the lens."

/** nibelung 的 pose_cut_in（肩上安全语义，真实 JSON cut_in_value） */
const NIBELUNG_CUT_IN =
  "head-and-shoulder framed, her raised hand entering at the upper frame edge trailing a slender radiant lance of searing-white energy, ribbons of pale-blue ionized light surging around her shoulders and pauldrons, sacred light blooming at her palm and framing edge, the nearest white feathers blurred in the extreme foreground, her eyes locked off-frame."

const EXPRESSION_WITH_CAMERA =
  "warm unforced closed-lip smile with gentle cheek lift and lively approachable gaze toward the camera"

const LOWER_BODY_TOKENS = /\b(?:skirts?|leggings|trousers|pants|boots?|lower garment|greaves|knees?|calves?|calf|hems?)\b/i

const makeCtx = (overrides: Record<string, unknown> = {}, hasImages = false): BuildContext => ({
  styleId: "photography",
  manifest: { id: "fantasy_cinema" },
  assets: {},
  hasImages,
  renderProfile: "cinema_set",
  form: {
    shot_type:
      "full body shot, head-to-toe framing, entire figure and footwear clearly visible and grounded on the floor",
    clothing: SYLVANAS_ATTIRE,
    pose: WOW_POSE,
    scene: "A storm-lashed stone rampart above a burning battlefield at dusk",
    expression: EXPRESSION_WITH_CAMERA,
    body_type:
      "soft feminine East Asian physique with slim-to-soft arms, a narrow tapered waist, and softly rounded hips",
    cup_size: "medium-full, natural bust volume",
    cinema_optics: "epic_35mm",
    hero_shot: "none",
    realism_mode: "candid",
    environmental_traces: { items: [], intensity: "subtle" },
    ...overrides,
  },
})

const paragraphs = (prompt: string): string[] => prompt.split("\n\n")

describe("cinema_set 分发", () => {
  it("renderProfile === 'cinema_set' 返回 cinemaSetBuilder", () => {
    expect(getBuilder("photography", "cinema_set").id).toBe("cinema")
  })

  it("缺省 renderProfile 回落写真引擎", () => {
    expect(getBuilder("photography").id).toBe("photography")
    expect(getBuilder("photography", undefined).id).toBe("photography")
    expect(getBuilder("photography", "other_profile").id).toBe("photography")
  })

  it("builder 身份与版本", () => {
    expect(cinemaSetBuilder.id).toBe("cinema")
    expect(cinemaSetBuilder.version).toBe("1.0.0-cinema")
  })
})

describe("Cut-In 下装剥离", () => {
  it("stripLowerBodyForCutIn 剔除 Sylvanas 的 leggings / boots", () => {
    const out = stripLowerBodyForCutIn(SYLVANAS_ATTIRE)
    expect(out.toLowerCase()).not.toContain("leggings")
    expect(out.toLowerCase()).not.toContain("boots")
    // 上装/披风不得连带丢失
    expect(out.toLowerCase()).toContain("cuirass")
    expect(out.toLowerCase()).toContain("cloak")
  })

  it("stripLowerBodyForCutIn 剔除 Jaina 的 floor-length skirt", () => {
    const out = stripLowerBodyForCutIn(JAINA_ATTIRE)
    expect(out.toLowerCase()).not.toContain("skirt")
    expect(out.toLowerCase()).toContain("bodice")
  })

  it("Cut-In 全量 prompt 正文不含任何下装/腿部 token", () => {
    const result = cinemaSetBuilder.build(
      makeCtx({ hero_shot: "cut_in", clothing: SYLVANAS_ATTIRE })
    )
    expect(LOWER_BODY_TOKENS.test(result.prompt)).toBe(false)
    expect(result.prompt).toContain(
      "Crop close at the upper chest and sculpted shoulder armor; the frame closes within the upper torso so no lower-body region enters the shot."
    )
  })

  it("Cut-In 非 Cut-In 的其他机位允许保留套组原始下装描述", () => {
    const result = cinemaSetBuilder.build(makeCtx({ hero_shot: "none" }))
    expect(result.prompt.toLowerCase()).toContain("leggings")
  })

  it("Cut-In 时 scene 的下装词也被剥离，非 Cut-In 保留", () => {
    const scene =
      "A ruined courtyard where broken boots and tangled legs of fallen banners lie on the wet stone, cold fog drifting through the arches"
    const cutIn = cinemaSetBuilder.build(
      makeCtx({ hero_shot: "cut_in", clothing: SYLVANAS_ATTIRE, scene })
    )
    expect(LOWER_BODY_TOKENS.test(cutIn.prompt)).toBe(false)
    expect(cutIn.prompt.toLowerCase()).not.toMatch(/\blegs?\b/)
    const normal = cinemaSetBuilder.build(makeCtx({ hero_shot: "none", scene }))
    expect(normal.prompt.toLowerCase()).toContain("boots")
  })
})

describe("hero_shot 文案锚点", () => {
  it("wide_hero 含 24mm / 1-125s / forced perspective", () => {
    const result = cinemaSetBuilder.build(makeCtx({ hero_shot: "wide_hero" }))
    expect(result.prompt).toContain("24mm")
    expect(result.prompt).toContain("1/125s")
    expect(result.prompt.toLowerCase()).toContain("forced perspective")
  })

  it("cut_in 含 Dutch / 双 catchlight / 锁画外", () => {
    const result = cinemaSetBuilder.build(
      makeCtx({ hero_shot: "cut_in", pose: COMMON_POSE })
    )
    expect(result.prompt).toContain("Dutch")
    expect(result.prompt.toLowerCase()).toMatch(/\btwin (?:bright )?catchlights\b/)
    expect(result.prompt).toContain("directed away from the lens")
  })

  it("hero_shot=none 不加荷兰角/强透视", () => {
    const result = cinemaSetBuilder.build(makeCtx({ hero_shot: "none" }))
    expect(result.prompt).not.toContain("Dutch")
    expect(result.prompt.toLowerCase()).not.toContain("forced perspective")
  })
})

describe("视线朝向清洗", () => {
  it("默认含 toward the camera 的表情被改写为锁画外，且无镜头接触措辞", () => {
    const result = cinemaSetBuilder.build(makeCtx())
    expect(result.prompt.toLowerCase()).toContain("directed away from the lens")
    expect(result.prompt.toLowerCase()).not.toContain("at the camera")
    expect(result.prompt.toLowerCase()).not.toContain("eye contact")
    expect(result.prompt.toLowerCase()).not.toContain("looking into the lens")
    expect(result.prompt.toLowerCase()).not.toContain("toward the camera")
  })
})

describe("体型 / 罩杯透传", () => {
  it("body_type 与 cup_size 各写各维度，且正文无 flat 词", () => {
    const result = cinemaSetBuilder.build(
      makeCtx({ clothing: SYLVANAS_ATTIRE_UNTRIMMED })
    )
    expect(result.prompt).toContain("soft feminine physique")
    expect(result.prompt).toContain("slim-to-soft arms")
    expect(result.prompt).toContain("natural medium bust")
    expect(/\bflat/i.test(result.prompt)).toBe(false)
  })

  it("套组 value 已含胸甲贴合句时不重复堆叠", () => {
    const result = cinemaSetBuilder.build(makeCtx({ clothing: SYLVANAS_ATTIRE }))
    expect(result.prompt).not.toContain("meeting the waist with clean structural seam lines")
  })

  it("无 cup_size 时不堆叠胸甲剪裁句", () => {
    const result = cinemaSetBuilder.build(makeCtx({ cup_size: "" }))
    expect(result.prompt).not.toContain("meeting the waist with clean structural seam lines")
  })

  it("body_type 整句只在 Shot & Optics 出现一次，胸甲句改用中性指代", () => {
    const tailored = cinemaSetBuilder.build(makeCtx({ clothing: SYLVANAS_ATTIRE }))
    const untrimmed = cinemaSetBuilder.build(
      makeCtx({ clothing: SYLVANAS_ATTIRE_UNTRIMMED })
    )
    for (const result of [tailored, untrimmed]) {
      const hits = result.prompt.match(/soft feminine physique/g) ?? []
      expect(hits.length).toBe(1)
      expect(result.prompt).not.toContain("Built for her soft feminine")
    }
    expect(untrimmed.prompt).toContain("Built for her frame:")
  })
})

describe("锁脸防欧化", () => {
  it("hasImages 时输出锁脸句", () => {
    const result = cinemaSetBuilder.build(makeCtx({}, true))
    expect(result.prompt).toContain("reference image")
    expect(result.prompt).toContain("eye shape")
    expect(result.prompt).toContain("East Asian bone structure")
    expect(result.prompt.toLowerCase()).toContain("visible pores")
  })

  it("无参考图时不出锁脸句", () => {
    const result = cinemaSetBuilder.build(makeCtx({}, false))
    expect(result.prompt).not.toContain("reference image")
    expect(result.prompt).not.toContain("eye shape")
  })
})

describe("BANNED_TOKEN_SCRUB 全量过滤", () => {
  it("污染输入被清洗，正文不残留禁词", () => {
    const result = cinemaSetBuilder.build(
      makeCtx({
        clothing: `${SYLVANAS_ATTIRE} shot as an iPhone selfie in a mirror, cosplay armor, masterpiece 8k photorealistic cinematic letterbox black bars`,
        scene: "a neon street with black bars and letterbox framing",
      })
    )
    const body = result.prompt.toLowerCase()
    expect(body).not.toMatch(/\biphone\b/)
    expect(body).not.toMatch(/\bsmartphone\b/)
    expect(body).not.toMatch(/\bselfie\b/)
    expect(body).not.toMatch(/\bmirror\b/)
    expect(body).not.toMatch(/\bcosplay\b/)
    expect(body).not.toMatch(/\bmasterpiece\b/)
    expect(body).not.toMatch(/\b8k\b/)
    expect(body).not.toMatch(/\bphotorealistic\b/)
    expect(body).not.toMatch(/\bcinematic\b/)
    expect(body).not.toMatch(/letterbox/)
    expect(body).not.toMatch(/black bars/)
  })
})

describe("五段式结构", () => {
  it("输出五段且顺序固定、各段非空", () => {
    const result = cinemaSetBuilder.build(makeCtx())
    const paras = paragraphs(result.prompt)
    expect(paras.length).toBe(5)
    expect(paras[0].startsWith("Shot & Optics: ")).toBe(true)
    expect(paras[1].startsWith("Attire & Physique: ")).toBe(true)
    expect(paras[2].startsWith("Pose & Ultimate VFX: ")).toBe(true)
    expect(paras[3].startsWith("Scene & Dramatic Light: ")).toBe(true)
    expect(paras[4].startsWith("Hard Boundaries: ")).toBe(true)
    for (const para of paras) {
      expect(para.replace(/^[^:]+:\s*/, "").trim().length).toBeGreaterThan(0)
    }
  })

  it("物理真甲 / 魔法光 / 满画幅三条硬边界在正文", () => {
    const result = cinemaSetBuilder.build(makeCtx())
    expect(result.prompt.toLowerCase()).toContain("physically forged")
    expect(result.prompt.toLowerCase()).toContain("volumetric in-scene illumination")
    expect(result.prompt.toLowerCase()).toContain("no matte bars")
    expect(result.negative).toContain("letterbox")
  })
})

const BANNED_OUTPUT_RE =
  /\b(?:weapons?|swords?|blades?|spears?|axe|daggers?|kills?|killing|murderous|blood|bloody|carv(?:e|es|ing)|rak(?:e|es|ing)|pierces?|impales?|charges?|crushed|blazing|young|crack(?:s|ed|ing)?)\b/i

describe("Cut-In 低机位/远景地面词去冲突（nibelung）", () => {
  it("提供 pose_cut_in 时改用肩上安全语义，无低机位/凌空/远景地面残留", () => {
    const result = cinemaSetBuilder.build(
      makeCtx({
        pose: NIBELUNG_POSE,
        pose_cut_in: NIBELUNG_CUT_IN,
        hero_shot: "cut_in",
        clothing: SYLVANAS_ATTIRE,
      })
    )
    const body = result.prompt.toLowerCase()
    expect(body).not.toContain("rises midair")
    expect(body).not.toContain("temple far below")
    expect(body).not.toContain("low camera angle")
    expect(body).toContain("head-and-shoulder")
    expect(body).toContain("radiant lance")
  })

  it("缺省 pose_cut_in 时走兜底清洗，同样剔除低机位与地面远景", () => {
    const result = cinemaSetBuilder.build(
      makeCtx({
        pose: NIBELUNG_POSE,
        pose_cut_in: "",
        hero_shot: "cut_in",
        clothing: SYLVANAS_ATTIRE,
      })
    )
    const body = result.prompt.toLowerCase()
    expect(body).not.toContain("rises midair")
    expect(body).not.toContain("temple far below")
    expect(body).not.toContain("low camera angle")
    expect(body).not.toContain("temple terrace below")
    // 核心施法动作应保留，证明清洗是定向而非整段丢弃
    expect(body).toContain("invocation")
  })
})

describe("Cut-In 体量安全", () => {
  it("即使 attire 已含合身句，cut_in 仍追加上半身专属体量句且不出现腰线短语", () => {
    const result = cinemaSetBuilder.build(
      makeCtx({ hero_shot: "cut_in", clothing: SYLVANAS_ATTIRE })
    )
    const body = result.prompt.toLowerCase()
    expect(body).not.toContain("below the waistline")
    expect(result.prompt).not.toContain(
      "meeting the waist with clean structural seam lines"
    )
    expect(
      body.includes("shoulder pauldrons") || body.includes("upper-chest")
    ).toBe(true)
  })
})

describe("安全词不被禁词清洗误伤", () => {
  it("relaxed / skill / staff / bow / arrow / halberd / sacred / searing / pauldron / quiver 原样保留", () => {
    const clothing =
      "A live-action fantasy film frame of a ranger mid-scene, her body relaxed and easy, sparring skill shown through steady hands, a gilded staff planted beside her, an elven bow and a nocked arrow ready, a great halberd leaning near, sacred runes and searing-white light coiling off a curved pauldron, and a full quiver at her back."
    const result = cinemaSetBuilder.build(
      makeCtx({ clothing, hero_shot: "none", cinema_optics: "gritty_location" })
    )
    const body = result.prompt.toLowerCase()
    for (const safe of [
      "relaxed",
      "skill",
      "staff",
      "bow",
      "arrow",
      "halberd",
      "sacred",
      "searing",
      "pauldron",
      "quiver",
    ]) {
      expect(body).toContain(safe)
    }
  })
})

describe("编译输出无禁用词（代表夹具全档位）", () => {
  const optics: Array<"epic_35mm" | "anamorphic_blockbuster" | "gritty_location"> = [
    "epic_35mm",
    "anamorphic_blockbuster",
    "gritty_location",
  ]
  const heroShots: Array<"none" | "cut_in" | "wide_hero"> = ["none", "cut_in", "wide_hero"]

  it("Sylvanas / Jaina × 3 光学 × 3 机位：正文与 negative 均无禁用词", () => {
    const failures: string[] = []
    for (const attire of [SYLVANAS_ATTIRE, JAINA_ATTIRE]) {
      for (const cinema_optics of optics) {
        for (const hero_shot of heroShots) {
          const result = cinemaSetBuilder.build(
            makeCtx({ clothing: attire, pose: NIBELUNG_POSE, cinema_optics, hero_shot })
          )
          const body = result.prompt.toLowerCase()
          const hit = body.match(BANNED_OUTPUT_RE)
          if (hit) failures.push(`${cinema_optics}/${hero_shot}: ${hit[0]}`)
          if (body.includes("iphone")) failures.push(`${cinema_optics}/${hero_shot}: iphone`)
          const negHit = result.negative.toLowerCase().match(BANNED_OUTPUT_RE)
          if (negHit) failures.push(`neg ${cinema_optics}/${hero_shot}: ${negHit[0]}`)
          if (body.includes("below the waistline")) {
            failures.push(`${cinema_optics}/${hero_shot}: below the waistline`)
          }
        }
      }
    }
    expect(failures).toEqual([])
  })
})

/* ==================== P-FC2.2：全景别体量透传 + wide_hero 光学解耦 ==================== */

const FREYA_ATTIRE =
  "An ivory-white and champagne-gold heavy silk high-couture gown battle-dress, fine gold-and-silver openwork chest ornament and matching armlets over a tailored fitted bodice following her natural upper torso silhouette cleanly and flowing into a long draped silk gown with soft ribbon-like folds, long softly wavy golden hair; delicate radiant elegance kept entirely in soft silk and fine openwork metal trim, with no heavy steel shoulder plates and no metal hip armor."

const D_CUP = "generous, high-volume bust with pronounced forward projection"

/** 高处微侧身远望画外：无施法手势 / 光枪 / 火星 */
const HIGH_VANTAGE_POSE =
  "Standing at a high vantage, turned slightly to one side and gazing off-frame toward the horizon, her weight settled and posture calm."

describe("P-FC2.2 全景别体量透传（D 档合身 attire）", () => {
  const cases: Array<{
    hero_shot: "none" | "wide_hero" | "cut_in"
    shot_type: string
    label: string
  }> = [
    {
      hero_shot: "none",
      shot_type: "full body shot, head-to-toe framing, entire figure grounded on the floor",
      label: "标准全身",
    },
    {
      hero_shot: "wide_hero",
      shot_type: "full body shot, head-to-toe framing, entire figure grounded on the floor",
      label: "wide_hero",
    },
    {
      hero_shot: "cut_in",
      shot_type: "close-up, tight framing from the shoulders up",
      label: "cut_in",
    },
  ]

  it("标准全身 / wide_hero / cut_in 三者均含 broad 立体体量语义", () => {
    for (const { hero_shot, shot_type, label } of cases) {
      const result = cinemaSetBuilder.build(
        makeCtx({ cup_size: D_CUP, clothing: FREYA_ATTIRE, hero_shot, shot_type })
      )
      const body = result.prompt.toLowerCase()
      expect(body, `${label} 缺 fuller bust`).toContain("fuller bust")
      expect(body, `${label} 缺 rounded convex`).toContain("rounded convex")
    }
  })

  it("合身 attire 三机位均不再追加腰线接缝句", () => {
    for (const { hero_shot, shot_type, label } of cases) {
      const result = cinemaSetBuilder.build(
        makeCtx({ cup_size: D_CUP, clothing: FREYA_ATTIRE, hero_shot, shot_type })
      )
      expect(
        result.prompt,
        `${label} 仍出现腰线接缝句`
      ).not.toContain("meeting the waist with clean structural seam lines")
    }
  })

  it("cut_in 仍无任何下半身 / 腿部 token", () => {
    const result = cinemaSetBuilder.build(
      makeCtx({
        cup_size: D_CUP,
        clothing: FREYA_ATTIRE,
        hero_shot: "cut_in",
        shot_type: "close-up, tight framing from the shoulders up",
      })
    )
    expect(LOWER_BODY_TOKENS.test(result.prompt)).toBe(false)
  })
})

describe("P-FC2.2 wide_hero 光学解耦 + 接地防脚崩", () => {
  const result = cinemaSetBuilder.build(
    makeCtx({ clothing: SYLVANAS_ATTIRE, pose: HIGH_VANTAGE_POSE, hero_shot: "wide_hero" })
  )

  it("不含 staff / lance / casting palm / sparks / splashes", () => {
    const body = result.prompt.toLowerCase()
    for (const banned of ["staff", "lance", "casting palm", "sparks", "splashes"]) {
      expect(body, `wide_hero 仍含 ${banned}`).not.toContain(banned)
    }
  })

  it("仍保留 24mm / 1-125s / forced perspective 与接地句", () => {
    expect(result.prompt).toContain("24mm")
    expect(result.prompt).toContain("1/125s")
    expect(result.prompt.toLowerCase()).toContain("forced perspective")
    expect(result.prompt.toLowerCase()).toContain("footing stays grounded")
  })
})

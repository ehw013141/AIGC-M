import { describe, it, expect } from "vitest"
import {
  compileModularWardrobe,
  resolveAtomicSuppression,
  ATOMIC_LOCK_REASON,
  type ModularWardrobeSelection,
  type WardrobeItem,
} from "../src/prompt/builders/photography/wardrobe"
import { photographyBuilder } from "../src/prompt/builders/photography/index"
import { lintPrompt, type LintContext } from "../src/prompt/lint"
import { randomizeModularWardrobeSlots } from "../src/utils/smartRandomizer"
import type { BuildContext } from "../src/prompt/builders/types"

/* ==========================================================================
 * ENG-1：atomic 一体件互斥 / set.value 保真 / dormant 守卫 / 鞋履去重
 *
 * 已拍板语义：
 *  - randomizer 抽取前清空 set_value 与套组级 atomic_set/replaces_slots；
 *  - hydrateSet 对所有套装（含非 atomic）写 set_value。
 *
 * 夹具取自真实资产：
 *  - api/data/packs/sport_ballet|anime_cosplay|intimate_boudoir/wardrobe.json 的 atomic 实件
 *  - api/data/packs/urban_chic/sets.json 的真实 set.value 文案
 * ========================================================================== */

// ---- 真实 set.value：intimate_boudoir（含 vacuum-fitted 原词 + accessorized 从句）----
const IB_SET_VALUE =
  "vacuum-fitted crimson-black high-gloss molded latex bodysuit with a deep sweetheart neckline and high-cut French leg line, mirror-like specular highlights tracing the exact 3D hemisphere of the bust and narrow waist indentation; accessorized with a polished chrome collar choker and matching metallic wrist cuffs"

// ---- 真实 set.value：urban_chic（正文已含 over-the-knee boots 鞋履 token）----
const UC_SHEER_SET_VALUE =
  "fitted black semi-sheer mesh-paneled long-sleeve top, cinched by a black sheer Chantilly-lace lace-up shaping corset-belt half-skirt worn as an apron overlay, connected to black garter-belt-clipped vintage Chantilly lace thigh-high stockings; finished with black high-gloss patent-leather pointed-toe stiletto over-the-knee boots with a slim stiletto heel"

// ---- 真实 atomic 实件（承载槽 inner_top）----
const SB_BALLET_ATOMIC: WardrobeItem = {
  id: "sb_in_ballet_wrap_backless_bodysuit",
  label: "芭蕾风交叉绑带露背形体连体衣",
  value:
    "dusty-rose brushed nylon-spandex ballet wrap leotard with a deep scooped neckline and thin satin ribbon ties that crisscross snugly under the bust to cinch the ribcage, paired with a sheer chiffon wrap mini-skirt; accessorized with dainty pearl ear studs, a satin hair bow, and a delicate rose-gold collarbone chain",
  atomic_set: true,
  replaces_slots: ["bottom"],
}

const AC_MATT_ATOMIC: WardrobeItem = {
  id: "ac_in_matte_leather_cyber_tactical",
  label: "哑光机能皮革赛博战术连体战衣",
  value:
    "matte black technical leather bodysuit with ripstop fabric panels and reinforced seams, molded shoulder guards and utility straps, antique brass zippers and small steel buckles, fitted waist and articulated knees, subtle scuffing and dust along the edges",
  atomic_set: true,
  replaces_slots: ["bottom", "outerwear"],
}

const IB_ATOMIC: WardrobeItem = {
  id: "ib_in_liquid_latex_high_cut_bodysuit",
  label: "镜面液态乳胶高叉连体衣",
  value: IB_SET_VALUE,
  atomic_set: true,
  replaces_slots: ["bottom", "outerwear"],
}

// ---- 真实鞋履实件（urban_chic）----
const BOOTS_FOOTWEAR: WardrobeItem = {
  id: "foot_leather_boots",
  label: "黑色修身小牛皮及膝长靴",
  value: "fitted matte-black calfskin knee-high heeled boots",
  meta: { style: "edgy" },
}

const POINTED_MULES_VALUE =
  "black matte leather pointed-toe mules, backless closed toe, 5cm block heel, open heel"

const makeSelection = (
  overrides: Partial<ModularWardrobeSelection> = {}
): ModularWardrobeSelection => ({
  support_mode: "default",
  inner_top: null,
  outerwear: null,
  outerwear_state: "none",
  tuck_state: "auto",
  bottom: null,
  hosiery: null,
  footwear: null,
  accessories: [],
  color_overrides: {},
  ...overrides,
})

const compile = (sel: ModularWardrobeSelection, shotType = "full body shot") =>
  compileModularWardrobe(sel, shotType, "", "", "", "candid")

const BASE_FORM = (overrides: Record<string, any> = {}) => ({
  realism_mode: "candid",
  capture_mode: "third_person",
  aspect_ratio: "3:4",
  image_size: "1.5K",
  shot_type: "full body shot",
  wardrobe_mode: "modular",
  modular_wardrobe: makeSelection(),
  deepseek_prior_override: null,
  composition: "Rule of Thirds",
  body_type: "",
  cup_size: "",
  character_identity: "An East Asian female model",
  face_prompt: "natural human facial micro-asymmetry and realistic bone structure",
  camera_height: "Eye-Level",
  camera_direction: "Front-Facing",
  expression: "",
  unlock_hairstyle: false,
  lens_policy: "suggest",
  prompt_effect: "none",
  clothing: "",
  scene: "a sunlit loft interior",
  lighting: "soft window daylight",
  camera: "",
  pose: "standing relaxed",
  makeup: "",
  ...overrides,
})

const build = (form: Record<string, any>) => {
  const ctx: BuildContext = {
    styleId: "photography",
    form,
    manifest: {},
    assets: {},
    hasImages: false,
  }
  return photographyBuilder.build(ctx)
}

// ==========================================================================
// a. set.value 保真：attireProse 等于 set.value，不逐槽拼接，vacuum-fitted 原词保留
// ==========================================================================
describe("a. set.value 保真", () => {
  it("非空 set_value 时 attireProse 严格等于 set.value，stale 六槽不参与拼接", () => {
    const staleBottom: WardrobeItem = { id: "legacy_bottom", value: "LEGACY_BOTTOM_SHOULD_NOT_APPEAR" }
    const staleOuter: WardrobeItem = { id: "legacy_outer", value: "LEGACY_OUTER_SHOULD_NOT_APPEAR" }
    const sel = makeSelection({
      inner_top: IB_ATOMIC,
      bottom: staleBottom,
      outerwear: staleOuter,
      set_value: IB_SET_VALUE,
    })
    const res = compile(sel)

    // 整段保真：不逐槽 parts.join
    expect(res.attireProse).toBe(IB_SET_VALUE)
    expect(res.attireProse).toContain("vacuum-fitted")
    expect(res.attireProse).not.toContain("LEGACY_BOTTOM_SHOULD_NOT_APPEAR")
    expect(res.attireProse).not.toContain("LEGACY_OUTER_SHOULD_NOT_APPEAR")
    expect(res.attireProse).not.toMatch(/She wears a/i)
  })

  it("set_value 镜像进 clothing 时不被 safeClothing 软化（vacuum-fitted 原词保留）", () => {
    const form = BASE_FORM({
      clothing: IB_SET_VALUE,
      modular_wardrobe: makeSelection({
        inner_top: IB_ATOMIC,
        set_value: IB_SET_VALUE,
        atomic_set: true,
        replaces_slots: ["bottom", "outerwear"],
      }),
    })
    const res = build(form)
    // 反静默降级：原词保留，绝不软化为 closely fitted
    expect(res.prompt).toContain("vacuum-fitted")
    expect(res.prompt).not.toContain("closely fitted")
  })
})

// ==========================================================================
// b. atomic 覆盖槽：replaces_slots 槽编译忽略，occlusionMap 写 occluded + 锁定文案
// ==========================================================================
describe("b. atomic 覆盖槽", () => {
  it("replaces_slots 槽被标记 occluded（锁定原因），且绝不 visible", () => {
    const sel = makeSelection({
      inner_top: SB_BALLET_ATOMIC,
      bottom: { id: "legacy_bottom", value: "LEGACY_BOTTOM_SHOULD_NOT_APPEAR" },
    })
    const res = compile(sel)

    expect(res.occlusionMap.bottom.status).toBe("occluded")
    expect(res.occlusionMap.bottom.reason_zh).toBe(ATOMIC_LOCK_REASON)
    expect(res.occlusionMap.bottom.reason_zh).toBe("由一体件覆盖占用，独立单品锁定")
    expect(res.occlusionMap.bottom.status).not.toBe("visible")
    // 承载槽仍可见，独立下装文本被忽略，不进正文
    expect(res.occlusionMap.inner_top.status).toBe("visible")
    expect(res.attireProse).not.toContain("LEGACY_BOTTOM_SHOULD_NOT_APPEAR")
  })

  it("多槽接管（bottom + outerwear）两槽同时 occluded", () => {
    const sel = makeSelection({
      inner_top: AC_MATT_ATOMIC,
      bottom: { id: "legacy_bottom", value: "LEGACY_BOTTOM" },
      outerwear: { id: "legacy_outer", value: "LEGACY_OUTER" },
    })
    const res = compile(sel)
    expect(res.occlusionMap.bottom.status).toBe("occluded")
    expect(res.occlusionMap.outerwear.status).toBe("occluded")
    expect(res.occlusionMap.bottom.reason_zh).toBe(ATOMIC_LOCK_REASON)
  })

  it("resolveAtomicSuppression：承载槽自身永不进入 lockedSlots", () => {
    const supp = resolveAtomicSuppression(makeSelection({ inner_top: AC_MATT_ATOMIC }))
    expect(supp.active).toBe(true)
    expect(supp.lockedSlots).toEqual(["bottom", "outerwear"])
    expect(supp.lockedSlots).not.toContain("inner_top")
    expect(supp.reason).toBe(ATOMIC_LOCK_REASON)
  })
})

// ==========================================================================
// c. lint dormant 守卫
// ==========================================================================
describe("c. lint dormant 守卫", () => {
  const baseCtx = (mw: NonNullable<LintContext["modularWardrobe"]>): LintContext => ({
    styleId: "photography",
    wardrobeMode: "modular",
    modularWardrobe: mw,
  })
  const hasIssue = (issues: ReturnType<typeof lintPrompt>, id: string) =>
    issues.some(issue => issue.id === id)

  it("atomic 套装独立槽为空（被接管）但不报「未选主服装」空衣柜告警", () => {
    const mw = {
      inner_top: {
        id: SB_BALLET_ATOMIC.id,
        label: SB_BALLET_ATOMIC.label,
        value: SB_BALLET_ATOMIC.value,
        atomic_set: true,
        replaces_slots: ["bottom"],
      },
      outerwear: null,
      bottom: null,
      set_value: IB_SET_VALUE,
    }
    const issues = lintPrompt("", baseCtx(mw))
    expect(hasIssue(issues, "modular-empty-wardrobe")).toBe(false)
  })

  it("heavy-inner-thin-outer 不因 dormant 旧外套对象假 warn", () => {
    const mw = {
      inner_top: {
        id: "heavy_inner",
        value: "heavy loose knit",
        meta: { thickness: "heavy", fit: "loose" },
        atomic_set: true,
        replaces_slots: ["outerwear"],
      },
      // 旧对象：轻薄外套，已被一体件接管 → 必须休眠，不参与叠穿判定
      outerwear: {
        id: "thin_outer",
        value: "thin outer",
        meta: { thickness: "thin" },
      },
      bottom: null,
      set_value: IB_SET_VALUE,
    }
    const issues = lintPrompt("", baseCtx(mw))
    expect(hasIssue(issues, "heavy-inner-thin-outer")).toBe(false)
  })

  it("对照：非 atomic 时同一叠穿组合照常告警", () => {
    const mw = {
      inner_top: {
        id: "heavy_inner",
        value: "heavy loose knit",
        meta: { thickness: "heavy", fit: "loose" },
      },
      outerwear: {
        id: "thin_outer",
        value: "thin outer",
        meta: { thickness: "thin" },
      },
      bottom: null,
    }
    const issues = lintPrompt("", baseCtx(mw))
    expect(hasIssue(issues, "heavy-inner-thin-outer")).toBe(true)
  })
})

// ==========================================================================
// d. randomizer：清空套组态 + 先抽 inner_top 派生锁定槽
// ==========================================================================
describe("d. randomizer atomic 互斥", () => {
  it("抽取前清空 set_value 与套组级 atomic_set/replaces_slots", () => {
    const mw = makeSelection({
      set_value: "old set prose",
      atomic_set: true,
      replaces_slots: ["bottom"],
    })
    const slots: any = {
      inner_top: [{ id: "plain_top", value: "plain top" }],
      outerwear: [],
      bottom: [],
      hosiery: [],
      footwear: [],
      accessories: [],
    }
    randomizeModularWardrobeSlots(mw, slots, () => 0)
    expect(mw.set_value).toBeNull()
    expect(mw.atomic_set).toBe(false)
    expect(mw.replaces_slots).toEqual([])
  })

  it("命中 atomic inner_top 后 locked 槽（bottom/outerwear）置空，无下装叠加", () => {
    const mw = makeSelection()
    const slots: any = {
      inner_top: [AC_MATT_ATOMIC],
      outerwear: [{ id: "ow", value: "outer" }],
      bottom: [{ id: "bt", value: "bottom" }],
      hosiery: [{ id: "ho", value: "hosiery" }],
      footwear: [{ id: "ft", value: "footwear" }],
      accessories: [{ id: "ac", value: "acc" }],
    }
    randomizeModularWardrobeSlots(mw, slots, () => 0)

    expect(mw.inner_top?.id).toBe(AC_MATT_ATOMIC.id)
    expect(mw.atomic_set).toBe(false)
    // 被一体件接管的独立单品槽一律置空
    expect(mw.bottom).toBeNull()
    expect(mw.outerwear).toBeNull()
    // 无双下装：bottom 单槽即为空，不存在第二条下装
    expect(mw.bottom).toBeNull()
  })
})

// ==========================================================================
// e. backExposed 词境剥离：set.value 含 accessorized with 鞋履词时不误判露背
// ==========================================================================
describe("e. backExposed 词境剥离", () => {
  it("set.value 的 accessorized with 从句含 backless 鞋履词，不得误判露背", () => {
    const setValue =
      `fitted ivory crepe blazer with a tailored waist; accessorized with ${POINTED_MULES_VALUE}`
    const form = BASE_FORM({
      camera_direction: "Back-Facing",
      modular_wardrobe: makeSelection({
        inner_top: { id: "plain_blazer", value: "fitted ivory crepe blazer" },
        set_value: setValue,
      }),
    })
    const res = build(form)
    // 未露背 → 背向中性描述，无裸背措辞
    expect(res.prompt).not.toMatch(/exposed back/i)
    expect(res.prompt).not.toMatch(/Natural unretouched back skin/i)
    expect(res.prompt).toMatch(/Back contours beneath the garment/i)
  })

  it("对照：set.value 正文确有 open back 时才允许裸背表达", () => {
    const setValue =
      "emerald-green bias-cut silk gown with a plunging open back and a long fluid train, fine rolled edges and thin crossing straps"
    const form = BASE_FORM({
      camera_direction: "Back-Facing",
      modular_wardrobe: makeSelection({
        inner_top: { id: "silk_gown", value: "emerald-green bias-cut silk gown" },
        set_value: setValue,
      }),
    })
    const res = build(form)
    expect(res.prompt).toMatch(/exposed back/i)
    expect(res.prompt).toMatch(/Natural unretouched back skin/i)
  })
})

// ==========================================================================
// f. 鞋履去重闸：set.value 已含鞋履 token 时无单槽补链重复
// ==========================================================================
describe("f. 鞋履去重闸", () => {
  it("set.value 正文已含 boots 鞋履 token → 不再补链单槽鞋履", () => {
    const sel = makeSelection({
      inner_top: { id: "uc_sheer_top", value: "fitted black semi-sheer mesh-paneled long-sleeve top" },
      footwear: BOOTS_FOOTWEAR,
      set_value: UC_SHEER_SET_VALUE,
    })
    const res = compile(sel)
    expect(res.occlusionMap.footwear.status).toBe("visible")
    // 整段保持 set.value，不追加任何单槽鞋履补链片段
    expect(res.attireProse).toBe(UC_SHEER_SET_VALUE)
    expect(res.attireProse).not.toContain(BOOTS_FOOTWEAR.value)
  })

  it("对照：set.value 无鞋履 token 且无共享词 → 正常补链单槽鞋履", () => {
    const setValue = "a liquid metallic halter gown with a draped neckline"
    const sel = makeSelection({
      inner_top: { id: "halter_gown", value: "liquid metallic halter gown" },
      footwear: BOOTS_FOOTWEAR,
      set_value: setValue,
    })
    const res = compile(sel)
    expect(res.occlusionMap.footwear.status).toBe("visible")
    expect(res.attireProse).toContain("Finished with")
    expect(res.attireProse).toContain(BOOTS_FOOTWEAR.value)
    expect(res.attireProse.startsWith(setValue)).toBe(true)
  })
})

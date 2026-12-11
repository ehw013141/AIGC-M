import { describe, it, expect } from "vitest"
import { photographyBuilder } from "../src/prompt/builders/photography/index"
import { buildSeedreamMaterialCue } from "../src/prompt/builders/photography/engine"
import {
  resolveViewTier,
  detectPoseFacing,
  stripFrontFacingViewClauses,
} from "../src/prompt/builders/photography/viewVisibility"
import type { BuildContext } from "../src/prompt/builders/types"

const BASE_FORM = (overrides: Record<string, any> = {}) => ({
  realism_mode: "candid",
  capture_mode: "third_person",
  aspect_ratio: "3:4",
  image_size: "1.5K",
  shot_type: "full body shot",
  wardrobe_mode: "preset",
  modular_wardrobe: {
    support_mode: "default",
    inner_top: null,
    outerwear: null,
    outerwear_state: "open",
    tuck_state: "auto",
    bottom: null,
    hosiery: null,
    footwear: null,
    accessories: [],
    color_overrides: {},
  },
  deepseek_prior_override: null,
  composition: "Rule of Thirds",
  body_type: "",
  cup_size: "",
  character_identity: "An East Asian female model",
  face_prompt:
    "Expressive East Asian female features with natural human facial micro-asymmetry and realistic bone structure",
  camera_height: "Eye-Level",
  camera_direction: "Three-Quarter",
  expression: "",
  unlock_hairstyle: false,
  lens_policy: "suggest",
  prompt_effect: "none",
  clothing: "",
  scene: "",
  lighting: "",
  camera: "",
  pose: "",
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

describe("resolveViewTier: 5 档 -> 4 层", () => {
  it("Back-Facing -> pure_back", () => {
    expect(resolveViewTier("Back-Facing")).toBe("pure_back")
  })
  it("Over-Shoulder -> over_shoulder", () => {
    expect(resolveViewTier("Over-Shoulder")).toBe("over_shoulder")
  })
  it("Side-Profile -> side", () => {
    expect(resolveViewTier("Side-Profile")).toBe("side")
  })
  it("Front-Facing -> front", () => {
    expect(resolveViewTier("Front-Facing")).toBe("front")
  })
  it("Three-Quarter -> front", () => {
    expect(resolveViewTier("Three-Quarter")).toBe("front")
  })
})

describe("detectPoseFacing: 回眸优先于纯背", () => {
  it("回眸姿态判为 over_shoulder 而非 pure_back", () => {
    // 同时含「背对镜头」与「回眸」线索，必须优先识别为回眸
    expect(detectPoseFacing("standing with her back to the camera, glancing back over her shoulder")).toBe(
      "over_shoulder"
    )
  })
  it("纯背影姿态判为 pure_back", () => {
    expect(detectPoseFacing("seen from behind with her back squared to the camera")).toBe("pure_back")
  })
  it("正脸姿态判为 front", () => {
    expect(detectPoseFacing("facing the camera directly")).toBe("front")
  })
})

describe("方案 A：camera_direction 为硬约束（Back 不被姿态覆盖）", () => {
  it("Back + 回眸姿态仍为 Back，且回眸措辞被剥离", () => {
    const form = BASE_FORM({
      camera_direction: "Back-Facing",
      pose: "glancing back over her shoulder, facing the camera directly",
      expression: "soft smile meeting the camera lens",
      shot_type: "full body shot",
      clothing: "backless black silk gown",
    })
    const res = build(form)
    expect((res.meta as any).debug.cameraDirection).toBe("Back-Facing")
    expect((res.meta as any).debug.viewTier).toBe("pure_back")
    expect(res.prompt).toMatch(/back squared to the camera/i)
    expect(res.prompt).not.toMatch(/over her shoulder/i)
    expect(res.prompt).not.toMatch(/facing the camera directly/i)
  })

  it("Back + 正脸姿态仍为 Back", () => {
    const form = BASE_FORM({
      camera_direction: "Back-Facing",
      pose: "standing facing the camera directly with hands on hips",
    })
    const res = build(form)
    expect((res.meta as any).debug.cameraDirection).toBe("Back-Facing")
    expect((res.meta as any).debug.viewTier).toBe("pure_back")
    expect(res.prompt).toMatch(/back squared to the camera/i)
    expect(res.prompt).not.toMatch(/facing the camera directly/i)
  })
})

describe("Back 编译：无正脸/眼神/唇妆，保留 hair/open back/back seam/heels", () => {
  const form = BASE_FORM({
    camera_direction: "Back-Facing",
    pose: "standing relaxed with her back squared to the camera",
    shot_type: "full body shot",
    clothing:
      "a backless black silk gown with an open back, a center back seam, paired with stiletto heels",
    makeup: "glossy crimson lipstick",
    expression: "soft smile meeting the lens",
  })
  const res = build(form)
  const prompted = res.prompt

  it("不注入眼神高光/正脸表情/正面唇妆", () => {
    expect(prompted).not.toMatch(/eye highlight/i)
    expect(prompted).not.toMatch(/gaze toward the lens/i)
    expect(prompted).not.toMatch(/meeting the (?:camera|lens)/i)
    expect(prompted).not.toMatch(/Facial Expression:/i)
    expect(prompted).not.toMatch(/Makeup:/i)
    expect(prompted).not.toMatch(/lipstick/i)
  })

  it("保留 hair silhouette / open back / back seam / heels", () => {
    expect(prompted).toMatch(/natural hairline and nape silhouette/i)
    expect(prompted).toMatch(/open back/i)
    expect(prompted).toMatch(/back seam/i)
    expect(prompted).toMatch(/heels/i)
  })

  it("formState 未被编译期改写", () => {
    expect(form.camera_direction).toBe("Back-Facing")
    expect(form.pose).toBe("standing relaxed with her back squared to the camera")
    expect(form.expression).toBe("soft smile meeting the lens")
    expect(form.makeup).toBe("glossy crimson lipstick")
    expect(form.clothing).toContain("open back")
    expect(form.shot_type).toBe("full body shot")
  })
})

describe("Over-Shoulder 编译：保留回眸侧脸与肩背", () => {
  const form = BASE_FORM({
    camera_direction: "Over-Shoulder",
    pose: "glancing back over her shoulder",
    shot_type: "full body shot",
    expression: "soft smile",
  })
  const res = build(form)
  const prompted = res.prompt

  it("方向仍为 Over-Shoulder（未被改回 Three-Quarter）", () => {
    expect((res.meta as any).debug.cameraDirection).toBe("Over-Shoulder")
    expect((res.meta as any).debug.viewTier).toBe("over_shoulder")
  })

  it("保留越肩回眸与侧脸/肩背描述，且不是纯背影", () => {
    expect(prompted).toMatch(/over her shoulder/i)
    expect(prompted).toMatch(/over-shoulder profile/i)
    expect(prompted).toMatch(/shoulder/i)
    expect(prompted).not.toMatch(/back squared to the camera/i)
  })
})

describe("stripFrontFacingViewClauses 仅清视角词", () => {
  it("剥离正脸/回眸措辞但保留服装与体态", () => {
    const out = stripFrontFacingViewClauses(
      "adjusting her open-back gown while glancing back over her shoulder and facing the camera directly"
    )
    expect(out).not.toMatch(/over her shoulder/i)
    expect(out).not.toMatch(/facing the camera directly/i)
    expect(out).toMatch(/open-back gown/i)
    expect(out).toMatch(/adjusting/i)
  })
})

const BACK_DRESS =
  "a backless black silk gown with an open back, a center back seam, paired with stiletto heels"

describe("Back 编译：回眸/头转/profile 残留被清除，服装/露背/背缝/鞋跟保留", () => {
  const cases: Array<{ name: string; pose: string }> = [
    { name: "looking back over a bare shoulder", pose: "looking back over a bare shoulder at the street" },
    { name: "twisting her head into profile", pose: "twisting her head into profile while walking" },
  ]

  for (const c of cases) {
    it(`${c.name}：无回眸/头转/profile 残留且保留服装细节`, () => {
      const prompted = build(
        BASE_FORM({
          camera_direction: "Back-Facing",
          pose: c.pose,
          shot_type: "full body shot",
          clothing: BACK_DRESS,
        })
      ).prompt
      expect(prompted).not.toMatch(/over\s+(?:a\s+|her\s+|one\s+)?(?:bare\s+)?shoulder/i)
      expect(prompted).not.toMatch(/(?:looking|glancing|gazing)\s+back/i)
      expect(prompted).not.toMatch(/(?:turning|twisting)\s+(?:her\s+)?(?:head|neck|chin)/i)
      expect(prompted).not.toMatch(/into\s+(?:a\s+)?(?:sharp\s+|full\s+|soft\s+)?(?:side\s+)?profile/i)
      expect(prompted).toMatch(/open back/i)
      expect(prompted).toMatch(/back seam/i)
      expect(prompted).toMatch(/heels/i)
    })
  }
})

describe("through_glass + Back：光学描述不要求正脸清晰", () => {
  const prompted = build(
    BASE_FORM({
      camera_direction: "Back-Facing",
      capture_mode: "through_glass",
      pose: "standing relaxed with her back squared to the camera",
      scene: "a sunlit loft interior with a floor-to-ceiling window",
      shot_type: "full body shot",
      clothing: BACK_DRESS,
    })
  ).prompt

  it("不出现 face/eyes sharp 或 unobstructed 的正脸要求", () => {
    expect(prompted).not.toMatch(/viewing pocket directly over her face/i)
    expect(prompted).not.toMatch(/over her face and eyes/i)
    expect(prompted).not.toMatch(/her face sharp and unobstructed/i)
  })

  it("出现 back/nape/shoulder 的背向清晰要求", () => {
    expect(prompted).toMatch(/back,\s*nape,\s*and shoulder line/i)
    expect(prompted).toMatch(/back,\s*nape,\s*and garment sharp and unobstructed/i)
  })
})

describe("Back 背向肤色：仅露背装才出现 exposed back", () => {
  it("默认闭合服装不出现 exposed back", () => {
    const prompted = build(
      BASE_FORM({
        camera_direction: "Back-Facing",
        pose: "standing relaxed with her back squared to the camera",
        shot_type: "full body shot",
        clothing: "a crisp white cotton shirt and tailored trousers",
      })
    ).prompt
    expect(prompted).not.toMatch(/exposed back/i)
    expect(prompted).toMatch(/shoulder blades|upper back|nape/i)
  })

  it("露背装才可出现 exposed back", () => {
    const prompted = build(
      BASE_FORM({
        camera_direction: "Back-Facing",
        pose: "standing relaxed with her back squared to the camera",
        shot_type: "full body shot",
        clothing: BACK_DRESS,
      })
    ).prompt
    expect(prompted).toMatch(/exposed back/i)
  })
})

describe("Back material cue 不出现正胸词", () => {
  it("silk slip dress 纯背不出现 bust/chest/cleavage/collarbone/underbust", () => {
    const cue = buildSeedreamMaterialCue("a fluid silk slip dress", "standing relaxed", "full bust", "", "pure_back")
    expect(cue).not.toMatch(/\b(bust|chest|cleavage|collarbone|underbust)\b/i)
    // 保留背向中性表达，证明改写真实发生而非空串
    expect(cue).toMatch(/mid-back|upper back/i)
  })
})

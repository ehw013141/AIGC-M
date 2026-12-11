import { describe, it, expect } from "vitest"
import { photographyBuilder } from "../src/prompt/builders/photography/index"
import type { BuildContext } from "../src/prompt/builders/types"

const buildSide = (overrides: Record<string, any> = {}) => {
  const form = {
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
    camera_direction: "Side-Profile",
    expression: "soft smile",
    unlock_hairstyle: false,
    lens_policy: "suggest",
    prompt_effect: "none",
    clothing: "a backless black silk gown",
    scene: "a sunlit marble gallery",
    lighting: "soft window daylight",
    camera: "",
    pose: "standing in a calm side-profile with her chin slightly lifted",
    makeup: "",
    ...overrides,
  }
  const ctx: BuildContext = {
    styleId: "photography",
    form,
    manifest: {},
    assets: {},
    hasImages: false,
  }
  return photographyBuilder.build(ctx)
}

describe("Side-Profile 编译：抑制正脸直视，保留侧脸与表情", () => {
  it("方向层与肢体朝向均判为 side", () => {
    const res = buildSide()
    expect((res.meta as any).debug.viewTier).toBe("side")
    expect((res.meta as any).debug.poseFacing).toBe("side")
  })

  it("不注入 both eyes / eye contact / direct gaze / 直视镜头", () => {
    const prompted = buildSide().prompt
    expect(prompted).not.toMatch(/both eyes/i)
    expect(prompted).not.toMatch(/eye[-\s]?contact/i)
    expect(prompted).not.toMatch(/direct(?:ly)?\s+(?:at|into)\s+the\s+(?:lens|camera)/i)
    expect(prompted).not.toMatch(/gaze toward the lens/i)
    expect(prompted).not.toMatch(/toward the lens/i)
  })

  it("保留侧脸机位描述", () => {
    const prompted = buildSide().prompt
    expect(prompted).toMatch(/side profile/i)
    // 全身 + 显式表情时仍显式限定为侧脸单眼，而非双眼正脸
    expect(prompted).toMatch(/profile eye/i)
  })

  it("保留显式输入的表情（smile）", () => {
    const prompted = buildSide().prompt
    expect(prompted).toMatch(/Facial Expression: soft smile\./i)
    expect(prompted).not.toMatch(/Facial Expression:\s*\./i)
  })

  it("半身景别同样抑制正脸直视并保留侧脸", () => {
    const prompted = buildSide({ shot_type: "medium waist-up portrait shot" }).prompt
    expect(prompted).not.toMatch(/both eyes/i)
    expect(prompted).not.toMatch(/gaze toward the lens/i)
    expect(prompted).toMatch(/side profile/i)
    expect(prompted).toMatch(/only the eye facing the camera is visible in profile/i)
    expect(prompted).toMatch(/Facial Expression: soft smile\./i)
  })
})

describe("Side 表情层：正脸/眼神词被侧化，保留 smile", () => {
  it("eye contact / direct gaze / toward camera 编译后侧化", () => {
    const prompted = buildSide({
      expression: "direct gaze and eye contact toward the camera with a soft smile",
    }).prompt
    expect(prompted).toMatch(/Facial Expression:/i)
    expect(prompted).toMatch(/soft smile/i)
    expect(prompted).not.toMatch(/eye[-\s]?contact/i)
    expect(prompted).not.toMatch(/direct\s+gaze/i)
    expect(prompted).not.toMatch(/toward the camera/i)
    expect(prompted).not.toMatch(/toward the lens/i)
    expect(prompted).not.toMatch(/both eyes/i)
  })
})

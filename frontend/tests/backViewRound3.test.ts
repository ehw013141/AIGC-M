import { describe, it, expect } from "vitest"
import { photographyBuilder } from "../src/prompt/builders/photography/index"
import { stripFrontFacingViewClauses } from "../src/prompt/builders/photography/viewVisibility"
import {
  getCameraAngleOpeningPrefix,
  buildCameraPerspectiveNote,
} from "../src/prompt/builders/photography/engine"
import { lintPrompt } from "../src/prompt/lint"
import type { BuildContext } from "../src/prompt/builders/types"

const BASE_FORM = (overrides: Record<string, any> = {}) => ({
  realism_mode: "candid",
  capture_mode: "third_person",
  aspect_ratio: "3:4",
  image_size: "1.5K",
  shot_type: "full body shot",
  wardrobe_mode: "preset",
  modular_wardrobe: null,
  deepseek_prior_override: null,
  composition: "Rule of Thirds",
  body_type: "",
  cup_size: "",
  character_identity: "An East Asian female model",
  face_prompt: "Expressive East Asian female features",
  camera_height: "Eye-Level",
  camera_direction: "Back-Facing",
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

const modular = (overrides: Record<string, any> = {}) => ({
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
  ...overrides,
})

const build = (form: Record<string, any>) => {
  const ctx: BuildContext = { styleId: "photography", form, manifest: {}, assets: {}, hasImages: false }
  return photographyBuilder.build(ctx)
}

const BACK_POSE = "standing relaxed with her back squared to the camera"
const GOWN = "a backless black silk gown with an open back"

// 真实目录项字面值（api/data/assets/photography/wardrobe.json）
const FOOT_POINTED_MULES =
  "black matte leather pointed-toe mules, backless closed toe, 5cm block heel, open heel"
const FOOT_LOAFER_MULES = "backless loafer mules in polished leather"

describe("P1-1 露背判定：鞋履文案不得误触发 exposed back", () => {
  it("modular：闭合衬衫 + 真实目录鞋履 backless closed toe -> 不出现 exposed back", () => {
    const prompted = build(
      BASE_FORM({
        wardrobe_mode: "modular",
        modular_wardrobe: modular({
          inner_top: { id: "t1", label: "shirt", value: "a crisp white cotton button-down shirt" },
          bottom: { id: "b1", label: "trousers", value: "tailored black trousers" },
          footwear: { id: "foot_pointed_mules", label: "尖头穆勒鞋", value: FOOT_POINTED_MULES },
        }),
        pose: BACK_POSE,
      })
    ).prompt
    expect(prompted).not.toMatch(/exposed back/i)
    expect(prompted).toMatch(/fabric across the shoulder blades/i)
  })

  it("modular：闭合衬衫 + backless loafer mules -> 不出现 exposed back", () => {
    const prompted = build(
      BASE_FORM({
        wardrobe_mode: "modular",
        modular_wardrobe: modular({
          inner_top: { id: "t1", label: "shirt", value: "a crisp white cotton button-down shirt" },
          footwear: { id: "f1", label: "mule", value: FOOT_LOAFER_MULES },
        }),
        pose: BACK_POSE,
      })
    ).prompt
    expect(prompted).not.toMatch(/exposed back/i)
  })

  it("modular：真露背连体衣（open back）-> 仍判定 exposed back", () => {
    const prompted = build(
      BASE_FORM({
        wardrobe_mode: "modular",
        modular_wardrobe: modular({
          inner_top: {
            id: "top_cream_halter_rib_bodysuit",
            label: "连体衣",
            value: "cream fine-ribbed bodysuit, halter neck, open back, sleeveless, high-cut leg",
          },
        }),
        pose: BACK_POSE,
      })
    ).prompt
    expect(prompted).toMatch(/exposed back/i)
  })

  it("preset：闭合上衣 + backless loafer mules 文案 -> 不出现 exposed back", () => {
    const prompted = build(
      BASE_FORM({
        clothing:
          "a closed high-neck ivory blouse and wide-leg trousers with backless loafer mules",
        pose: BACK_POSE,
      })
    ).prompt
    expect(prompted).not.toMatch(/exposed back/i)
  })

  it("preset：真露背礼服 -> 仍判定 exposed back", () => {
    const prompted = build(BASE_FORM({ clothing: GOWN, pose: BACK_POSE })).prompt
    expect(prompted).toMatch(/exposed back/i)
  })
})

describe("P1-2 镜面/玻璃 + 纯背：几何自洽、无 upper-upper 与绝不遮挡矛盾", () => {
  it("mirror_selfie + Back-Facing：手机与持机手出现在镜中并仅轻遮一侧", () => {
    const prompted = build(
      BASE_FORM({
        capture_mode: "mirror_selfie",
        scene: "a sunlit bedroom with a full-length mirror",
        pose: BACK_POSE,
        clothing: GOWN,
      })
    ).prompt
    // 旧的过肩持机 + 仅背影入镜几何必须消失
    expect(prompted).not.toMatch(/over\s+one\s+shoulder/i)
    expect(prompted).not.toMatch(/phone never blocking/i)
    expect(prompted).not.toMatch(/upper-upper/i)
    expect(prompted).not.toMatch(/only her rear silhouette and back appear in the reflection/i)
    // 新的真实几何：手机与持机手允许出现在镜中并轻遮一侧肩线/手臂
    expect(prompted).toMatch(/phone and the holding hand both appear naturally in the reflection/i)
    expect(prompted).toMatch(/overlap only that one shoulder edge or upper arm/i)
    expect(prompted).toMatch(/far shoulder line clearly visible/i)
  })

  it("glass_reflection + Back-Facing：第三人称环境反射，不混入过肩自拍几何", () => {
    const prompted = build(
      BASE_FORM({
        capture_mode: "glass_reflection",
        scene: "a candlelit hotel lobby interior with a dark glass panel",
        pose: BACK_POSE,
        clothing: GOWN,
      })
    ).prompt
    expect(prompted).not.toMatch(/over\s+one\s+shoulder/i)
    expect(prompted).not.toMatch(/phone never blocking/i)
    expect(prompted).not.toMatch(/upper-upper/i)
    expect(prompted).not.toMatch(/holding (?:an? )?(?:iphone|smartphone)[^.]*facing the glass/i)
    // 反射语义：环境反射 + 明确手机/手不进入反射画面
    expect(prompted).toMatch(/plain environmental reflection/i)
    expect(prompted).toMatch(/no phone or hand/i)
    expect(prompted).toMatch(/back squared to the glass/i)
  })
})

describe("P1-3 纯背 profile 头转清洗 + prior 兜底", () => {
  it("strict 90-degree profile 被剥离，且无断句垃圾", () => {
    const out = stripFrontFacingViewClauses(
      "standing calmly, strict 90-degree profile to the camera, hands in pockets"
    )
    expect(out).toBe("standing calmly, hands in pockets")
    expect(out).not.toMatch(/90-degree profile/i)
    expect(out).not.toMatch(/\s{2,}/)
    expect(out).not.toMatch(/,\s*,/)
    expect(out).not.toMatch(/\s+([,.;])/)
  })

  it("in profile / side-profile 残留同样剥离且不留孤立介词", () => {
    const out = stripFrontFacingViewClauses("standing in profile with her weight on one hip")
    expect(out).not.toMatch(/\bin\s+profile\b/i)
    expect(out).not.toMatch(/\bside[-\s]profile\b/i)
    expect(out).toBe("standing with her weight on one hip")
  })

  it("preset 纯背编译：90-degree profile 不进入 Prompt，且无连续空格/悬空标点", () => {
    const prompted = build(
      BASE_FORM({
        pose: "standing calmly, strict 90-degree profile to the camera, hands in pockets",
        clothing: GOWN,
      })
    ).prompt
    expect(prompted).not.toMatch(/90-degree profile/i)
    expect(prompted).not.toMatch(/\bin profile\b/i)
    expect(prompted).not.toMatch(/ {2,}/)
    expect(prompted).not.toMatch(/,\s*,/)
  })

  it("prior pose_prose 含 in profile / 90-degree profile 时被同链路净化", () => {
    const prompted = build(
      BASE_FORM({
        wardrobe_mode: "modular",
        modular_wardrobe: modular({
          inner_top: { id: "t1", label: "shirt", value: "a crisp white cotton button-down shirt" },
        }),
        deepseek_prior_override: {
          attire_prose: "a crisp white cotton button-down shirt",
          pose_prose:
            "standing in profile with her weight on one hip, strict 90-degree profile to the camera",
        },
      })
    ).prompt
    expect(prompted).not.toMatch(/90-degree profile/i)
    expect(prompted).not.toMatch(/\b(?:in|to|into)\s+profile\b/i)
    expect(prompted).not.toMatch(/\bside[-\s]profile\b/i)
    // 清洗后仍保留其余姿态信息且无断句垃圾
    expect(prompted).toMatch(/Pose: standing with her weight on one hip/i)
    expect(prompted).not.toMatch(/,\s*,/)
  })
})

describe("P1-3 lint 兜底：纯背 + profile 头转回执", () => {
  it("Back-Facing + 90-degree profile -> info back-view-profile-pose-cleaned", () => {
    const issues = lintPrompt("some prompt", {
      styleId: "photography",
      pose: "standing calmly, strict 90-degree profile to the camera",
      cameraDirection: "Back-Facing",
      cameraHeight: "Eye-Level",
      shotType: "full body shot",
    })
    const hit = issues.find(i => i.id === "back-view-profile-pose-cleaned")
    expect(hit).toBeTruthy()
    expect(hit!.level).toBe("info")
  })

  it("Front-Facing + 同样姿态不触发该兜底", () => {
    const issues = lintPrompt("some prompt", {
      styleId: "photography",
      pose: "standing calmly, strict 90-degree profile to the camera",
      cameraDirection: "Front-Facing",
      cameraHeight: "Eye-Level",
      shotType: "full body shot",
    })
    expect(issues.find(i => i.id === "back-view-profile-pose-cleaned")).toBeFalsy()
  })
})

describe("P1-2 终局收口：玻璃反射开场 / upper-upper / 越肩拼接病句", () => {
  it("glass_reflection + Back-Facing：开场与全文均不含 selfie / handheld，且保留环境反射语", () => {
    const opening = getCameraAngleOpeningPrefix("Eye-Level", BACK_POSE, "glass_reflection", "Back-Facing")
    expect(opening).not.toMatch(/selfie/i)
    expect(opening).not.toMatch(/handheld/i)
    expect(opening).toMatch(/environmental glass-reflection/i)
    expect(opening).toMatch(/taken from behind/i)

    const prompted = build(
      BASE_FORM({
        capture_mode: "glass_reflection",
        scene: "a candlelit hotel lobby interior with a dark glass panel",
        pose: BACK_POSE,
        clothing: GOWN,
      })
    ).prompt
    expect(prompted).not.toMatch(/selfie/i)
    expect(prompted).not.toMatch(/handheld/i)
    expect(prompted).toMatch(/environmental glass-reflection/i)
  })

  it("仰卧/斜倚 + Back-Facing + preset：不出现 upper-upper，也不残留 upper chest", () => {
    const recliningPose = "reclining on soft bedsheets with her back squared to the camera"
    expect(recliningPose).toMatch(/reclining/i)
    const prompted = build(
      BASE_FORM({
        pose: recliningPose,
        clothing: GOWN,
      })
    ).prompt
    expect(prompted).toMatch(/relaxed upper back slope/i)
    expect(prompted).not.toMatch(/upper-upper/i)
    expect(prompted).not.toMatch(/upper[-\s]chest/i)
  })

  it("Over-Shoulder：third_person 与 mirror_selfie 均不拼出越肩病句", () => {
    const pose = "standing with her back to the camera, glancing back over her shoulder"
    const shot = "full body shot"

    const thirdPerson = buildCameraPerspectiveNote(
      "Eye-Level",
      "Over-Shoulder",
      "~2.8m full-length distance",
      pose,
      shot,
      "third_person"
    )
    expect(thirdPerson).not.toMatch(/profile visible angle/i)
    expect(thirdPerson).not.toMatch(/at a from just behind/i)
    expect(thirdPerson).not.toMatch(/visible body angle/i)
    expect(thirdPerson).not.toMatch(/(?:over-shoulder|over shoulder)[^.]*\bangle\b/i)
    expect(thirdPerson).toMatch(/over-shoulder profile visible/i)

    const mirror = buildCameraPerspectiveNote(
      "Eye-Level",
      "Over-Shoulder",
      "~2.8m full-length distance",
      pose,
      shot,
      "mirror_selfie"
    )
    expect(mirror).not.toMatch(/profile visible angle/i)
    expect(mirror).not.toMatch(/at a from just behind/i)
    expect(mirror).not.toMatch(/visible body angle/i)
    expect(mirror).not.toMatch(/at a .*body angle/i)
    expect(mirror).toMatch(/partial over-shoulder profile visible in the reflection/i)
  })
})

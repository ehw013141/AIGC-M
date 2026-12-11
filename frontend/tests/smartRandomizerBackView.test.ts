import { describe, it, expect, vi } from "vitest"
import {
  randomizeVisualCombo,
  isPoseCompatibleWithSceneAndCloth,
  type SmartRandomizerDeps,
} from "../src/utils/smartRandomizer"
import { isStrongFrontPoseText } from "../src/prompt/builders/photography/viewVisibility"

/* ==========================================================================
 * 确定性 PRNG：真实调用 randomizeVisualCombo，只替换 Math.random，
 * 保证多次随机结果可复现（不 mock 被测函数本身）。
 * ========================================================================== */
const makeRng = (seed: number) => {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STRONG_FRONT_POSES = [
  "resting her chin on both hands with a dreamy stare",
  "covering her mouth with her fingertips in a shy giggle",
  "cupping her face in both palms",
  "framing her face with both palms",
  "looking directly into the lens with a steady stare",
]

const OVER_PREFERRED_RE =
  /over\s+(?:one|her|the)\s+shoulder|over[-\s]shoulder|glance\s+back|side[-\s]profile|90-degree|three-quarter/i

const OVER_EXPRESSION_RE = /off-camera|away from the lens|glance|neutral|smile/i
// Over 分支显式排除的两条「直视/上望镜头」神态，不应出现在回眸结果里
const OVER_EXCLUDED_EXPRESSION_RE = /caught-off-guard|micro-pout/i

const GENERAL_POSES = [
  "walking at an unhurried pace along the path",
  "standing with her weight on one hip",
  "seated comfortably on a low stone bench",
]
const BACK_POSE = "seen from behind with her back squared to the camera"
const OVER_POSES = [
  "glancing back over her shoulder",
  "standing in a calm side-profile",
  "turning at a 45-degree three-quarter angle",
]

const ALL_POSES = [...STRONG_FRONT_POSES, ...OVER_POSES, BACK_POSE, ...GENERAL_POSES]

const makeFormState = (overrides: Record<string, any> = {}) => ({
  clothing: "black silk slip dress",
  pose: "",
  scene: "",
  shot_type: "mid-thigh American shot",
  composition: "",
  camera_direction: "Three-Quarter",
  expression: "",
  makeup: "glossy crimson lipstick",
  body_type: "slim athletic frame",
  cup_size: "full bust",
  lighting: "soft window daylight",
  aspect_ratio: "3:4",
  ...overrides,
})

const makeDeps = (
  formState: Record<string, any>,
  overrides: Partial<SmartRandomizerDeps> = {}
): SmartRandomizerDeps => ({
  currentStyleId: "photography",
  wardrobeMode: "preset",
  formState,
  modularWardrobe: {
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
  wardrobeSlots: {
    inner_top: [],
    outerwear: [],
    bottom: [],
    hosiery: [],
    footwear: [],
    accessories: [],
  } as any,
  globalConfig: {
    shot_types: [
      { value: "full body shot" },
      { value: "mid-thigh American shot" },
      { value: "medium waist-up portrait shot" },
    ],
    aspect_ratios: [{ value: "3:4" }, { value: "2:3" }, { value: "16:9" }, { value: "21:9" }],
  },
  compositionOptions: [
    { label: "Rule of Thirds", value: "Rule of Thirds" },
    { label: "Center Balanced", value: "Center Balanced" },
  ],
  allClothOpts: ["black silk slip dress", "ivory knit cardigan set"],
  allSceneOpts: ["sunlit studio loft with tall windows"],
  allPoseOpts: ALL_POSES,
  regularSlots: [
    {
      key: "makeup",
      slot: {
        options: [
          { label: "A", value: "glossy crimson lipstick" },
          { label: "B", value: "natural bare makeup" },
        ],
      },
    },
    {
      key: "body_type",
      slot: {
        options: [
          { label: "A", value: "slim athletic frame" },
          { label: "B", value: "soft curvy figure" },
        ],
      },
    },
    {
      key: "cup_size",
      slot: {
        options: [
          { label: "A", value: "full bust" },
          { label: "B", value: "moderate bust" },
        ],
      },
    },
    {
      key: "lighting",
      slot: {
        options: [
          { label: "A", value: "soft window daylight" },
          { label: "B", value: "warm candlelight" },
          { label: "C", value: "golden hour sunlight" },
        ],
      },
    },
  ],
  activeCategoryMap: {},
  onDyeOverridesReset: () => {},
  onPriorReset: () => {},
  onAfterRandomize: () => {},
  ...overrides,
})

interface Sample {
  direction: string
  pose: string
  expression: string
  makeup: string
  bodyType: string
  cupSize: string
  lighting: string
}

const runMany = (seed: number, times: number): Sample[] => {
  const formState = makeFormState()
  const deps = makeDeps(formState)
  const rng = makeRng(seed)
  const samples: Sample[] = []
  // 只替换随机源，randomizeVisualCombo 为真实公开函数调用
  const randomSpy = vi.spyOn(Math, "random").mockImplementation(rng)
  try {
    for (let i = 0; i < times; i += 1) {
      randomizeVisualCombo(deps)
      samples.push({
        direction: String(formState.camera_direction),
        pose: String(formState.pose),
        expression: String(formState.expression),
        makeup: String(formState.makeup),
        bodyType: String(formState.body_type),
        cupSize: String(formState.cup_size),
        lighting: String(formState.lighting),
      })
    }
  } finally {
    randomSpy.mockRestore()
  }
  return samples
}

describe("smartRandomizer × Back-Facing", () => {
  const samples = runMany(20261211, 300)
  const backSamples = samples.filter(s => s.direction === "Back-Facing")

  it("样本覆盖足够（≥100 次随机中出现多次 Back）", () => {
    expect(samples.length).toBe(300)
    expect(backSamples.length).toBeGreaterThanOrEqual(10)
  })

  it("不产出托腮/捂嘴/捧脸/双手框脸/直视镜头等强正面姿态", () => {
    const offenders = backSamples.filter(s => isStrongFrontPoseText(s.pose))
    expect(offenders).toEqual([])
  })

  it("清空正面表情，不出现正脸神态冲突", () => {
    const offenders = backSamples.filter(s => s.expression.trim() !== "")
    expect(offenders).toEqual([])
  })
})

describe("smartRandomizer × Over-Shoulder", () => {
  const samples = runMany(778899, 300)
  const overSamples = samples.filter(s => s.direction === "Over-Shoulder")

  it("样本覆盖足够（≥100 次随机中出现多次 Over）", () => {
    expect(overSamples.length).toBeGreaterThanOrEqual(10)
  })

  it("姿态优先回眸/侧身/通用，强正面姿态不占多数", () => {
    const preferred = overSamples.filter(s => OVER_PREFERRED_RE.test(s.pose))
    const strongFront = overSamples.filter(s => isStrongFrontPoseText(s.pose))
    // 非强正面姿态必须已收敛到回眸/侧身/通用候选
    for (const s of overSamples) {
      expect(OVER_PREFERRED_RE.test(s.pose) || isStrongFrontPoseText(s.pose)).toBe(true)
    }
    expect(preferred.length).toBeGreaterThan(0)
    expect(preferred.length).toBeGreaterThan(strongFront.length)
  })

  it("表情收敛为 off-camera/away/glance/neutral/smile 类回眸神态", () => {
    expect(overSamples.length).toBeGreaterThan(0)
    for (const s of overSamples) {
      expect(s.expression).toMatch(OVER_EXPRESSION_RE)
      expect(s.expression).not.toMatch(OVER_EXCLUDED_EXPRESSION_RE)
    }
  })
})

describe("smartRandomizer 锁定集合", () => {
  const samples = runMany(20261211, 120)

  it("body_type / cup_size / makeup 全程不被改写", () => {
    for (const s of samples) {
      expect(s.bodyType).toBe("slim athletic frame")
      expect(s.cupSize).toBe("full bust")
      expect(s.makeup).toBe("glossy crimson lipstick")
    }
  })

  it("对照组 lighting 确实被随机（证明锁定不是空跑）", () => {
    expect(new Set(samples.map(s => s.lighting)).size).toBeGreaterThan(1)
  })
})

describe("smartRandomizer Front / Side 不被 Back 过滤误伤", () => {
  it("Front-Facing：正脸直视姿态保留，表情正常注入", () => {
    const formState = makeFormState()
    const deps = makeDeps(formState, {
      allPoseOpts: ["facing the camera directly with a confident stance"],
    })
    vi.spyOn(Math, "random").mockImplementation(makeRng(424242))
    randomizeVisualCombo(deps)
    vi.restoreAllMocks()

    expect(formState.camera_direction).toBe("Front-Facing")
    expect(formState.pose).toBe("facing the camera directly with a confident stance")
    expect(String(formState.expression).trim()).not.toBe("")
  })

  it("Side-Profile：侧脸姿态保留，不被替换成背身/正面姿态", () => {
    const formState = makeFormState()
    const deps = makeDeps(formState, {
      allPoseOpts: ["standing in a calm side-profile"],
    })
    vi.spyOn(Math, "random").mockImplementation(makeRng(515151))
    randomizeVisualCombo(deps)
    vi.restoreAllMocks()

    expect(formState.camera_direction).toBe("Side-Profile")
    expect(formState.pose).toBe("standing in a calm side-profile")
    expect(String(formState.expression)).toMatch(/off-camera|away from the lens|neutral|smile/i)
  })
})

describe("姿态兼容性过滤器仍可用（防止误伤回归）", () => {
  it("室外场景与室内床品姿态不兼容判定保持", () => {
    expect(
      isPoseCompatibleWithSceneAndCloth(
        "lying back onto soft pillows",
        "sunlit tennis court",
        "white cotton dress"
      )
    ).toBe(false)
    expect(
      isPoseCompatibleWithSceneAndCloth(
        "walking at an unhurried pace along the path",
        "sunlit studio loft",
        "black silk slip dress"
      )
    ).toBe(true)
  })
})

describe("smartRandomizer 背身回眸优先判 Over（真实函数调用）", () => {
  it("from behind + glancing back 判为 Over-Shoulder，而非 Back-Facing", () => {
    const formState = makeFormState()
    const deps = makeDeps(formState, {
      allPoseOpts: ["seen from behind, glancing back over her shoulder"],
    })
    const rng = makeRng(909090)
    const spy = vi.spyOn(Math, "random").mockImplementation(rng)
    try {
      randomizeVisualCombo(deps)
    } finally {
      spy.mockRestore()
    }
    expect(formState.camera_direction).toBe("Over-Shoulder")
    expect(formState.camera_direction).not.toBe("Back-Facing")
  })
})

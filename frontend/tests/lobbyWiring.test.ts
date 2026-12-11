import { afterEach, describe, expect, it, vi } from "vitest"
import { useCoreState } from "../src/composables/useCoreState"
import { usePackSession } from "../src/composables/usePackSession"
import { photographyBuilder } from "../src/prompt/builders/photography/index"
import {
  ATOMIC_LOCK_REASON,
  type ModularWardrobeSelection,
  type WardrobeItem,
} from "../src/prompt/builders/photography/wardrobe"
import type { BuildContext } from "../src/prompt/builders/types"
import type { PackPayload } from "../src/types/packs"
import {
  applyPackSelectionToForm,
  buildAtomicLockMap,
  copyPackWardrobe,
  enterPackSession,
  leavePackSession,
  resolveEntrySetId,
  resolveEscapeView,
} from "../src/utils/lobbyWiring"

/* ==========================================================================
 * UI-1b：大厅 ↔ 工作台接线
 * - 全链路 Mock fetch，不触达真实网络 / 不产生计费；
 * - 断言口径：Core 跨视图保留、影楼套组态 preset 路由 set.value 原词保真、
 *   返回大厅只卸 Pack、原子锁映射、Escape 大厅例外。
 * ========================================================================== */

// 含 vacuum-fitted 的套组态整段描述（取自 intimate_boudoir 真实文案口径）
const SET_VALUE =
  "vacuum-fitted crimson-black high-gloss molded latex bodysuit with a deep sweetheart neckline and high-cut French leg line; accessorized with a polished chrome collar choker"

const CORE_PAYLOAD = {
  global: {
    models: [{ id: "doubao-seedream-5.5", label: "Seedream 5.5" }],
  },
  core: {
    pose: [{ label: "姿态一", value: "pose one" }],
    makeup: [{ label: "妆容一", value: "makeup one" }],
    lighting: [{ label: "光影一", value: "lighting one" }],
    camera: [{ label: "镜头一", value: "camera one" }],
    contrast_b: [{ tab: "eat", options: [{ id: "b1", label: "B1" }] }],
  },
  faces: [{ id: "face-1", name: "Luna" }],
  story_tones: [{ id: "tone-1", label: "松弛日常" }],
}

const PACK_PAYLOAD: PackPayload = {
  manifest: {
    schema_version: "2.0.0",
    id: "pack-a",
    name: "测试包 A",
    default_set_id: "set-a2",
  },
  sets: {
    groups: [{ id: "group-a", label: "影楼套组" }],
    sets: [
      {
        id: "set-a1",
        label: "套组 A1",
        group_id: "group-a",
        value: "plain outfit a1",
        recipe: { inner_top_id: "it-a1" },
      },
      {
        id: "set-a2",
        label: "套组 A2",
        group_id: "group-a",
        value: SET_VALUE,
        atomic_set: true,
        replaces_slots: ["bottom"],
        recommended_scene_id: "scene-a2",
        recipe: { inner_top_id: "it-a1", bottom_id: "bt-a1" },
      },
    ],
  },
  wardrobe: {
    slots: {
      inner_top: [
        { id: "it-a1", label: "内搭 A1", value: "inner a1", atomic_set: true, replaces_slots: ["bottom"] },
      ],
      bottom: [{ id: "bt-a1", label: "下装 A1", value: "bottom a1" }],
      accessories: [],
    },
  },
  scenes: {
    groups: [{ id: "scene-group-a", label: "室内" }],
    scenes: [
      { id: "scene-a1", label: "场景 A1", group_id: "scene-group-a", value: "scene a1", main: true },
      { id: "scene-a2", label: "场景 A2", group_id: "scene-group-a", value: "scene a2" },
    ],
  },
  stats: { sets: 2, items: 2, scenes: 2 },
  cover_url: null,
}

const jsonResponse = (payload: unknown, ok = true, status = 200) => ({
  ok,
  status,
  text: async () => JSON.stringify(payload),
})

const stubBackend = () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: any) => {
      const href = String(url)
      if (href.includes("/api/core")) return jsonResponse(CORE_PAYLOAD)
      if (href.includes("/api/packs/")) return jsonResponse(PACK_PAYLOAD)
      return jsonResponse({ detail: "not found" }, false, 404)
    })
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// 工作台表单最小骨架（仅 build 所需字段；clothing / wardrobe_mode 由写回函数覆盖）
const makeForm = (overrides: Record<string, any> = {}) => ({
  realism_mode: "candid",
  capture_mode: "third_person",
  aspect_ratio: "3:4",
  image_size: "1.5K",
  shot_type: "full body shot",
  wardrobe_mode: "modular",
  modular_wardrobe: {},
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

const buildPrompt = (form: Record<string, any>) => {
  const ctx: BuildContext = {
    styleId: "photography",
    form,
    manifest: {},
    assets: {},
    hasImages: false,
  }
  return photographyBuilder.build(ctx).prompt
}

describe("UI-1b / resolveEntrySetId", () => {
  it("default_set_id 命中优先，缺失回退首套，空列表返回空串", () => {
    const sets = PACK_PAYLOAD.sets.sets
    expect(resolveEntrySetId(sets, "set-a2")).toBe("set-a2")
    expect(resolveEntrySetId(sets, "set-missing")).toBe("set-a1")
    expect(resolveEntrySetId(sets, null)).toBe("set-a1")
    expect(resolveEntrySetId([], "set-a1")).toBe("")
    expect(resolveEntrySetId(null, undefined)).toBe("")
  })
})

describe("UI-1b / 进入插件包与视图切换", () => {
  it("enterPack 落位默认套组，且 Core 在切视图后完整保留", async () => {
    stubBackend()
    const core = useCoreState()
    const session = usePackSession()

    // onMounted 并行预热发生在前
    await core.loadCore()
    expect(core.initialized.value).toBe(true)

    const outcome = await enterPackSession(session, "pack-a")
    expect(outcome.error).toBe("")
    expect(outcome.set?.id).toBe("set-a2")
    expect(session.selectedSetId.value).toBe("set-a2")
    // hydrateSet 联动推荐场景
    expect(session.selectedSceneId.value).toBe("scene-a2")

    const form = makeForm()
    const mirrored = applyPackSelectionToForm(form, outcome.set, session.modular_wardrobe.value)
    expect(mirrored).not.toBeNull()
    // 影楼套组态 = preset + clothing = set.value
    expect(form.wardrobe_mode).toBe("preset")
    expect(form.clothing).toBe(SET_VALUE)
    expect((form.modular_wardrobe as ModularWardrobeSelection).set_value).toBe(SET_VALUE)

    // preset 路由下 set.value 原词保真（isSetValueMirror 守卫跳过软化替换）
    const prompt = buildPrompt(form)
    expect(prompt).toContain("vacuum-fitted")
    expect(prompt).not.toContain("closely fitted")

    // Core 底座不因进包 / 切视图被卷动
    expect(core.initialized.value).toBe(true)
    expect(core.coreForm.aspect_ratio).toBe("3:4")
    expect(core.coreLibraries.pose).toHaveLength(1)
    expect(core.facePersonas.value).toHaveLength(1)
  })

  it("returnToLobby 只卸载 Pack，Core 底座与初始化态原样保留", async () => {
    stubBackend()
    const core = useCoreState()
    const session = usePackSession()
    await core.loadCore()
    const entered = await enterPackSession(session, "pack-a")
    expect(entered.set?.id).toBe("set-a2")

    leavePackSession(session)

    expect(session.activePackId.value).toBe("")
    expect(session.manifest.value).toBeNull()
    expect(session.selectedSetId.value).toBe("")
    expect(session.setList.value).toHaveLength(0)
    // Core 未被触碰
    expect(core.initialized.value).toBe(true)
    expect(core.globalConfig.value?.models).toHaveLength(1)
    expect(core.facePersonas.value).toHaveLength(1)
  })
})

describe("UI-1b / 表单镜像复制", () => {
  it("copyPackWardrobe 深拷贝配件与染色，不断链原包对象", () => {
    const item: WardrobeItem = { id: "it-1", value: "inner one", atomic_set: true, replaces_slots: ["bottom"] }
    const accessory: WardrobeItem = { id: "ac-1", value: "accessory one" }
    const source: ModularWardrobeSelection = {
      support_mode: "structured_lift",
      inner_top: item,
      outerwear: null,
      outerwear_state: "open",
      tuck_state: "auto",
      bottom: null,
      hosiery: null,
      footwear: null,
      accessories: [accessory],
      color_overrides: {},
      set_value: SET_VALUE,
      atomic_set: true,
      replaces_slots: ["bottom"],
    }
    const copy = copyPackWardrobe(source)
    expect(copy.inner_top).not.toBe(item)
    expect(copy.inner_top?.replaces_slots).not.toBe(item.replaces_slots)
    expect(copy.accessories[0]).not.toBe(accessory)
    expect(copy.set_value).toBe(SET_VALUE)
    copy.accessories.push({ id: "ac-2", value: "extra" })
    expect(source.accessories).toHaveLength(1)
  })
})

describe("UI-1b / buildAtomicLockMap", () => {
  const makeSelection = (overrides: Partial<ModularWardrobeSelection> = {}): ModularWardrobeSelection => ({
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

  it("一体件承载槽永不入锁，被接管槽位标 locked 并带统一原因", () => {
    const atomic: WardrobeItem = {
      id: "atomic-1",
      value: "molded latex bodysuit",
      atomic_set: true,
      replaces_slots: ["bottom", "outerwear"],
    }
    const map = buildAtomicLockMap(makeSelection({ inner_top: atomic }))
    expect(map.inner_top.locked).toBe(false)
    expect(map.bottom).toEqual({ locked: true, reason: ATOMIC_LOCK_REASON })
    expect(map.outerwear).toEqual({ locked: true, reason: ATOMIC_LOCK_REASON })
    expect(map.hosiery).toEqual({ locked: false, reason: "" })
    expect(map.footwear.locked).toBe(false)
    expect(map.accessories.locked).toBe(false)
  })

  it("无一体件时全部解锁；非原子承载槽即使声明 replaces_slots 也不锁", () => {
    const plain = buildAtomicLockMap(makeSelection())
    expect(Object.values(plain).every(entry => entry.locked === false)).toBe(true)

    const declaredOnly = buildAtomicLockMap(
      makeSelection({ inner_top: { id: "it-2", value: "plain tee", replaces_slots: ["bottom"] } })
    )
    expect(declaredOnly.bottom.locked).toBe(false)
  })
})

describe("UI-1b / resolveEscapeView", () => {
  it("大厅与创作台不响应视图回退，资产中心 / 作品库回创作台", () => {
    expect(resolveEscapeView("lobby")).toBeNull()
    expect(resolveEscapeView("studio")).toBeNull()
    expect(resolveEscapeView("asset")).toBe("studio")
    expect(resolveEscapeView("gallery")).toBe("studio")
  })
})

import { afterEach, describe, expect, it, vi } from "vitest"
import { useCoreState } from "../src/composables/useCoreState"
import { usePackSession } from "../src/composables/usePackSession"

/* ==========================================================================
 * COM-1：Core / Pack 状态隔离
 * - Core 经 /api/core 初始化一次，切包绝对保留 01–05 与垫图/人脸；
 * - Pack 态切包彻底重建，不把旧包对象带进新包。
 * 全部走 mock fetch。
 * ========================================================================== */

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
  faces: [
    { id: "face-1", name: "Luna" },
    { id: "face-2", name: "Nova" },
  ],
  story_tones: [{ id: "tone-1", label: "松弛日常" }],
}

const makePackPayload = (letter: "a" | "b") => {
  const upper = letter.toUpperCase()
  return {
    manifest: {
      schema_version: "2.0.0",
      id: `pack-${letter}`,
      name: `包 ${upper}`,
      default_set_id: `set-${letter}1`,
    },
    sets: {
      groups: [{ id: `group-${letter}`, label: `分组 ${upper}` }],
      sets: [
        {
          id: `set-${letter}1`,
          label: `套装 ${upper}1`,
          group_id: `group-${letter}`,
          value: `outfit ${letter}1`,
          recommended_scene_id: `scene-${letter}1`,
          recipe: { inner_top_id: `it-${letter}1` },
        },
      ],
    },
    wardrobe: {
      slots: {
        inner_top: [{ id: `it-${letter}1`, label: `内搭 ${upper}1`, value: `inner ${letter}1` }],
        accessories: [],
      },
    },
    scenes: {
      groups: [{ id: `scene-group-${letter}`, label: `场景组 ${upper}` }],
      scenes: [
        {
          id: `scene-${letter}1`,
          label: `场景 ${upper}1`,
          group_id: `scene-group-${letter}`,
          value: `scene ${letter}1`,
          main: true,
        },
      ],
    },
    stats: { sets: 1, items: 1, scenes: 1 },
    cover_url: null,
  }
}

const jsonResponse = (body: any, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as any

const installFetch = () => {
  const fetchMock = vi.fn(async (url: string) => {
    const href = String(url)
    if (href.endsWith("/api/core")) return jsonResponse(CORE_PAYLOAD)
    if (href.endsWith("/api/packs/pack-a")) return jsonResponse(makePackPayload("a"))
    if (href.endsWith("/api/packs/pack-b")) return jsonResponse(makePackPayload("b"))
    throw new Error(`unexpected url: ${href}`)
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("Core / Pack 状态隔离", () => {
  it("Core 只初始化一次（并发请求合并），切包后 01–05 / 词库 / 垫图 / 人脸原样保留", async () => {
    const fetchMock = installFetch()
    const core = useCoreState({ apiBase: "" })
    const pack = usePackSession({ apiBase: "" })

    // 并发两次初始化只发一次请求
    const [first, second] = await Promise.all([core.loadCore(), core.loadCore()])
    expect(first).not.toBeNull()
    expect(second).not.toBeNull()
    expect(core.initialized.value).toBe(true)
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/core"))
    ).toHaveLength(1)

    // 第三次调用直接命中已初始化快照，不再发请求
    await core.loadCore()
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/core"))
    ).toHaveLength(1)

    // 01–05 底座：摆好非默认值，模拟用户编辑
    core.coreForm.realism_mode = "raw"
    core.coreForm.capture_mode = "first_person" as any
    core.coreForm.aspect_ratio = "16:9"
    core.coreForm.image_size = "2K"
    core.coreForm.shot_type = "full body shot"
    core.coreForm.body_type = "slim"
    core.coreForm.cup_size = "C"
    core.coreForm.camera_height = "Low-Angle"
    core.coreForm.camera_direction = "Front"
    core.coreForm.expression = "soft smile"
    core.coreForm.unlock_hairstyle = true
    core.coreForm.lens_policy = "manual"
    core.coreForm.prompt_effect = "pixel-bead"
    core.coreForm.environmental_traces = { items: ["wind_tousled"], intensity: "subtle" }
    core.refImages.value = ["data:image/png;base64,AAAA"]
    core.setActiveFace("face-1")
    expect(core.activeFaceName.value).toBe("Luna")

    // 记录引用与值
    const formRef = core.coreForm
    const refImagesRef = core.refImages.value
    const poseRef = core.coreLibraries.pose
    const snapshot = {
      realism_mode: core.coreForm.realism_mode,
      capture_mode: core.coreForm.capture_mode,
      aspect_ratio: core.coreForm.aspect_ratio,
      image_size: core.coreForm.image_size,
      shot_type: core.coreForm.shot_type,
      body_type: core.coreForm.body_type,
      cup_size: core.coreForm.cup_size,
      camera_height: core.coreForm.camera_height,
      camera_direction: core.coreForm.camera_direction,
      expression: core.coreForm.expression,
      unlock_hairstyle: core.coreForm.unlock_hairstyle,
      lens_policy: core.coreForm.lens_policy,
      prompt_effect: core.coreForm.prompt_effect,
      environmental_traces: core.coreForm.environmental_traces,
    }
    const poseLibraryRef = core.coreLibraries.pose
    const faceRef = core.facePersonas.value

    // 连续切两个包，并在包内做选择/水合
    await pack.loadPack("pack-a")
    pack.hydrateSet("set-a1")
    pack.deepseek_prior_override.value = { a: 1 }
    await pack.loadPack("pack-b")

    // Core 引用不变
    expect(core.coreForm).toBe(formRef)
    expect(core.refImages.value).toBe(refImagesRef)
    expect(core.coreLibraries.pose).toBe(poseRef)
    expect(core.facePersonas.value).toBe(faceRef)

    // Core 值不变
    expect(core.coreForm).toMatchObject(snapshot)
    expect(core.coreForm.environmental_traces).toEqual({
      items: ["wind_tousled"],
      intensity: "subtle",
    })
    expect(core.refImages.value).toEqual(["data:image/png;base64,AAAA"])
    expect(core.activeFaceId.value).toBe("face-1")
    expect(core.activeFaceName.value).toBe("Luna")
    expect(core.coreLibraries.pose[0].value).toBe("pose one")
    expect(poseLibraryRef).toHaveLength(1)
    expect(core.storyTones.value[0].id).toBe("tone-1")
    expect(core.globalConfig.value?.models?.[0]?.id).toBe("doubao-seedream-5.5")

    // Pack 已切到 B
    expect(pack.activePackId.value).toBe("pack-b")
    expect(pack.manifest.value?.name).toBe("包 B")
  })

  it("切包后 Pack 态彻底重建：旧对象/旧选择/旧筛选都不残留", async () => {
    installFetch()
    const pack = usePackSession({ apiBase: "" })

    await pack.loadPack("pack-a")
    expect(pack.manifest.value?.id).toBe("pack-a")
    expect(pack.selectedSetId.value).toBe("set-a1")
    const oldSets = pack.setsData.value
    const oldWardrobe = pack.wardrobeData.value
    const oldScenes = pack.scenesData.value
    const oldModular = pack.modular_wardrobe.value

    pack.hydrateSet("set-a1")
    pack.compiledDraft.value = "包 A 草稿"
    pack.deepseek_prior_override.value = { occlusion_map: { a: 1 } }
    pack.categoryFilters.set = "group-a"
    pack.categoryFilters.scene = "scene-group-a"
    pack.categoryFilters.wardrobe = "inner_top"
    pack.searchQuery.value = "A1"

    await pack.loadPack("pack-b")

    expect(pack.activePackId.value).toBe("pack-b")
    expect(pack.manifest.value?.name).toBe("包 B")
    expect(pack.stats.value).toEqual({ sets: 1, items: 1, scenes: 1 })
    expect(pack.setsData.value).not.toBe(oldSets)
    expect(pack.wardrobeData.value).not.toBe(oldWardrobe)
    expect(pack.scenesData.value).not.toBe(oldScenes)
    expect(pack.setList.value.map(set => set.id)).toEqual(["set-b1"])
    expect(pack.selectedSetId.value).toBe("set-b1")
    expect(pack.selectedSceneId.value).toBe("scene-b1")

    // 五槽状态全部重建，不残留 A 包单品
    expect(pack.modular_wardrobe.value).not.toBe(oldModular)
    expect(pack.modular_wardrobe.value.inner_top).toBeNull()
    expect(pack.modular_wardrobe.value.accessories).toEqual([])
    expect(pack.deepseek_prior_override.value).toBeNull()
    expect(pack.compiledDraft.value).toBe("")
    expect(pack.categoryFilters).toEqual({ set: "ALL", scene: "ALL", wardrobe: "ALL" })
    expect(pack.searchQuery.value).toBe("")
    expect(pack._atomicSuppressed.value).toEqual({ active: false, slots: [], reason: "" })
  })

  it("Core 加载失败不阻塞 Pack 初始化，Pack 加载也不改写 Core 状态", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const href = String(url)
      if (href.endsWith("/api/core")) return jsonResponse({ detail: "core down" }, 500)
      if (href.endsWith("/api/packs/pack-a")) return jsonResponse(makePackPayload("a"))
      throw new Error(`unexpected url: ${href}`)
    })
    vi.stubGlobal("fetch", fetchMock)

    const core = useCoreState({ apiBase: "" })
    const pack = usePackSession({ apiBase: "" })

    const corePayload = await core.loadCore()
    expect(corePayload).toBeNull()
    expect(core.error.value).toBe("core down")
    expect(core.initialized.value).toBe(false)
    expect(core.coreForm.aspect_ratio).toBe("3:4")

    const packPayload = await pack.loadPack("pack-a")
    expect(packPayload).not.toBeNull()
    expect(pack.activePackId.value).toBe("pack-a")
    expect(core.coreForm.aspect_ratio).toBe("3:4")
    expect(core.initialized.value).toBe(false)
  })
})

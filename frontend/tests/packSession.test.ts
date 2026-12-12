import { afterEach, describe, expect, it, vi } from "vitest"
import { usePackSession } from "../src/composables/usePackSession"
import type { PackPayload } from "../src/types/packs"

/* ==========================================================================
 * COM-1：单包会话态 —— 竞态防护 / hydrateSet / 回放入口
 * 全部走 mock fetch，不触达真实网络。
 * ========================================================================== */

const makePack = (overrides: Partial<PackPayload> = {}): PackPayload => ({
  manifest: {
    schema_version: "2.0.0",
    id: "pack-a",
    name: "测试包 A",
    default_set_id: "set-a1",
  },
  sets: {
    groups: [{ id: "group-a", label: "日常" }],
    sets: [
      {
        id: "set-a1",
        label: "套装 A1",
        group_id: "group-a",
        value: "outfit a1",
        recommended_scene_id: "scene-a2",
        recipe: {
          inner_top_id: "it-a1",
          outerwear_id: "ow-a1",
          bottom_id: "bt-a1",
          hosiery_id: "ho-a1",
          footwear_id: "ft-a1",
          accessory_ids: ["ac-a1", "ac-a2", "ac-a1"],
          support_mode: "structured_lift",
          outerwear_state: "draped",
          tuck_state: "tucked",
          color_overrides: { inner_top: { hex: "#112233" } },
        },
      },
    ],
  },
  wardrobe: {
    slots: {
      inner_top: [{ id: "it-a1", label: "内搭 A1", value: "inner a1" }],
      outerwear: [{ id: "ow-a1", label: "外套 A1", value: "outer a1" }],
      bottom: [{ id: "bt-a1", label: "下装 A1", value: "bottom a1" }],
      hosiery: [{ id: "ho-a1", label: "袜装 A1", value: "hosiery a1" }],
      footwear: [{ id: "ft-a1", label: "鞋履 A1", value: "footwear a1" }],
      accessories: [
        { id: "ac-a1", label: "配饰 A1", value: "accessory a1" },
        { id: "ac-a2", label: "配饰 A2", value: "accessory a2" },
      ],
    },
  },
  scenes: {
    groups: [{ id: "scene-group-a", label: "室内" }],
    scenes: [
      {
        id: "scene-a1",
        label: "场景 A1",
        group_id: "scene-group-a",
        value: "scene a1",
        main: true,
      },
      {
        id: "scene-a2",
        label: "场景 A2",
        group_id: "scene-group-a",
        value: "scene a2",
      },
    ],
  },
  stats: { sets: 1, items: 6, scenes: 2 },
  cover_url: "/api/packs/pack-a/media/cover.webp",
  ...overrides,
})

const makePackB = (): PackPayload =>
  makePack({
    manifest: {
      schema_version: "2.0.0",
      id: "pack-b",
      name: "测试包 B",
      default_set_id: "set-b1",
    },
    sets: {
      groups: [{ id: "group-b", label: "通勤" }],
      sets: [
        {
          id: "set-b1",
          label: "套装 B1",
          group_id: "group-b",
          value: "outfit b1",
          recommended_scene_id: "scene-b1",
          recipe: { inner_top_id: "it-b1" },
        },
      ],
    },
    wardrobe: {
      slots: {
        inner_top: [{ id: "it-b1", label: "内搭 B1", value: "inner b1" }],
        accessories: [],
      },
    },
    scenes: {
      groups: [{ id: "scene-group-b", label: "户外" }],
      scenes: [
        {
          id: "scene-b1",
          label: "场景 B1",
          group_id: "scene-group-b",
          value: "scene b1",
          main: true,
        },
      ],
    },
    stats: { sets: 1, items: 1, scenes: 1 },
    cover_url: null,
  })

const jsonResponse = (body: any, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as any

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: any) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("usePackSession hydrateSet", () => {
  it("把 recipe 六槽水合进 modular_wardrobe，并联动推荐场景（可手动改选）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(makePack()))
    )
    const pack = usePackSession({ apiBase: "" })
    const payload = await pack.loadPack("pack-a")
    expect(payload).not.toBeNull()

    // 加载后的默认选择：manifest.default_set_id + main 场景
    expect(pack.selectedSetId.value).toBe("set-a1")
    expect(pack.selectedSceneId.value).toBe("scene-a1")

    const ok = pack.hydrateSet("set-a1")
    expect(ok).toBe(true)

    const mw = pack.modular_wardrobe.value
    expect(mw.inner_top?.id).toBe("it-a1")
    expect(mw.outerwear?.id).toBe("ow-a1")
    expect(mw.bottom?.id).toBe("bt-a1")
    expect(mw.hosiery?.id).toBe("ho-a1")
    expect(mw.footwear?.id).toBe("ft-a1")
    expect(mw.accessories.map(item => item.id)).toEqual(["ac-a1", "ac-a2"])
    expect(mw.support_mode).toBe("structured_lift")
    expect(mw.outerwear_state).toBe("draped")
    expect(mw.tuck_state).toBe("tucked")
    expect(mw.color_overrides).toEqual({ inner_top: { hex: "#112233" } })

    // 推荐场景联动
    expect(pack.selectedSceneId.value).toBe("scene-a2")

    // 联动之后仍可手动改选场景
    pack.selectedSceneId.value = "scene-a1"
    expect(pack.selectedScene.value?.label).toBe("场景 A1")

    // 非法套装不水合、不污染当前状态
    const before = pack.modular_wardrobe.value
    expect(pack.hydrateSet("not-exist")).toBe(false)
    expect(pack.modular_wardrobe.value).toBe(before)
  })
})

describe("usePackSession 切包与竞态", () => {
  it("快速连续切包时 abort 旧请求，旧响应晚到也不污染新包", async () => {
    const slowA = deferred<any>()
    const fetchMock = vi.fn(async (url: string, init?: any) => {
      if (String(url).endsWith("/api/packs/pack-a")) return slowA.promise
      if (String(url).endsWith("/api/packs/pack-b")) return jsonResponse(makePackB())
      throw new Error(`unexpected url: ${url}`)
    })
    vi.stubGlobal("fetch", fetchMock)

    const pack = usePackSession({ apiBase: "" })
    const first = pack.loadPack("pack-a")
    const second = pack.loadPack("pack-b")
    await second

    // 旧请求已被 abort（双保险之一）
    const firstInit = fetchMock.mock.calls[0][1]
    expect(firstInit?.signal?.aborted).toBe(true)

    expect(pack.activePackId.value).toBe("pack-b")
    expect(pack.manifest.value?.name).toBe("测试包 B")
    expect(pack.selectedSetId.value).toBe("set-b1")
    expect(pack.loading.value).toBe(false)

    // 旧包慢响应此刻才回来：必须被代次校验丢弃
    slowA.resolve(jsonResponse(makePack()))
    const stale = await first
    expect(stale).toBeNull()
    expect(pack.activePackId.value).toBe("pack-b")
    expect(pack.manifest.value?.id).toBe("pack-b")
    expect(pack.stats.value).toEqual({ sets: 1, items: 1, scenes: 1 })
    expect(pack.setList.value.map(set => set.id)).toEqual(["set-b1"])
  })

  it("unloadPack 彻底清零旧包缓存并将选择态换成新对象", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(makePack()))
    )
    const pack = usePackSession({ apiBase: "" })
    await pack.loadPack("pack-a")
    pack.hydrateSet("set-a1")
    pack.deepseek_prior_override.value = { occlusion_map: {} }
    pack.compiledDraft.value = "draft"
    pack.categoryFilters.set = "group-a"
    pack.searchQuery.value = "黑色"
    const oldModular = pack.modular_wardrobe.value

    pack.unloadPack()

    expect(pack.activePackId.value).toBe("")
    expect(pack.manifest.value).toBeNull()
    expect(pack.coverUrl.value).toBeNull()
    expect(pack.setsData.value).toBeNull()
    expect(pack.wardrobeData.value).toBeNull()
    expect(pack.scenesData.value).toBeNull()
    expect(pack.stats.value).toBeNull()
    expect(pack.selectedSetId.value).toBe("")
    expect(pack.selectedSceneId.value).toBe("")
    expect(pack.wardrobe_mode.value).toBe("set")
    expect(pack.modular_wardrobe.value).not.toBe(oldModular)
    expect(pack.modular_wardrobe.value.inner_top).toBeNull()
    expect(pack.deepseek_prior_override.value).toBeNull()
    expect(pack.compiledDraft.value).toBe("")
    expect(pack.categoryFilters).toEqual({ set: "ALL", scene: "ALL", wardrobe: "ALL" })
    expect(pack.searchQuery.value).toBe("")
    expect(pack._atomicSuppressed.value.active).toBe(false)
    expect(pack.loading.value).toBe(false)
  })

  it("loadPackForReplay 复用切包语义并返回同一 payload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(makePack()))
    )
    const pack = usePackSession({ apiBase: "" })
    const payload = await pack.loadPackForReplay("pack-a")
    expect(payload?.manifest.id).toBe("pack-a")
    expect(pack.activePackId.value).toBe("pack-a")
    expect(pack.selectedSet.value?.id).toBe("set-a1")
    expect(pack.sceneList.value).toHaveLength(2)
  })

  it("HTTP 失败时清空 activePackId 并暴露错误，不残留旧包数据", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ detail: { message: "包不存在" } }, 404))
    )
    const pack = usePackSession({ apiBase: "" })
    const payload = await pack.loadPack("pack-x")
    expect(payload).toBeNull()
    expect(pack.activePackId.value).toBe("")
    expect(pack.error.value).toBe("包不存在")
    expect(pack.manifest.value).toBeNull()
    expect(pack.loading.value).toBe(false)
  })
})

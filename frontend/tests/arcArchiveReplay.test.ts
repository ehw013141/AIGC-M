import { afterEach, describe, expect, it, vi } from "vitest"
import {
  buildArchivePackFields,
  buildStateSnapshotPackFields,
  resolveArchivePackRef,
  replayArchiveRecord,
  LEGACY_ARCHIVE_REPLAY_MESSAGE,
} from "../src/utils/archiveReplay"
import { usePackSession } from "../src/composables/usePackSession"
import type { PackPayload } from "../src/types/packs"

/* ==========================================================================
 * ARC-1：aigc-m.archive.v2 归档复现（全 mock fetch，不触达真实网络）
 * 覆盖：跨包切包复现 / 大厅态复现 / 目标包不存在与停用 / v1 非阻断 / 六槽完整性
 * ========================================================================== */

const makePack = (id: string, overrides: Partial<PackPayload> = {}): PackPayload => ({
  manifest: {
    schema_version: "2.0.0",
    id,
    name: `测试包 ${id}`,
    default_set_id: `set-${id}`,
  },
  sets: {
    groups: [{ id: `group-${id}`, label: "日常" }],
    sets: [
      {
        id: `set-${id}`,
        label: `套装 ${id}`,
        group_id: `group-${id}`,
        value: `outfit ${id}`,
        recommended_scene_id: `scene-${id}-main`,
        recipe: {
          inner_top_id: `it-${id}`,
          outerwear_id: `ow-${id}`,
          bottom_id: `bt-${id}`,
          hosiery_id: `ho-${id}`,
          footwear_id: `ft-${id}`,
          accessory_ids: [`ac-${id}-1`],
        },
      },
    ],
  },
  wardrobe: {
    slots: {
      inner_top: [{ id: `it-${id}`, label: "内搭", value: `inner ${id}` }],
      outerwear: [{ id: `ow-${id}`, label: "外套", value: `outer ${id}` }],
      bottom: [{ id: `bt-${id}`, label: "下装", value: `bottom ${id}` }],
      hosiery: [{ id: `ho-${id}`, label: "袜装", value: `hosiery ${id}` }],
      footwear: [{ id: `ft-${id}`, label: "鞋履", value: `footwear ${id}` }],
      accessories: [
        { id: `ac-${id}-1`, label: "配饰 1", value: `accessory ${id} 1` },
        { id: `ac-${id}-2`, label: "配饰 2", value: `accessory ${id} 2` },
      ],
    },
  },
  scenes: {
    groups: [{ id: `scene-group-${id}`, label: "室内" }],
    scenes: [
      {
        id: `scene-${id}-main`,
        label: "主场景",
        group_id: `scene-group-${id}`,
        value: `scene ${id} main`,
        main: true,
      },
      {
        id: `scene-${id}-alt`,
        label: "备用场景",
        group_id: `scene-group-${id}`,
        value: `scene ${id} alt`,
      },
    ],
  },
  stats: { sets: 1, items: 6, scenes: 2 },
  cover_url: null,
  ...overrides,
})

const makeLobbyPack = (id: string): PackPayload =>
  makePack(id, {
    manifest: {
      schema_version: "2.0.0",
      id,
      name: `大厅包 ${id}`,
      default_set_id: null,
    },
    sets: { groups: [], sets: [] },
    stats: { sets: 0, items: 6, scenes: 2 },
  })

const makeDisabledPack = (id: string): PackPayload =>
  makePack(id, {
    manifest: {
      schema_version: "2.0.0",
      id,
      name: `停用包 ${id}`,
      default_set_id: `set-${id}`,
      enabled: false,
    },
  })

/** 构造 v2 归档记录：顶层携带 pack_id/set_id（后端 archive_linkage 只认顶层） */
const makeV2Record = (
  packId: string,
  options: { set_id?: string | null; scene_id?: string | null } = {}
) => {
  const set_id = options.set_id === undefined ? `set-${packId}` : options.set_id
  const scene_id = options.scene_id === undefined ? `scene-${packId}-alt` : options.scene_id
  return {
    schema: "aigc-m.archive.v2",
    final_prompt: `prompt for ${packId}`,
    pack_id: packId,
    set_id,
    selected_scene_id: scene_id,
    metadata: {
      shot_type_label: "全身",
      wardrobe_mode: "modular",
      state_snapshot: {
        model: "doubao-seedream-5.5",
        realism_mode: "candid",
        aspect_ratio: "3:4",
        image_size: "1.5K",
        wardrobe_mode: "modular",
        pack_id: packId,
        set_id,
        selected_scene_id: scene_id,
        modular_wardrobe: {
          support_mode: "structured_lift",
          outerwear_state: "draped",
          tuck_state: "tucked",
          inner_top_id: `it-${packId}`,
          outerwear_id: `ow-${packId}`,
          bottom_id: `bt-${packId}`,
          hosiery_id: `ho-${packId}`,
          footwear_id: `ft-${packId}`,
          accessory_ids: [`ac-${packId}-1`, `ac-${packId}-2`],
          color_overrides: { inner_top: { hex: "#112233" } },
        },
      },
    },
  }
}

const jsonResponse = (body: any, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as any

type Route = { body: any; status?: number }
const installFetch = (routes: Record<string, Route>) => {
  const fetchMock = vi.fn(async (url: string) => {
    const route = routes[String(url)]
    if (!route) throw new Error(`unexpected url: ${url}`)
    return jsonResponse(route.body, route.status ?? 200)
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

const makeDeps = (pack: ReturnType<typeof usePackSession>) => {
  const applyCoreState = vi.fn()
  const enterWorkbench = vi.fn()
  const notify = vi.fn()
  return {
    deps: { pack, applyCoreState, enterWorkbench, notify },
    applyCoreState,
    enterWorkbench,
    notify,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("replayArchiveRecord v2 跨包复现", () => {
  it("切包后水合 wardrobe_mode / 选中套装 / 场景 / 六槽，并恢复 Core", async () => {
    installFetch({
      "/api/packs/pack-a": { body: makePack("pack-a") },
      "/api/packs/pack-b": { body: makePack("pack-b") },
    })
    const session = usePackSession({ apiBase: "" })
    await session.loadPack("pack-a")
    expect(session.activePackId.value).toBe("pack-a")

    const record = makeV2Record("pack-b")
    const { deps, applyCoreState, enterWorkbench, notify } = makeDeps(session)

    const outcome = await replayArchiveRecord(record, deps)

    expect(outcome).toMatchObject({
      status: "replayed",
      pack_id: "pack-b",
      switched: true,
      setMatched: true,
      sceneMatched: true,
    })
    expect(session.activePackId.value).toBe("pack-b")
    expect(session.manifest.value?.id).toBe("pack-b")
    expect(session.wardrobe_mode.value).toBe("modular")
    expect(session.selectedSetId.value).toBe("set-pack-b")
    expect(session.selectedSceneId.value).toBe("scene-pack-b-alt")

    const mw = session.modular_wardrobe.value
    expect(mw.inner_top?.id).toBe("it-pack-b")
    expect(mw.outerwear?.id).toBe("ow-pack-b")
    expect(mw.bottom?.id).toBe("bt-pack-b")
    expect(mw.hosiery?.id).toBe("ho-pack-b")
    expect(mw.footwear?.id).toBe("ft-pack-b")
    expect(mw.accessories.map(item => item.id)).toEqual(["ac-pack-b-1", "ac-pack-b-2"])
    expect(mw.support_mode).toBe("structured_lift")
    expect(mw.outerwear_state).toBe("draped")
    expect(mw.tuck_state).toBe("tucked")
    expect(mw.color_overrides).toEqual({ inner_top: { hex: "#112233" } })

    expect(applyCoreState).toHaveBeenCalledTimes(1)
    expect(applyCoreState.mock.calls[0][0]).toBe(record)
    expect(enterWorkbench).toHaveBeenCalledTimes(1)
    expect(notify).not.toHaveBeenCalled()
  })

  it("同包复现不再切包，复用当前会话", async () => {
    const fetchMock = installFetch({ "/api/packs/pack-b": { body: makePack("pack-b") } })
    const session = usePackSession({ apiBase: "" })
    await session.loadPack("pack-b")

    const { deps } = makeDeps(session)
    const outcome = await replayArchiveRecord(makeV2Record("pack-b"), deps)

    expect(outcome).toMatchObject({ status: "replayed", switched: false })
    // 只发生过一次加载请求
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("replayArchiveRecord 大厅态复现", () => {
  it("归档无 set_id 时只还原六槽与场景，不误选套装", async () => {
    installFetch({ "/api/packs/pack-lobby": { body: makeLobbyPack("pack-lobby") } })
    const session = usePackSession({ apiBase: "" })

    const record = makeV2Record("pack-lobby", { set_id: null })
    const { deps, applyCoreState } = makeDeps(session)
    const outcome = await replayArchiveRecord(record, deps)

    expect(outcome).toMatchObject({
      status: "replayed",
      switched: true,
      setMatched: false,
      sceneMatched: true,
    })
    expect(session.wardrobe_mode.value).toBe("modular")
    expect(session.selectedSetId.value).toBe("")
    const mw = session.modular_wardrobe.value
    expect(mw.inner_top?.id).toBe("it-pack-lobby")
    expect(mw.bottom?.id).toBe("bt-pack-lobby")
    expect(mw.footwear?.id).toBe("ft-pack-lobby")
    expect(mw.accessories.map(item => item.id)).toEqual(["ac-pack-lobby-1", "ac-pack-lobby-2"])
    expect(applyCoreState).toHaveBeenCalledTimes(1)
  })
})

describe("replayArchiveRecord 目标包不可用", () => {
  it("包不存在时返回友好提示，不崩溃、不回填 Core", async () => {
    installFetch({ "/api/packs/pack-ghost": { body: { detail: { message: "包不存在" } }, status: 404 } })
    const session = usePackSession({ apiBase: "" })
    const { deps, applyCoreState, enterWorkbench, notify } = makeDeps(session)

    const outcome = await replayArchiveRecord(makeV2Record("pack-ghost"), deps)

    expect(outcome.status).toBe("pack-unavailable")
    if (outcome.status !== "pack-unavailable") throw new Error("unreachable")
    expect(outcome.reason).toBe("missing")
    expect(outcome.pack_id).toBe("pack-ghost")
    expect(outcome.message).toContain("不存在或加载失败")
    expect(notify).toHaveBeenCalledWith(outcome.message)
    expect(applyCoreState).not.toHaveBeenCalled()
    expect(enterWorkbench).not.toHaveBeenCalled()
    expect(session.activePackId.value).toBe("")
  })

  it("包已停用时提示并卸载，不把停用包留在会话", async () => {
    installFetch({ "/api/packs/pack-off": { body: makeDisabledPack("pack-off") } })
    const session = usePackSession({ apiBase: "" })
    const { deps, applyCoreState, enterWorkbench, notify } = makeDeps(session)

    const outcome = await replayArchiveRecord(makeV2Record("pack-off"), deps)

    expect(outcome.status).toBe("pack-unavailable")
    if (outcome.status !== "pack-unavailable") throw new Error("unreachable")
    expect(outcome.reason).toBe("disabled")
    expect(outcome.message).toContain("已停用")
    expect(notify).toHaveBeenCalledWith(outcome.message)
    expect(applyCoreState).not.toHaveBeenCalled()
    expect(enterWorkbench).not.toHaveBeenCalled()
    expect(session.activePackId.value).toBe("")
    expect(session.manifest.value).toBeNull()
  })
})

describe("replayArchiveRecord v1 旧档", () => {
  it("仅弹非阻断提示，不发请求、不回填参数，原图与 Prompt 仍可读", async () => {
    const fetchMock = installFetch({})
    const session = usePackSession({ apiBase: "" })
    const { deps, applyCoreState, enterWorkbench, notify } = makeDeps(session)

    const record = {
      schema: "aigc-m.archive.v1",
      final_prompt: "legacy prompt text",
      metadata: {
        wardrobe_mode: "modular",
        state_snapshot: { modular_wardrobe: { inner_top_id: "old-id" } },
      },
    }
    const outcome = await replayArchiveRecord(record, deps)

    expect(outcome).toEqual({
      status: "legacy-unsupported",
      message: LEGACY_ARCHIVE_REPLAY_MESSAGE,
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(applyCoreState).not.toHaveBeenCalled()
    expect(enterWorkbench).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(LEGACY_ARCHIVE_REPLAY_MESSAGE)
    expect(resolveArchivePackRef(record)).toBeNull()
    // 提示不阻断原图查看与复制 Prompt：归档记录保持原样
    expect(record.final_prompt).toBe("legacy prompt text")
  })
})

describe("归档 v2 六槽快照完整性", () => {
  it("buildArchivePackFields 顶层字段与 state_snapshot 一致，并可被 resolveArchivePackRef 还原", () => {
    const selection = {
      support_mode: "structured_lift",
      outerwear_state: "draped",
      tuck_state: "tucked",
      inner_top: { id: "it-x", label: "内搭", value: "inner" },
      outerwear: { id: "ow-x", label: "外套", value: "outer" },
      bottom: { id: "bt-x", label: "下装", value: "bottom" },
      hosiery: { id: "ho-x", label: "袜装", value: "hosiery" },
      footwear: { id: "ft-x", label: "鞋履", value: "footwear" },
      accessories: [
        { id: "ac-x-1", label: "配饰 1", value: "accessory 1" },
        { id: "ac-x-2", label: "配饰 2", value: "accessory 2" },
      ],
      color_overrides: { inner_top: { hex: "#abcdef" } },
    } as any

    const input = {
      pack_id: "pack-x",
      set_id: "set-x",
      wardrobe_mode: "modular",
      selected_scene_id: "scene-x-alt",
      modular_wardrobe: selection,
    }
    const top = buildArchivePackFields(input)
    const snapshot = buildStateSnapshotPackFields(input)

    expect(top).toMatchObject({
      pack_id: "pack-x",
      set_id: "set-x",
      wardrobe_mode: "modular",
      selected_scene_id: "scene-x-alt",
      inner_top: "it-x",
      outerwear: "ow-x",
      bottom: "bt-x",
      hosiery: "ho-x",
      footwear: "ft-x",
      accessory_ids: ["ac-x-1", "ac-x-2"],
    })
    expect(snapshot).toEqual(top)

    const record = {
      pack_id: top.pack_id,
      set_id: top.set_id,
      wardrobe_mode: top.wardrobe_mode,
      selected_scene_id: top.selected_scene_id,
      metadata: {
        state_snapshot: {
          ...snapshot,
          modular_wardrobe: {
            support_mode: selection.support_mode,
            outerwear_state: selection.outerwear_state,
            tuck_state: selection.tuck_state,
            inner_top_id: "it-x",
            outerwear_id: "ow-x",
            bottom_id: "bt-x",
            hosiery_id: "ho-x",
            footwear_id: "ft-x",
            accessory_ids: ["ac-x-1", "ac-x-2"],
            color_overrides: { inner_top: { hex: "#abcdef" } },
          },
        },
      },
    }
    const ref = resolveArchivePackRef(record)
    expect(ref).not.toBeNull()
    expect(ref?.pack_id).toBe("pack-x")
    expect(ref?.set_id).toBe("set-x")
    expect(ref?.wardrobe_mode).toBe("modular")
    expect(ref?.selected_scene_id).toBe("scene-x-alt")
    expect(ref?.slots).toEqual({
      inner_top: "it-x",
      outerwear: "ow-x",
      bottom: "bt-x",
      hosiery: "ho-x",
      footwear: "ft-x",
      accessory_ids: ["ac-x-1", "ac-x-2"],
    })
    expect(ref?.modular_snapshot?.inner_top_id).toBe("it-x")
  })
})

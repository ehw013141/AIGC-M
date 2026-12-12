import { afterEach, describe, expect, it, vi } from "vitest"
import {
  useCreativeCenter,
  flattenGalleryGroups,
  groupGalleryByDate,
  type CreativeCenterDeps,
} from "../src/composables/useCreativeCenter"

/* ==========================================================================
 * Phase 3E 子单②：创意中心状态 / 守卫 / 调用链（方法层，无 @vue/test-utils）
 * 全部 Mock fetch 与依赖回调，绝不触达真实后端 / 外部接口。
 * ========================================================================== */

interface DepsHandle {
  deps: CreativeCenterDeps
  setHasCanvas: (v: boolean) => void
}

const makeDeps = (hasCanvasInitial = true): DepsHandle => {
  let hasCanvas = hasCanvasInitial
  const deps: CreativeCenterDeps = {
    apiBase: "http://127.0.0.1:8000",
    hasCanvasImage: () => hasCanvas,
    deepseekReady: () => true,
    setHistorySource: vi.fn(),
    getContrastMaster: () => ({ id: "eat-1", label: "吃面" }),
    getContrastCustom: () => "",
    runContrastB: vi.fn(),
    runPixelBead: vi.fn(),
    openCopywriting: vi.fn(),
    openDeconstruct: vi.fn(),
  }
  return { deps, setHasCanvas: v => (hasCanvas = v) }
}

const item = (date_folder: string, filename: string) => ({ date_folder, filename })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("创意中心 4 标签切换", () => {
  it("setTab 依次切换 deconstruct / contrast / pixel / copy", () => {
    const { deps } = makeDeps()
    const center = useCreativeCenter(deps)
    expect(center.activeTab.value).toBe("deconstruct")

    for (const tab of ["contrast", "pixel", "copy", "deconstruct"] as const) {
      center.setTab(tab)
      expect(center.activeTab.value).toBe(tab)
    }
  })
})

describe("无当前成图时不死锁", () => {
  it("默认历史库，且 selectSegment('canvas') 被守卫回落不报错", () => {
    const { deps } = makeDeps(false)
    const center = useCreativeCenter(deps)

    expect(center.canvasAvailable.value).toBe(false)
    expect(center.sourceSegment.value).toBe("history")

    center.selectSegment("canvas")
    expect(center.sourceSegment.value).toBe("history")
    expect(center.localError.value).toBe("")
    expect(deps.setHistorySource).not.toHaveBeenCalled()
  })

  it("历史库未选图时 generateContrast 给出可展示提示且不发起请求", () => {
    const { deps } = makeDeps(true)
    const center = useCreativeCenter(deps)
    center.selectSegment("history")

    center.generateContrast()
    expect(center.localError.value).toContain("请先从历史作品库选择")
    expect(deps.runContrastB).not.toHaveBeenCalled()
  })
})

describe("选历史图后的调用链", () => {
  it("selectHistory 同步 pipeline 源图，并驱动 AB / 拼豆 / 看图说话", () => {
    const { deps } = makeDeps(true)
    const center = useCreativeCenter(deps)
    const ref = item("2026-01-01", "a.png")

    center.selectHistory(ref)
    expect(center.selectedHistory.value).toEqual(ref)
    expect(center.sourceSegment.value).toBe("history")
    expect(deps.setHistorySource).toHaveBeenCalledWith({ date_folder: "2026-01-01", filename: "a.png" })

    center.generateContrast()
    expect(deps.runContrastB).toHaveBeenCalledWith({ id: "eat-1", label: "吃面" }, "")

    center.generatePixel()
    expect(deps.runPixelBead).toHaveBeenCalledWith("history")

    center.startCopywriting()
    expect(deps.openCopywriting).toHaveBeenCalledWith({ date_folder: "2026-01-01", filename: "a.png" })
  })

  it("当前画布源时 generatePixel 走 canvas，切回画布会清除历史源", () => {
    const { deps } = makeDeps(true)
    const center = useCreativeCenter(deps)
    center.selectHistory(item("2026-01-01", "a.png"))

    center.generatePixel()
    expect(deps.runPixelBead).toHaveBeenLastCalledWith("history")

    center.selectSegment("canvas")
    expect(center.selectedHistory.value).toBeNull()
    expect(deps.setHistorySource).toHaveBeenLastCalledWith(null)

    center.generatePixel()
    expect(deps.runPixelBead).toHaveBeenLastCalledWith("canvas")

    center.startCopywriting()
    expect(deps.openCopywriting).toHaveBeenLastCalledWith(null)
  })
})

describe("openWithHistory 快捷预选", () => {
  it("预选历史图并直达看图说话", () => {
    const { deps } = makeDeps(true)
    const center = useCreativeCenter(deps)

    const ref = center.openWithHistory(item("2026-02-02", "b.png"))
    expect(ref).toEqual({ date_folder: "2026-02-02", filename: "b.png" })
    expect(center.activeTab.value).toBe("copy")
    expect(center.selectedHistory.value).toEqual({ date_folder: "2026-02-02", filename: "b.png" })
    expect(center.sourceSegment.value).toBe("history")
    expect(deps.setHistorySource).toHaveBeenLastCalledWith({ date_folder: "2026-02-02", filename: "b.png" })
  })
})

describe("/api/gallery 回源与纯函数", () => {
  it("loadGallery 直连 /api/gallery 并展开 groups", async () => {
    const { deps } = makeDeps()
    const center = useCreativeCenter(deps)
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        groups: [
          { root: item("2026-03-03", "x.png"), children: [item("2026-03-03", "x-b.png")] },
          { root: item("2026-03-02", "y.png"), children: [] },
        ],
      }),
    }))
    vi.stubGlobal("fetch", fetchMock)

    await center.loadGallery()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const calledUrl = String((fetchMock.mock.calls[0] as any[])[0])
    expect(calledUrl).toContain("/api/gallery")
    expect(calledUrl).toContain("filter_type=all")
    expect(center.galleryItems.value.map(i => i.filename)).toEqual(["x.png", "x-b.png", "y.png"])
    expect(center.galleryGroups.value.map(g => g.date)).toEqual(["2026-03-03", "2026-03-02"])
    expect(center.galleryLoading.value).toBe(false)
    expect(center.galleryError.value).toBe("")
  })

  it("flattenGalleryGroups 保留父原图与子衍生图顺序", () => {
    const groups = [
      { root: item("2026-01-02", "r.png"), children: [item("2026-01-02", "c1.png"), item("2026-01-02", "c2.png")] },
      { root: item("2026-01-01", "old.png"), children: [] },
    ]
    expect(flattenGalleryGroups(groups).map(i => i.filename)).toEqual([
      "r.png",
      "c1.png",
      "c2.png",
      "old.png",
    ])
  })

  it("groupGalleryByDate 按日期倒序并剔除空日期", () => {
    const items = [
      item("2026-01-01", "a.png"),
      item("2026-01-03", "b.png"),
      item("2026-01-01", "c.png"),
      { date_folder: "", filename: "dirty.png" },
    ]
    const grouped = groupGalleryByDate(items)
    expect(grouped.map(g => g.date)).toEqual(["2026-01-03", "2026-01-01"])
    expect(grouped[1].items.map(i => i.filename)).toEqual(["a.png", "c.png"])
  })
})

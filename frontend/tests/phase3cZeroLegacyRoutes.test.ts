import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createPacksApi } from "../src/api/packsApi"
import { synthesizeCurrentSlots } from "../src/utils/slotSynthesis"

/* ==========================================================================
 * Phase 3C：旧路由归零
 *  - 运行时：Packs API 全链路（读包 / 写场景 / 两阶段删除）只命中 /api/packs/*
 *  - 静态门禁：App.vue / GroupedAssetView.vue 不得再出现 /api/assets、/api/styles
 * ========================================================================== */

type Call = { url: string; init: any }

const jsonResponse = (data: any, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(data),
  }) as any

let calls: Call[] = []

const mockFetch = () => {
  const fn = vi.fn(async (url: string, init: any) => {
    calls.push({ url: String(url), init })
    return jsonResponse({ status: "success", cleaned_sets: [], cleaned_outfits: [] })
  })
  vi.stubGlobal("fetch", fn)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
  calls = []
})

const SRC = join(__dirname, "..", "src")
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8")

describe("Packs API 运行时不触达旧路由", () => {
  it("读包 / 写场景 / 删场景全部落在 /api/packs/*", async () => {
    mockFetch()
    const api = createPacksApi("http://127.0.0.1:8000")
    await api.getPack("urban_chic")
    await api.createScene("urban_chic", { label: "场景", group_id: "g1", value: "scene en" })
    await api.deleteScene("urban_chic", "scene_1", true)

    expect(calls.length).toBe(3)
    for (const call of calls) {
      expect(call.url).toContain("/api/packs/")
      expect(call.url.includes("/api/assets/")).toBe(false)
      expect(call.url.includes("/api/styles")).toBe(false)
      expect(call.url.includes("/api/wardrobe/")).toBe(false)
    }
    expect(calls[2].url).toContain("force=true")
  })
})

describe("源码静态门禁：旧路由字符串必须为 0", () => {
  const files = ["App.vue", "components/GroupedAssetView.vue"]

  it("App.vue 与 GroupedAssetView.vue 不含 /api/assets/、/api/styles、/api/wardrobe/", () => {
    for (const file of files) {
      const src = read(file)
      expect(src.includes("/api/assets/"), `${file} 仍含 /api/assets/`).toBe(false)
      expect(src.includes("/api/styles"), `${file} 仍含 /api/styles`).toBe(false)
      expect(src.includes("/api/wardrobe/"), `${file} 仍含 /api/wardrobe/`).toBe(false)
    }
  })

  it("App.vue 不再保留 fetchWardrobeCatalog 旧函数", () => {
    expect(read("App.vue").includes("fetchWardrobeCatalog")).toBe(false)
  })
})

describe("currentSlots 由 Core + 当前包合成", () => {
  it("clothing / scene 带包内实体 id，可直接驱动组内改删", () => {
    const slots = synthesizeCurrentSlots({
      corePose: [{ label: "日常", category: "日常", options: [{ label: "站姿", value: "stand" }] }],
      coreMakeup: [],
      coreLighting: [],
      coreCamera: [],
      sets: {
        groups: [{ id: "g1", label: "套组一" }],
        sets: [
          {
            id: "set-1",
            label: "套装一",
            group_id: "g1",
            value: "set value en",
            recommended_scene_id: "scene-1",
            recipe: {},
          },
        ],
      },
      scenes: {
        groups: [{ id: "sg1", label: "场景组一" }],
        scenes: [{ id: "scene-1", label: "窗边 (Window)", group_id: "sg1", value: "window scene" }],
      },
    })

    const clothing = slots.clothing.options[0]
    expect(clothing.id).toBe("g1")
    expect(clothing.options[0].id).toBe("set-1")
    expect(clothing.options[0].recommended_scene).toBe("窗边")

    const scene = slots.scene.options[0]
    expect(scene.id).toBe("sg1")
    expect(scene.options[0].id).toBe("scene-1")

    expect(slots.pose.options[0].options[0].value).toBe("stand")
  })
})

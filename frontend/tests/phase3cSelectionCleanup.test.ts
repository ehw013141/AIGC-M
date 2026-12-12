import { describe, expect, it } from "vitest"
import {
  applyDeletionCleanupToModular,
  captureSelectionSnapshot,
  planDeletionCleanup,
} from "../src/utils/assetSelectionCleanup"

/* ==========================================================================
 * Phase 3C：删除后选中态清理（纯函数）
 * 核心约束：快照必须在「删除前」抓取；重载后按存活集合判定，不依赖重置后的
 * selectedSceneId / selectedSetId。
 * ========================================================================== */

const modular = {
  inner_top: { id: "top-1" },
  outerwear: null,
  bottom: { id: "bottom-1" },
  hosiery: null,
  footwear: null,
  accessories: [{ id: "acc-1" }, { id: "acc-2" }],
}

const snapshot = captureSelectionSnapshot({
  sceneValue: "scene value A",
  clothingValue: "set value A",
  modular,
})

describe("captureSelectionSnapshot", () => {
  it("抓取生效中的场景 / 套装值链表单值", () => {
    expect(snapshot.sceneValue).toBe("scene value A")
    expect(snapshot.clothingValue).toBe("set value A")
  })

  it("六槽 id 归一为数组（含多个配饰，空槽为空数组）", () => {
    expect(snapshot.slotIds.inner_top).toEqual(["top-1"])
    expect(snapshot.slotIds.bottom).toEqual(["bottom-1"])
    expect(snapshot.slotIds.outerwear).toEqual([])
    expect(snapshot.slotIds.accessories).toEqual(["acc-1", "acc-2"])
  })
})

describe("planDeletionCleanup", () => {
  it("删除的正是当前场景 → clearScene", () => {
    const plan = planDeletionCleanup(snapshot, {
      sceneValues: ["scene value B"],
      clothingValues: ["set value A"],
      slotIds: { inner_top: ["top-1"], bottom: ["bottom-1"], accessories: ["acc-1", "acc-2"] },
    })
    expect(plan.clearScene).toBe(true)
    expect(plan.clearClothing).toBe(false)
    expect(plan.clearedSlots).toEqual([])
  })

  it("删除的是其它场景 → 当前场景仍在存活集合，不清空", () => {
    const plan = planDeletionCleanup(snapshot, {
      sceneValues: ["scene value A"],
      clothingValues: ["set value A"],
      slotIds: { inner_top: ["top-1"], bottom: ["bottom-1"], accessories: ["acc-1", "acc-2"] },
    })
    expect(plan.clearScene).toBe(false)
    expect(plan.clearClothing).toBe(false)
    expect(plan.clearedSlots).toEqual([])
  })

  it("当前套装被删 → clearClothing", () => {
    const plan = planDeletionCleanup(snapshot, {
      sceneValues: ["scene value A"],
      clothingValues: ["set value B"],
      slotIds: { inner_top: ["top-1"], bottom: ["bottom-1"], accessories: ["acc-1", "acc-2"] },
    })
    expect(plan.clearClothing).toBe(true)
    expect(plan.clearScene).toBe(false)
  })

  it("内搭单品被删 → 只清 inner_top，不误伤配饰", () => {
    const plan = planDeletionCleanup(snapshot, {
      sceneValues: ["scene value A"],
      clothingValues: ["set value A"],
      slotIds: { inner_top: [], bottom: ["bottom-1"], accessories: ["acc-1", "acc-2"] },
    })
    expect(plan.clearedSlots).toEqual(["inner_top"])
  })

  it("配饰少了一个 → 整个 accessories 槽清空", () => {
    const plan = planDeletionCleanup(snapshot, {
      sceneValues: ["scene value A"],
      clothingValues: ["set value A"],
      slotIds: { inner_top: ["top-1"], bottom: ["bottom-1"], accessories: ["acc-1"] },
    })
    expect(plan.clearedSlots).toEqual(["accessories"])
  })

  it("快照为空选择 → 不做任何清理", () => {
    const empty = captureSelectionSnapshot({ sceneValue: "", clothingValue: "", modular: {} })
    const plan = planDeletionCleanup(empty, { sceneValues: [], clothingValues: [], slotIds: {} })
    expect(plan).toEqual({ clearScene: false, clearClothing: false, clearedSlots: [] })
  })
})

describe("applyDeletionCleanupToModular（P2-1 清槽：改选后删除零悬空 + 染色同步）", () => {
  it("手动改选 bottom 后删除该单品 → 清空 bottom 且零悬空", () => {
    // 模拟用户手动改选后的实时 formState.modular_wardrobe 快照
    const liveModular = {
      inner_top: { id: "top-1" },
      outerwear: null,
      bottom: { id: "bottom-manual" },
      hosiery: null,
      footwear: null,
      accessories: [],
      color_overrides: {},
    }
    const liveSnapshot = captureSelectionSnapshot({
      sceneValue: "",
      clothingValue: "",
      modular: liveModular,
    })
    // 重载后该 bottom 已不在存活集合（被删）
    const plan = planDeletionCleanup(liveSnapshot, {
      sceneValues: [],
      clothingValues: [],
      slotIds: { inner_top: ["top-1"], bottom: [], accessories: [] },
    })
    expect(plan.clearedSlots).toEqual(["bottom"])

    applyDeletionCleanupToModular(liveModular, plan)
    expect(liveModular.bottom).toBeNull()
    expect(liveModular.inner_top).toEqual({ id: "top-1" })
  })

  it("被删槽的 color_overrides 同步清除，未删槽染色保留", () => {
    const liveModular: any = {
      inner_top: { id: "top-1" },
      outerwear: null,
      bottom: { id: "bottom-1" },
      hosiery: null,
      footwear: null,
      accessories: [],
      color_overrides: {
        bottom: { hex: "#A1B2C3", promptColor: "dusty teal", labelZh: "灰青" },
        inner_top: { hex: "#112233", promptColor: "deep navy", labelZh: "藏蓝" },
      },
    }
    applyDeletionCleanupToModular(liveModular, { clearScene: false, clearClothing: false, clearedSlots: ["bottom"] })
    expect(liveModular.bottom).toBeNull()
    expect(liveModular.color_overrides.bottom).toBeUndefined()
    // 未删槽的染色不得误伤
    expect(liveModular.color_overrides.inner_top).toEqual({
      hex: "#112233",
      promptColor: "deep navy",
      labelZh: "藏蓝",
    })
  })

  it("accessories 置 [] 时同步清除 accessories 的 color_overrides", () => {
    const liveModular: any = {
      inner_top: null,
      outerwear: null,
      bottom: null,
      hosiery: null,
      footwear: null,
      accessories: [{ id: "acc-1" }],
      color_overrides: {
        accessories: { hex: "#000000", promptColor: "black", labelZh: "黑" },
      },
    }
    applyDeletionCleanupToModular(liveModular, {
      clearScene: false,
      clearClothing: false,
      clearedSlots: ["accessories"],
    })
    expect(liveModular.accessories).toEqual([])
    expect(liveModular.color_overrides.accessories).toBeUndefined()
  })

  it("无 color_overrides 时不抛错（防御性）", () => {
    const liveModular: any = { bottom: { id: "b" }, accessories: [] }
    expect(() =>
      applyDeletionCleanupToModular(liveModular, {
        clearScene: false,
        clearClothing: false,
        clearedSlots: ["bottom", "accessories"],
      })
    ).not.toThrow()
    expect(liveModular.bottom).toBeNull()
    expect(liveModular.accessories).toEqual([])
  })
})

import { describe, expect, it } from "vitest"
import { randomizeModularWardrobeSlots } from "../src/utils/smartRandomizer"
import { resolveAtomicSuppression } from "../src/prompt/builders/photography/wardrobe"

/* ==========================================================================
 * Phase 3B：smartRandomizer × 一体件（atomic_set）联动
 *
 * 需求：inner_top 带 atomic_set:true 且 replaces_slots 含 outerwear / bottom 时，
 *      随机化必须把被接管槽位置空，outerwear_state 归 "none"，
 *      support_mode 仍须落在三合法值内。
 * 手段：确定性 rand = () => 0（全部取池首），不依赖 Math.random。
 * ========================================================================== */

const forcedRand = () => 0

const item = (id: string, overrides: Record<string, any> = {}) => ({
  id,
  label: id,
  value: id,
  ...overrides,
})

const makeSlots = (innerTop: any): any => ({
  inner_top: [innerTop],
  outerwear: [item("ow-pick-a"), item("ow-pick-b")],
  bottom: [item("bt-pick-a"), item("bt-pick-b")],
  hosiery: [item("ho-pick")],
  footwear: [item("ft-pick")],
  accessories: [item("ac-pick")],
})

/** 当前选择：inner_top 故意指向另一个 id，让 pickObj 的候选池包含目标一体件 */
const makeSelection = (): any => ({
  support_mode: "default",
  outerwear_state: "open",
  tuck_state: "tucked",
  inner_top: item("inner-current"),
  outerwear: item("ow-current"),
  bottom: item("bt-current"),
  hosiery: item("ho-current"),
  footwear: item("ft-current"),
  accessories: [item("ac-current")],
  color_overrides: {},
  atomic_set: false,
  replaces_slots: [],
})

describe("randomizeModularWardrobeSlots × atomic_set=一体件", () => {
  it("inner_top atomic_set:true + replaces 含 outerwear/bottom → 锁槽清空且 outerwear_state=none", () => {
    const atomicCarrier = item("it-atomic", {
      atomic_set: true,
      replaces_slots: ["outerwear", "bottom"],
    })
    const mw = makeSelection()
    const slots = makeSlots(atomicCarrier)

    randomizeModularWardrobeSlots(mw, slots, forcedRand)

    // 一体件被选中且原子声明被保留，抑制关系成立
    expect(mw.inner_top?.id).toBe("it-atomic")
    const suppression = resolveAtomicSuppression(mw)
    expect(suppression.active).toBe(true)
    expect(suppression.lockedSlots).toEqual(["outerwear", "bottom"])

    // 被接管槽位一律置空
    expect(mw.outerwear).toBeNull()
    expect(mw.bottom).toBeNull()

    // 无外套时必须显式落 none，不能残留 open / draped
    expect(mw.outerwear_state).toBe("none")

    // 未声明接管的槽位照常随机（rand=0 必取池首）
    expect(mw.hosiery?.id).toBe("ho-pick")
    expect(mw.footwear?.id).toBe("ft-pick")

    // 三合法值之外不得出现
    expect(["default", "structured_lift", "unstructured_drape"]).toContain(mw.support_mode)
  })

  it("negative control：replaces 不含 outerwear → 不产生 none 恒定，外套可被随机到", () => {
    const atomicCarrier = item("it-atomic-bottom-only", {
      atomic_set: true,
      replaces_slots: ["bottom"],
    })
    const mw = makeSelection()
    const slots = makeSlots(atomicCarrier)

    randomizeModularWardrobeSlots(mw, slots, forcedRand)

    const suppression = resolveAtomicSuppression(mw)
    expect(suppression.lockedSlots).toEqual(["bottom"])

    // bottom 被接管
    expect(mw.bottom).toBeNull()
    // outerwear 未接管：rand=0 < 0.55 → 必取池首，state 不允许为 none
    expect(mw.outerwear?.id).toBe("ow-pick-a")
    expect(mw.outerwear_state).not.toBe("none")
  })

  it("普通单品（无 atomic_set）不触发任何抑制", () => {
    const plain = item("it-plain")
    const mw = makeSelection()
    const slots = makeSlots(plain)

    randomizeModularWardrobeSlots(mw, slots, forcedRand)

    const suppression = resolveAtomicSuppression(mw)
    expect(suppression.active).toBe(false)
    expect(suppression.lockedSlots).toEqual([])
    expect(mw.bottom?.id).toBe("bt-pick-a")
  })
})

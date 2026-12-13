import { describe, it, expect } from "vitest"
import {
  LINEAGE_DRAG_THRESHOLD,
  canStartLineageDrag,
  exceedsLineageDragThreshold,
  resolveLineageOverflow,
  shouldConvertWheelToHorizontal,
} from "../src/utils/lineageScroll"

describe("resolveLineageOverflow: 谱系条左右溢出提示", () => {
  const container = { scrollWidth: 600, clientWidth: 400 }

  it("内容不溢出时两侧均不提示", () => {
    expect(resolveLineageOverflow({ ...container, scrollWidth: 400, scrollLeft: 0 })).toEqual({
      scrollable: false,
      left: false,
      right: false,
    })
    // 亚像素误差（<=1px）不算可滚动
    expect(resolveLineageOverflow({ ...container, scrollWidth: 400.8, scrollLeft: 0 }).scrollable).toBe(false)
  })

  it("停在最左：仅右侧提示", () => {
    expect(resolveLineageOverflow({ ...container, scrollLeft: 0 })).toEqual({
      scrollable: true,
      left: false,
      right: true,
    })
  })

  it("居中：两侧均提示", () => {
    expect(resolveLineageOverflow({ ...container, scrollLeft: 100 })).toEqual({
      scrollable: true,
      left: true,
      right: true,
    })
  })

  it("停在最右：仅左侧提示", () => {
    expect(resolveLineageOverflow({ ...container, scrollLeft: 200 })).toEqual({
      scrollable: true,
      left: true,
      right: false,
    })
  })
})

describe("canStartLineageDrag: 左键 + 溢出才可拖拽", () => {
  it("左键且溢出 → 可拖拽", () => {
    expect(canStartLineageDrag(0, { scrollWidth: 600, clientWidth: 400 })).toBe(true)
  })

  it("非左键（中键/右键）不拖拽", () => {
    expect(canStartLineageDrag(1, { scrollWidth: 600, clientWidth: 400 })).toBe(false)
    expect(canStartLineageDrag(2, { scrollWidth: 600, clientWidth: 400 })).toBe(false)
  })

  it("无可滚动空间不拖拽", () => {
    expect(canStartLineageDrag(0, { scrollWidth: 400, clientWidth: 400 })).toBe(false)
  })
})

describe("exceedsLineageDragThreshold: 5px 阈值", () => {
  it("纯水平位移 <5px 放行 click", () => {
    expect(exceedsLineageDragThreshold(4.9, 0)).toBe(false)
  })

  it("纯水平位移 >=5px 判定拖拽", () => {
    expect(exceedsLineageDragThreshold(5, 0)).toBe(true)
    expect(exceedsLineageDragThreshold(-8, 0)).toBe(true)
  })

  it("按总位移判定（斜向移动同样生效）", () => {
    expect(exceedsLineageDragThreshold(3, 3)).toBe(false)
    expect(exceedsLineageDragThreshold(3, 4)).toBe(true)
  })

  it("默认阈值为 5px", () => {
    expect(LINEAGE_DRAG_THRESHOLD).toBe(5)
  })
})

describe("shouldConvertWheelToHorizontal: 竖向滚轮转横滚", () => {
  const scrollable = { scrollWidth: 600, clientWidth: 400 }

  it("纵向占主导且可横向滚动 → 转横滚", () => {
    expect(shouldConvertWheelToHorizontal(0, 120, scrollable)).toBe(true)
  })

  it("触控板原生横滚（横向占主导）不拦截", () => {
    expect(shouldConvertWheelToHorizontal(80, 10, scrollable)).toBe(false)
    expect(shouldConvertWheelToHorizontal(50, 50, scrollable)).toBe(false)
  })

  it("不可横向滚动时不拦截，保留页面纵向滚动", () => {
    expect(shouldConvertWheelToHorizontal(0, 120, { scrollWidth: 400, clientWidth: 400 })).toBe(false)
  })
})

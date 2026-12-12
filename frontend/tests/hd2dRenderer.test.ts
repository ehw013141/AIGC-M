import { afterEach, describe, expect, it, vi } from "vitest"
import {
  DEFAULT_LIGHTING_HINT,
  Hd2dRenderer,
  SHADOW_COMBINED_CAP,
  SHADOW_CONTACT_CAP,
  SHADOW_DIRECTIONAL_CAP,
  clampScale,
  defaultRenderSettings,
  effectiveShadowStrength,
  lightVectorForAngle,
  normalizeEvenSize,
  normalizeLightingHint,
  shadowChannelStrength,
  shadowVectorForAngle,
  twoChannelShadowAlphas,
} from "../src/utils/hd2dRenderer"

/* ==========================================================================
 * HD-2D 打光台纯数学辅助函数
 *
 * 只覆盖 node 环境可测的独立导出：限幅 / 偶数归一化 / 光向映射 / hint 兜底。
 * WebGL 渲染路径依赖真实浏览器 GL 上下文，不在单元测试内触碰。
 * ========================================================================== */

describe("clampScale 缩放限幅", () => {
  it("限幅到 0.5–1.6，步长 0.1", () => {
    expect(clampScale(0.01)).toBe(0.5)
    expect(clampScale(5)).toBe(1.6)
    expect(clampScale(1.24)).toBe(1.2)
    expect(clampScale(1.26)).toBe(1.3)
    expect(clampScale("1.44")).toBe(1.4)
  })

  it("非法值回落 1.0", () => {
    expect(clampScale(undefined)).toBe(1)
    expect(clampScale("abc")).toBe(1)
    expect(clampScale(NaN)).toBe(1)
  })
})

describe("normalizeEvenSize 偶数归一化", () => {
  it("奇数就近取整到偶数", () => {
    expect(normalizeEvenSize(1281, 721)).toEqual({ width: 1282, height: 722 })
    expect(normalizeEvenSize(641, 361)).toEqual({ width: 642, height: 362 })
  })

  it("偶数原样保留，字符串数字可解析", () => {
    expect(normalizeEvenSize(100, 50)).toEqual({ width: 100, height: 50 })
    expect(normalizeEvenSize("800", "600")).toEqual({ width: 800, height: 600 })
  })

  it("非法值回落默认 1280×720，或调用方传入的 fallback", () => {
    expect(normalizeEvenSize(0, -4)).toEqual({ width: 1280, height: 720 })
    expect(normalizeEvenSize(NaN, NaN, { width: 900, height: 600 })).toEqual({ width: 900, height: 600 })
    // 下限 2px
    expect(normalizeEvenSize(1, 1)).toEqual({ width: 2, height: 2 })
  })
})

describe("lightVectorForAngle / shadowVectorForAngle 角度映射", () => {
  it("屏幕坐标下 0°→右、90°→上、180°→左、270°→下", () => {
    const right = lightVectorForAngle(0)
    expect(right.x).toBeCloseTo(1)
    expect(right.y).toBeCloseTo(0)

    const up = lightVectorForAngle(90)
    expect(up.x).toBeCloseTo(0)
    expect(up.y).toBeCloseTo(-1)

    const left = lightVectorForAngle(180)
    expect(left.x).toBeCloseTo(-1)
    expect(left.y).toBeCloseTo(0)

    const down = lightVectorForAngle(270)
    expect(down.x).toBeCloseTo(0)
    expect(down.y).toBeCloseTo(1)
  })

  it("超范围角度按 360° 归一", () => {
    const a = lightVectorForAngle(450)
    const b = lightVectorForAngle(90)
    expect(a.x).toBeCloseTo(b.x)
    expect(a.y).toBeCloseTo(b.y)
  })

  it("投影方向与主光相反", () => {
    for (const deg of [0, 45, 90, 135, 180, 225, 270, 315]) {
      const light = lightVectorForAngle(deg)
      const shadow = shadowVectorForAngle(deg)
      expect(shadow.x).toBeCloseTo(-light.x)
      expect(shadow.y).toBeCloseTo(-light.y)
    }
  })
})

describe("normalizeLightingHint 非法 lighting_hint 兜底", () => {
  it("空输入回落默认 hint", () => {
    expect(normalizeLightingHint(null)).toEqual(DEFAULT_LIGHTING_HINT)
    expect(normalizeLightingHint(undefined)).toEqual(DEFAULT_LIGHTING_HINT)
  })

  it("非法字段逐项兜底，合法字段归一化", () => {
    const hint = normalizeLightingHint({
      light_angle_deg: -90,
      ambient_hex: "#ABCDEF",
      rim_hex: "not-a-hex",
      shadow_opacity: 2,
    })
    expect(hint.light_angle_deg).toBe(270)
    expect(hint.ambient_hex).toBe("#abcdef")
    expect(hint.rim_hex).toBe(DEFAULT_LIGHTING_HINT.rim_hex)
    expect(hint.shadow_opacity).toBe(1)
  })

  it("非数字角度与字符串浓度", () => {
    const hint = normalizeLightingHint({
      light_angle_deg: "abc",
      shadow_opacity: "0.3",
    })
    expect(hint.light_angle_deg).toBe(DEFAULT_LIGHTING_HINT.light_angle_deg)
    expect(hint.shadow_opacity).toBeCloseTo(0.3)
  })
})

describe("defaultRenderSettings 默认观感参数", () => {
  it("移轴 / Bloom / 暗角默认值固定为 0.45 / 0.45 / 0.35", () => {
    const settings = defaultRenderSettings()
    expect(settings.tiltShift).toBe(0.45)
    expect(settings.bloom).toBe(0.45)
    expect(settings.vignette).toBe(0.35)
  })

  it("lighting_hint 只影响光向 / 色值 / 阴影浓度，不覆盖观感默认值", () => {
    const settings = defaultRenderSettings({
      light_angle_deg: 315,
      ambient_hex: "#b8c4d6",
      rim_hex: "#fff2c9",
      shadow_opacity: 0.35,
    })
    expect(settings.lightAngle).toBe(315)
    expect(settings.ambientHex).toBe("#b8c4d6")
    expect(settings.rimHex).toBe("#fff2c9")
    expect(settings.tiltShift).toBe(0.45)
    expect(settings.bloom).toBe(0.45)
    expect(settings.vignette).toBe(0.35)
  })
})

/* ==========================================================================
 * 阴影软上限映射：满档不得糊成实黑、随 shadowOpacity 单调平滑、接触影与方向斜影非累加。
 * ========================================================================== */

describe("阴影软上限映射 effectiveShadowStrength", () => {
  it("单通道封顶：接触影 ≤0.62、方向斜影 ≤0.55", () => {
    expect(shadowChannelStrength(1, SHADOW_CONTACT_CAP)).toBeCloseTo(0.62)
    expect(shadowChannelStrength(1, SHADOW_DIRECTIONAL_CAP)).toBeCloseTo(0.55)
    // 低覆盖区平滑起步（smoothstep 零斜率），且不溢出上限
    expect(shadowChannelStrength(0.25, SHADOW_CONTACT_CAP)).toBeLessThan(0.25 * 0.62)
    expect(shadowChannelStrength(5, SHADOW_CONTACT_CAP)).toBeCloseTo(0.62)
    expect(shadowChannelStrength(NaN, SHADOW_CONTACT_CAP)).toBe(0)
  })

  it("满档 shadeOpacity=1 时有效遮蔽受软上限约束，不溢出至生硬实黑", () => {
    const worst = effectiveShadowStrength(1, 1, 1)
    // 综合上限 0.66 以内，且着色后最大遮蔽 <0.56（地面纹理仍透出 >40%）
    expect(worst).toBeGreaterThan(0.4)
    expect(worst).toBeLessThanOrEqual(SHADOW_COMBINED_CAP)
    expect(worst * 0.86).toBeLessThan(0.56)
  })

  it("接触影 + 方向斜影为非累加融合，杜绝脚底双重黑框", () => {
    const contactOnly = effectiveShadowStrength(1, 0, 1)
    const directionalOnly = effectiveShadowStrength(0, 1, 1)
    const combined = effectiveShadowStrength(1, 1, 1)
    expect(combined).toBeGreaterThan(contactOnly)
    expect(combined).toBeGreaterThan(directionalOnly)
    expect(combined).toBeLessThan(contactOnly + directionalOnly)
    expect(combined).toBeLessThan(1)
  })

  it("随 shadowOpacity 单调不减且平滑，0 档完全关闭", () => {
    expect(effectiveShadowStrength(1, 1, 0)).toBe(0)
    let prev = -1
    for (let i = 0; i <= 20; i += 1) {
      const value = effectiveShadowStrength(1, 1, i / 20)
      expect(value).toBeGreaterThanOrEqual(prev)
      // 相邻步进无跳变（最大步进 <0.06），过程平滑
      if (prev >= 0) expect(value - prev).toBeLessThan(0.06)
      prev = value
    }
  })

  it("非法浓度回落 0、超范围输入限幅，且对输入覆盖率单调不减", () => {
    expect(effectiveShadowStrength(1, 1, NaN)).toBe(0)
    expect(effectiveShadowStrength(1, 1, 4)).toBeCloseTo(effectiveShadowStrength(1, 1, 1))
    let prev = -1
    for (let i = 0; i <= 20; i += 1) {
      const value = effectiveShadowStrength(i / 20, i / 20, 1)
      expect(value).toBeGreaterThanOrEqual(prev)
      prev = value
    }
  })
})

/* ==========================================================================
 * 2D fallback 阴影并集口径：两通道先并集再统一封顶，最坏重叠不得超过 WebGL 的
 * effectiveShadowStrength(1,1,opacity)≈0.48（×0.86 后），杜绝旧版双通道各自封顶后
 * 再 canvas 合成导致的最坏 ≈0.64 口径漂移。
 * ========================================================================== */

describe("2D 双通道并集分配 twoChannelShadowAlphas", () => {
  it("最坏重叠并集收敛到组合封顶，与 WebGL 同口径（×0.86 后 <0.48）", () => {
    const { contact, directional } = twoChannelShadowAlphas(1)
    const union = contact + directional - contact * directional
    const combined = effectiveShadowStrength(1, 1, 1)
    expect(union).toBeCloseTo(combined, 6)
    expect(union).toBeLessThanOrEqual(SHADOW_COMBINED_CAP)
    // ×0.86 后与 WebGL 同口径 ≈0.48（0.56*0.86），远低于旧版 ≈0.64
    expect(union * 0.86).toBeCloseTo(combined * 0.86, 6)
    expect(union * 0.86).toBeLessThan(0.49)
    // 旧版各自封顶再合成的最坏并集 ≈0.64，新口径必须显著低于它
    const legacyUnion =
      effectiveShadowStrength(1, 0, 1) +
      effectiveShadowStrength(0, 1, 1) -
      effectiveShadowStrength(1, 0, 1) * effectiveShadowStrength(0, 1, 1)
    expect(union).toBeLessThan(legacyUnion - 0.1)
  })

  it("接触影分配略强于方向斜影，且两者均不各自溢出 WebGL 上限", () => {
    const { contact, directional } = twoChannelShadowAlphas(1)
    expect(contact).toBeGreaterThan(directional)
    expect(contact).toBeLessThanOrEqual(effectiveShadowStrength(1, 0, 1))
    expect(directional).toBeLessThanOrEqual(effectiveShadowStrength(0, 1, 1))
  })

  it("随 shadowOpacity 单调不减，0 档完全关闭、超范围输入限幅", () => {
    expect(twoChannelShadowAlphas(0)).toEqual({ contact: 0, directional: 0 })
    expect(twoChannelShadowAlphas(NaN)).toEqual({ contact: 0, directional: 0 })
    const capped = twoChannelShadowAlphas(4)
    const normal = twoChannelShadowAlphas(1)
    expect(capped.contact).toBeCloseTo(normal.contact, 6)
    expect(capped.directional).toBeCloseTo(normal.directional, 6)
    let prev = -1
    for (let i = 0; i <= 20; i += 1) {
      const value = twoChannelShadowAlphas(i / 20).contact
      expect(value).toBeGreaterThanOrEqual(prev)
      prev = value
    }
  })
})

/* ==========================================================================
 * 画幅自适应：无 WebGL 环境用 2D Canvas 假上下文验证画布 resize 与导出尺寸。
 * 不触碰真实浏览器 / 真实 GL 上下文。
 * ========================================================================== */

const makeCtxStub = () => ({
  clearRect() {},
  fillRect() {},
  drawImage() {},
  save() {},
  restore() {},
  translate() {},
  rotate() {},
  scale() {},
  arc() {},
  ellipse() {},
  beginPath() {},
  fill() {},
  createLinearGradient() {
    return { addColorStop() {} }
  },
  createRadialGradient() {
    return { addColorStop() {} }
  },
})

const makeFakeCanvas = () => {
  const ctx = makeCtxStub()
  return {
    width: 0,
    height: 0,
    getContext(type: string) {
      return type === "2d" ? ctx : null
    },
    toDataURL() {
      return `data:image/png;base64,W${this.width}H${this.height}`
    },
  }
}

class DimImage {
  naturalWidth = 2
  naturalHeight = 2
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  crossOrigin = ""
  private _src = ""
  set src(value: string) {
    this._src = value
    const dims: Record<string, [number, number]> = {
      dio: [900, 1200],
      spr: [64, 96],
    }
    const [w, h] = dims[value] || [100, 100]
    this.naturalWidth = w
    this.naturalHeight = h
    Promise.resolve().then(() => this.onload && this.onload())
  }
  get src() {
    return this._src
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("画幅自适应：加载 3:4 箱庭图后画布与导出尺寸", () => {
  it("画布逻辑尺寸跟随箱庭图自然画幅（偶数），导出为 3:4 而非 1280×720", async () => {
    vi.stubGlobal("Image", DimImage as any)
    const canvas = makeFakeCanvas()
    const renderer = new Hd2dRenderer(canvas as any, { width: 1024, height: 576 })
    expect(renderer.mode).toBe("canvas2d")

    renderer.setSettings({ bloom: 0, vignette: 0, tiltShift: 0 })
    await renderer.setAssets("dio", "spr")

    // 900×1200 = 3:4，且为偶数尺寸
    expect(canvas.width).toBe(900)
    expect(canvas.height).toBe(1200)
    expect(canvas.width % 2).toBe(0)
    expect(canvas.height % 2).toBe(0)
    expect(canvas.width).not.toBe(1280)
    expect(canvas.height).not.toBe(720)

    const dataUrl = await renderer.exportPng()
    expect(dataUrl).toBe("data:image/png;base64,W900H1200")
    renderer.dispose()
  })
})

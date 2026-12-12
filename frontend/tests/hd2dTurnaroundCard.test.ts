import { describe, expect, it } from "vitest"
import {
  DEFAULT_CARD_SUBTITLE,
  DEFAULT_CARD_TITLE,
  resolveCardName,
  resolveCardSubtitle,
} from "../src/utils/hd2dTurnaroundCard"

/* ==========================================================================
 * HD-2D 三视图设定卡：标题兜底（纯函数，node 环境可测）
 *
 * 重点：原始生成文件名 `AIGC-M_photo_...` 绝不允许裸露成角色主标题。
 * 真实 Canvas 绘制依赖 DOM，不在单元测试内触碰。
 * ========================================================================== */

describe("resolveCardName 角色主标题兜底", () => {
  it("空 / 纯空白输入回落干净默认", () => {
    expect(resolveCardName()).toBe(DEFAULT_CARD_TITLE)
    expect(resolveCardName("")).toBe(DEFAULT_CARD_TITLE)
    expect(resolveCardName("   ")).toBe(DEFAULT_CARD_TITLE)
  })

  it("原始生成文件名不裸露：带扩展名 / 不带扩展名都回落默认", () => {
    const raw = "AIGC-M_photo_20261212_182233.png"
    expect(resolveCardName(raw)).toBe(DEFAULT_CARD_TITLE)
    expect(resolveCardName("AIGC-M_photo_20261212_182233")).toBe(DEFAULT_CARD_TITLE)
    expect(resolveCardName("  aigc-m_photo_abc.jpeg ")).toBe(DEFAULT_CARD_TITLE)
    expect(resolveCardName(raw)).not.toContain("AIGC-M_photo_")
  })

  it("用户自定义角色名原样保留（仅去首尾空白）", () => {
    expect(resolveCardName("  小满  ")).toBe("小满")
    expect(resolveCardName("Mika")).toBe("Mika")
  })

  it("普通文件名（非 AIGC-M_photo_ 前缀）同样不当作角色名", () => {
    expect(resolveCardName("my_photo_001.png")).toBe(DEFAULT_CARD_TITLE)
  })
})

describe("resolveCardSubtitle 副标题兜底", () => {
  it("空输入回落默认，非空原样保留", () => {
    expect(resolveCardSubtitle()).toBe(DEFAULT_CARD_SUBTITLE)
    expect(resolveCardSubtitle("   ")).toBe(DEFAULT_CARD_SUBTITLE)
    expect(resolveCardSubtitle("  旅人设定  ")).toBe("旅人设定")
  })
})

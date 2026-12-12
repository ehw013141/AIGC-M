import { describe, expect, it } from "vitest"
import {
  buildCopyText,
  FALLBACK_STORY_TONES,
  normalizeStoryTones,
  parseArchivedPath,
  shouldShowTags,
  shouldShowTitle,
} from "../src/utils/copywriting"

/* ==========================================================================
 * Phase 3B ③.2：看图说话纯逻辑（无 DOM / 无网络）
 * 硬边界：只认内部作品库坐标 {date_folder, filename}
 * ========================================================================== */

describe("parseArchivedPath", () => {
  it("解析正常归档相对路径", () => {
    expect(parseArchivedPath("output/2026-12-11/abc.png")).toEqual({
      date_folder: "2026-12-11",
      filename: "abc.png",
    })
  })

  it("支持 jpg / webp 后缀", () => {
    expect(parseArchivedPath("output/2026-01-02/x.jpg")?.filename).toBe("x.jpg")
    expect(parseArchivedPath("output/2026-01-02/x.webp")?.filename).toBe("x.webp")
  })

  it("拒绝目录穿越 ../", () => {
    expect(parseArchivedPath("output/2026-12-11/../../etc/passwd.png")).toBeNull()
    expect(parseArchivedPath("../2026-12-11/x.png")).toBeNull()
  })

  it("拒绝绝对 URL / 协议路径", () => {
    expect(parseArchivedPath("https://evil.example.com/a/2026-12-11/x.png")).toBeNull()
    expect(parseArchivedPath("file:///C:/2026-12-11/x.png")).toBeNull()
    expect(parseArchivedPath("data:image/png;base64,AAAA")).toBeNull()
  })

  it("拒绝非法日期目录", () => {
    expect(parseArchivedPath("output/2026-1-2/x.png")).toBeNull()
    expect(parseArchivedPath("output/not-a-date/x.png")).toBeNull()
    expect(parseArchivedPath("output/20261211/x.png")).toBeNull()
  })

  it("拒绝非法 / 缺失扩展名", () => {
    expect(parseArchivedPath("output/2026-12-11/x.gif")).toBeNull()
    expect(parseArchivedPath("output/2026-12-11/noext")).toBeNull()
    expect(parseArchivedPath("output/2026-12-11/x.png.exe")).toBeNull()
  })

  it("拒绝层级不足 / 空值", () => {
    expect(parseArchivedPath("")).toBeNull()
    expect(parseArchivedPath(null)).toBeNull()
    expect(parseArchivedPath(undefined)).toBeNull()
    expect(parseArchivedPath("2026-12-11/x.png")).toBeNull()
  })
})

describe("buildCopyText", () => {
  const title = "今日份清冷感"
  const body = "米白针织 + 深灰阔腿，风一吹就有画面。"
  const tags = ["#穿搭", "#OOTD"]

  it("all 模式按 标题 / 正文 / 标签 分块", () => {
    expect(buildCopyText(title, body, tags, "all")).toBe(
      `${title}\n\n${body}\n\n#穿搭 #OOTD`
    )
  })

  it("body 模式只输出正文", () => {
    expect(buildCopyText(title, body, tags, "body")).toBe(body)
  })

  it("标题为空时不插入空块", () => {
    expect(buildCopyText("", body, tags, "all")).toBe(`${body}\n\n#穿搭 #OOTD`)
    expect(buildCopyText(null, body, [], "all")).toBe(body)
  })

  it("tags 为空 / 含空白项时过滤", () => {
    expect(buildCopyText(title, body, [" ", ""], "all")).toBe(`${title}\n\n${body}`)
    expect(buildCopyText(title, body, undefined, "all")).toBe(`${title}\n\n${body}`)
  })
})

describe("shouldShowTitle / shouldShowTags", () => {
  it("标题仅空白视为隐藏", () => {
    expect(shouldShowTitle("  ")).toBe(false)
    expect(shouldShowTitle(null)).toBe(false)
    expect(shouldShowTitle(undefined)).toBe(false)
    expect(shouldShowTitle("有标题")).toBe(true)
  })

  it("tags 空数组 / 全空白视为隐藏", () => {
    expect(shouldShowTags([])).toBe(false)
    expect(shouldShowTags(["", "  "])).toBe(false)
    expect(shouldShowTags(null)).toBe(false)
    expect(shouldShowTags(["#a"])).toBe(true)
  })
})

describe("normalizeStoryTones", () => {
  it("后端 5 档原样透传", () => {
    const raw = [
      { id: "xhs_lifestyle", label: "小红书生活", description: "轻生活种草口吻" },
      { id: "moments_casual", label: "朋友圈随笔", description: "随性日常分享" },
      { id: "sharp_contrarian", label: "锐利反差", description: "观点鲜明的对照叙事" },
      { id: "cinematic_story", label: "电影叙事", description: "画面感强的故事腔" },
      { id: "outfit_notes", label: "穿搭笔记", description: "面料与搭配解析" },
    ]
    expect(normalizeStoryTones(raw).map(t => t.id)).toEqual(raw.map(t => t.id))
  })

  it("非法 / 空输入回退内置 5 档", () => {
    expect(normalizeStoryTones(null).map(t => t.id)).toEqual(
      FALLBACK_STORY_TONES.map(t => t.id)
    )
    expect(normalizeStoryTones([]).map(t => t.id)).toEqual(
      FALLBACK_STORY_TONES.map(t => t.id)
    )
    expect(normalizeStoryTones([{ label: "无 id" }]).length).toBe(5)
  })

  it("过滤非法项后仍保留合法项（不整体回退）", () => {
    const out = normalizeStoryTones([{ id: "xhs_lifestyle", label: "小红书生活" }, null, { foo: 1 }])
    expect(out.length).toBe(1)
    expect(out[0].id).toBe("xhs_lifestyle")
    expect(out[0].description).toBe("")
  })
})

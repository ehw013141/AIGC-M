import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/* ==========================================================================
 * Phase 3B：组件级「源码契约」回归
 *
 * 测试环境为 vitest node（无 jsdom / 无 @vue/test-utils），无法挂载 SFC，
 * 因此对「必须成立且可静态核对」的接线约束做源码断言：
 *  - 解构入库只写 /api/vault/*，绝不写 /api/packs/*
 *  - 看图说话零外部上传入口（无 type=file / accept / drop / 拖拽）
 *  - 看图说话竞态守卫（AbortController + requestSeq 比对）
 *  - 停用当前激活包 → request-return-lobby
 *  - Vault copy-to-pack → 目标为当前包时 packs-changed 热刷新
 * 这类断言与行为单测互补：行为单测覆盖 API/纯逻辑，这里锁死不可回退的边界。
 * ========================================================================== */

const SRC = join(__dirname, "..", "src")
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8")

describe("解构入库严格只写 Vault", () => {
  const src = read("components/DeconstructModal.vue")

  it("只命中 /api/vault/{thumbs,items,scenes} 三个写入端点", () => {
    expect(src).toContain("/api/vault/thumbs")
    expect(src).toContain("/api/vault/items")
    expect(src).toContain("/api/vault/scenes")
  })

  it("全文件不存在任何 /api/packs 的 fetch 调用（注释中提及不算）", () => {
    expect(/fetch\([^)]*\/api\/packs/.test(src)).toBe(false)
    expect(src.includes("/api/packs/items")).toBe(false)
    expect(src.includes("/api/packs/scenes")).toBe(false)
  })

  it("无 packs 资产端点旁路（photos 后缀）", () => {
    expect(src.includes("/photos")).toBe(false)
  })
})

describe("看图说话面板零外部上传入口", () => {
  const src = read("components/CopywritingPanel.vue")

  it("不存在文件选择框 / 二进制接收控件（仅允许 text / checkbox 输入）", () => {
    expect(src.includes('type="file"')).toBe(false)
    expect(src.includes("accept=")).toBe(false)
    const inputs = src.match(/<input[^>]*>/g) || []
    expect(inputs.length).toBeGreaterThan(0)
    for (const tag of inputs) {
      expect(/type="(text|checkbox|number)"/.test(tag)).toBe(true)
    }
  })

  it("不存在拖拽 / 粘贴 / 外链图片入口", () => {
    expect(/@drop|dragover|dragenter|@paste/i.test(src)).toBe(false)
    expect(/https?:\/\//i.test(src)).toBe(false)
  })

  it("只按内部坐标调用 /api/prior/image-story（经 priorApi 封装）", () => {
    expect(src).toContain("priorApi.imageStory(")
    expect(src).toContain("date_folder")
    expect(src).toContain("filename")
    expect(read("api/priorApi.ts")).toContain("/api/prior/image-story")
  })
})

describe("看图说话竞态防脏写接线", () => {
  const src = read("components/CopywritingPanel.vue")

  it("每次请求前 abort 上一次并自增序号", () => {
    expect(src).toContain("abortController.abort()")
    expect(src).toContain("++requestSeq")
  })

  it("成功与失败分支都以 seq 比对拦住过期响应", () => {
    const guards = src.match(/seq !== requestSeq/g) || []
    expect(guards.length).toBeGreaterThanOrEqual(2)
  })
})

describe("DLC 停用当前激活包的安全退回", () => {
  const src = read("components/DlcManagerView.vue")

  it("停用且命中当前包时 emit request-return-lobby", () => {
    expect(src).toContain("request-return-lobby")
    expect(src).toContain("props.activePackId === pack.id")
  })

  it("开关走 PATCH manifest 且禁用态由服务端响应回填", () => {
    expect(src).toContain("patchManifest(pack.id, { enabled: next })")
    expect(src).toContain("mergeManifest(pack.id, res.manifest)")
  })
})

describe("Vault → 包内复制热刷新", () => {
  const repo = read("components/VaultRepoView.vue")
  const modal = read("components/CopyToPackModal.vue")

  it("目标包即当前包时 emit packs-changed", () => {
    expect(repo).toContain("payload.targetPackId === props.activePackId")
    expect(repo).toContain("emit(\"packs-changed\")")
  })

  it("复制结果回显 {copied, skipped} 并上抛", () => {
    expect(modal).toContain("vaultApi.copyToPack")
    expect(modal).toContain("merged.copied.push")
    expect(modal).toContain("merged.skipped.push")
    expect(modal).toContain('emit("copied"')
  })
})

describe("封面双通道的破缓存与内部坐标约束", () => {
  const picker = read("components/PackCoverPickerModal.vue")
  const gallery = read("components/GalleryView.vue")

  it("封面选择器只发内部坐标并带 ?v= 破缓存", () => {
    expect(picker).toContain("coverFromGallery")
    expect(picker).toContain("date_folder")
    expect(picker).toContain("filename")
    expect(picker).toMatch(/\?v=|\bv=\$?\{?Date\.now|withCacheBust|cacheBust/)
  })

  it("作品库提供 set-cover 通道（卡片 + 检视栏）", () => {
    expect(gallery).toContain('"set-cover"')
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/http"
import { createPacksApi } from "../src/api/packsApi"
import { createVaultApi } from "../src/api/vaultApi"
import { createPriorApi } from "../src/api/priorApi"
import { validateCoverFile, MAX_COVER_BYTES } from "../src/utils/coverValidation"
import { replayArchiveRecord, LEGACY_ARCHIVE_REPLAY_MESSAGE } from "../src/utils/archiveReplay"

/* ==========================================================================
 * Phase 3B 收口：API 契约层（全 mock fetch，零真实网络）
 * 覆盖：409 两阶段删除 / DLC PATCH / 封面双通道预检 / Vault copy-to-pack /
 *      看图说话请求参数与 AbortSignal / archive v2 & v1 分流
 * ========================================================================== */

type Call = { url: string; init: any }

const jsonResponse = (data: any, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(data),
  }) as any

let calls: Call[] = []
let queue: any[] = []

const mockFetch = () => {
  const fn = vi.fn(async (url: any, init?: any) => {
    calls.push({ url: String(url), init: init || {} })
    if (queue.length === 0) throw new Error(`unmocked fetch: ${url}`)
    return queue.shift()
  })
  vi.stubGlobal("fetch", fn)
}

beforeEach(() => {
  calls = []
  queue = []
  mockFetch()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const BASE = "http://127.0.0.1:8000"
const packs = createPacksApi(BASE)
const vault = createVaultApi(BASE)
const prior = createPriorApi(BASE)

describe("409 两阶段删除（set）", () => {
  it("首次 409 ASSET_IN_USE + is_default_set=true → 带 force=true 重发 → switched_default_set_id", async () => {
    queue.push(
      jsonResponse(
        {
          detail: {
            code: "ASSET_IN_USE",
            message: "套组正被输出图引用",
            is_default_set: true,
            referenced_by: [{ date_folder: "2026-12-11", filename: "a.png" }],
          },
        },
        409
      )
    )
    queue.push(
      jsonResponse({ status: "success", deleted_id: "set-1", switched_default_set_id: "set-2" })
    )

    // 阶段 1：先不带 force，拿到引用详情与默认套组标记
    let caught: ApiError | null = null
    try {
      await packs.deleteSet("pack-a", "set-1")
    } catch (e) {
      caught = e as ApiError
    }
    expect(caught).toBeInstanceOf(ApiError)
    expect(caught!.status).toBe(409)
    expect(caught!.isAssetInUse).toBe(true)
    expect((caught!.detail as any).is_default_set).toBe(true)
    expect((caught!.detail as any).referenced_by).toHaveLength(1)
    expect(calls[0].url).toContain("?force=false")

    // 阶段 2：确认后 force 删除，后端切换默认套组
    const res = await packs.deleteSet("pack-a", "set-1", true)
    expect(calls[1].url).toContain("?force=true")
    expect(calls[1].init.method).toBe("DELETE")
    expect(res).toMatchObject({ status: "success", deleted_id: "set-1", switched_default_set_id: "set-2" })
  })
})

describe("DLC PATCH manifest", () => {
  it("停用当前包走 PATCH + {enabled:false}，响应回传停用结果", async () => {
    queue.push(
      jsonResponse({
        status: "success",
        manifest: { id: "pack-a", name: "测试包", enabled: false },
      })
    )
    const res = await packs.patchManifest("pack-a", { enabled: false })
    expect(calls[0].url).toBe(`${BASE}/api/packs/pack-a/manifest`)
    expect(calls[0].init.method).toBe("PATCH")
    expect(JSON.parse(calls[0].init.body)).toEqual({ enabled: false })
    expect((res as any).manifest.enabled).toBe(false)
  })
})

describe("封面双通道", () => {
  it("本地预检：非白名单类型 / 超 10MB / 空文件一律拒绝", () => {
    expect(validateCoverFile({ type: "image/gif", size: 1024 }).ok).toBe(false)
    expect(validateCoverFile({ type: "image/jpeg", size: MAX_COVER_BYTES + 1 }).ok).toBe(false)
    expect(validateCoverFile(null).ok).toBe(false)
    expect(validateCoverFile({ type: "image/png", size: 1024 })).toEqual({ ok: true, message: "" })
  })

  it("Gallery 设封面：POST from-gallery 只发内部坐标，返回 cover_url 供 ?v= 破缓存", async () => {
    queue.push(jsonResponse({ status: "success", cover_url: "/api/packs/pack-a/cover?v=1" }))
    const res = await packs.coverFromGallery("pack-a", {
      date_folder: "2026-12-11",
      filename: "abc.png",
    })
    expect(calls[0].url).toBe(`${BASE}/api/packs/pack-a/cover/from-gallery`)
    expect(calls[0].init.method).toBe("POST")
    expect(JSON.parse(calls[0].init.body)).toEqual({
      date_folder: "2026-12-11",
      filename: "abc.png",
    })
    expect(String((res as any).cover_url)).toContain("/api/packs/pack-a/cover")
  })
})

describe("Vault copy-to-pack", () => {
  it("回显 {copied, skipped}，请求体只含内部 id 与目标包", async () => {
    queue.push(jsonResponse({ status: "success", copied: 2, skipped: 1 }))
    const res = await vault.copyToPack({
      target_pack_id: "pack-a",
      asset_type: "item",
      asset_ids: ["v1", "v2", "v3"],
      target_category: "top",
    })
    expect(calls[0].url).toBe(`${BASE}/api/vault/copy-to-pack`)
    expect(calls[0].init.method).toBe("POST")
    expect(JSON.parse(calls[0].init.body)).toMatchObject({
      target_pack_id: "pack-a",
      asset_type: "item",
      asset_ids: ["v1", "v2", "v3"],
    })
    expect(res).toMatchObject({ copied: 2, skipped: 1 })
  })
})

describe("看图说话 image-story 契约", () => {
  it("透传 tone_preset / custom_instruction / use_metadata_context，且只发内部坐标", async () => {
    queue.push(
      jsonResponse({
        status: "success",
        title: "标题",
        content: "正文",
        tags: ["#a"],
        tone_preset: "sharp_contrarian",
        source_image: { date_folder: "2026-12-11", filename: "abc.png" },
        model: "deepseek",
        used_metadata_context: true,
        latency_ms: 12,
      })
    )
    await prior.imageStory({
      date_folder: "2026-12-11",
      filename: "abc.png",
      tone_preset: "sharp_contrarian",
      custom_instruction: "少用感叹号",
      use_metadata_context: false,
    })
    expect(calls[0].url).toBe(`${BASE}/api/prior/image-story`)
    const body = JSON.parse(calls[0].init.body)
    expect(body).toEqual({
      date_folder: "2026-12-11",
      filename: "abc.png",
      tone_preset: "sharp_contrarian",
      custom_instruction: "少用感叹号",
      use_metadata_context: false,
    })
  })

  it("use_metadata_context 缺省按 true 发送（开关默认开）", async () => {
    queue.push(jsonResponse({ status: "success", title: "", content: "b", tags: [] }))
    await prior.imageStory({ date_folder: "2026-12-11", filename: "abc.png" })
    expect(JSON.parse(calls[0].init.body).use_metadata_context).toBe(true)
  })

  it("AbortSignal 透传到 fetch；外部取消 → ApiError(status 0, 请求已取消)，不会脏写成功结果", async () => {
    const controller = new AbortController()
    vi.stubGlobal(
      "fetch",
      vi.fn((url: any, init: any) => {
        calls.push({ url: String(url), init })
        // 模拟真实 fetch：signal 中止时以 AbortError 拒绝
        return new Promise((_resolve, reject) => {
          const fail = () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
          if (init.signal.aborted) fail()
          else init.signal.addEventListener("abort", fail)
        })
      })
    )
    const p = prior.imageStory(
      { date_folder: "2026-12-11", filename: "abc.png", tone_preset: "xhs_lifestyle" },
      { signal: controller.signal }
    ).catch(e => e)
    controller.abort()
    const err = await p
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(0)
    expect((err as ApiError).message).toBe("请求已取消")
  })

  it("竞态防脏写：先发请求被 abort 后，其错误不得被当作成功结果落库", async () => {
    const controller = new AbortController()
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: any, init: any) => {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
          )
        })
      })
    )
    const stale = prior
      .imageStory({ date_folder: "2026-12-11", filename: "a.png", tone_preset: "xhs_lifestyle" }, { signal: controller.signal })
      .then(() => ({ dirty: true }))
      .catch(e => ({ dirty: false, err: e }))
    controller.abort()
    const out: any = await stale
    // 被取消的请求只能落到 error 分支，绝不能返回“成功”
    expect(out.dirty).toBe(false)
    expect(out.err).toBeInstanceOf(ApiError)
  })
})

describe("archive replay v2 / v1 分流", () => {
  const makeSession = (activePackId: string) => ({
    activePackId: { value: activePackId },
    manifest: { value: { id: activePackId, name: "当前包" } },
    loadPackForReplay: vi.fn(async () => null),
    unloadPack: vi.fn(),
  })

  it("v1 归档（无 pack 关联）→ legacy-unsupported + 非阻断提示，不调用切包", async () => {
    const session = makeSession("pack-a")
    const notify = vi.fn()
    const outcome = await replayArchiveRecord(
      { metadata: { state_snapshot: { model: "m" } } },
      {
        pack: session as any,
        applyCoreState: vi.fn(),
        enterWorkbench: vi.fn(),
        notify,
      }
    )
    expect(outcome.status).toBe("legacy-unsupported")
    expect(notify).toHaveBeenCalledWith(LEGACY_ARCHIVE_REPLAY_MESSAGE)
    expect(session.loadPackForReplay).not.toHaveBeenCalled()
  })
})

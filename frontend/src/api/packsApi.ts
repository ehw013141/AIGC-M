/* ==========================================================================
 * Phase 3B Packs / Core API 封装
 *
 * 端点真源：api/packs_api.py（逐条对应，不臆造路径）
 * 返回结构真源：同上各 handler 的 return 字面量
 * 错误：统一抛 ApiError（409 ASSET_IN_USE 见 http.ts::ApiError）
 * ========================================================================== */

import { buildUrl, requestForm, requestJson, type RequestOptions } from "./http"
import type {
  AssetInUseDetail,
  CorePayload,
  CoverResult,
  DeleteAssetResult,
  DeleteSetResult,
  GalleryRef,
  ManifestPatchResponse,
  PackListResponse,
  PackManifestPatch,
  PackOutfitPayload,
  PackPayload,
  PackScenePayload,
  PackSetPayload,
  PackStats,
  PackWardrobeItem,
} from "../types/packs"

const enc = (value: string) => encodeURIComponent(String(value ?? ""))

export interface PackThumbResult {
  status: "success"
  thumb: string
  url: string
}

export interface PackItemWriteResult {
  status: "success"
  slot: string
  item: PackWardrobeItem
}

/** 批量操作请求体（对齐 packs_api.py::BulkItemsRequest 四操作） */
export interface PackBulkItemsPayload {
  slot: string
  item_ids: string[]
  action: "set_category" | "move_slot" | "set_favorite" | "delete"
  category?: string
  target_slot?: string
  favorite?: boolean
}

/** 批量操作返回（瘦契约：只回受影响数量 + stats，前端自行重取 pack） */
export interface PackBulkItemsResult {
  status: "success"
  action: string
  affected: number
  stats: PackStats
}

/** 分类增删改请求体（对齐 packs_api.py::CategoryPatchRequest） */
export interface PackCategoryPatchPayload {
  slot: string
  action: "add" | "rename" | "delete"
  name: string
  new_name?: string
}

/** 分类增删改返回（瘦契约：只回本槽分类 + stats） */
export interface PackCategoryResult {
  status: "success"
  slot: string
  categories: string[]
  stats: PackStats
}

export function createPacksApi(apiBase: string) {
  /** GET /api/core —— 底座 01–05 + 人脸 + story_tones */
  const getCore = (options?: RequestOptions) =>
    requestJson<CorePayload>(apiBase, "/api/core", options)

  /** GET /api/packs?include_disabled= —— 大厅只取启用包，DLC 管理取全量 */
  const listPacks = (includeDisabled = false, options?: RequestOptions) =>
    requestJson<PackListResponse>(
      apiBase,
      `/api/packs?include_disabled=${includeDisabled ? "true" : "false"}`,
      options
    )

  /** GET /api/packs/{id} —— 工作台会话载荷 */
  const getPack = (packId: string, options?: RequestOptions) =>
    requestJson<PackPayload>(apiBase, `/api/packs/${enc(packId)}`, options)

  /** PATCH /api/packs/{id}/manifest —— DLC 启用开关 / 元信息 */
  const patchManifest = (packId: string, patch: PackManifestPatch, options?: RequestOptions) =>
    requestJson<ManifestPatchResponse>(apiBase, `/api/packs/${enc(packId)}/manifest`, {
      ...options,
      method: "PATCH",
      body: patch,
    })

  /** PUT /api/packs/{id}/cover —— multipart 字段名固定 file */
  const uploadCover = (packId: string, file: File, options?: Omit<RequestOptions, "body" | "rawBody" | "method">) => {
    const form = new FormData()
    form.append("file", file, file.name || "cover.jpg")
    return requestForm<CoverResult>(apiBase, `/api/packs/${enc(packId)}/cover`, form, {
      ...options,
      method: "PUT",
    })
  }

  /** POST /api/packs/{id}/cover/from-gallery —— 只认内部作品库坐标 */
  const coverFromGallery = (packId: string, ref: GalleryRef, options?: RequestOptions) =>
    requestJson<CoverResult>(apiBase, `/api/packs/${enc(packId)}/cover/from-gallery`, {
      ...options,
      method: "POST",
      body: ref,
    })

  /** DELETE /api/packs/{id}/cover —— 可能 409（Windows 占用，可重试） */
  const deleteCover = (packId: string, options?: RequestOptions) =>
    requestJson<CoverResult>(apiBase, `/api/packs/${enc(packId)}/cover`, {
      ...options,
      method: "DELETE",
    })

  /* ------------------------- 包内单品 ------------------------- */

  const createItem = (packId: string, slot: string, item: Record<string, any>, options?: RequestOptions) =>
    requestJson<PackItemWriteResult>(apiBase, `/api/packs/${enc(packId)}/items`, {
      ...options,
      method: "POST",
      body: { slot, item },
    })

  const updateItem = (
    packId: string,
    slot: string,
    itemId: string,
    item: Record<string, any>,
    targetSlot?: string | null,
    options?: RequestOptions
  ) =>
    requestJson<PackItemWriteResult>(
      apiBase,
      `/api/packs/${enc(packId)}/items/${enc(slot)}/${enc(itemId)}`,
      {
        ...options,
        method: "PUT",
        body: targetSlot ? { item, target_slot: targetSlot } : { item },
      }
    )

  /** POST /api/packs/{id}/items/bulk —— 四操作瘦契约，写后需重取 pack */
  const bulkItems = (packId: string, payload: PackBulkItemsPayload, options?: RequestOptions) =>
    requestJson<PackBulkItemsResult>(apiBase, `/api/packs/${enc(packId)}/items/bulk`, {
      ...options,
      method: "POST",
      body: payload,
    })

  /** PUT /api/packs/{id}/categories —— 分类增改删，写后需重取 pack */
  const manageCategories = (packId: string, payload: PackCategoryPatchPayload, options?: RequestOptions) =>
    requestJson<PackCategoryResult>(apiBase, `/api/packs/${enc(packId)}/categories`, {
      ...options,
      method: "PUT",
      body: payload,
    })

  /** DELETE（两阶段）：force=false 命中引用抛 409 ASSET_IN_USE */
  const deleteItem = (packId: string, slot: string, itemId: string, force = false, options?: RequestOptions) =>
    requestJson<DeleteAssetResult>(
      apiBase,
      `/api/packs/${enc(packId)}/items/${enc(slot)}/${enc(itemId)}?force=${force ? "true" : "false"}`,
      { ...options, method: "DELETE" }
    )

  const uploadThumb = (packId: string, imageDataUrl: string, options?: RequestOptions) =>
    requestJson<PackThumbResult>(apiBase, `/api/packs/${enc(packId)}/thumbs`, {
      ...options,
      method: "POST",
      body: { image_data_url: imageDataUrl },
    })

  /** 包内缩略图静态地址（真源：packs_api.py::get_pack_media rel_path=thumbs/{filename}） */
  const thumbUrl = (packId: string, filename: string) =>
    filename ? buildUrl(apiBase, `/api/packs/${enc(packId)}/media/thumbs/${enc(filename)}`) : ""

  /* ------------------------- 套装 ------------------------- */

  const createSet = (packId: string, payload: PackSetPayload, options?: RequestOptions) =>
    requestJson<{ status: "success"; set: any }>(apiBase, `/api/packs/${enc(packId)}/sets`, {
      ...options,
      method: "POST",
      body: payload,
    })

  const updateSet = (packId: string, setId: string, payload: PackSetPayload, options?: RequestOptions) =>
    requestJson<{ status: "success"; set: any }>(
      apiBase,
      `/api/packs/${enc(packId)}/sets/${enc(setId)}`,
      { ...options, method: "PUT", body: payload }
    )

  const deleteSet = (packId: string, setId: string, force = false, options?: RequestOptions) =>
    requestJson<DeleteSetResult>(
      apiBase,
      `/api/packs/${enc(packId)}/sets/${enc(setId)}?force=${force ? "true" : "false"}`,
      { ...options, method: "DELETE" }
    )

  /* ------------------------- 套组 ------------------------- */

  const createOutfit = (packId: string, payload: PackOutfitPayload, options?: RequestOptions) =>
    requestJson<{ status: "success"; outfit: any }>(apiBase, `/api/packs/${enc(packId)}/outfits`, {
      ...options,
      method: "POST",
      body: payload,
    })

  const updateOutfit = (packId: string, outfitId: string, payload: Partial<PackOutfitPayload>, options?: RequestOptions) =>
    requestJson<{ status: "success"; outfit: any }>(
      apiBase,
      `/api/packs/${enc(packId)}/outfits/${enc(outfitId)}`,
      { ...options, method: "PUT", body: payload }
    )

  const deleteOutfit = (packId: string, outfitId: string, options?: RequestOptions) =>
    requestJson<{ status: "success"; deleted_id: string }>(
      apiBase,
      `/api/packs/${enc(packId)}/outfits/${enc(outfitId)}`,
      { ...options, method: "DELETE" }
    )

  /* ------------------------- 场景 ------------------------- */

  const createScene = (packId: string, payload: PackScenePayload, options?: RequestOptions) =>
    requestJson<{ status: "success"; scene: any }>(apiBase, `/api/packs/${enc(packId)}/scenes`, {
      ...options,
      method: "POST",
      body: payload,
    })

  const updateScene = (packId: string, sceneId: string, payload: PackScenePayload, options?: RequestOptions) =>
    requestJson<{ status: "success"; scene: any }>(
      apiBase,
      `/api/packs/${enc(packId)}/scenes/${enc(sceneId)}`,
      { ...options, method: "PUT", body: payload }
    )

  /** DELETE（两阶段）：force=false 命中推荐引用抛 409，referenced_by_outfits 恒 [] */
  const deleteScene = (packId: string, sceneId: string, force = false, options?: RequestOptions) =>
    requestJson<DeleteAssetResult>(
      apiBase,
      `/api/packs/${enc(packId)}/scenes/${enc(sceneId)}?force=${force ? "true" : "false"}`,
      { ...options, method: "DELETE" }
    )

  return {
    getCore,
    listPacks,
    getPack,
    patchManifest,
    uploadCover,
    coverFromGallery,
    deleteCover,
    createItem,
    updateItem,
    bulkItems,
    manageCategories,
    deleteItem,
    uploadThumb,
    thumbUrl,
    createSet,
    updateSet,
    deleteSet,
    createOutfit,
    updateOutfit,
    deleteOutfit,
    createScene,
    updateScene,
    deleteScene,
  }
}

export type PacksApi = ReturnType<typeof createPacksApi>

/** 从 ApiError 中提取 409 引用结构（非 409 返回 null） */
export function extractAssetInUse(error: any): AssetInUseDetail | null {
  if (!error || error.name !== "ApiError" || error.status !== 409) return null
  const detail = error.detail || {}
  if (detail.code !== "ASSET_IN_USE") return null
  return {
    message: String(detail.message || "该资产仍被引用"),
    code: "ASSET_IN_USE",
    referenced_by_sets: Array.isArray(detail.referenced_by_sets) ? detail.referenced_by_sets : [],
    referenced_by_outfits: Array.isArray(detail.referenced_by_outfits) ? detail.referenced_by_outfits : [],
    ...(detail.is_default_set ? { is_default_set: true } : {}),
  }
}

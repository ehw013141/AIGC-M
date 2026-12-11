/* ==========================================================================
 * Phase 3B Vault API 封装
 *
 * 端点真源：api/packs_api.py::Vault 段（GET /vault、items、scenes、thumbs、copy-to-pack）
 * 注意：DELETE 端点已提供（deleteItem / deleteScene），成功回传 removed_thumb_file。
 * ========================================================================== */

import { requestJson, type RequestOptions } from "./http"
import type {
  CopyToPackRequest,
  CopyToPackResult,
  DeleteVaultResult,
  VaultItem,
  VaultItemPayload,
  VaultPayload,
  VaultScene,
  VaultScenePayload,
} from "../types/packs"

const enc = (value: string) => encodeURIComponent(String(value ?? ""))

export function createVaultApi(apiBase: string) {
  /** GET /api/vault -> {items, scenes, thumbs, stats} */
  const getVault = (options?: RequestOptions) =>
    requestJson<VaultPayload>(apiBase, "/api/vault", options)

  /** POST /api/vault/items —— 解构「确认入库」唯一落点 */
  const createItem = (payload: VaultItemPayload, options?: RequestOptions) =>
    requestJson<{ status: "success"; item: VaultItem }>(apiBase, "/api/vault/items", {
      ...options,
      method: "POST",
      body: payload,
    })

  /** PUT /api/vault/items/{id} —— 在线编辑（全字段，不降级 atomic_set/replaces_slots/meta） */
  const updateItem = (itemId: string, payload: VaultItemPayload, options?: RequestOptions) =>
    requestJson<{ status: "success"; item: VaultItem }>(
      apiBase,
      `/api/vault/items/${enc(itemId)}`,
      { ...options, method: "PUT", body: payload }
    )

  /** POST /api/vault/scenes */
  const createScene = (payload: VaultScenePayload, options?: RequestOptions) =>
    requestJson<{ status: "success"; scene: VaultScene }>(apiBase, "/api/vault/scenes", {
      ...options,
      method: "POST",
      body: payload,
    })

  /** PUT /api/vault/scenes/{id} */
  const updateScene = (sceneId: string, payload: VaultScenePayload, options?: RequestOptions) =>
    requestJson<{ status: "success"; scene: VaultScene }>(
      apiBase,
      `/api/vault/scenes/${enc(sceneId)}`,
      { ...options, method: "PUT", body: payload }
    )

  /** DELETE /api/vault/items/{id} —— 物理删除 + 独占缩略图清理（无 409 引用语义） */
  const deleteItem = (itemId: string, options?: RequestOptions) =>
    requestJson<DeleteVaultResult>(apiBase, `/api/vault/items/${enc(itemId)}`, {
      ...options,
      method: "DELETE",
    })

  /** DELETE /api/vault/scenes/{id} */
  const deleteScene = (sceneId: string, options?: RequestOptions) =>
    requestJson<DeleteVaultResult>(apiBase, `/api/vault/scenes/${enc(sceneId)}`, {
      ...options,
      method: "DELETE",
    })

  /** POST /api/vault/thumbs —— {image_data_url}，≤3MB */
  const uploadThumb = (imageDataUrl: string, options?: RequestOptions) =>
    requestJson<{ status: "success"; thumb: string; url?: string }>(apiBase, "/api/vault/thumbs", {
      ...options,
      method: "POST",
      body: { image_data_url: imageDataUrl },
    })

  /** GET /api/vault/thumbs/{filename} —— 仅拼 URL，供 <img> 直接引用 */
  const thumbUrl = (filename: string) => `${apiBase.replace(/\/+$/, "")}/api/vault/thumbs/${enc(filename)}`

  /** POST /api/vault/copy-to-pack -> {copied, skipped} */
  const copyToPack = (payload: CopyToPackRequest, options?: RequestOptions) =>
    requestJson<CopyToPackResult>(apiBase, "/api/vault/copy-to-pack", {
      ...options,
      method: "POST",
      body: payload,
    })

  return { getVault, createItem, updateItem, createScene, updateScene, deleteItem, deleteScene, uploadThumb, thumbUrl, copyToPack }
}

export type VaultApi = ReturnType<typeof createVaultApi>

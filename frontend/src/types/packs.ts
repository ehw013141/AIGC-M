/* ==========================================================================
 * Phase 3A 插件包（Core / Packs）前端类型
 * 唯一真源：api/packs_api.py + api/data/packs/*\/*.json（只读镜像，不另立契约）
 * ========================================================================== */

export type WardrobeSlotName =
  | "inner_top"
  | "outerwear"
  | "bottom"
  | "hosiery"
  | "footwear"
  | "accessories"

export interface PackManifest {
  schema_version?: string
  id: string
  name: string
  subtitle?: string
  description?: string
  enabled?: boolean
  order?: number
  cover?: string | null
  /** 渲染档位标记：如 "cinema_set" 表示该包走片场编译支路，缺省/其它值回落写真引擎 */
  render_profile?: string
  default_set_id?: string | null
  tags?: string[]
  updated_at?: string
}

export interface PackStats {
  sets: number
  items: number
  scenes: number
}

export interface PackSummary {
  id: string
  manifest: PackManifest
  stats: PackStats
  cover_url: string | null
}

export interface PackListResponse {
  packs: PackSummary[]
  invalid_packs: Array<{ id: string; error: string }>
  total: number
}

export interface PackSetRecipe {
  inner_top_id?: string | null
  outerwear_id?: string | null
  bottom_id?: string | null
  hosiery_id?: string | null
  footwear_id?: string | null
  accessory_ids?: string[]
  support_mode?: string
  outerwear_state?: string
  tuck_state?: string
  color_overrides?: Record<string, any>
  [key: string]: any
}

export interface PackSet {
  id: string
  label: string
  group_id: string
  value: string
  atomic_set?: boolean
  replaces_slots?: WardrobeSlotName[]
  recommended_scene_id?: string | null
  recipe: PackSetRecipe
}

export interface PackSetsDoc {
  schema_version?: string
  groups: Array<{ id: string; label: string; category?: string; franchise_id?: string | null }>
  sets: PackSet[]
}

export interface PackWardrobeItem {
  id: string
  label: string
  category?: string
  value: string
  meta?: Record<string, any>
  thumb?: string
  atomic_set?: boolean
  replaces_slots?: WardrobeSlotName[]
  source_vault_id?: string
}

export interface PackWardrobeDoc {
  schema_version?: string
  categories?: Record<string, string[]>
  slots: Record<string, PackWardrobeItem[]>
  custom_outfits?: any[]
}

export interface PackScene {
  id: string
  label: string
  group_id: string
  value: string
  main?: boolean
  meta?: Record<string, any>
}

export interface PackScenesDoc {
  schema_version?: string
  groups: Array<{ id: string; label: string; category?: string; franchise_id?: string | null }>
  scenes: PackScene[]
}

/* ---------------------- 片场姿态（poses.json 可选扩展） ---------------------- */

/** poses.json 分组元数据（组内不自带 poses 数组，姿态按 group_id 归组） */
export interface PackPoseGroup {
  id: string
  label?: string
  category?: string
  franchise_id?: string | null
}

/** poses.json 单条姿态（扁平列表，franchise_id 只挂在 group 上） */
export interface PackPose {
  id?: string
  label: string
  value: string
  group_id?: string
  /** cut_in 专用安全姿态文本（肩上语义，仅 fantasy_cinema 等带此字段的包提供） */
  cut_in_value?: string
}

/** poses.json 顶层结构（镜像 api/data/packs/{pack}/poses.json） */
export interface PackPosesDoc {
  schema_version?: string
  groups: PackPoseGroup[]
  poses: PackPose[]
}

export interface PackPayload {
  manifest: PackManifest
  sets: PackSetsDoc
  wardrobe: PackWardrobeDoc
  scenes: PackScenesDoc
  /** 仅当包内存在 poses.json 时由后端返回（旧 9 包无此键） */
  poses?: PackPosesDoc | null
  stats: PackStats
  cover_url: string | null
}

export interface CorePayload {
  global: Record<string, any>
  core: {
    pose?: any[]
    makeup?: any[]
    lighting?: any[]
    camera?: any[]
    contrast_b?: any[]
    [key: string]: any
  }
  faces: any[]
  story_tones: any[]
}

export interface SlotOption {
  label: string
  value: string
  disabled?: boolean
  recommended_scene?: string
}

export interface SlotGroup {
  label: string
  options: SlotOption[]
}

/* ==========================================================================
 * Phase 3B：DLC 管理 / 封面 / 409 级联删除 / Vault / 看图说话
 * 真源：api/packs_api.py 各 Pydantic 请求模型与返回结构（逐字段镜像）
 * ========================================================================== */

/** PATCH /api/packs/{id}/manifest 可更新字段（None 表示不改） */
export interface PackManifestPatch {
  enabled?: boolean
  name?: string
  subtitle?: string
  description?: string
  order?: number
  default_set_id?: string | null
}

export interface ManifestPatchResponse {
  status: "success"
  manifest: PackManifest
}

/** 409 ASSET_IN_USE 引用项（sets / outfits 引用摘要） */
export interface AssetReference {
  id?: string
  label?: string
  group_id?: string
  [key: string]: any
}

/** 409 detail 结构：{message, code:"ASSET_IN_USE", referenced_by_sets, referenced_by_outfits} */
export interface AssetInUseDetail {
  message: string
  code: "ASSET_IN_USE"
  referenced_by_sets: AssetReference[]
  referenced_by_outfits: AssetReference[]
  /** 默认套组冲突专属标记（delete_pack_set 无 force 时） */
  is_default_set?: boolean
}

/** 强制删除成功返回（场景删除无 slot / removed_thumb_file） */
export interface DeleteAssetResult {
  status: "success"
  deleted_id: string
  slot?: string
  cleaned_sets: AssetReference[]
  cleaned_outfits: AssetReference[]
  removed_thumb_file?: string | null
}

/** 套装删除返回（默认套组被删时回传切换后的默认 ID） */
export interface DeleteSetResult {
  status: "success"
  deleted_id: string
  switched_default_set_id: string | null
}

/** Vault 资产删除返回 */
export interface DeleteVaultResult {
  status: "success"
  deleted_id: string
  removed_thumb_file: string | null
}

/** 封面写入 / 清除统一返回 */
export interface CoverResult {
  status: "success"
  cover: string | null
  cover_url: string | null
}

/** 作品库定位（封面 from-gallery / 看图说话共用，只认内部坐标） */
export interface GalleryRef {
  date_folder: string
  filename: string
}

/* ---------------------------- Vault ---------------------------- */

export interface VaultItem {
  id: string
  slot?: WardrobeSlotName | string
  label: string
  category?: string
  value: string
  meta?: Record<string, any>
  thumb?: string
  source_pack_id?: string
  created_at?: string
  updated_at?: string
  /** 一体件元数据：搬运/编辑必须原样保留，禁止降级 */
  atomic_set?: boolean
  replaces_slots?: WardrobeSlotName[]
}

export interface VaultScene {
  id: string
  label: string
  group_id?: string
  value: string
  meta?: Record<string, any>
  source_pack_id?: string
  created_at?: string
  updated_at?: string
}

export interface VaultPayload {
  items: VaultItem[]
  scenes: VaultScene[]
  thumbs: string[]
  stats: { items: number; scenes: number }
}

/** POST/PUT /api/vault/items 请求体（id 为空时后端自动生成） */
export interface VaultItemPayload {
  id?: string | null
  slot?: WardrobeSlotName | string | null
  label: string
  category?: string
  value: string
  meta?: Record<string, any>
  thumb?: string | null
  source_pack_id?: string | null
  /** 后端当前模型未声明字段（会被忽略）；前端仍透传，绝不主动降级为 false / [] */
  atomic_set?: boolean
  replaces_slots?: WardrobeSlotName[]
}

/** POST/PUT /api/vault/scenes 请求体 */
export interface VaultScenePayload {
  id?: string | null
  label: string
  group_id?: string
  value: string
  meta?: Record<string, any>
  source_pack_id?: string | null
}

export interface CopyToPackRequest {
  target_pack_id: string
  asset_type: "item" | "scene"
  asset_ids: string[]
  target_category?: string | null
  target_group_id?: string | null
}

export interface CopyToPackEntry {
  asset_type: "item" | "scene"
  source_id: string
  new_id: string
  slot?: string
}

export interface CopyToPackSkipped {
  id: string
  reason: string
}

export interface CopyToPackResult {
  status: "success"
  copied: CopyToPackEntry[]
  skipped: CopyToPackSkipped[]
}

/* ------------------------- 看图说话 ------------------------- */

export interface StoryToneOption {
  id: string
  label: string
  description: string
}

export interface ImageStoryRequest extends GalleryRef {
  tone_preset: string
  custom_instruction?: string
  use_metadata_context?: boolean
}

export interface ImageStorySuccess {
  status: "success"
  tone_preset: string
  title: string
  content: string
  tags: string[]
  model?: string
  source_image: GalleryRef
}

export interface ImageStoryFailure {
  status: "fallback" | "error"
  tone_preset: string
  reason: string
  detail?: any
  source_image: GalleryRef
}

export type ImageStoryResult = ImageStorySuccess | ImageStoryFailure

/* ------------------------- 解构（写 Vault 前置） ------------------------- */

export interface DeconstructItemPayload {
  slot: WardrobeSlotName
  description_zh: string
}

export interface DeconstructItemResult {
  status: "success" | "error"
  message?: string
  model?: string
  slot?: WardrobeSlotName
  item?: {
    id?: string
    label: string
    value: string
    meta?: Record<string, any>
    peek?: string
  }
  usage?: any
}

export interface DeconstructImagePayload {
  image_data_url: string
  target_slot?: "all" | WardrobeSlotName
  extra_hint_zh?: string
}

export interface DeconstructImageResult {
  status: "success" | "error"
  message?: string
  model?: string
  items?: Array<{ slot: WardrobeSlotName; item: { id?: string; label: string; value: string; meta?: Record<string, any>; peek?: string } }>
  dropped_count?: number
  usage?: any
}

export interface DeconstructScenePayload {
  mode?: "image" | "text"
  image_data_url?: string
  description_zh?: string
  extra_hint_zh?: string
  existing_groups?: string[]
  /** 图像来源：实景照片（默认）或游戏截图（后端剥离 UI/HUD 与人物，仅取空景） */
  source_type?: "photo" | "game_screenshot"
}

export interface DeconstructSceneResult {
  status: "success" | "error"
  message?: string
  model?: string
  scene?: {
    label: string
    value: string
    suggested_group?: string
    indoor_outdoor?: "indoor" | "outdoor"
  }
  usage?: any
}

/** 包内套装/场景/套装预设写请求（与 packs_api.py Pydantic 模型同构） */
export interface PackSetPayload {
  id?: string | null
  label: string
  group_id: string
  value: string
  atomic_set?: boolean | null
  replaces_slots?: string[] | null
  recommended_scene_id?: string | null
  recipe?: Record<string, any>
}

export interface PackOutfitPayload {
  id?: string | null
  label: string
  category?: string
  favorite?: boolean
  thumb?: string | null
  support_mode?: string
  outerwear_state?: string
  tuck_state?: string
  inner_top_id?: string | null
  outerwear_id?: string | null
  bottom_id?: string | null
  hosiery_id?: string | null
  footwear_id?: string | null
  accessory_ids?: string[]
  color_overrides?: Record<string, Record<string, any>> | null
}

export interface PackScenePayload {
  id?: string | null
  label: string
  group_id: string
  value: string
  meta?: Record<string, any>
}

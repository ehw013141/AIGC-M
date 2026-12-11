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
  groups: Array<{ id: string; label: string; category?: string }>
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
  groups: Array<{ id: string; label: string; category?: string }>
  scenes: PackScene[]
}

export interface PackPayload {
  manifest: PackManifest
  sets: PackSetsDoc
  wardrobe: PackWardrobeDoc
  scenes: PackScenesDoc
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

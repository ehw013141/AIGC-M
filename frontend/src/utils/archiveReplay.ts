import type {
  ModularWardrobeSelection,
  OuterwearState,
  SupportMode,
  TuckState,
  WardrobeCatalog,
  WardrobeItem,
  WardrobeSlotKey,
} from "../prompt/builders/photography/wardrobe"
import type { WardrobeColorOverrides } from "../prompt/builders/photography/colorDye"
import type { PackManifest, PackPayload, PackScene, PackSet } from "../types/packs"
import { CAMERA_DIRECTION_OPTIONS } from "../config/studioOptions"

/* ==========================================================================
 * 归档（.json / .png）复现辅助函数（纯 TS，接收依赖参数）
 * 从 App.vue 抽离：只做解析与匹配，不直接读写组件响应式状态。
 * ========================================================================== */

/**
 * 从 PNG 的 iTXt 块中读取 `aigc_m_meta` JSON。
 * 非 AIGC-M PNG 或结构损坏时返回 null，不抛异常。
 */
export const extractAigcMetaFromPngBuffer = (buf: ArrayBuffer): any | null => {
  const bytes = new Uint8Array(buf)
  if (
    bytes.length < 33 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null
  }
  const view = new DataView(buf)
  const decoder = new TextDecoder("utf-8")
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    )
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd > bytes.length) break
    if (type === "iTXt") {
      const chunkData = bytes.subarray(dataStart, dataEnd)
      const nul1 = chunkData.indexOf(0)
      if (nul1 > 0) {
        const keyword = decoder.decode(chunkData.subarray(0, nul1))
        if (keyword === "aigc_m_meta") {
          const nul2 = chunkData.indexOf(0, nul1 + 3)
          if (nul2 >= 0) {
            const nul3 = chunkData.indexOf(0, nul2 + 1)
            if (nul3 >= 0) {
              try {
                return JSON.parse(decoder.decode(chunkData.subarray(nul3 + 1)))
              } catch {
                return null
              }
            }
          }
        }
      }
    }
    offset = dataEnd + 4
  }
  return null
}

/**
 * 按「完整标签 -> 短标签 -> 自定义匹配 -> value/id」解析静态选项值。
 */
export const resolveStaticOptionValue = (
  options: Array<{ label?: string; value?: string; id?: string }> | undefined,
  labelHint?: string,
  valueHint?: string,
  customMatcher?: (opt: { label?: string; value?: string; id?: string }, label: string) => boolean
): string | null => {
  const list = options || []
  const rawLabel = String(labelHint || "").trim()
  if (rawLabel === "默认" || rawLabel.startsWith("-- 默认")) return ""
  if (rawLabel) {
    const exact = list.find(o => o.label === rawLabel)
    if (exact) return String(exact.value ?? exact.id ?? "")
    const shortTarget = rawLabel.split("(")[0].trim()
    const byShort = list.find(o => String(o.label || "").split("(")[0].trim() === shortTarget)
    if (byShort) return String(byShort.value ?? byShort.id ?? "")
    if (customMatcher) {
      const byCustom = list.find(o => customMatcher(o, rawLabel))
      if (byCustom) return String(byCustom.value ?? byCustom.id ?? "")
    }
  }
  const rawVal = String(valueHint || "").trim()
  if (rawVal) {
    const exactVal = list.find(o => (o.value ?? o.id) === rawVal)
    return exactVal ? String(exactVal.value ?? exactVal.id ?? "") : rawVal
  }
  return null
}

/**
 * 将插槽的嵌套/平铺 options 摊平，并按标签或 value 解析目标值。
 * options 由调用方注入（原实现直接读取 currentSlots.value[slotKey]）。
 */
export const resolveSlotValueByLabelOrValue = (
  options: any[] | undefined,
  labelHint?: string,
  valueHint?: string
): string | null => {
  const opts = options || []
  const flat: Array<{ label: string; value: string }> = []
  if (opts.length > 0 && "options" in opts[0]) {
    opts.forEach((g: any) => {
      ; (g.options || []).forEach((o: any) => {
        if (o?.value) flat.push({ label: String(o.label || ""), value: String(o.value) })
      })
    })
  } else {
    opts.forEach((o: any) => {
      if (o?.value) flat.push({ label: String(o.label || ""), value: String(o.value) })
    })
  }

  const rawLabel = String(labelHint || "").trim()
  if (rawLabel === "未选择 (默认)") return ""
  if (rawLabel && rawLabel !== "已自定义") {
    const exact = flat.find(o => o.label === rawLabel)
    if (exact) return exact.value
    const shortTarget = rawLabel.split("(")[0].trim()
    const byShort = flat.find(o => o.label.split("(")[0].trim() === shortTarget)
    if (byShort) return byShort.value
  }
  const rawVal = String(valueHint || "").trim()
  if (rawVal) {
    const exactVal = flat.find(o => o.value === rawVal)
    return exactVal ? exactVal.value : rawVal
  }
  return null
}

const LEGACY_MATCH_STOP_WORDS = new Set([
  "with", "from", "over", "into", "near", "that", "this", "thin", "soft", "fine",
  "dark", "light", "matte", "sheer", "black", "white", "gold", "silver", "slim",
  "small", "long", "short", "high", "fitted", "natural", "subtle", "delicate",
  "classic", "vintage", "clean", "wear", "leather", "cotton", "silk", "lace", "and",
])

/**
 * 用旧版 final_prompt 的穿搭段落为纸娃娃单品打分；命中不足时返回 0。
 */
export const scoreWardrobeItemInAttire = (item: WardrobeItem, attireLower: string): number => {
  if (!attireLower) return 0
  const tokens = String(item.value || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, " ")
    .split(/\s+/)
    .filter(w => (w.length >= 4 || /^\d+[a-z]+$|^[a-z]+\d+$/.test(w)) && !LEGACY_MATCH_STOP_WORDS.has(w))
  if (tokens.length === 0) return 0
  const uniqueTokens = Array.from(new Set(tokens))
  const hits = uniqueTokens.filter(t => attireLower.includes(t)).length
  const ratio = hits / uniqueTokens.length
  return hits >= 2 && ratio >= 0.45 ? ratio : 0
}

/** 从完整提示词中截取 `attire, skin & pose:` 到 `makeup:` / `pose:` 之间的段落。 */
export const extractAttireSegment = (finalPrompt: string): string => {
  const fullPromptLower = String(finalPrompt || "").toLowerCase()
  const attireMatch = fullPromptLower.match(/attire, skin & pose:\s*([\s\S]*?)(?:\bmakeup:|\bpose:|$)/i)
  return attireMatch ? attireMatch[1] : fullPromptLower
}

export interface ModularWardrobeReplay {
  support_mode: SupportMode
  outerwear_state: OuterwearState
  tuck_state: TuckState
  inner_top: WardrobeItem | null
  outerwear: WardrobeItem | null
  bottom: WardrobeItem | null
  hosiery: WardrobeItem | null
  footwear: WardrobeItem | null
  accessories: WardrobeItem[]
  color_overrides: WardrobeColorOverrides
}

const emptyReplay = (): ModularWardrobeReplay => ({
  support_mode: "default",
  outerwear_state: "none",
  tuck_state: "auto",
  inner_top: null,
  outerwear: null,
  bottom: null,
  hosiery: null,
  footwear: null,
  accessories: [],
  color_overrides: {},
})

/**
 * 新版无损快照：按 id 精确还原纸娃娃，并恢复染色覆盖。
 * `mwSnap` 必须为对象；非对象由调用方走旧版兼容分支。
 */
export const replayModularWardrobeSnapshot = (
  mwSnap: Record<string, any>,
  slots: WardrobeCatalog["slots"]
): ModularWardrobeReplay => {
  const result = emptyReplay()
  result.support_mode = (mwSnap.support_mode || "default") as SupportMode
  result.outerwear_state = (mwSnap.outerwear_state || "open") as OuterwearState
  result.tuck_state = (mwSnap.tuck_state || "auto") as TuckState
  result.inner_top = slots.inner_top.find(x => x.id === mwSnap.inner_top_id) || null
  result.outerwear = slots.outerwear.find(x => x.id === mwSnap.outerwear_id) || null
  result.bottom = slots.bottom.find(x => x.id === mwSnap.bottom_id) || null
  result.hosiery = slots.hosiery.find(x => x.id === mwSnap.hosiery_id) || null
  result.footwear = slots.footwear.find(x => x.id === mwSnap.footwear_id) || null
  const accIds: string[] = Array.isArray(mwSnap.accessory_ids) ? mwSnap.accessory_ids : []
  result.accessories = accIds
    .map(id => slots.accessories.find(x => x.id === id))
    .filter((x): x is WardrobeItem => Boolean(x))
  result.color_overrides =
    mwSnap.color_overrides && typeof mwSnap.color_overrides === "object"
      ? { ...mwSnap.color_overrides }
      : {}
  return result
}

/**
 * 旧版 v1 归档兼容：按中文标签 + final_prompt 穿搭段智能回填纸娃娃。
 */
export const replayLegacyModularWardrobe = (
  record: Record<string, any>,
  meta: Record<string, any>,
  slots: WardrobeCatalog["slots"]
): ModularWardrobeReplay => {
  const result = emptyReplay()

  const rawClothLbl = String(meta.clothing_label || "")
    .replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "")
    .trim()
  const parts = rawClothLbl
    .split("+")
    .map((s: string) => s.trim())
    .filter(Boolean)

  result.inner_top = slots.inner_top.find(x => parts.includes(x.label)) || null
  result.outerwear = slots.outerwear.find(x => parts.includes(x.label)) || null
  result.bottom = slots.bottom.find(x => parts.includes(x.label)) || null

  const attireLower = extractAttireSegment(String(record.final_prompt || ""))

  const bestMatch = (list: WardrobeItem[]): WardrobeItem | null => {
    let best: WardrobeItem | null = null
    let bestScore = 0
    for (const it of list) {
      const sc = scoreWardrobeItemInAttire(it, attireLower)
      if (sc > bestScore) {
        bestScore = sc
        best = it
      }
    }
    return best
  }

  result.hosiery = bestMatch(slots.hosiery)
  result.footwear = bestMatch(slots.footwear)

  // 配饰按 zone 取每区最高分，避免同区重复
  const accByZone = new Map<string, { item: WardrobeItem; score: number }>()
  for (const acc of slots.accessories) {
    const sc = scoreWardrobeItemInAttire(acc, attireLower)
    if (sc > 0) {
      const zone = String(acc.meta?.zone || acc.id)
      const prev = accByZone.get(zone)
      if (!prev || sc > prev.score) {
        accByZone.set(zone, { item: acc, score: sc })
      }
    }
  }
  result.accessories = Array.from(accByZone.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(x => x.item)

  const fullPromptLower = String(record.final_prompt || "").toLowerCase()
  result.support_mode =
    fullPromptLower.includes("soft natural gravity drape") ||
      fullPromptLower.includes("unlined fabric follows a relaxed teardrop")
      ? "unstructured_drape"
      : fullPromptLower.includes("structured upward support") ||
        fullPromptLower.includes("elevated, concentrated upper-chest")
        ? "structured_lift"
        : "default"

  result.outerwear_state = !result.outerwear
    ? "none"
    : /\b(buttoned closed|worn closed|a closed )\b/.test(attireLower)
      ? "closed"
      : /\bdraped loosely over her shoulders\b/.test(attireLower)
        ? "draped"
        : "open"

  result.tuck_state = /\btucked\b/.test(attireLower)
    ? "tucked"
    : /\bfalling naturally over\b/.test(attireLower)
      ? "untucked"
      : "auto"

  result.color_overrides = {}
  return result
}

/**
 * 将复现结果写回目标纸娃娃选择对象（保留原有引用与响应式）。
 */
export const applyModularWardrobeReplay = (
  target: ModularWardrobeSelection,
  replay: ModularWardrobeReplay
): void => {
  target.support_mode = replay.support_mode
  target.outerwear_state = replay.outerwear_state
  target.tuck_state = replay.tuck_state
  target.inner_top = replay.inner_top
  target.outerwear = replay.outerwear
  target.bottom = replay.bottom
  target.hosiery = replay.hosiery
  target.footwear = replay.footwear
  target.accessories = replay.accessories
  target.color_overrides = replay.color_overrides
}

const DEFAULT_CAMERA_DIRECTION = "Three-Quarter"
const KNOWN_CAMERA_DIRECTIONS = new Set(CAMERA_DIRECTION_OPTIONS.map(o => o.value))

/**
 * 归档写入：合法五档原样写入；缺省/非法值回落安全默认 Three-Quarter，
 * 保证旧档 schema 与还原路径继续可用。
 */
export const serializeCameraDirectionForArchive = (value: unknown): string => {
  const raw = String(value ?? "").trim()
  return KNOWN_CAMERA_DIRECTIONS.has(raw) ? raw : DEFAULT_CAMERA_DIRECTION
}

/**
 * 归档还原：优先 state_snapshot.camera_direction，其次 metadata.camera_direction，
 * 仅接受合法五档。旧档缺字段或值非法时返回 null，由调用方保留既有默认（不改变 v1 语义）。
 */
export const resolveArchiveCameraDirection = (
  snapshot?: Record<string, any> | null,
  metadata?: Record<string, any> | null
): string | null => {
  const raw = String(snapshot?.camera_direction || metadata?.camera_direction || "").trim()
  return KNOWN_CAMERA_DIRECTIONS.has(raw) ? raw : null
}

/* ==========================================================================
 * ARC-1：aigc-m.archive.v2 写入字段与跨包复现
 *
 * v2 契约真源（只读核对）：api/storage.py::archive_linkage + api/index.py::archive_and_embed_metadata
 * - 后端仅依据 `extra_metadata.pack_id`（即 /api/generate 请求体 metadata.pack_id）决定升级 v2；
 * - v2 记录顶层写入 `pack_id`，`set_id` 合法时一并写入（record["pack_id"] / record["set_id"]）。
 * 因此前端归档 metadata 的 pack_id / set_id 必须放在顶层，不能只藏在 state_snapshot。
 * ========================================================================== */

export const LEGACY_ARCHIVE_REPLAY_MESSAGE =
  "旧版架构历史作品暂不支持参数回填，仍可查看原图、复制原始 Prompt 或使用衍生功能"

const asPlainRecord = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, any>) : {}

const readIdText = (value: unknown): string => {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return ""
}

const readIdList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const ids: string[] = []
  for (const raw of value) {
    const id = readIdText(raw)
    if (!id || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}

const firstId = (...values: unknown[]): string | null => {
  for (const value of values) {
    const id = readIdText(value)
    if (id) return id
  }
  return null
}

const firstIdList = (...values: unknown[]): string[] => {
  for (const value of values) {
    const ids = readIdList(value)
    if (ids.length > 0) return ids
  }
  return []
}

const normalizeWardrobeMode = (value: unknown): "set" | "modular" | null => {
  const raw = String(value ?? "").trim().toLowerCase()
  if (raw === "modular") return "modular"
  if (raw === "set" || raw === "preset") return "set"
  return null
}

export interface ArchivePackSlotIds {
  inner_top: string | null
  outerwear: string | null
  bottom: string | null
  hosiery: string | null
  footwear: string | null
  accessory_ids: string[]
}

export interface ArchivePackRef {
  pack_id: string
  set_id: string | null
  wardrobe_mode: "set" | "modular" | null
  selected_scene_id: string | null
  slots: ArchivePackSlotIds
  /** 新版无损纸娃娃快照（state_snapshot.modular_wardrobe） */
  modular_snapshot: Record<string, any> | null
}

/**
 * 解析归档记录中的 v2 关联上下文。
 * 无合法 pack_id（v1 旧档）返回 null；字段顺序：记录顶层 -> metadata -> state_snapshot。
 */
export const resolveArchivePackRef = (record: any): ArchivePackRef | null => {
  const rec = asPlainRecord(record)
  if (!rec) return null
  const meta = asPlainRecord(rec.metadata)
  const snap = asPlainRecord(meta.state_snapshot)
  const packId = firstId(rec.pack_id, meta.pack_id, snap.pack_id)
  if (!packId) return null

  const mwSnap = asPlainRecord(snap.modular_wardrobe)

  return {
    pack_id: packId,
    set_id: firstId(rec.set_id, meta.set_id, snap.set_id),
    wardrobe_mode: normalizeWardrobeMode(
      rec.wardrobe_mode || meta.wardrobe_mode || snap.wardrobe_mode
    ),
    selected_scene_id: firstId(
      rec.selected_scene_id,
      meta.selected_scene_id,
      snap.selected_scene_id
    ),
    slots: {
      inner_top: firstId(
        rec.inner_top,
        rec.inner_top_id,
        meta.inner_top,
        meta.inner_top_id,
        snap.inner_top,
        snap.inner_top_id,
        mwSnap.inner_top_id
      ),
      outerwear: firstId(
        rec.outerwear,
        rec.outerwear_id,
        meta.outerwear,
        meta.outerwear_id,
        snap.outerwear,
        snap.outerwear_id,
        mwSnap.outerwear_id
      ),
      bottom: firstId(
        rec.bottom,
        rec.bottom_id,
        meta.bottom,
        meta.bottom_id,
        snap.bottom,
        snap.bottom_id,
        mwSnap.bottom_id
      ),
      hosiery: firstId(
        rec.hosiery,
        rec.hosiery_id,
        meta.hosiery,
        meta.hosiery_id,
        snap.hosiery,
        snap.hosiery_id,
        mwSnap.hosiery_id
      ),
      footwear: firstId(
        rec.footwear,
        rec.footwear_id,
        meta.footwear,
        meta.footwear_id,
        snap.footwear,
        snap.footwear_id,
        mwSnap.footwear_id
      ),
      accessory_ids: firstIdList(
        rec.accessory_ids,
        meta.accessory_ids,
        snap.accessory_ids,
        mwSnap.accessory_ids
      ),
    },
    modular_snapshot: Object.keys(mwSnap).length > 0 ? { ...mwSnap } : null,
  }
}

export interface ArchivePackFieldsInput {
  pack_id?: string | null
  set_id?: string | null
  wardrobe_mode?: string | null
  selected_scene_id?: string | null
  modular_wardrobe?: ModularWardrobeSelection | null
}

export interface ArchivePackFields {
  pack_id: string | null
  set_id: string | null
  wardrobe_mode: string | null
  selected_scene_id: string | null
  inner_top: string | null
  outerwear: string | null
  bottom: string | null
  hosiery: string | null
  footwear: string | null
  accessory_ids: string[]
}

/**
 * 归档写入：从当前 Pack 会话 / 纸娃娃选择生成 v2 顶层字段。
 * 六槽快照与 state_snapshot 共用同一份数据，确保跨包复现只依赖归档本身。
 */
export const buildArchivePackFields = (
  input: ArchivePackFieldsInput = {}
): ArchivePackFields => {
  const mw = input.modular_wardrobe || null
  const itemId = (item: WardrobeItem | null | undefined): string | null =>
    item && item.id ? String(item.id) : null
  return {
    pack_id: firstId(input.pack_id),
    set_id: firstId(input.set_id),
    wardrobe_mode: (() => {
      const raw = String(input.wardrobe_mode ?? "").trim()
      return raw || null
    })(),
    selected_scene_id: firstId(input.selected_scene_id),
    inner_top: itemId(mw?.inner_top),
    outerwear: itemId(mw?.outerwear),
    bottom: itemId(mw?.bottom),
    hosiery: itemId(mw?.hosiery),
    footwear: itemId(mw?.footwear),
    accessory_ids: (mw?.accessories || [])
      .map(item => (item && item.id ? String(item.id) : ""))
      .filter(Boolean),
  }
}

/** state_snapshot 与记录顶层写入同一组 pack 关联字段 */
export const buildStateSnapshotPackFields = (
  input: ArchivePackFieldsInput = {}
): ArchivePackFields => buildArchivePackFields(input)

/** ARC-1 复现所需的最小会话接口（usePackSession 的结构化子集） */
export interface ArchiveReplayPackSession {
  activePackId: { value: string }
  manifest: { value: PackManifest | null }
  wardrobe_mode: { value: string }
  selectedSetId: { value: string }
  selectedSceneId: { value: string }
  modular_wardrobe: { value: ModularWardrobeSelection }
  setList: { value: PackSet[] }
  sceneList: { value: PackScene[] }
  buildModularFromRecipe: (recipe: Record<string, any>) => ModularWardrobeSelection
  loadPackForReplay: (packId: string) => Promise<PackPayload | null>
  unloadPack: () => void
}

export interface ArchivePackHydrationResult {
  setMatched: boolean
  sceneMatched: boolean
  slotsRestored: boolean
}

const SLOT_RECIPE_KEYS: Array<[keyof ArchivePackSlotIds, string]> = [
  ["inner_top", "inner_top_id"],
  ["outerwear", "outerwear_id"],
  ["bottom", "bottom_id"],
  ["hosiery", "hosiery_id"],
  ["footwear", "footwear_id"],
]

/**
 * 将 v2 归档的 Pack 选择态水合回会话：
 * wardrobe_mode / selectedSetId / selectedSceneId / modular_wardrobe 六槽快照。
 * 归档引用的套装或场景已被删除时仅标记未命中，不抛异常、不阻断回放。
 */
export const hydratePackSessionFromArchive = (
  session: ArchiveReplayPackSession,
  ref: ArchivePackRef
): ArchivePackHydrationResult => {
  const mode = ref.wardrobe_mode === "modular" ? "modular" : "set"
  session.wardrobe_mode.value = mode

  const set = ref.set_id
    ? session.setList.value.find(item => item.id === ref.set_id) || null
    : null
  if (set) session.selectedSetId.value = set.id

  const scene = ref.selected_scene_id
    ? session.sceneList.value.find(item => item.id === ref.selected_scene_id) || null
    : null
  if (scene) session.selectedSceneId.value = scene.id

  const recipe = ref.modular_snapshot ? { ...ref.modular_snapshot } : {}
  for (const [slotKey, recipeKey] of SLOT_RECIPE_KEYS) {
    if (recipe[recipeKey] === null || recipe[recipeKey] === undefined || recipe[recipeKey] === "") {
      recipe[recipeKey] = ref.slots[slotKey] ?? null
    }
  }
  if (!Array.isArray(recipe.accessory_ids) || recipe.accessory_ids.length === 0) {
    recipe.accessory_ids = [...ref.slots.accessory_ids]
  }

  const hasSlotSnapshot =
    Object.values(ref.slots).some(value => (Array.isArray(value) ? value.length > 0 : Boolean(value))) ||
    Boolean(ref.modular_snapshot)
  if (hasSlotSnapshot) {
    const hydrated = session.buildModularFromRecipe(recipe)
    // 套组态整段描述仍以当前包套装为准，避免旧 ID 回填造成重复描写
    if (mode === "set" && set) {
      hydrated.set_value = typeof set.value === "string" && set.value.trim() ? set.value : null
      if (typeof set.atomic_set === "boolean") hydrated.atomic_set = set.atomic_set
      if (Array.isArray(set.replaces_slots)) hydrated.replaces_slots = [...set.replaces_slots]
    }
    session.modular_wardrobe.value = hydrated
  }

  return {
    setMatched: Boolean(set),
    sceneMatched: Boolean(scene),
    slotsRestored: hasSlotSnapshot,
  }
}

export type ArchiveReplayOutcome =
  | { status: "legacy-unsupported"; message: string }
  | {
      status: "replayed"
      pack_id: string
      switched: boolean
      setMatched: boolean
      sceneMatched: boolean
    }
  | {
      status: "pack-unavailable"
      reason: "missing" | "disabled"
      pack_id: string
      message: string
    }

export interface ArchiveReplayDeps {
  pack: ArchiveReplayPackSession
  /** 只恢复 Core 底座（01-05）的调用方；严禁在此回填 Pack 纸娃娃 */
  applyCoreState: (record: Record<string, any>) => void
  enterWorkbench: () => void
  /** 非阻断提示（toast / banner），不用于抛错 */
  notify?: (message: string) => void
}

const packMissingMessage = (packId: string): string =>
  `作品所属插件包「${packId}」不存在或加载失败，暂时无法回填参数；仍可查看原图、复制原始 Prompt 或使用衍生功能`

const packDisabledMessage = (packId: string, name?: string): string =>
  `作品所属插件包${name ? `「${name}」` : ""}已停用，暂时无法回填参数；仍可查看原图、复制原始 Prompt 或使用衍生功能`

/**
 * 归档 -> 工作台复现总入口。
 * - v2：跨包时先 loadPackForReplay 切包，再水合 Pack 状态并恢复 Core；
 * - v1：不做旧 ID 脆弱回填，仅返回非阻断提示；
 * - 目标包不存在 / enabled:false：返回友好提示，绝不抛异常。
 */
export const replayArchiveRecord = async (
  record: any,
  deps: ArchiveReplayDeps
): Promise<ArchiveReplayOutcome> => {
  const ref = resolveArchivePackRef(record)
  if (!ref) {
    deps.notify?.(LEGACY_ARCHIVE_REPLAY_MESSAGE)
    return { status: "legacy-unsupported", message: LEGACY_ARCHIVE_REPLAY_MESSAGE }
  }

  const switched =
    deps.pack.activePackId.value !== ref.pack_id || !deps.pack.manifest.value
  if (switched) {
    const payload = await deps.pack.loadPackForReplay(ref.pack_id)
    if (!payload) {
      const message = packMissingMessage(ref.pack_id)
      deps.notify?.(message)
      return { status: "pack-unavailable", reason: "missing", pack_id: ref.pack_id, message }
    }
    if (payload.manifest?.enabled === false) {
      const message = packDisabledMessage(ref.pack_id, payload.manifest?.name)
      // 不把停用包留在会话里，避免后续操作写入失效上下文
      deps.pack.unloadPack()
      deps.notify?.(message)
      return { status: "pack-unavailable", reason: "disabled", pack_id: ref.pack_id, message }
    }
  }

  const hydration = hydratePackSessionFromArchive(deps.pack, ref)
  deps.applyCoreState(asPlainRecord(record))
  deps.enterWorkbench()

  return {
    status: "replayed",
    pack_id: ref.pack_id,
    switched,
    setMatched: hydration.setMatched,
    sceneMatched: hydration.sceneMatched,
  }
}

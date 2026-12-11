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

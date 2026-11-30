// frontend/src/prompt/builders/photography/traces.ts
// 外界物理干扰与拟真痕迹系统（Environmental Traces）
// 纯 TS：无 Vue / 无 DOM 依赖，供编译管线、Lint 与 UI 共用。

export type TraceId =
  | "post_workout_sweat"
  | "light_rain_damp"
  | "wind_tousled"
  | "sweat_damp_marks"
  | "garment_stains_creases"
  | "footwear_everyday_wear"

export type TraceIntensity = "subtle" | "noticeable"

export type TraceCategory = "skin_hair" | "garment_footwear"

export interface EnvironmentalTracesSelection {
  items: TraceId[]
  intensity: TraceIntensity
}

export const MAX_ACTIVE_TRACES = 3

export interface EnvironmentalTraceOption {
  id: TraceId
  category: TraceCategory
  labelZh: string
  shortHintZh: string
  icon: string
  affectsHair: boolean
  subtleEn: string
  noticeableEn: string
}

export const ENVIRONMENTAL_TRACE_OPTIONS: EnvironmentalTraceOption[] = [
  {
    id: "post_workout_sweat",
    category: "skin_hair",
    labelZh: "运动微汗",
    shortHintZh: "运动后自然微汗与肤色透亮",
    icon: "💦",
    affectsHair: true,
    subtleEn:
      "a faint natural sheen of post-workout perspiration along her temples and collarbones with a few damp stray strands near her neck",
    noticeableEn:
      "visible natural dewy perspiration across her temples, collarbones, and shoulders with damp stray strands clinging lightly to her neck",
  },
  {
    id: "light_rain_damp",
    category: "skin_hair",
    labelZh: "雨后微湿",
    shortHintZh: "细雨打湿发丝与肩头",
    icon: "🌧️",
    affectsHair: true,
    subtleEn:
      "a few fine rain droplets clinging to the strands and shoulders",
    noticeableEn:
      "faintly damp strands and shoulders from light rain, with delicate droplets catching the ambient light",
  },
  {
    id: "wind_tousled",
    category: "skin_hair",
    labelZh: "风吹发丝",
    shortHintZh: "微风自然吹散几缕发丝",
    icon: "🌬️",
    affectsHair: true,
    subtleEn:
      "a few loose strands softly displaced by a light breeze",
    noticeableEn:
      "naturally wind-tousled strands with loose hair sweeping across her cheek",
  },
  {
    id: "sweat_damp_marks",
    category: "garment_footwear",
    labelZh: "运动汗渍",
    shortHintZh: "领口与腋下自然汗湿痕迹",
    icon: "💧",
    affectsHair: false,
    subtleEn:
      "faint damp patches where the fabric meets her skin after light activity",
    noticeableEn:
      "subtle sweat-damp marks along the collar and underarms, naturally absorbed into the fabric",
  },
  {
    id: "garment_stains_creases",
    category: "garment_footwear",
    labelZh: "衣物微尘褶皱",
    shortHintZh: "日常微尘与久穿褶皱",
    icon: "🧵",
    affectsHair: false,
    subtleEn:
      "faint everyday dust and lived-in creases across the garment",
    noticeableEn:
      "tiny everyday splash marks and lived-in creases across the fabric",
  },
  {
    id: "footwear_everyday_wear",
    category: "garment_footwear",
    labelZh: "鞋履微脏磨损",
    shortHintZh: "鞋面轻微灰尘与日常磨损",
    icon: "👟",
    affectsHair: false,
    subtleEn:
      "lightly worn shoes with faint everyday dust",
    noticeableEn:
      "visible scuffs and fine everyday dust on the shoes",
  },
]

const TRACE_IDS = new Set<TraceId>(
  ENVIRONMENTAL_TRACE_OPTIONS.map(option => option.id)
)

export function createEmptyTraces(): EnvironmentalTracesSelection {
  return { items: [], intensity: "subtle" }
}

export function normalizeEnvironmentalTraces(raw: any): EnvironmentalTracesSelection {
  const sourceItems = Array.isArray(raw?.items) ? raw.items : []
  const items: TraceId[] = []
  for (const entry of sourceItems) {
    if (typeof entry !== "string") continue
    if (!TRACE_IDS.has(entry as TraceId)) continue
    if (items.includes(entry as TraceId)) continue
    items.push(entry as TraceId)
    if (items.length >= MAX_ACTIVE_TRACES) break
  }
  const intensity: TraceIntensity =
    raw?.intensity === "noticeable" ? "noticeable" : "subtle"
  return { items, intensity }
}

export function formatTracesShortLabel(
  sel?: EnvironmentalTracesSelection | null
): string {
  if (!sel || !Array.isArray(sel.items) || sel.items.length === 0) return ""
  const labels = sel.items
    .map(id => ENVIRONMENTAL_TRACE_OPTIONS.find(option => option.id === id)?.labelZh)
    .filter((label): label is string => Boolean(label))
  if (labels.length === 0) return ""
  const intensityLabel = sel.intensity === "noticeable" ? "明显" : "轻微"
  return `${labels.join(" + ")} (${intensityLabel})`
}

export interface TraceCompileContext {
  footwearVisible: boolean
  isBarefootContext: boolean
  hasHeadwear: boolean
  realismMode?: string
}

export interface CompiledEnvironmentalTraces {
  skinHairCue: string
  garmentCue: string
  affectsHair: boolean
  suppressedIds: TraceId[]
}

const joinPhrases = (phrases: string[]): string => {
  if (phrases.length === 0) return ""
  if (phrases.length === 1) return phrases[0]
  if (phrases.length === 2) return `${phrases[0]} and ${phrases[1]}`
  return `${phrases.slice(0, -1).join(", ")}, and ${phrases[phrases.length - 1]}`
}

export function compileEnvironmentalTraces(
  sel: EnvironmentalTracesSelection | null | undefined,
  ctx: TraceCompileContext
): CompiledEnvironmentalTraces {
  const empty: CompiledEnvironmentalTraces = {
    skinHairCue: "",
    garmentCue: "",
    affectsHair: false,
    suppressedIds: [],
  }
  if (!sel || !Array.isArray(sel.items) || sel.items.length === 0) return empty

  const intensity: TraceIntensity = sel.intensity === "noticeable" ? "noticeable" : "subtle"
  const suppressedIds: TraceId[] = []
  const skinPhrases: string[] = []
  const garmentPhrases: string[] = []
  let affectsHair = false
  let hasSweatTrace = false

  for (const id of sel.items) {
    const option = ENVIRONMENTAL_TRACE_OPTIONS.find(entry => entry.id === id)
    if (!option) continue

    if (id === "footwear_everyday_wear") {
      if (!ctx.footwearVisible || ctx.isBarefootContext) {
        suppressedIds.push(id)
        continue
      }
    }

    let phrase = intensity === "noticeable" ? option.noticeableEn : option.subtleEn
    if (id === "garment_stains_creases" && ctx.hasHeadwear) {
      phrase += " and faint dust along the headwear brim"
    }

    if (option.category === "skin_hair") {
      skinPhrases.push(phrase)
      if (id === "post_workout_sweat") hasSweatTrace = true
      if (option.affectsHair) affectsHair = true
    } else {
      garmentPhrases.push(phrase)
    }
  }

  const skinSubject = affectsHair ? "Her skin and hair show" : "Her skin shows"
  const skinHairCue =
    skinPhrases.length > 0
      ? `${skinSubject} ${joinPhrases(skinPhrases)}${hasSweatTrace ? ", never greasy plastic oil" : ""}.`
      : ""
  const garmentCue =
    garmentPhrases.length > 0
      ? `Her outfit shows ${joinPhrases(garmentPhrases)}.`
      : ""

  return { skinHairCue, garmentCue, affectsHair, suppressedIds }
}

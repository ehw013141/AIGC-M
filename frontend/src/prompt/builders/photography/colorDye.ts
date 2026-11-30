export type DyeableWardrobeSlot =
  | "inner_top"
  | "outerwear"
  | "bottom"
  | "hosiery"
  | "footwear"

export interface GarmentColorOverride {
  hex: string
  promptColor: string
  labelZh: string
}

export type WardrobeColorOverrides = Partial<
  Record<DyeableWardrobeSlot, GarmentColorOverride>
>

export interface CuratedDyeSwatch {
  hex: string
  labelZh: string
  promptColor: string
  group: "neutral" | "muted" | "rich"
}

/**
 * 精选 24 色写实穿搭色卡（3 行 × 8 列：中性经典 / 柔和莫兰迪 / 深邃质感）
 */
export const CURATED_DYE_SWATCHES: CuratedDyeSwatch[] = [
  // Row 1: 中性经典
  { hex: "#F7F7F5", labelZh: "纯白", promptColor: "crisp white", group: "neutral" },
  { hex: "#EFEAE0", labelZh: "奶米白", promptColor: "soft cream ivory", group: "neutral" },
  { hex: "#DDD2C0", labelZh: "燕麦米", promptColor: "warm oatmeal beige", group: "neutral" },
  { hex: "#C5B091", labelZh: "浅卡其", promptColor: "soft sand khaki", group: "neutral" },
  { hex: "#A67851", labelZh: "焦糖驼", promptColor: "warm caramel camel", group: "neutral" },
  { hex: "#B8BBC0", labelZh: "浅麻灰", promptColor: "light heather grey", group: "neutral" },
  { hex: "#4A4E54", labelZh: "炭灰", promptColor: "deep charcoal grey", group: "neutral" },
  { hex: "#1C1D20", labelZh: "纯黑", promptColor: "jet-black", group: "neutral" },
  // Row 2: 柔和莫兰迪 / 东亚日常
  { hex: "#D9A7AE", labelZh: "烟灰粉", promptColor: "dusty rose pink", group: "muted" },
  { hex: "#F2CDD4", labelZh: "浅樱粉", promptColor: "pale blush pink", group: "muted" },
  { hex: "#C3B4D4", labelZh: "淡丁香", promptColor: "muted lilac lavender", group: "muted" },
  { hex: "#7E99B5", labelZh: "雾霾蓝", promptColor: "muted dusty slate blue", group: "muted" },
  { hex: "#9BBCE0", labelZh: "浅丹宁蓝", promptColor: "soft powder sky blue", group: "muted" },
  { hex: "#8FA392", labelZh: "鼠尾草绿", promptColor: "muted sage green", group: "muted" },
  { hex: "#EFE1A6", labelZh: "浅鹅黄", promptColor: "soft buttercream yellow", group: "muted" },
  { hex: "#8F7E73", labelZh: "浅咖灰", promptColor: "muted warm taupe", group: "muted" },
  // Row 3: 深邃浓郁 / 氛围质感
  { hex: "#6E1F2E", labelZh: "酒红", promptColor: "deep wine burgundy", group: "rich" },
  { hex: "#B0232A", labelZh: "复古红", promptColor: "rich crimson red", group: "rich" },
  { hex: "#B8593A", labelZh: "陶土橘", promptColor: "warm terracotta rust", group: "rich" },
  { hex: "#5C3A28", labelZh: "巧克力棕", promptColor: "rich chocolate brown", group: "rich" },
  { hex: "#234737", labelZh: "复古墨绿", promptColor: "deep forest emerald green", group: "rich" },
  { hex: "#556040", labelZh: "橄榄绿", promptColor: "muted olive khaki green", group: "rich" },
  { hex: "#1F2F4D", labelZh: "藏青蓝", promptColor: "deep navy blue", group: "rich" },
  { hex: "#2046A8", labelZh: "克莱因蓝", promptColor: "vivid cobalt royal blue", group: "rich" },
]

export function normalizeHexColor(raw: string): string {
  const s = String(raw || "").trim().toUpperCase()
  const m = s.match(/^#?([0-9A-F]{6})$/)
  return m ? `#${m[1]}` : "#1C1D20"
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = normalizeHexColor(hex).slice(1)
  const r = parseInt(clean.slice(0, 2), 16) / 255
  const g = parseInt(clean.slice(2, 4), 16) / 255
  const b = parseInt(clean.slice(4, 6), 16) / 255

  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const l = (max + min) / 2

  let h = 0
  let s = 0
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60
    else if (max === g) h = ((b - r) / d + 2) * 60
    else h = ((r - g) / d + 4) * 60
  }
  return {
    h: Math.round(h) % 360,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  }
}

/**
 * 将任意 HEX 色值经 HSL 精准映射为 Seedream 5.5 易识别的英文写实穿搭色词 + 中文短名
 */
export function hexToFashionColor(rawHex: string): GarmentColorOverride {
  const hex = normalizeHexColor(rawHex)
  const exact = CURATED_DYE_SWATCHES.find(sw => sw.hex === hex)
  if (exact) {
    return { hex: exact.hex, promptColor: exact.promptColor, labelZh: exact.labelZh }
  }

  const { h, s, l } = hexToHsl(hex)

  // 1. 低饱和无彩色区（黑/灰/白）
  if (s < 10) {
    if (l >= 93) return { hex, promptColor: "crisp white", labelZh: "纯白" }
    if (l >= 83) return { hex, promptColor: "soft off-white", labelZh: "米白" }
    if (l >= 66) return { hex, promptColor: "light silver-grey", labelZh: "浅灰" }
    if (l >= 44) return { hex, promptColor: "medium slate grey", labelZh: "中灰" }
    if (l >= 24) return { hex, promptColor: "deep charcoal grey", labelZh: "炭灰" }
    return { hex, promptColor: "jet-black", labelZh: "纯黑" }
  }

  // 极低明度兜底
  if (l <= 12) {
    if (s < 28) return { hex, promptColor: "jet-black", labelZh: "深黑" }
    if (h >= 200 && h < 260) return { hex, promptColor: "midnight navy black", labelZh: "午夜蓝黑" }
    if (h >= 335 || h < 20) return { hex, promptColor: "deep oxblood burgundy", labelZh: "极深酒红" }
    if (h >= 20 && h < 50) return { hex, promptColor: "deep espresso brown", labelZh: "极深咖棕" }
    if (h >= 90 && h < 175) return { hex, promptColor: "dark forest black-green", labelZh: "极深墨绿" }
    return { hex, promptColor: "charcoal black", labelZh: "炭黑" }
  }

  // 极高明度浅色区
  if (l >= 94) {
    if (h >= 25 && h < 65) return { hex, promptColor: "soft cream ivory", labelZh: "象牙奶白" }
    if (h >= 320 || h < 25) return { hex, promptColor: "faint blush off-white", labelZh: "微粉白" }
    if (h >= 180 && h < 255) return { hex, promptColor: "pale ice white-blue", labelZh: "冰蓝白" }
    return { hex, promptColor: "soft off-white", labelZh: "柔白" }
  }

  // 2. 红色 / 玫瑰粉 / 酒红区
  if (h < 12 || h >= 346) {
    if (l >= 72) {
      return s < 55
        ? { hex, promptColor: "pale blush pink", labelZh: "浅樱粉" }
        : { hex, promptColor: "soft rose pink", labelZh: "柔粉红" }
    }
    if (s < 38) {
      if (l < 36) return { hex, promptColor: "muted dark maroon", labelZh: "暗枣红" }
      if (l < 62) return { hex, promptColor: "dusty mauve rose", labelZh: "烟熏豆沙" }
      return { hex, promptColor: "muted dusty pink", labelZh: "烟灰粉" }
    }
    if (l < 36) return { hex, promptColor: "deep wine burgundy", labelZh: "酒红" }
    if (l < 60) {
      return s >= 65
        ? { hex, promptColor: "rich crimson red", labelZh: "复古正红" }
        : { hex, promptColor: "muted brick red", labelZh: "砖红" }
    }
    return { hex, promptColor: "soft coral rose", labelZh: "珊瑚粉" }
  }

  // 3. 橙 / 陶土 / 焦糖棕 / 燕麦米区（服装高频核心色域）
  if (h < 42) {
    if (l < 26) return { hex, promptColor: "deep espresso brown", labelZh: "深咖棕" }
    if (l < 45) {
      return s < 36
        ? { hex, promptColor: "warm taupe brown", labelZh: "灰咖棕" }
        : { hex, promptColor: "rich chocolate brown", labelZh: "焦糖棕" }
    }
    if (l < 66) {
      if (s < 35) return { hex, promptColor: "warm camel tan", labelZh: "驼色" }
      if (s < 66) return { hex, promptColor: "warm terracotta rust", labelZh: "陶土橘" }
      return { hex, promptColor: "burnt rust orange", labelZh: "焦橘" }
    }
    if (s < 36) return { hex, promptColor: "warm oatmeal beige", labelZh: "燕麦米" }
    if (s < 62) return { hex, promptColor: "soft apricot peach", labelZh: "浅杏色" }
    return { hex, promptColor: "warm peach coral", labelZh: "蜜桃橘" }
  }

  // 4. 黄 / 卡其 / 奶油 / 姜黄区
  if (h < 66) {
    if (l < 38) return { hex, promptColor: "deep olive brown", labelZh: "深卡其" }
    if (l < 62) {
      if (s < 35) return { hex, promptColor: "muted sand khaki", labelZh: "沙卡其" }
      if (s < 65) return { hex, promptColor: "warm ochre mustard", labelZh: "姜黄" }
      return { hex, promptColor: "rich mustard yellow", labelZh: "明姜黄" }
    }
    return s < 38
      ? { hex, promptColor: "soft cream ivory", labelZh: "奶米黄" }
      : { hex, promptColor: "soft buttercream yellow", labelZh: "浅鹅黄" }
  }

  // 5. 橄榄 / 鼠尾草 / 墨绿区
  if (h < 105) {
    if (l < 36) return { hex, promptColor: "dark olive green", labelZh: "深橄榄绿" }
    if (s < 38) {
      return l >= 68
        ? { hex, promptColor: "pale sage green", labelZh: "浅鼠尾草" }
        : { hex, promptColor: "muted olive khaki green", labelZh: "橄榄绿" }
    }
    return l >= 68
      ? { hex, promptColor: "soft pistachio green", labelZh: "开心果绿" }
      : { hex, promptColor: "fresh moss green", labelZh: "苔藓绿" }
  }
  if (h < 160) {
    if (l < 32) return { hex, promptColor: "deep forest emerald green", labelZh: "复古墨绿" }
    if (s < 38) {
      return l >= 66
        ? { hex, promptColor: "pale mint sage", labelZh: "浅灰薄荷" }
        : { hex, promptColor: "muted sage green", labelZh: "鼠尾草绿" }
    }
    if (l >= 68) return { hex, promptColor: "soft pastel mint green", labelZh: "薄荷绿" }
    return s >= 60
      ? { hex, promptColor: "rich emerald green", labelZh: "祖母绿" }
      : { hex, promptColor: "muted pine green", labelZh: "松石绿" }
  }

  // 6. 青 / 孔雀蓝 / 冰蓝灰区
  if (h < 205) {
    if (l < 34) return { hex, promptColor: "deep petrol teal", labelZh: "深孔雀蓝" }
    if (s < 38) {
      return l >= 68
        ? { hex, promptColor: "pale ice blue-grey", labelZh: "冰蓝灰" }
        : { hex, promptColor: "muted slate teal", labelZh: "灰青蓝" }
    }
    return l >= 68
      ? { hex, promptColor: "soft icy aqua blue", labelZh: "浅水蓝" }
      : { hex, promptColor: "rich teal blue", labelZh: "孔雀蓝" }
  }

  // 7. 蓝 / 雾霾蓝 / 丹宁 / 藏青区
  if (h < 252) {
    if (l < 30) return { hex, promptColor: "deep navy blue", labelZh: "藏青蓝" }
    if (s < 38) {
      return l >= 68
        ? { hex, promptColor: "pale mist blue", labelZh: "浅雾蓝" }
        : { hex, promptColor: "muted dusty slate blue", labelZh: "雾霾蓝" }
    }
    if (l >= 68) return { hex, promptColor: "soft powder sky blue", labelZh: "浅天蓝" }
    return s >= 65
      ? { hex, promptColor: "vivid cobalt royal blue", labelZh: "克莱因蓝" }
      : { hex, promptColor: "classic steel denim blue", labelZh: "复古丹宁蓝" }
  }

  // 8. 紫 / 丁香 / 梅紫区
  if (h < 298) {
    if (l < 32) return { hex, promptColor: "deep plum aubergine", labelZh: "深梅紫" }
    if (s < 38) {
      return l >= 68
        ? { hex, promptColor: "pale dusty lavender", labelZh: "浅香芋紫" }
        : { hex, promptColor: "muted smoky plum", labelZh: "烟熏紫" }
    }
    return l >= 68
      ? { hex, promptColor: "soft pastel lilac", labelZh: "淡丁香紫" }
      : { hex, promptColor: "rich violet purple", labelZh: "葡萄紫" }
  }

  // 9. 玫红 / 浆果 / 烟粉区
  if (l < 34) return { hex, promptColor: "deep berry wine", labelZh: "浆果紫红" }
  if (s < 38) {
    return l >= 68
      ? { hex, promptColor: "pale dusty rose", labelZh: "浅烟粉" }
      : { hex, promptColor: "muted rose mauve", labelZh: "豆沙粉" }
  }
  if (l >= 68) return { hex, promptColor: "soft blush pink", labelZh: "樱花粉" }
  return s >= 65
    ? { hex, promptColor: "vibrant rose magenta", labelZh: "玫红" }
    : { hex, promptColor: "rich raspberry rose", labelZh: "树莓粉红" }
}

const COLOR_TONE_PREFIXES =
  "(?:crisp|jet|pale|light|dark|deep|dusty|heather|warm|cool|soft|rich|muted|bright|pastel|clean|pure|faded|smoky|blush|pearl|chocolate|sage|forest|olive|sky|powder|university|rose|wine|cherry|crimson|caramel|oatmeal|buttercream|butter|ice|icy|steel|slate|charcoal|espresso|emerald|mint|cobalt|royal|navy|baby|hot|neon|off|midnight|oxblood|petrol|burnt|vibrant|medium-wash|light-wash|dark-wash|acid-wash|stone-wash)"

const COLOR_BASE_WORDS =
  "(?:white|black|ivory|cream|beige|khaki|camel|tan|brown|taupe|grey|gray|charcoal|silver|gold|champagne|nude|pink|rose|red|crimson|burgundy|maroon|wine|coral|peach|apricot|orange|terracotta|rust|yellow|mustard|ochre|green|emerald|mint|sage|olive|teal|aqua|cyan|blue|navy|cobalt|indigo|purple|violet|lilac|lavender|plum|magenta|berry|mauve|ecru|sand|denim-blue)"

const COMPOUND_COLOR_RE = new RegExp(
  `\\b(?:${COLOR_TONE_PREFIXES}[\\s-]+){0,3}${COLOR_BASE_WORDS}(?:[\\s-]+${COLOR_BASE_WORDS})?\\b`,
  "i"
)

const WASH_ONLY_RE = /\b(?:light|medium|dark|vintage|acid|stone)-wash\b/i

function cleanupColorJoin(text: string): string {
  return text
    .replace(
      /\b(soft|deep|warm|pale|muted|rich|light|dark|crisp|classic)\s+\1\b/gi,
      "$1"
    )
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;])/g, "$1")
    .trim()
}

/**
 * 无痕替换单品英文描述的主体颜色：
 * 1. 保留材质/版型/质感前缀（matte/glossy/sheer/opaque/fitted/cropped）；
 * 2. 保护逗号及 with/trimmed with/showing 之后的对比花边、拉链五金、鞋底与肤色；
 * 3. 专用兼容 AJ1 / AF1 多色球鞋配色块，以及无颜色词单品的自动前置染色。
 */
export function applyGarmentColorOverride(
  rawText: string,
  override?: GarmentColorOverride | null
): string {
  const src = String(rawText || "").trim()
  const newColor = String(override?.promptColor || "").trim()
  if (!src || !newColor) return src

  // 1. 球鞋专用多色块分支（如 "Air Jordan 1 Low sneakers in ... leather ... with white midsole"）
  const sneakerColorBlockRe =
    /(\bin\s+)([^.;]*?)(\b(?:tumbled\s+)?(?:leather|suede|canvas|mesh)(?:\s+and\s+suede)?(?:\s+overlays)?)(?:\s+[A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?\s+color-blocking)?/i
  if (/\b(?:sneakers?|jordan|air force|trainers?)\b/i.test(src) && sneakerColorBlockRe.test(src)) {
    let dyed = src.replace(sneakerColorBlockRe, `$1${newColor} $3`)
    dyed = dyed
      .replace(/\bwith\s+matte-black\s+overlays,\s*black\s+swoosh,\s*and\s+/i, "with tonal overlays and ")
      .replace(/\bwith\s+(?:blue|red|black|brown|green)\s+rubber\s+outsole\b/i, "with matching rubber outsole")
    return cleanupColorJoin(dyed)
  }

  // 2. 切分主体子句与细节尾句（保护 with silver zippers / with white lace trim / showing natural skin tone）
  const splitMatch = src.match(/(?:,\s*|\s+\b(?:with|trimmed\s+with|showing|featuring)\b)/i)
  const splitIdx = splitMatch && typeof splitMatch.index === "number" ? splitMatch.index : src.length
  const head = src.slice(0, splitIdx)
  const tail = src.slice(splitIdx)

  // 将 matte-black / glossy-black 拆为 matte black，避免替换颜色时误删材质光泽词
  const unpackedHead = head.replace(
    /\b(matte|glossy|sheer|ultra-sheer|semi-sheer|opaque|satin)-([a-z]+)/gi,
    "$1 $2"
  )

  let dyedHead = unpackedHead
  if (COMPOUND_COLOR_RE.test(unpackedHead)) {
    dyedHead = unpackedHead.replace(COMPOUND_COLOR_RE, newColor)
  } else if (WASH_ONLY_RE.test(unpackedHead)) {
    dyedHead = unpackedHead.replace(WASH_ONLY_RE, newColor)
  } else {
    // 原单品未显式写颜色词（如 "minimalist slim-strap heeled sandals" 或 "ribbed mock neckline"）
    dyedHead = `${newColor} ${unpackedHead.charAt(0).toLowerCase()}${unpackedHead.slice(1)}`
  }

  return cleanupColorJoin(`${dyedHead}${tail}`)
}

/**
 * 返回已应用染色后的单品浅拷贝（同步染色 value 与 inner_top.peek，零修改原衣柜资产）
 */
export function resolveDyedWardrobeItem<T extends { value: string; peek?: string }>(
  item: T | null | undefined,
  override?: GarmentColorOverride | null
): T | null {
  if (!item) return null
  if (!override?.promptColor) return item
  const next: T = {
    ...item,
    value: applyGarmentColorOverride(item.value, override),
  }
  if (typeof item.peek === "string" && item.peek.trim()) {
    next.peek = applyGarmentColorOverride(item.peek, override)
  }
  return next
}
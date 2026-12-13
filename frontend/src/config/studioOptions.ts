import type { CaptureMode } from "../prompt/builders/photography/engine"
import type { WardrobeSlotKey } from "../prompt/builders/photography/wardrobe"

/* ==========================================================================
 * Studio 静态选项配置（无状态纯常量 + 纯格式化函数）
 * 从 App.vue 抽离，供工作台与各子组件共享；不包含任何响应式状态。
 * ========================================================================== */

export const REALISM_MODE_OPTIONS: Array<{
  value: "candid" | "raw" | "editorial"
  label: string
  title: string
}> = [
  {
    value: "candid",
    label: "原相机生活照",
    title: "默认主推：去写真味、保留肤色自然血色微差与真实曝光层次",
  },
  {
    value: "raw",
    label: "生图抓拍",
    title: "强去 AI 感：允许轻微暗部颗粒、高光自然溢出与不完美日常随机性",
  },
  {
    value: "editorial",
    label: "精致写真",
    title: "保留高张力曲线与细腻妆光质感，适合高定与礼服大片",
  },
]

export const CAPTURE_MODE_OPTIONS: Array<{
  value: CaptureMode
  label: string
  title: string
}> = [
  {
    value: "third_person",
    label: "朋友他拍",
    title: "默认主推：普通朋友手持旗舰手机随手拍视角",
  },
  {
    value: "mirror_selfie",
    label: "对镜自拍",
    title: "适配电梯间/健身房大镜墙/瑜伽房/居家落地镜：低持不挡脸、三面降级防套娃",
  },
  {
    value: "glass_reflection",
    label: "玻璃对影",
    title: "写字楼镀膜玻璃外墙自拍：单格宽玻璃居中 + 铝框龙骨 + 暗部室内微透",
  },
  {
    value: "through_glass",
    label: "隔玻璃拍",
    title: "35° 斜角隔落地窗拍室内，或室外沿幕墙擦墙斜拍（面部通透无强反光）",
  },
]

// 片场实拍（cinema_set）光学档位：仅 render_profile === "cinema_set" 的包使用
export const CINEMA_OPTICS_OPTIONS: Array<{
  value: "epic_35mm" | "anamorphic_blockbuster" | "gritty_location"
  label: string
  title: string
}> = [
  {
    value: "epic_35mm",
    label: "35mm 大片胶片",
    title: "默认主推：35mm 电影胶片质感，厚实颗粒与高动态范围，史诗片场常规镜头语感",
  },
  {
    value: "anamorphic_blockbuster",
    label: "变形宽银幕",
    title: "2.39:1 变形宽银幕特性：水平蓝色拉丝光晕、椭圆焦外与强烈横向电影感",
  },
  {
    value: "gritty_location",
    label: "粗粝实景",
    title: "实景粗粝质感：自然光硬反差、微尘与湿气颗粒，去精修感的纪录片式现场光",
  },
]

// 右栏：三大视觉排列组合库切换 ('clothing' | 'pose' | 'scene')
export const VisualSlotKeys = ["clothing", "pose", "scene"] as const
export type VisualSlotKey = (typeof VisualSlotKeys)[number]

export const visualTabsMeta: Array<{
  key: VisualSlotKey
  icon: string
  label: string
}> = [
  { key: "clothing", icon: "👗", label: "服装与配饰" },
  { key: "pose", icon: "💃", label: "姿态动作" },
  { key: "scene", icon: "🏞️", label: "环境场景" },
]

// 内置 8 档大师级摄影/插画构图法则（打破 AI 默认人物死板居中）
export const DEFAULT_COMPOSITIONS = [
  {
    label: "三分法偏轴构图 (Rule of Thirds · 黄金偏置留白)",
    value:
      "asymmetric rule-of-thirds composition; position the subject strictly off-center along the left or right vertical third line (at the 1/3 horizontal axis), leaving expressive negative space on the opposite side of the frame to showcase environmental depth",
  },
  {
    label: "经典居中构图 (Center Balanced · 稳定对称)",
    value:
      "classic balanced center composition, subject positioned along the central vertical axis with harmonious framing",
  },
  {
    label: "视线留白电影构图 (Cinematic Lead Room · 情绪呼吸感)",
    value:
      "cinematic lead-room framing; place the subject off-center toward one lateral edge of the canvas, opening expansive atmospheric negative space in the direction of her gaze and torso orientation",
  },
  {
    label: "前景虚化框景构图 (Foreground Bokeh · 偷拍纵深感)",
    value:
      "layered depth-of-field framing with soft foreground occlusion; shoot past out-of-focus foreground elements on one side of the frame (such as a doorway edge, sheer curtain, foliage, or warm glass reflection) to frame the off-center subject with three-dimensional depth",
  },
  {
    label: "对角线动态张力 (Diagonal Tension · 破除垂直呆板)",
    value:
      "dynamic diagonal composition; align the subject's posture, limb extension, and background architectural perspective along a sweeping diagonal axis across the frame, breaking static vertical symmetry",
  },
  {
    label: "斐波那契黄金螺旋 (Golden Ratio Spiral · 杂志大片)",
    value:
      "editorial Golden Ratio (Fibonacci spiral) composition; anchor the subject's face and upper-body focal point at the off-center golden spiral convergence, with environmental light and leading lines curving organically toward her",
  },
  {
    label: "负空间极简留白 (Negative Space · 高级画意构图)",
    value:
      "high-fashion negative-space composition; position the subject asymmetrically in the lower-left or lower-right third, allowing rich environmental light gradients and architectural space to breathe across the frame",
  },
  {
    label: "透视引导线汇聚 (Leading Lines · 建筑纵深牵引)",
    value:
      "architectural leading-lines composition; utilize natural scene geometry (balustrades, corridors, window frames, or light beams) converging diagonally toward the off-center subject",
  },
]

export const CAMERA_HEIGHT_OPTIONS = [
  { label: "平视 (Eye-Level · 稳妥)", value: "Eye-Level" },
  { label: "腰腹微仰 (Waist-Low · 显腿长)", value: "Low-Angle" },
  { label: "抬手微俯 (High-Angle · 显脸小)", value: "Overhead" },
  { label: "蹲姿低拍 (Knee-Low · 街拍透视)", value: "Ground-Level" },
]

export const CAMERA_DIRECTION_OPTIONS = [
  { label: "3/4 侧身黄金角", value: "Three-Quarter" },
  { label: "正面直视 (Front)", value: "Front-Facing" },
  { label: "正侧面轮廓 (Profile)", value: "Side-Profile" },
  { label: "越肩回眸 (Over-Shoulder)", value: "Over-Shoulder" },
  { label: "纯背影 (Back-Facing)", value: "Back-Facing" },
]

export const EXPRESSION_OPTIONS = [
  { label: "-- 默认（跟随姿态/原图） --", value: "" },
  {
    label: "😊 自然浅笑 · 眼角带笑 (Soft Genuine Smile)",
    value:
      "warm unforced closed-lip smile with gentle cheek lift, subtle crinkling at the outer eye corners (Duchenne smile), and lively approachable gaze toward the camera",
  },
  {
    label: "😄 露齿轻笑 · 松弛抓拍 (Candid Light Laugh)",
    value:
      "candid mid-laugh smile with lips naturally parted showing upper teeth, eyes softly squinting with genuine joy, faint natural dimple crease, unposed everyday warmth",
  },
  {
    label: "😏 俏皮憋笑 · 嘴角微扬 (Playful Half-Smile)",
    value:
      "playful asymmetric half-smile with one mouth corner quirked slightly higher as if holding back a laugh, amused bright eyes glancing at the camera",
  },
  {
    label: "🥰 温柔倾听 · 亲切笑意 (Warm Conversational)",
    value:
      "soft affectionate everyday smile as if chatting with a close friend across the table, relaxed lower eyelids and warm engaged eye contact",
  },
  {
    label: "😯 被叫住微愣 · 好奇眨眼 (Caught-Off-Guard)",
    value:
      "slightly caught-off-guard candid moment, lips faintly parted in mild surprise turning into quiet amusement, unposed natural focus toward the lens",
  },
  {
    label: "😳 害羞抿唇 · 眼神轻避 (Shy Bashful Glance)",
    value:
      "shy endearing expression with lips lightly pressed into a faint embarrassed smile, eyes glancing slightly off-camera with bashful warmth",
  },
  {
    label: "🌙 侧目放空 · 随性神游 (Dreamy Off-Camera)",
    value:
      "unguarded relaxed expression with eyes drifting softly away from the lens toward the surrounding scenery, relaxed jaw and slightly parted lips",
  },
  {
    label: "😜 俏皮微嘟 · 轻松撒娇 (Subtle Playful Pout)",
    value:
      "light playful micro-pout with relaxed brows and teasing bright eyes looking slightly upward toward the lens, candid everyday charm",
  },
  {
    label: "🧊 清冷松弛 · 自然淡然 (Cool Natural Neutral)",
    value:
      "calm unbothered everyday neutral expression with relaxed jaw and composed natural gaze, subtle facial micro-asymmetry without stiff coldness",
  },
]

export const IMAGE_SIZE_OPTIONS = [
  { label: "1K", value: "1K", title: "1K 快速验证（约 100–114 万像素 · ≤261万）" },
  { label: "1.5K", value: "1.5K", title: "1.5K 默认推荐（约 234–241 万像素 · 严格 ≤261万）" },
  { label: "2K", value: "2K", title: "2K 高清精修（约 415–446 万像素 · >261万）" },
]

// 与后端 api/index.py resolve_ark_seedream_size 严格同步的像素预览表
export const RESOLUTION_PIXEL_TABLE: Record<string, Record<string, [number, number]>> = {
  "1K": {
    "1:1": [1024, 1024], "4:3": [1152, 864], "3:4": [864, 1152], "4:5": [928, 1160],
    "16:9": [1424, 800], "9:16": [800, 1424], "3:2": [1248, 832], "2:3": [832, 1248], "21:9": [1568, 672],
  },
  "1.5K": {
    "1:1": [1536, 1536], "4:3": [1792, 1344], "3:4": [1344, 1792], "4:5": [1376, 1720],
    "16:9": [2048, 1152], "9:16": [1152, 2048], "3:2": [1872, 1248], "2:3": [1248, 1872], "21:9": [2352, 1008],
  },
  "2K": {
    "1:1": [2048, 2048], "4:3": [2368, 1776], "3:4": [1776, 2368], "4:5": [1824, 2280],
    "16:9": [2816, 1584], "9:16": [1584, 2816], "3:2": [2496, 1664], "2:3": [1664, 2496], "21:9": [3136, 1344],
  },
}

export const WARDROBE_SUB_TABS: Array<{ key: WardrobeSlotKey; label: string }> = [
  { key: "inner_top", label: "内搭上装" },
  { key: "outerwear", label: "外套" },
  { key: "bottom", label: "下装" },
  { key: "hosiery", label: "丝袜腿饰" },
  { key: "footwear", label: "鞋履" },
  { key: "accessories", label: "配饰(多选)" },
]

export const SUPPORT_MODE_OPTIONS: Array<{ value: "default" | "structured_lift" | "unstructured_drape"; label: string }> = [
  { value: "default", label: "默认自然" },
  { value: "structured_lift", label: "聚拢承托" },
  { value: "unstructured_drape", label: "无内衬垂坠" },
]

export const OUTERWEAR_STATE_OPTIONS: Array<{ value: "open" | "draped" | "closed"; label: string }> = [
  { value: "open", label: "敞开穿" },
  { value: "draped", label: "披肩上" },
  { value: "closed", label: "闭合扣紧" },
]

export const TUCK_STATE_OPTIONS: Array<{ value: "auto" | "tucked" | "untucked"; label: string }> = [
  { value: "auto", label: "腰线自动" },
  { value: "tucked", label: "塞入下装" },
  { value: "untucked", label: "自然垂落" },
]

// 影响物理遮挡 / 姿态语义的字段：变动时需清空 DeepSeek 仲裁缓存
export const PRIOR_SENSITIVE_KEYS = new Set([
  "shot_type",
  "body_type",
  "cup_size",
  "wardrobe_mode",
  "modular_wardrobe",
  "pose",
  "scene",
  "lighting",
  "realism_mode",
  "expression",
])

// 常见罩杯快捷胶囊名称提取
export const getCupBadgeLabel = (label: string) => {
  const s = String(label || "").trim()
  const approx = s.match(/^([^(（]+?)\s*[（(]约\s*([A-Z]\+?)[）)]/i)
  if (approx) return `${approx[1].trim()} · ${approx[2].toUpperCase()}`
  const legacy = s.match(/^([A-Z]\s*Cup)/i)
  return legacy ? legacy[1] : s.split("(")[0].trim()
}

export const formatTokenCount = (n: number) => {
  if (!n) return "0"
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

export const getSizeOptionLabel = (
  tier: string,
  aspectRatio: string,
  compact = false
): string => {
  const tierMap = RESOLUTION_PIXEL_TABLE[tier] || RESOLUTION_PIXEL_TABLE["1.5K"]
  const [w, h] = tierMap[aspectRatio] || tierMap["3:4"]
  const mp = Math.round((w * h) / 10000)
  return compact ? `${tier} · ${mp}万` : `${tier} (${w}×${h} · ${mp}万)`
}

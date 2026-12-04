/**
 * 风格特效预设（提示词侧叠加，不改生成链路）
 *
 * 设计原则：
 * - 特效只是一段追加到提示词末尾的文本块，最终仍由模型出图，不做任何本地重采样；
 * - 每个特效自带建议分辨率，避免在不可控档位上白烧钱；
 * - 文本块只描述「画面材质 / 颗粒 / 描边 / 色板」这类模型真的会响应的语义，
 *   不写「多少颗」「多少像素」这类模型只当形容词的硬数字（实测反复改数字无效）。
 */

export type PromptEffectImageSize = "1K" | "1.5K" | "2K"

export type PromptEffect = {
  id: string
  label: string
  /** 胶囊按钮上的悬浮说明 */
  hint: string
  /** 卡片底部的短提示，可为空 */
  note: string
  /** 追加到提示词末尾的效果段 */
  promptBlock: string
  /** 建议分辨率；当前档位比它更贵时（2K）自动回落 */
  preferredImageSize: PromptEffectImageSize
}

export const NO_EFFECT_ID = "none"

export const PROMPT_EFFECTS: PromptEffect[] = [
  {
    id: "pixel-bead",
    label: "🧩 拼豆像素",
    hint: "把画面重绘成手工拼豆 / 像素插画：粗颗粒、清晰缝隙、深色轮廓描边、受限色板",
    note: "建议 1.5K 档出图，2K 对比较没必要（会自动回落）。颗粒粗细由模型决定，写死颗数无效。",
    preferredImageSize: "1.5K",
    promptBlock:
      "把这张照片重绘为拼豆风格的像素插画，保持原图的人物身份、发型、姿态、服装与整体构图不变。" +
      "画面由规则排列的方形拼豆颗粒组成，颗粒尺度统一、清晰可辨，颗粒之间留出清晰可见的浅色缝隙，" +
      "即使在明亮区域也保留可见缝隙，形成明确的网格分割感。" +
      "每颗豆为纯色块，带极轻微的高光与内阴影，呈现塑料豆的微凸体积感，不要照片质感。" +
      "使用受限色板，全图约 32 种颜色，色块边界干脆利落，不允许渐变涂抹或模糊过渡；" +
      "肤色用少量色阶平滑衔接，保留高光与阴影层次。" +
      "五官按插画语言适度强化：眼睛结构清晰、眼白与瞳孔分明，唇色饱和度提高。" +
      "全图统一描边：每个色块集合的外缘都加一圈深色轮廓描边，宽度约等于一颗豆，" +
      "覆盖头发与发丝轮廓、面部与下颌线、肩线与手臂、手指与手持物件、" +
      "以及衣物褶皱与配饰等所有结构边缘，" +
      "形成完整闭合的拼豆描边效果，描边颜色统一为同一种深色，不要出现抠像白边或光晕。" +
      "手部结构，包括手指与手持物件（若有），保持清晰可辨。" +
      "背景所有元素——布料、墙面、天空、地面、人群与器物——一律与主体使用相同的颗粒尺度、缝隙与描边规则，" +
      "不要虚化、不要单独降采样、不要糊成大面积色块。" +
      "整体明亮通透，保留原图柔和的光线方向。" +
      "不添加任何文字、水印、边框或签名。",
  },
]

export const findPromptEffect = (id: unknown): PromptEffect | null => {
  const key = String(id || "").trim()
  if (!key || key === NO_EFFECT_ID) return null
  return PROMPT_EFFECTS.find((fx) => fx.id === key) || null
}

/** 取特效的效果段；未启用或 id 非法时返回空串 */
export const getPromptEffectBlock = (id: unknown): string => {
  const fx = findPromptEffect(id)
  return fx ? fx.promptBlock : ""
}

// 效果段的指纹：用于判定提示词里是否已经叠过该效果，避免重复拼接
const effectFingerprint = (fx: PromptEffect): string => fx.promptBlock.slice(0, 24)

/**
 * 统一入口：把效果段拼到提示词末尾。
 * - 未启用 / id 非法 / 空提示词 → 原样返回（trim 后）
 * - 提示词里已含该效果段（手改过或 B 面编译回写）→ 不重复追加
 */
export const composePromptWithEffect = (prompt: string, effectId: unknown): string => {
  const base = String(prompt || "").trim()
  const fx = findPromptEffect(effectId)
  if (!fx || !base) return base
  if (base.includes(effectFingerprint(fx))) return base
  return `${base}\n\n${fx.promptBlock}`
}

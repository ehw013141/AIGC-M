/* ==========================================================================
 * Phase 3C：风格 manifest 前端静态真源
 *
 * 背景：Phase 3C 起工作台不再请求旧风格接口，也不再依赖 /api/init 里的
 * style controller。真实摄影单引擎的 controller / template 与
 * api/data/styles/photography.json 保持一致，作为唯一静态来源。
 *
 * 多插件包（urban_chic / intimate_boudoir / ethnic_exotic）不在这里复制资产，
 * 其名称、套组、场景、衣柜全部由 usePackSession 从 /api/packs/{id} 承载；
 * 这里只负责「当前提示词引擎」的 controller / template。
 * ========================================================================== */

export interface StyleController {
  role: string
  negative_prompt: string
}

export interface StyleManifest {
  id: string
  name: string
  description?: string
  controller: StyleController
  template: string
}

export const PHOTOGRAPHY_MANIFEST: StyleManifest = {
  id: "photography",
  name: "真实摄影 (Realism)",
  description: "拟真手机直出摄影风格，默认采用普通朋友旗舰手机随手拍光学管线",
  controller: {
    role:
      "You are a master editorial photographer capturing unretouched, optically authentic portraits with real-world available light and natural single-exposure shadow falloff.",
    negative_prompt:
      "low quality, worst quality, sketches, painting, 3d render, anime, cartoon, drawing, illustration, text, watermark, signature, bad anatomy, bad proportions, extra limbs, missing limbs, disfigured, deformed, blurry, pixelated, ugly, distorted face, mutated hands",
  },
  template:
    "Photorealistic {shot_type} of a model with {body_type}. {pose} {makeup} Wearing {clothing}. Location is {scene}. Lighting is {lighting}. Shot on {camera}",
}

const BUILTIN_STYLE_MANIFESTS: Record<string, StyleManifest> = {
  photography: PHOTOGRAPHY_MANIFEST,
}

/**
 * 取当前 style 的静态 manifest。
 * 目前只有真实摄影单引擎；未知 id 一律回落到 photography，绝不返回 null
 * （避免 buildResult / style_config 出现空 controller）。
 */
export function getStyleManifest(styleId?: string): StyleManifest {
  const key = String(styleId || "").trim()
  return BUILTIN_STYLE_MANIFESTS[key] || PHOTOGRAPHY_MANIFEST
}

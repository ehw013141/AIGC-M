// frontend/src/prompt/builders/registry.ts
import type { BuildContext, PromptBuildResult } from "./types"
import { photographyBuilder } from "./photography"
import { cinemaSetBuilder } from "./cinemaSet"

export type PromptBuilder = {
  id: string
  version: string
  build: (ctx: BuildContext) => PromptBuildResult
}

/**
 * 提示词构建器分流：render_profile === "cinema_set" 走片场编译支路，
 * 其余（含未提供 renderProfile 的既有调用）一律回落写真引擎，保持零行为变化。
 */
export function getBuilder(_styleId?: string, renderProfile?: string): PromptBuilder {
  if (renderProfile === "cinema_set") return cinemaSetBuilder
  return photographyBuilder
}

// 兼容别名：保证 getBuilder 与 getPromptBuilder 均可正常导入
export const getPromptBuilder = getBuilder

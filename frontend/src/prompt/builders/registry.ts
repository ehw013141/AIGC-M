// frontend/src/prompt/builders/registry.ts
import type { BuildContext, PromptBuildResult } from "./types"
import { photographyBuilder } from "./photography"

export type PromptBuilder = {
  id: string
  version: string
  build: (ctx: BuildContext) => PromptBuildResult
}

export function getBuilder(_styleId?: string): PromptBuilder {
  return photographyBuilder
}

// 兼容别名：保证 getBuilder 与 getPromptBuilder 均可正常导入
export const getPromptBuilder = getBuilder

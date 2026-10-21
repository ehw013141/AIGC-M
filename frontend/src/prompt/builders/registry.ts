// frontend/src/prompt/builders/registry.ts
import type { BuildContext, PromptBuildResult } from "./types"
import { photographyBuilder } from "./photography"
import { templateStyleBuilder } from "./template_style"
import { animeBuilder } from "./anime"

export type PromptBuilder = {
  id: string
  version: string
  build: (ctx: BuildContext) => PromptBuildResult
}

const builders: Record<string, PromptBuilder> = {
  photography: photographyBuilder,
  anime_v1: animeBuilder,
  fantasy_v1: templateStyleBuilder,
}

export function getBuilder(styleId: string): PromptBuilder {
  return builders[styleId] ?? templateStyleBuilder
}

// 兼容别名：保证 getBuilder 与 getPromptBuilder 均可正常导入
export const getPromptBuilder = getBuilder

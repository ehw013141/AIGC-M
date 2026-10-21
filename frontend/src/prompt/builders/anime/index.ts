// frontend/src/prompt/builders/anime/index.ts
import type { PromptBuilder } from "../registry"
import { buildAnimePrompt } from "./engine"

export const animeBuilder: PromptBuilder = {
  id: "anime_v1",
  version: "1.2.0",
  build: buildAnimePrompt,
}

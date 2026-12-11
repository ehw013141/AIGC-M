/* ==========================================================================
 * Phase 3C：currentSlots 合成（Core 底座 + 当前插件包）
 *
 * 旧链路：GET 风格接口返回 slots_data，前端整体覆盖 currentSlots。
 * 新链路：不再请求旧风格接口；由本函数按数据真源实时合成：
 *   pose / makeup / lighting / camera  ← GET /api/core 的 core 词库
 *   clothing（主题套装） / scene       ← GET /api/packs/{id} 的 sets / scenes
 *
 * 输出结构与旧 slots_data 完全同构：{ [slotKey]: { label, options: Group[] } }，
 * 其中 Group = { label, id?, options: { label, value, id?, recommended_scene? }[] }，
 * 可直接被左栏 / 右栏 / GroupedAssetView 消费。
 * ========================================================================== */

import type { PackScenesDoc, PackSetsDoc } from "../types/packs"
import {
  buildSceneGroups,
  buildSetGroups,
  type PackAssetGroup,
} from "./packSceneAssets"

export interface SynthesizedSlot {
  label: string
  options: PackAssetGroup[]
}

export interface SlotSynthesisInput {
  corePose: any[]
  coreMakeup: any[]
  coreLighting: any[]
  coreCamera: any[]
  sets: PackSetsDoc | null
  scenes: PackScenesDoc | null
}

const asGroups = (groups: unknown): PackAssetGroup[] =>
  Array.isArray(groups) ? (groups as PackAssetGroup[]) : []

/** 合成 currentSlots：纯函数，不读网络、不改入参 */
export function synthesizeCurrentSlots(input: SlotSynthesisInput): Record<string, SynthesizedSlot> {
  return {
    pose: { label: "姿态动作", options: asGroups(input.corePose) },
    makeup: { label: "妆容风格", options: asGroups(input.coreMakeup) },
    lighting: { label: "光影氛围", options: asGroups(input.coreLighting) },
    camera: { label: "镜头语言", options: asGroups(input.coreCamera) },
    clothing: { label: "服装搭配", options: buildSetGroups(input.sets, input.scenes) },
    scene: { label: "环境场景", options: buildSceneGroups(input.scenes) },
  }
}

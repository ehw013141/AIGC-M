/* ==========================================================================
 * Phase 3C：当前插件包 → 分组资产（主题套装 / 环境场景）纯函数
 *
 * 数据真源：GET /api/packs/{id} 的 sets / scenes（src/types/packs.ts 同构）。
 * 职责边界：
 *  - 只做「包资产 → GroupedAssetView 可消费的分组结构」映射与写请求载荷组装；
 *  - 不发起任何网络请求，不读全局状态，便于 node 单测；
 *  - 不修改入参（raw 引用只读透传，用于编辑时保留 recipe / meta 等既有字段）。
 *
 * 分组 CRUD / 批量删除端点缺口：后端 packs_api 只提供 scene / set 的增删改，
 * 没有分组增删改与批量端点，因此包内分组结构只读，UI 侧已隐藏对应按钮。
 * ========================================================================== */

import type {
  PackScene,
  PackScenePayload,
  PackScenesDoc,
  PackSet,
  PackSetPayload,
  PackSetsDoc,
} from "../types/packs"

export interface PackAssetOption {
  label: string
  value: string
  /** 包内实体 id（scene_id / set_id），组内 CRUD 必须 */
  id?: string
  /** 主题套装绑定场景的短标签（中文名去括号后缀） */
  recommended_scene?: string
  /** 原始包内实体（编辑时用于保留 recipe / meta / main 等字段） */
  raw?: PackScene | PackSet
}

export interface PackAssetGroup {
  label: string
  /** 分组实体 id（group_id），新建包内资产时必须 */
  id?: string
  options: PackAssetOption[]
}

export const sceneShortLabel = (label: string): string =>
  String(label || "")
    .split("(")[0]
    .trim()

const sceneLabelMap = (doc: PackScenesDoc | null): Map<string, string> => {
  const map = new Map<string, string>()
  for (const scene of doc?.scenes || []) {
    if (scene?.id) map.set(scene.id, sceneShortLabel(scene.label))
  }
  return map
}

/** 包内场景 → 分组结构（保留 scene.id / group.id，供组内改删使用） */
export function buildSceneGroups(doc: PackScenesDoc | null): PackAssetGroup[] {
  const groups: PackAssetGroup[] = []
  const buckets = new Map<string, PackAssetGroup>()
  const order: string[] = []

  const ensure = (groupId: string, label: string): PackAssetGroup => {
    const key = String(groupId || "")
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = { label: label || key || "未分组", id: key || undefined, options: [] }
      buckets.set(key, bucket)
      order.push(key)
      groups.push(bucket)
    }
    return bucket
  }

  for (const group of doc?.groups || []) ensure(group.id, group.label)

  for (const scene of doc?.scenes || []) {
    const gid = String(scene.group_id || "")
    const known = (doc?.groups || []).find(item => item.id === gid)
    const bucket = ensure(gid, known?.label || gid)
    bucket.options.push({
      label: scene.label,
      value: scene.value,
      id: scene.id,
      raw: scene,
    })
  }

  return groups.filter(group => group.options.length > 0)
}

/** 包内影楼套组 → 分组结构（保留 set.id / recipe，编辑时不丢六槽） */
export function buildSetGroups(
  doc: PackSetsDoc | null,
  scenes: PackScenesDoc | null
): PackAssetGroup[] {
  const scenesById = sceneLabelMap(scenes)
  const groups: PackAssetGroup[] = []
  const buckets = new Map<string, PackAssetGroup>()

  const ensure = (groupId: string, label: string): PackAssetGroup => {
    const key = String(groupId || "")
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = { label: label || key || "未分组", id: key || undefined, options: [] }
      buckets.set(key, bucket)
      groups.push(bucket)
    }
    return bucket
  }

  for (const group of doc?.groups || []) ensure(group.id, group.label)

  for (const set of doc?.sets || []) {
    const gid = String(set.group_id || "")
    const known = (doc?.groups || []).find(item => item.id === gid)
    const bucket = ensure(gid, known?.label || gid)
    const recommendedScene = set.recommended_scene_id
      ? scenesById.get(set.recommended_scene_id) || ""
      : ""
    bucket.options.push({
      label: set.label,
      value: set.value,
      id: set.id,
      recommended_scene: recommendedScene || undefined,
      raw: set,
    })
  }

  return groups.filter(group => group.options.length > 0)
}

/** 抽屉里按分组 label 反查 group_id（兼容短标签匹配） */
export function resolveGroupId(groups: PackAssetGroup[], label: string): string {
  const wanted = String(label || "").trim()
  if (!wanted) return ""
  const exact = groups.find(group => group.label === wanted)
  if (exact?.id) return exact.id
  const shorted = groups.find(group => sceneShortLabel(group.label) === sceneShortLabel(wanted))
  return shorted?.id || ""
}

/** 按「分组 label + value」定位包内实体（编辑 / 删除） */
export function findPackOption(
  groups: PackAssetGroup[],
  groupLabel: string,
  value: string
): PackAssetOption | null {
  const group = groups.find(item => item.label === groupLabel)
  const pool = group ? group.options : groups.flatMap(item => item.options)
  return pool.find(option => option.value === value) || null
}

/** 场景短标签 → scene_id（主题套装「配套场景」下拉回写用） */
export function sceneIdByShortLabel(doc: PackScenesDoc | null, short: string): string {
  const wanted = sceneShortLabel(short)
  if (!wanted) return ""
  const found = (doc?.scenes || []).find(scene => sceneShortLabel(scene.label) === wanted)
  return found?.id || ""
}

/** 组装场景写请求：编辑时保留 raw（meta 等），创建时 id 为空由后端生成 */
export function buildScenePayload(
  option: PackAssetOption | null,
  input: { label: string; value: string; groupId: string }
): PackScenePayload {
  const base = (option?.raw as PackScene | undefined) || undefined
  return {
    ...(base ? { ...base } : {}),
    id: option?.id || undefined,
    label: input.label,
    group_id: input.groupId,
    value: input.value,
  }
}

/** 组装套装写请求：编辑时保留 raw（recipe / atomic / replaces_slots 等） */
export function buildSetPayload(
  option: PackAssetOption | null,
  input: { label: string; value: string; groupId: string; recommendedSceneId: string }
): PackSetPayload {
  const base = (option?.raw as PackSet | undefined) || undefined
  return {
    ...(base ? { ...base } : {}),
    id: option?.id || undefined,
    label: input.label,
    group_id: input.groupId,
    value: input.value,
    recommended_scene_id: input.recommendedSceneId || null,
  }
}

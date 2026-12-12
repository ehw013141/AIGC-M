/* ==========================================================================
 * // DEV-ONLY: screenshot/preview fixture, not used in production flow
 *
 * 大厅样例卡流（?mockpacks=1 或 VITE_LOBBY_MOCK=1 时启用）
 * 只在开发/截图/视觉走查时渲染，正常生产请求仍走 GET /api/packs。
 *
 * 覆盖场景：
 * - 9 个包，order 乱序（组件需按 manifest.order 排序）
 * - cover_url 大部分为 null（走纯 CSS 占位封面），2 个有值（走 img + fallback 叠加）
 * - 1 个 stats.sets = 0（空包徽章）
 * 不清除任何真实数据，也不写库。
 * ========================================================================== */

import type { PackSummary } from "../types/packs"

export const LOBBY_MOCK_PACKS: PackSummary[] = [
  {
    id: "pack-night-atelier",
    manifest: {
      schema_version: "2.0.0",
      id: "pack-night-atelier",
      name: "午夜工坊",
      subtitle: "暗调棚拍 · 硬朗轮廓",
      description: "深夜工作室的硬光源人像方案，适合强对比与皮革质感。",
      enabled: true,
      order: 3,
      cover: null,
      default_set_id: "night-01",
      tags: ["studio", "night"],
    },
    stats: { sets: 12, items: 86, scenes: 9 },
    cover_url: null,
  },
  {
    id: "pack-salt-flat",
    manifest: {
      schema_version: "2.0.0",
      id: "pack-salt-flat",
      name: "盐湖平房",
      subtitle: "正午白光 · 极简留白",
      enabled: true,
      order: 1,
      cover: "cover.jpg",
      default_set_id: "salt-01",
      tags: ["daylight", "minimal"],
    },
    stats: { sets: 8, items: 54, scenes: 6 },
    // 有值封面：后端缺图时组件 @error 回落纯 CSS 占位（验证锚点 7）
    cover_url: "/api/packs/pack-salt-flat/cover",
  },
  {
    id: "pack-rain-alley",
    manifest: {
      schema_version: "2.0.0",
      id: "pack-rain-alley",
      name: "雨巷",
      subtitle: "湿地面反光 · 冷青色调",
      description: "雨夜街巷的反射与雾气，适合叙事感强的单张。",
      enabled: true,
      order: 4,
      cover: null,
      default_set_id: "rain-01",
      tags: ["street", "rain"],
    },
    stats: { sets: 10, items: 72, scenes: 11 },
    cover_url: null,
  },
  {
    id: "pack-dust-bloom",
    manifest: {
      schema_version: "2.0.0",
      id: "pack-dust-bloom",
      name: "尘光花期",
      subtitle: "逆光尘埃 · 柔焦人像",
      enabled: true,
      order: 2,
      cover: null,
      default_set_id: "bloom-01",
      tags: ["soft", "backlight"],
    },
    stats: { sets: 6, items: 41, scenes: 5 },
    cover_url: null,
  },
  {
    id: "pack-concrete-yard",
    manifest: {
      schema_version: "2.0.0",
      id: "pack-concrete-yard",
      name: "混凝土院子",
      subtitle: "灰墙硬光 · 工装线条",
      enabled: true,
      order: 5,
      cover: null,
      default_set_id: "yard-01",
      tags: ["urban", "raw"],
    },
    stats: { sets: 9, items: 63, scenes: 7 },
    cover_url: null,
  },
  {
    id: "pack-paper-hotel",
    manifest: {
      schema_version: "2.0.0",
      id: "pack-paper-hotel",
      name: "纸上旅馆",
      subtitle: "暖黄壁灯 · 室内复古",
      enabled: true,
      order: 6,
      cover: "cover.jpg",
      default_set_id: "hotel-01",
      tags: ["indoor", "retro"],
    },
    stats: { sets: 11, items: 78, scenes: 8 },
    cover_url: "/api/packs/pack-paper-hotel/cover",
  },
  {
    id: "pack-glass-orchard",
    manifest: {
      schema_version: "2.0.0",
      id: "pack-glass-orchard",
      name: "玻璃果园",
      subtitle: "绿意折射 · 通透高光",
      enabled: true,
      order: 7,
      cover: null,
      default_set_id: "orchard-01",
      tags: ["nature", "glass"],
    },
    stats: { sets: 7, items: 49, scenes: 6 },
    cover_url: null,
  },
  {
    id: "pack-empty-shell",
    manifest: {
      schema_version: "2.0.0",
      id: "pack-empty-shell",
      name: "空壳包",
      subtitle: "尚未导入套装",
      description: "占位包：manifest 已就绪，sets 为空，用来验证空包徽章与进入提示。",
      enabled: true,
      order: 8,
      cover: null,
      default_set_id: null,
      tags: ["placeholder"],
    },
    // 空包：sets = 0，卡仍可聚焦，但不提供可进入内容
    stats: { sets: 0, items: 0, scenes: 0 },
    cover_url: null,
  },
  {
    id: "pack-copper-tide",
    manifest: {
      schema_version: "2.0.0",
      id: "pack-copper-tide",
      name: "铜色潮汐",
      subtitle: "海边夕照 · 金属偏色",
      enabled: true,
      order: 9,
      cover: null,
      default_set_id: "tide-01",
      tags: ["beach", "sunset"],
    },
    stats: { sets: 10, items: 69, scenes: 10 },
    cover_url: null,
  },
]

export const LOBBY_MOCK_INVALID_PACKS: Array<{ id: string; error: string }> = [
  { id: "pack-legacy-broken", error: "manifest.json 缺失必填字段 id" },
]

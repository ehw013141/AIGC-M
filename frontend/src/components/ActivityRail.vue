<script setup lang="ts">
/**
 * 左侧纵向活动条：创作台 / 资产中心 / 作品库 / 创意中心
 * 纯图标 + hover 气泡，不做常驻文字标签，也不做 hover 展开抽屉。
 */
const props = defineProps<{
  activeView: "lobby" | "studio" | "asset" | "gallery"
}>()

const emit = defineEmits<{
  (e: "update:activeView", view: "lobby" | "studio" | "asset" | "gallery"): void
  (e: "open-creative-center"): void
}>()

const NAV_ITEMS: Array<{ key: "studio" | "asset" | "gallery"; emoji: string; label: string; tip: string }> = [
  { key: "studio", emoji: "🎨", label: "创作台", tip: "创作台" },
  { key: "asset", emoji: "📁", label: "资产中心", tip: "资产中心" },
  { key: "gallery", emoji: "🖼", label: "作品库", tip: "作品库" },
]

const selectView = (key: "studio" | "asset" | "gallery") => {
  if (key === props.activeView) return
  emit("update:activeView", key)
}
</script>

<template>
  <nav class="activity-rail" aria-label="工作台导航">
    <button v-for="item in NAV_ITEMS" :key="item.key" type="button" class="rail-btn"
      :class="{ active: activeView === item.key }" :aria-label="item.label" :aria-pressed="activeView === item.key"
      @click="selectView(item.key)">
      <span class="rail-ic" aria-hidden="true">{{ item.emoji }}</span>
      <span class="rail-tip" role="tooltip">{{ item.tip }}</span>
    </button>

    <div class="rail-spacer"></div>

    <div class="rail-divider" aria-hidden="true"></div>
    <button type="button" class="rail-btn" aria-label="创意中心" @click="emit('open-creative-center')">
      <span class="rail-ic" aria-hidden="true">✨</span>
      <span class="rail-tip" role="tooltip">创意中心</span>
    </button>
  </nav>
</template>

<style scoped>
.activity-rail {
  width: 52px;
  flex-shrink: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 10px 0;
  gap: 8px;
  background: rgba(28, 36, 54, 0.55);
  border-right: 1px solid rgba(226, 232, 240, 0.12);
}

.rail-btn {
  position: relative;
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 12px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-sec);
  cursor: pointer;
  transition: background 160ms ease-out, border-color 160ms ease-out;
}

.rail-ic {
  font-size: 18px;
  line-height: 1;
}

.rail-btn:hover {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(226, 232, 240, 0.18);
}

.rail-btn.active {
  background: rgba(99, 102, 241, 0.26);
  border-color: rgba(129, 140, 248, 0.55);
}

/* 选中态左侧指示条 */
.rail-btn.active::before {
  content: "";
  position: absolute;
  left: -1px;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 20px;
  border-radius: 2px;
  background: linear-gradient(180deg, #6366f1, #38bdf8);
}

/* hover 气泡：不占位、不拦截指针 */
.rail-tip {
  position: absolute;
  left: calc(100% + 10px);
  top: 50%;
  transform: translateY(-50%);
  white-space: nowrap;
  padding: 4px 9px;
  border-radius: 8px;
  font-size: 0.72rem;
  font-weight: 600;
  color: #e2e8f0;
  background: rgba(24, 32, 49, 0.98);
  border: 1px solid rgba(129, 140, 248, 0.5);
  box-shadow: 0 10px 24px rgba(7, 11, 20, 0.6);
  z-index: 90;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 160ms ease-out;
}

.rail-btn:hover .rail-tip,
.rail-btn:focus-visible .rail-tip {
  opacity: 1;
  visibility: visible;
}

.rail-spacer {
  margin-top: auto;
}

.rail-divider {
  width: 24px;
  height: 1px;
  flex-shrink: 0;
  background: rgba(226, 232, 240, 0.16);
}

@media (prefers-reduced-motion: reduce) {
  .rail-btn {
    transition: none;
  }

  .rail-tip {
    transition: none;
  }
}
</style>

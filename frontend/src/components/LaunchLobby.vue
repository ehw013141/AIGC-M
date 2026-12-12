<script setup lang="ts">
/* ==========================================================================
 * Phase 3A / UI-1a：LaunchLobby —— 大厅卡片流
 *
 * 职责：
 * - GET /api/packs?include_disabled=false 拉取已启用包，按 manifest.order 排序；
 * - 焦点卡 + 左右邻卡的 3D 卡片流，键盘 ←→ / Home / End / Enter / Space；
 * - 滚轮以 220ms 节流切换焦点；
 * - 空列表 / 加载中 / 加载失败分别给出可辨识状态；
 * - invalid_packs 非空时给出可关闭的轻量提示条。
 *
 * 纯逻辑在 src/utils/lobbyGrid.ts（可单测），本组件只做 DOM 绑定。
 * DEV 样例：URL 加 ?mockpacks=1 或 VITE_LOBBY_MOCK=1 时走本地 fixture（动态 import，
 * 生产流程不引用）。
 * ========================================================================== */

import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue"
import type { PackListResponse, PackSummary } from "../types/packs"
import { resolveApiBase } from "../composables/apiBase"
import {
  LOBBY_EMPTY_COPY,
  WHEEL_THROTTLE_MS,
  cardTransform,
  clampFocus,
  coverGradientIndex,
  deriveLobbyStatus,
  edgeFocus,
  ghostNumber,
  moveFocus,
  packAriaLabel,
  packDisplayName,
  packSubtitle,
  shouldRenderImg,
  shouldThrottleWheel,
  sortPacks,
  statsBadges,
} from "../utils/lobbyGrid"

const props = defineProps<{ apiBase?: string }>()
const emit = defineEmits<{ (e: "enter-pack", packId: string): void }>()

const apiBase = resolveApiBase(props.apiBase)

const packs = ref<PackSummary[]>([])
const invalidPacks = ref<Array<{ id: string; error: string }>>([])
const loading = ref(true)
const error = ref("")
const focusIndex = ref(0)
const bannerDismissed = ref(false)
const imgFailed = reactive<Record<string, boolean>>({})
const imgLoaded = reactive<Record<string, boolean>>({})

const status = computed(() =>
  deriveLobbyStatus({ count: packs.value.length, loading: loading.value, error: error.value })
)

const total = computed(() => packs.value.length)

const focusedPack = computed<PackSummary | null>(() => packs.value[focusIndex.value] || null)

const activeDescendant = computed(() =>
  status.value === "ready" && focusedPack.value ? `lobby-card-${focusedPack.value.id}` : undefined
)

const liveMessage = computed(() =>
  focusedPack.value
    ? packAriaLabel(focusedPack.value, focusIndex.value, total.value)
    : status.value === "empty"
      ? LOBBY_EMPTY_COPY.title
      : ""
)

const ambientIsB = computed(() => focusIndex.value % 2 === 1)

const invalidSummary = computed(() => {
  const first = invalidPacks.value[0]
  if (!first) return ""
  return `${first.id}（${first.error}）`
})

const invalidMore = computed(() =>
  invalidPacks.value.length > 1 ? ` 等 ${invalidPacks.value.length} 个` : ""
)

// 开发态样例开关：?mockpacks=1（三卡样例）| ?mockpacks=empty（空态样例）| VITE_LOBBY_MOCK=1
type MockMode = "" | "cards" | "empty"

function detectMock(): MockMode {
  if (typeof window === "undefined") return ""
  // 严格 DEV 隔离：生产构建永不允许 mockpacks / VITE_LOBBY_MOCK 生效
  if (!(import.meta as any).env?.DEV) return ""
  try {
    const params = new URLSearchParams(window.location.search)
    const flag = String(params.get("mockpacks") ?? "")
    if (flag === "1") return "cards"
    if (flag === "empty") return "empty"
  } catch {
    // 极少数环境禁用 URLSearchParams，退回环境变量判定
  }
  const env = (import.meta as any).env || {}
  return String(env.VITE_LOBBY_MOCK ?? "") === "1" ? "cards" : ""
}

const mockMode = ref<MockMode>(detectMock())
const isMock = computed(() => mockMode.value !== "")

let abortController: AbortController | null = null
let timeoutId: ReturnType<typeof setTimeout> | null = null
let disposed = false
/** 请求代次：连点重试时丢弃过期响应，避免旧请求的 catch 污染新状态 */
let requestSeq = 0

function releaseRequest() {
  if (timeoutId) {
    clearTimeout(timeoutId)
    timeoutId = null
  }
  if (abortController) {
    abortController.abort()
    abortController = null
  }
}

function coverSrc(pack: PackSummary): string {
  const url = String(pack.cover_url || "").trim()
  if (!url) return ""
  if (/^(https?:|data:|blob:)/i.test(url)) return url
  return `${apiBase}${url.startsWith("/") ? "" : "/"}${url}`
}

function coverGradientClass(pack: PackSummary): string {
  return `is-duo-${coverGradientIndex(pack.id)}`
}

function cardStyle(index: number) {
  return cardTransform(index - focusIndex.value).style
}

function isOffstage(index: number): boolean {
  return Math.abs(index - focusIndex.value) >= 3
}

async function loadMockList(): Promise<PackListResponse> {
  // DEV-ONLY：fixture 通过动态 import 引入，生产流程不会引用
  if (mockMode.value === "empty") {
    return { packs: [], invalid_packs: [], total: 0 }
  }
  const mod = await import("../utils/lobbyMockFixture")
  return {
    packs: mod.LOBBY_MOCK_PACKS,
    invalid_packs: mod.LOBBY_MOCK_INVALID_PACKS,
    total: mod.LOBBY_MOCK_PACKS.length,
  }
}

async function load() {
  releaseRequest()
  const seq = ++requestSeq
  loading.value = true
  error.value = ""

  try {
    let data: PackListResponse | null = null

    if (isMock.value) {
      data = await loadMockList()
    } else {
      const controller = new AbortController()
      abortController = controller
      timeoutId = setTimeout(() => controller.abort(), 10000)

      const res = await fetch(`${apiBase}/api/packs?include_disabled=false`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      })
      const raw = await res.text()
      let parsed: any = null
      try {
        parsed = raw ? JSON.parse(raw) : null
      } catch {
        parsed = null
      }
      if (disposed || seq !== requestSeq) return
      if (!res.ok) {
        const detail = parsed?.detail?.message || parsed?.detail || parsed?.message
        throw new Error(
          typeof detail === "string" ? detail : `插件包列表加载失败（HTTP ${res.status}）`
        )
      }
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.packs)) {
        throw new Error("插件包列表返回结构异常：缺少 packs 数组")
      }
      data = parsed as PackListResponse
    }

    if (disposed || seq !== requestSeq) return

    packs.value = sortPacks(Array.isArray(data?.packs) ? data!.packs : [])
    invalidPacks.value = Array.isArray(data?.invalid_packs)
      ? data!.invalid_packs.filter(
          item => item && typeof item.id === "string" && typeof item.error === "string"
        )
      : []
    bannerDismissed.value = false

    const next = clampFocus(focusIndex.value, packs.value.length)
    focusIndex.value = next < 0 ? 0 : next
  } catch (e: any) {
    if (disposed || seq !== requestSeq) return
    packs.value = []
    invalidPacks.value = []
    focusIndex.value = 0
    if (e?.name === "AbortError") {
      error.value = "插件包列表加载超时（10s），请确认本地后端已启动"
    } else {
      error.value = e?.message ? String(e.message) : String(e)
    }
  } finally {
    if (seq === requestSeq) {
      if (timeoutId) {
        clearTimeout(timeoutId)
        timeoutId = null
      }
      abortController = null
      if (!disposed) loading.value = false
    }
  }
}

function focusTo(index: number) {
  if (total.value <= 0) return
  focusIndex.value = clampFocus(index, total.value)
}

function enterPack(index: number) {
  const pack = packs.value[index]
  if (pack?.id) emit("enter-pack", pack.id)
}

function handleCardClick(index: number) {
  if (index !== focusIndex.value) {
    focusTo(index)
    return
  }
  enterPack(index)
}

function handleKeydown(event: KeyboardEvent) {
  if (total.value <= 0) return
  switch (event.key) {
    case "ArrowLeft":
      event.preventDefault()
      focusIndex.value = moveFocus(focusIndex.value, -1, total.value)
      break
    case "ArrowRight":
      event.preventDefault()
      focusIndex.value = moveFocus(focusIndex.value, 1, total.value)
      break
    case "Home":
      event.preventDefault()
      focusIndex.value = edgeFocus("home", total.value)
      break
    case "End":
      event.preventDefault()
      focusIndex.value = edgeFocus("end", total.value)
      break
    case "Enter":
    case " ":
    case "Spacebar":
      event.preventDefault()
      enterPack(focusIndex.value)
      break
    default:
      break
  }
}

let lastWheelTs = 0

function handleWheel(event: WheelEvent) {
  if (total.value <= 0) return
  const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX
  if (!delta) return
  const ts = Date.now()
  if (shouldThrottleWheel(lastWheelTs, ts, WHEEL_THROTTLE_MS)) return
  lastWheelTs = ts
  focusIndex.value = moveFocus(focusIndex.value, delta > 0 ? 1 : -1, total.value)
}

function handleImgLoad(packId: string) {
  imgLoaded[packId] = true
}

function handleImgError(packId: string) {
  // 保持纯 CSS 占位封面，移除 img，避免裂图
  imgFailed[packId] = true
}

onMounted(() => {
  load()
})

onBeforeUnmount(() => {
  disposed = true
  releaseRequest()
})
</script>

<template>
  <section class="lobby-shell">
    <div class="lobby-ambient" aria-hidden="true">
      <div
        class="lobby-ambient__layer lobby-ambient__layer--a"
        :class="{ 'is-active': !ambientIsB }"
      ></div>
      <div
        class="lobby-ambient__layer lobby-ambient__layer--b"
        :class="{ 'is-active': ambientIsB }"
      ></div>
    </div>
    <div class="lobby-vignette" aria-hidden="true"></div>

    <header class="lobby-head">
      <div class="lobby-head__titles">
        <span class="lobby-head__eyebrow">Studio Lobby</span>
        <h1 class="lobby-head__title">选择一个插件包开始</h1>
      </div>
      <div class="lobby-head__meta">
        <span class="lobby-head__source" :class="{ 'is-mock': isMock }">
          {{ isMock ? "本地样例数据（DEV）" : "实时包列表" }}
        </span>
        <span v-if="status === 'ready'">{{ total }} 个包</span>
      </div>
    </header>

    <div v-if="invalidPacks.length && !bannerDismissed" class="lobby-banner" role="status">
      <span class="lobby-banner__text">
        有 {{ invalidPacks.length }} 个包未通过校验，已跳过：{{ invalidSummary }}{{ invalidMore }}
      </span>
      <button
        class="lobby-banner__close"
        type="button"
        aria-label="关闭校验提示"
        @click="bannerDismissed = true"
      >
        ✕
      </button>
    </div>

    <div
      class="lobby-stage"
      role="listbox"
      aria-label="插件包卡片列表"
      tabindex="0"
      :aria-activedescendant="activeDescendant"
      :aria-busy="loading ? 'true' : 'false'"
      @keydown="handleKeydown"
      @wheel.passive="handleWheel"
    >
      <div v-if="status === 'loading'" class="lobby-skeleton" aria-hidden="true"></div>

      <template v-else-if="status === 'ready'">
        <article
          v-for="(pack, index) in packs"
          :id="`lobby-card-${pack.id}`"
          :key="pack.id"
          class="lobby-card"
          :class="[coverGradientClass(pack), { 'is-focus': index === focusIndex }]"
          role="option"
          :aria-selected="index === focusIndex"
          :aria-label="packAriaLabel(pack, index, total)"
          :aria-hidden="isOffstage(index) ? 'true' : undefined"
          :style="cardStyle(index)"
          @click="handleCardClick(index)"
          @dblclick="enterPack(index)"
        >
          <div class="lobby-card__frame">
            <div class="lobby-card__cover">
              <span class="lobby-cover__ghost" aria-hidden="true">{{ ghostNumber(index) }}</span>
              <span class="lobby-cover__stripe" aria-hidden="true"></span>
              <img
                v-if="shouldRenderImg(pack.cover_url) && !imgFailed[pack.id]"
                class="lobby-cover__img"
                :class="{ 'is-loaded': imgLoaded[pack.id] }"
                :src="coverSrc(pack)"
                :alt="`${packDisplayName(pack)} 封面`"
                loading="lazy"
                decoding="async"
                @load="handleImgLoad(pack.id)"
                @error="handleImgError(pack.id)"
              />
            </div>
          </div>
          <div class="lobby-card__info">
            <div class="lobby-card__name">{{ packDisplayName(pack) }}</div>
            <div v-if="packSubtitle(pack)" class="lobby-card__subtitle">
              {{ packSubtitle(pack) }}
            </div>
            <div class="lobby-badges">
              <span v-for="badge in statsBadges(pack.stats)" :key="badge.key" class="lobby-badge">
                {{ badge.label }}
              </span>
            </div>
          </div>
        </article>
      </template>

      <div v-else class="lobby-empty" role="status">
        <div class="lobby-empty__mark" aria-hidden="true"></div>
        <p class="lobby-empty__title">
          {{ status === "error" ? "插件包列表加载失败" : LOBBY_EMPTY_COPY.title }}
        </p>
        <p class="lobby-empty__body">
          {{ status === "error" ? error : LOBBY_EMPTY_COPY.body }}
        </p>
        <p v-if="status === 'empty'" class="lobby-empty__hint">{{ LOBBY_EMPTY_COPY.hint }}</p>
        <p v-else class="lobby-empty__hint">
          确认本地后端进程与接口地址（当前 {{ apiBase || "同源" }}）后重试。
        </p>
        <div class="lobby-empty__actions">
          <button class="lobby-btn lobby-btn--primary" type="button" @click="load">重新加载</button>
        </div>
      </div>
    </div>

    <footer class="lobby-foot">
      <span class="lobby-foot__key"><kbd>←</kbd><kbd>→</kbd> 切换</span>
      <span class="lobby-foot__key"><kbd>Home</kbd><kbd>End</kbd> 首尾</span>
      <span class="lobby-foot__key"><kbd>Enter</kbd> 进入</span>
    </footer>

    <p class="lobby-sr-only" aria-live="polite">{{ liveMessage }}</p>
  </section>
</template>

<style src="../styles/lobby.css"></style>


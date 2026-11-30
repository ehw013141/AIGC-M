<script setup lang="ts">
import { computed } from "vue"

interface StudioDropdownOption {
  label?: string
  name?: string
  value?: string
  id?: string
  title?: string
  disabled?: boolean
}

interface StudioDropdownGroup {
  label: string
  options: StudioDropdownOption[]
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: any[]
    open: boolean
    placement: { dirY: "down" | "up"; alignX: "left" | "right" | "full"; maxHeight: number }
    displayLabel?: string
    displayTitle?: string
    placeholder?: string
    clearable?: boolean
    clearLabel?: string
  }>(),
  {
    placeholder: "-- 请选择 --",
    clearable: false,
    clearLabel: "-- 默认/不指定 --",
  }
)

const emit = defineEmits<{
  (e: "toggle", event: MouseEvent): void
  (e: "select", value: string): void
}>()

const isGrouped = computed(
  () => props.options.length > 0 && props.options[0] && "options" in props.options[0]
)

const flatOptions = computed<StudioDropdownOption[]>(() => {
  if (!isGrouped.value) return props.options as StudioDropdownOption[]
  const list: StudioDropdownOption[] = []
  for (const group of props.options as StudioDropdownGroup[]) {
    for (const opt of group.options || []) list.push(opt)
  }
  return list
})

const optionValue = (opt: StudioDropdownOption): string =>
  String(opt.value ?? opt.id ?? "")

const matchedLabel = computed(() => {
  const hit = flatOptions.value.find(opt => optionValue(opt) === props.modelValue)
  return hit ? String(hit.label || hit.name || props.modelValue) : ""
})

const labelText = computed(() => props.displayLabel || matchedLabel.value || props.placeholder)
const titleText = computed(
  () => props.displayTitle || props.displayLabel || matchedLabel.value || props.placeholder
)
</script>

<template>
  <div class="studio-dropdown" :class="{ open }">
    <button type="button" class="studio-dropdown-trigger" @click.stop="emit('toggle', $event)"
      :title="titleText">
      <span class="studio-dropdown-label">{{ labelText }}</span>
      <span class="studio-dropdown-arrow">▾</span>
    </button>

    <Transition name="dropdown-fade">
      <div v-if="open" class="studio-dropdown-menu"
        :class="[`dir-${placement.dirY}`, `align-${placement.alignX}`]"
        :style="{ maxHeight: `${placement.maxHeight}px` }" @click.stop>
        <button v-if="clearable" type="button" class="studio-dropdown-item"
          :class="{ active: !modelValue }" @click="emit('select', '')">
          <span class="dd-item-txt">{{ clearLabel }}</span>
          <span v-if="!modelValue" class="dd-check">✓</span>
        </button>

        <template v-if="isGrouped">
          <div v-for="group in (options as StudioDropdownGroup[])" :key="group.label" class="studio-dropdown-group">
            <div class="studio-dropdown-group-title">{{ group.label }}</div>
            <button v-for="opt in group.options" :key="optionValue(opt) || opt.label"
              type="button" class="studio-dropdown-item"
              :class="{ active: modelValue === optionValue(opt), disabled: Boolean(opt.disabled) }"
              :disabled="opt.disabled" :title="opt.title" @click="emit('select', optionValue(opt))">
              <span class="dd-item-txt">{{ opt.label || opt.name || optionValue(opt) }}</span>
              <span v-if="modelValue === optionValue(opt)" class="dd-check">✓</span>
            </button>
          </div>
        </template>

        <template v-else>
          <button v-for="opt in (options as StudioDropdownOption[])"
            :key="optionValue(opt) || opt.label" type="button" class="studio-dropdown-item"
            :class="{ active: modelValue === optionValue(opt), disabled: Boolean(opt.disabled) }"
            :disabled="opt.disabled" :title="opt.title" @click="emit('select', optionValue(opt))">
            <span class="dd-item-txt">{{ opt.label || opt.name || optionValue(opt) }}</span>
            <span v-if="modelValue === optionValue(opt)" class="dd-check">✓</span>
          </button>
        </template>
      </div>
    </Transition>
  </div>
</template>

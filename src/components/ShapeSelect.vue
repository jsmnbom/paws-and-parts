<script setup lang="ts">
import type { UiSize } from '../lib/formFields'
import type { ShapeOption } from '../lib/protocol'
import { computed } from 'vue'
import ShapePreview from './ShapePreview.vue'
import Select from './ui/Select.vue'

// A rich dropdown for a choice field: each option shows a geometry-derived shape
// preview. Field-agnostic — the same component renders both the link-outline and
// the cross-section pickers; the only difference is the `svg` baked into each
// option by design.py. A field is rendered with this (vs a slider) purely by having
// `options`, so there is no per-field widget branching.

const props = withDefaults(
  defineProps<{
    options: ShapeOption[]
    modelValue: number | string
    size?: UiSize
  }>(),
  { size: 'sm' },
)

const emit = defineEmits<{ 'update:modelValue': [number | string] }>()

// Preview pixel sizes tracked to the field size, for the trigger (compact) and
// the dropdown rows (larger). The "sm" pair keeps the original 20 / 28 px.
const PREVIEW_PX: Record<UiSize, { trigger: number, item: number }> = {
  xs: { trigger: 16, item: 24 },
  sm: { trigger: 20, item: 28 },
  md: { trigger: 24, item: 34 },
  lg: { trigger: 30, item: 42 },
  xl: { trigger: 36, item: 50 },
}
const previewPx = computed(() => PREVIEW_PX[props.size])
</script>

<template>
  <Select
    :model-value="modelValue"
    :items="options"
    :size="size"
    class="w-full"
    @update:model-value="(v: number | string) => emit('update:modelValue', v)"
  >
    <!-- Trigger: preview + label of the current value. -->
    <template #default="{ item }">
      <span class="flex min-w-0 items-center gap-2">
        <ShapePreview :svg="item?.svg" :size="previewPx.trigger" />
        <span class="truncate">{{ item?.label ?? modelValue }}</span>
      </span>
    </template>

    <!-- Each row: larger preview to the left of the label. -->
    <template #item-leading="{ item }">
      <ShapePreview :svg="item.svg" :size="previewPx.item" />
    </template>

    <!-- A muted description subtitle (from the choice member's docstring). It
         wraps, since these run longer than one line; the list's 24rem cap still
         fits every member without a scroll. -->
    <template #item-description="{ item }">
      <span class="text-xs text-neutral-500">{{ item.description }}</span>
    </template>
  </Select>
</template>

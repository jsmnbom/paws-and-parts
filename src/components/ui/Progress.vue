<script setup lang="ts">
import { computed } from 'vue'

export type ProgressSize = '2xs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl'

const props = withDefaults(defineProps<{
  /** null/undefined: indeterminate. */
  modelValue?: number | null
  max?: number
  color?: 'primary' | 'neutral' | 'error'
  size?: ProgressSize
  ariaLabel?: string
}>(), {
  modelValue: null,
  max: 100,
  color: 'primary',
  size: 'md',
  ariaLabel: 'Progress',
})

const HEIGHT: Record<ProgressSize, string> = {
  '2xs': 'h-px',
  'xs': 'h-0.5',
  'sm': 'h-1',
  'md': 'h-2',
  'lg': 'h-3',
  'xl': 'h-4',
}
const FILL = {
  primary: 'bg-primary-500',
  neutral: 'bg-neutral-900',
  error: 'bg-error-500',
}

const fraction = computed(() => props.modelValue == null
  ? null
  : Math.min(1, Math.max(0, props.modelValue / props.max)))
</script>

<template>
  <div
    role="progressbar"
    :aria-label="ariaLabel"
    aria-valuemin="0"
    :aria-valuemax="max"
    :aria-valuenow="fraction == null ? undefined : modelValue ?? undefined"
    class="w-full overflow-hidden rounded-full bg-neutral-200"
    :class="HEIGHT[size]"
  >
    <div
      class="size-full rounded-full transition-transform duration-200 ease-out"
      :class="[FILL[color], fraction == null ? 'animate-pulse' : '']"
      :style="fraction == null ? undefined : { transform: `translateX(-${(1 - fraction) * 100}%)` }"
    />
  </div>
</template>

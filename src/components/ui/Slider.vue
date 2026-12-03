<script setup lang="ts">
import type { UiSize } from '../../lib/formFields'
import { computed } from 'vue'
import { useFormField } from './formField'

const props = withDefaults(defineProps<{
  modelValue?: number
  min?: number
  max?: number
  step?: number
  size?: UiSize
  disabled?: boolean
  id?: string
  ariaLabel?: string
  /** Read out instead of the bare number, e.g. "12 mm". */
  ariaValuetext?: string
}>(), {
  modelValue: 0,
  min: 0,
  max: 100,
  step: 1,
})

const emit = defineEmits<{
  /** Every movement, while dragging too. */
  'update:modelValue': [number]
  /** Once the user lets go (or commits with the keyboard). */
  'change': [number]
}>()

const field = useFormField(props)

// [track height, thumb size] in px, as Nuxt UI's slider.
const SIZE: Record<UiSize, [number, number]> = {
  xs: [6, 12],
  sm: [7, 14],
  md: [8, 16],
  lg: [9, 18],
  xl: [10, 20],
}

const style = computed(() => {
  const [track, thumb] = SIZE[field.size.value]
  const span = props.max - props.min
  const t = span > 0
    ? Math.min(1, Math.max(0, (props.modelValue - props.min) / span))
    : 0
  return {
    '--track': `${track}px`,
    '--thumb': `${thumb}px`,
    // The thumb's centre travels between half a thumb in from each end.
    '--fill': `calc(${thumb / 2}px + (100% - ${thumb}px) * ${t})`,
  }
})

function value(e: Event) {
  return Number((e.target as HTMLInputElement).value)
}
</script>

<template>
  <input
    :id="field.id"
    type="range"
    class="ui-slider"
    :style="style"
    :value="modelValue"
    :min="min"
    :max="max"
    :step="step"
    :disabled="disabled"
    :aria-label="ariaLabel"
    :aria-valuetext="ariaValuetext"
    :aria-invalid="field.invalid.value || undefined"
    :aria-describedby="field.describedBy.value"
    @input="emit('update:modelValue', value($event))"
    @change="emit('change', value($event))"
  >
</template>

<style scoped>
.ui-slider {
  appearance: none;
  display: block;
  width: 100%;
  height: var(--thumb);
  margin: 0;
  background: transparent;
  cursor: pointer;
  touch-action: pan-y;
}
.ui-slider:focus-visible {
  outline: none;
}
.ui-slider:disabled {
  opacity: 0.75;
  cursor: not-allowed;
}

/* Filled part left of the thumb, the rest neutral. */
.ui-slider::-webkit-slider-runnable-track {
  height: var(--track);
  border-radius: 9999px;
  background: linear-gradient(
    to right,
    var(--c-primary-500) var(--fill),
    var(--c-neutral-200) var(--fill)
  );
}
.ui-slider::-moz-range-track {
  height: var(--track);
  border-radius: 9999px;
  background: linear-gradient(
    to right,
    var(--c-primary-500) var(--fill),
    var(--c-neutral-200) var(--fill)
  );
}

.ui-slider::-webkit-slider-thumb {
  appearance: none;
  box-sizing: border-box;
  width: var(--thumb);
  height: var(--thumb);
  margin-top: calc((var(--track) - var(--thumb)) / 2);
  border: 0;
  border-radius: 9999px;
  background: #fff;
  box-shadow: 0 0 0 2px var(--c-primary-500);
}
.ui-slider::-moz-range-thumb {
  box-sizing: border-box;
  width: var(--thumb);
  height: var(--thumb);
  border: 0;
  border-radius: 9999px;
  background: #fff;
  box-shadow: 0 0 0 2px var(--c-primary-500);
}

.ui-slider:focus-visible::-webkit-slider-thumb {
  outline: 3px solid color-mix(in oklab, var(--c-primary-500) 25%, transparent);
  outline-offset: 2px;
}
.ui-slider:focus-visible::-moz-range-thumb {
  outline: 3px solid color-mix(in oklab, var(--c-primary-500) 25%, transparent);
  outline-offset: 2px;
}
</style>

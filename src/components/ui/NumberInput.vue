<script setup lang="ts">
import type { UiSize } from '../../lib/formFields'
import { ref, watch } from 'vue'
import { useFormField } from './formField'

const props = withDefaults(defineProps<{
  modelValue?: number | null
  min?: number
  max?: number
  step?: number
  /** Shown after the number, e.g. "mm". */
  unit?: string
  size?: UiSize
  disabled?: boolean
  placeholder?: string
  id?: string
  ariaLabel?: string
}>(), {
  modelValue: null,
  step: 1,
})

const emit = defineEmits<{ 'update:modelValue': [number] }>()

const field = useFormField(props)

// Nuxt UI's input sizes: 14px text below `md` (iOS won't zoom on focus), smaller above.
const SIZE: Record<UiSize, string> = {
  xs: 'px-2 py-1 text-sm/4 gap-1 md:text-xs',
  sm: 'px-2.5 py-1.5 text-sm/4 gap-1.5 md:text-xs',
  md: 'px-2.5 py-1.5 text-base/5 gap-1.5 md:text-sm',
  lg: 'px-3 py-2 text-base/5 gap-2 md:text-sm',
  xl: 'px-3 py-2 text-base gap-2',
}

// What the box shows; it only follows the model while the user isn't typing.
const text = ref(format(props.modelValue))
const editing = ref(false)
watch(() => props.modelValue, (v) => {
  if (!editing.value)
    text.value = format(v)
})

function format(v: number | null | undefined): string {
  return v == null || Number.isNaN(v)
    ? ''
    : String(v)
}

function decimals(n: number): number {
  const s = String(n)
  const e = s.indexOf('e-')
  if (e >= 0)
    return Number(s.slice(e + 2))
  const dot = s.indexOf('.')
  return dot < 0
    ? 0
    : s.length - dot - 1
}

// Snap to the step grid (counted from `min`, like reka's NumberField), then clamp.
function normalize(v: number): number {
  const base = props.min ?? 0
  let out = props.step > 0
    ? base + Math.round((v - base) / props.step) * props.step
    : v
  out = Number(out.toFixed(Math.max(decimals(props.step), decimals(base))))
  if (props.min != null)
    out = Math.max(props.min, out)
  if (props.max != null)
    out = Math.min(props.max, out)
  return out
}

function onInput(e: Event) {
  editing.value = true
  text.value = (e.target as HTMLInputElement).value
}

// Only what the user typed is committed: a model value off the step grid stays as is.
function commit() {
  if (!editing.value)
    return
  editing.value = false
  const raw = text.value.trim()
  const parsed = raw === ''
    ? Number.NaN
    : Number(raw.replace(',', '.'))
  if (Number.isNaN(parsed)) {
    text.value = format(props.modelValue)
    return
  }
  const v = normalize(parsed)
  text.value = format(v)
  if (v !== props.modelValue)
    emit('update:modelValue', v)
}

// Arrow keys step and commit at once, like the steppers this replaces.
function stepBy(e: KeyboardEvent, dir: 1 | -1) {
  e.preventDefault()
  const current = Number(text.value.trim().replace(',', '.'))
  const from = Number.isNaN(current)
    ? (props.modelValue ?? props.min ?? 0)
    : current
  text.value = format(from + dir * props.step * (e.shiftKey ? 10 : 1))
  editing.value = true
  commit()
}
</script>

<template>
  <div
    class="relative inline-flex items-center rounded-md bg-white text-neutral-900 ring ring-inset transition-colors focus-within:outline-3"
    :class="[
      SIZE[field.size.value],
      field.invalid.value
        ? 'ring-error-500 outline-error-500/25'
        : 'ring-neutral-300 outline-primary-500/25 focus-within:ring-primary-500',
      disabled ? 'cursor-not-allowed opacity-75' : '',
    ]"
  >
    <input
      :id="field.id"
      :value="text"
      type="number"
      inputmode="decimal"
      :min="min"
      :max="max"
      :step="step"
      :disabled="disabled"
      :placeholder="placeholder"
      :aria-label="ariaLabel"
      :aria-invalid="field.invalid.value || undefined"
      :aria-describedby="field.describedBy.value"
      class="ui-number min-w-0 w-full flex-1 border-0 bg-transparent p-0 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed"
      @input="onInput"
      @change="commit"
      @blur="commit"
      @keydown.enter="commit"
      @keydown.up="stepBy($event, 1)"
      @keydown.down="stepBy($event, -1)"
    >
    <span v-if="unit" class="pointer-events-none shrink-0 select-none text-neutral-500">{{ unit }}</span>
  </div>
</template>

<style scoped>
/* No native spinners: they crowd a narrow box; arrow keys still step. */
.ui-number {
  appearance: textfield;
  -moz-appearance: textfield;
}
.ui-number::-webkit-inner-spin-button,
.ui-number::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}
</style>

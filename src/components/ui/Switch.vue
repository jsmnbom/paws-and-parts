<script setup lang="ts">
import type { UiSize } from '../../lib/formFields'
import { useFormField } from './formField'

const props = defineProps<{
  modelValue?: boolean
  size?: UiSize
  disabled?: boolean
  id?: string
  ariaLabel?: string
}>()

const emit = defineEmits<{ 'update:modelValue': [boolean] }>()

const field = useFormField(props)

// Track is the thumb plus a 2px border each side; checked slides it one thumb over.
const SIZE: Record<UiSize, [string, string]> = {
  xs: ['w-7 h-4', 'size-3 peer-checked:translate-x-3'],
  sm: ['w-8 h-4.5', 'size-3.5 peer-checked:translate-x-3.5'],
  md: ['w-9 h-5', 'size-4 peer-checked:translate-x-4'],
  lg: ['w-10 h-5.5', 'size-4.5 peer-checked:translate-x-4.5'],
  xl: ['w-11 h-6', 'size-5 peer-checked:translate-x-5'],
}
</script>

<template>
  <span class="relative inline-flex shrink-0 align-middle" :class="[SIZE[field.size.value][0], disabled ? 'opacity-75' : '']">
    <input
      :id="field.id"
      type="checkbox"
      role="switch"
      :checked="!!modelValue"
      :disabled="disabled"
      :aria-label="ariaLabel"
      :aria-invalid="field.invalid.value || undefined"
      :aria-describedby="field.describedBy.value"
      class="peer absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-full border-2 border-transparent bg-neutral-200 outline-primary-500/25 transition-colors duration-200 checked:bg-primary-500 focus-visible:outline-3 disabled:cursor-not-allowed"
      @change="emit('update:modelValue', ($event.target as HTMLInputElement).checked)"
    >
    <span
      aria-hidden="true"
      class="pointer-events-none absolute left-0.5 top-0.5 rounded-full bg-white shadow-lg transition-transform duration-200"
      :class="SIZE[field.size.value][1]"
    />
  </span>
</template>

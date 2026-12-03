<script setup lang="ts">
import type { UiSize } from '../../lib/formFields'
import { computed, provide, useId } from 'vue'
import { formFieldKey } from './formField'

const props = withDefaults(defineProps<{
  label?: string
  /** A message shows under the control; `true` only marks the control invalid. */
  error?: string | boolean
  size?: UiSize
}>(), {
  size: 'md',
})

const id = useId()
const errorId = `${id}-error`
let claimed = false

provide(formFieldKey, {
  size: computed(() => props.size),
  invalid: computed(() => !!props.error),
  errorId,
  claimId: () => {
    if (claimed)
      return undefined
    claimed = true
    return id
  },
})

const TEXT: Record<UiSize, string> = {
  xs: 'text-xs',
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-sm',
  xl: 'text-base',
}
</script>

<template>
  <div :class="TEXT[size]">
    <div v-if="label || $slots.label" class="flex content-center items-center justify-between gap-1">
      <label :for="id" class="field-label">
        <slot name="label">{{ label }}</slot>
      </label>
    </div>
    <div class="relative mt-1">
      <slot :id="id" :invalid="!!error" />
    </div>
    <!-- data-slot="error": ParamForm's revealErrors scrolls to it. -->
    <p v-if="typeof error === 'string' && error" :id="errorId" data-slot="error" class="mt-2 text-error-500">
      {{ error }}
    </p>
  </div>
</template>

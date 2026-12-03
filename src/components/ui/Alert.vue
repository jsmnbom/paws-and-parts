<script setup lang="ts">
export type AlertColor = 'primary' | 'neutral' | 'warning' | 'error' | 'success'
export type AlertVariant = 'solid' | 'outline' | 'soft' | 'subtle'

withDefaults(defineProps<{
  title?: string
  description?: string
  icon?: string
  color?: AlertColor
  variant?: AlertVariant
}>(), {
  color: 'primary',
  variant: 'solid',
})

// Nuxt UI's alert theme, light mode.
const LOOK: Record<AlertVariant, Record<AlertColor, string>> = {
  solid: {
    primary: 'bg-primary-500 text-white',
    neutral: 'bg-neutral-900 text-white',
    warning: 'bg-warning-500 text-white',
    error: 'bg-error-500 text-white',
    success: 'bg-success-500 text-white',
  },
  outline: {
    primary: 'text-primary-500 ring ring-inset ring-primary-500/25',
    neutral: 'text-neutral-900 bg-white ring ring-inset ring-neutral-200',
    warning: 'text-warning-500 ring ring-inset ring-warning-500/25',
    error: 'text-error-500 ring ring-inset ring-error-500/25',
    success: 'text-success-500 ring ring-inset ring-success-500/25',
  },
  soft: {
    primary: 'bg-primary-500/10 text-primary-500',
    neutral: 'text-neutral-900 bg-neutral-100',
    warning: 'bg-warning-500/10 text-warning-500',
    error: 'bg-error-500/10 text-error-500',
    success: 'bg-success-500/10 text-success-500',
  },
  subtle: {
    primary: 'bg-primary-500/10 text-primary-500 ring ring-inset ring-primary-500/25',
    neutral: 'text-neutral-900 bg-neutral-100 ring ring-inset ring-neutral-300',
    warning: 'bg-warning-500/10 text-warning-500 ring ring-inset ring-warning-500/25',
    error: 'bg-error-500/10 text-error-500 ring ring-inset ring-error-500/25',
    success: 'bg-success-500/10 text-success-500 ring ring-inset ring-success-500/25',
  },
}
</script>

<template>
  <div
    :role="color === 'error' || color === 'warning' ? 'alert' : 'status'"
    class="relative flex w-full items-start gap-2.5 overflow-hidden rounded-lg p-4"
    :class="LOOK[variant][color]"
  >
    <slot name="leading">
      <span v-if="icon" :class="icon" class="size-5 shrink-0" aria-hidden="true" />
    </slot>
    <div class="min-w-0 flex flex-1 flex-col">
      <div v-if="title || $slots.title" class="text-sm font-medium">
        <slot name="title">
          {{ title }}
        </slot>
      </div>
      <div v-if="description || $slots.description" class="text-sm opacity-90" :class="{ 'mt-1': title || $slots.title }">
        <slot name="description">
          {{ description }}
        </slot>
      </div>
      <slot />
    </div>
    <div v-if="$slots.actions" class="flex shrink-0 flex-wrap gap-1.5">
      <slot name="actions" />
    </div>
  </div>
</template>

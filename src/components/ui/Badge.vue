<script setup lang="ts">
import type { UiSize } from '../../lib/formFields'

export type BadgeColor = 'primary' | 'neutral' | 'warning' | 'error' | 'success'
export type BadgeVariant = 'solid' | 'outline' | 'soft' | 'subtle'

withDefaults(defineProps<{
  label?: string
  icon?: string
  color?: BadgeColor
  variant?: BadgeVariant
  size?: UiSize
}>(), {
  color: 'primary',
  variant: 'solid',
  size: 'md',
})

// Nuxt UI's badge theme, light mode.
const LOOK: Record<BadgeVariant, Record<BadgeColor, string>> = {
  solid: {
    primary: 'bg-primary-500 text-white',
    neutral: 'bg-neutral-900 text-white',
    warning: 'bg-warning-500 text-white',
    error: 'bg-error-500 text-white',
    success: 'bg-success-500 text-white',
  },
  outline: {
    primary: 'text-primary-500 ring ring-inset ring-primary-500/50',
    neutral: 'text-neutral-700 bg-white ring ring-inset ring-neutral-300',
    warning: 'text-warning-500 ring ring-inset ring-warning-500/50',
    error: 'text-error-500 ring ring-inset ring-error-500/50',
    success: 'text-success-500 ring ring-inset ring-success-500/50',
  },
  soft: {
    primary: 'bg-primary-500/10 text-primary-500',
    neutral: 'bg-neutral-100 text-neutral-700',
    warning: 'bg-warning-500/10 text-warning-500',
    error: 'bg-error-500/10 text-error-500',
    success: 'bg-success-500/10 text-success-500',
  },
  subtle: {
    primary: 'bg-primary-500/10 text-primary-500 ring ring-inset ring-primary-500/25',
    neutral: 'bg-neutral-100 text-neutral-700 ring ring-inset ring-neutral-300',
    warning: 'bg-warning-500/10 text-warning-500 ring ring-inset ring-warning-500/25',
    error: 'bg-error-500/10 text-error-500 ring ring-inset ring-error-500/25',
    success: 'bg-success-500/10 text-success-500 ring ring-inset ring-success-500/25',
  },
}
const SIZE: Record<UiSize, [string, string]> = {
  xs: ['text-[8px]/3 px-1 py-0.5 gap-1 rounded-sm', 'size-3'],
  sm: ['text-[10px]/3 px-1.5 py-1 gap-1 rounded-sm', 'size-3'],
  md: ['text-xs px-2 py-1 gap-1 rounded-md', 'size-4'],
  lg: ['text-sm px-2 py-1 gap-1.5 rounded-md', 'size-5'],
  xl: ['text-base px-2.5 py-1 gap-1.5 rounded-md', 'size-6'],
}
</script>

<template>
  <span class="inline-flex items-center font-medium" :class="[LOOK[variant][color], SIZE[size][0]]">
    <span v-if="icon" :class="[icon, SIZE[size][1]]" class="shrink-0" aria-hidden="true" />
    <span v-if="label || $slots.default" class="truncate"><slot>{{ label }}</slot></span>
  </span>
</template>

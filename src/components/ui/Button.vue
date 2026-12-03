<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import type { UiSize } from '../../lib/formFields'
import { computed, useSlots } from 'vue'
import { RouterLink } from 'vue-router'

export type ButtonColor = 'primary' | 'neutral' | 'error'
export type ButtonVariant = 'solid' | 'outline' | 'ghost' | 'link'

const props = withDefaults(defineProps<{
  label?: string
  /** Leading icon class, e.g. `i-lucide-download`. */
  icon?: string
  trailingIcon?: string
  color?: ButtonColor
  variant?: ButtonVariant
  size?: UiSize
  loading?: boolean
  disabled?: boolean
  /** An app route (RouterLink), or an absolute URL (rendered as `<a>`). */
  to?: RouteLocationRaw
  href?: string
  target?: string
  /** Render `to` as a plain `<a href>` even if it looks like a route. */
  external?: boolean
  type?: 'button' | 'submit' | 'reset'
}>(), {
  color: 'primary',
  variant: 'solid',
  size: 'md',
  type: 'button',
})

const slots = useSlots()

// Literal class names, so UnoCSS sees every one of them.
const LOOK: Record<ButtonVariant, Record<ButtonColor, [string, string]>> = {
  solid: {
    primary: ['btn-solid-primary', 'btn-solid-primary-hover'],
    neutral: ['btn-solid-neutral', 'btn-solid-neutral-hover'],
    error: ['btn-solid-error', 'btn-solid-error-hover'],
  },
  outline: {
    primary: ['btn-outline-primary', 'btn-outline-primary-hover'],
    neutral: ['btn-outline-neutral', 'btn-outline-neutral-hover'],
    error: ['btn-outline-error', 'btn-outline-error-hover'],
  },
  ghost: {
    primary: ['btn-ghost-primary', 'btn-ghost-primary-hover'],
    neutral: ['btn-ghost-neutral', 'btn-ghost-neutral-hover'],
    error: ['btn-ghost-error', 'btn-ghost-error-hover'],
  },
  link: {
    primary: ['btn-link-primary', 'btn-link-primary-hover'],
    neutral: ['btn-link-neutral', 'btn-link-neutral-hover'],
    error: ['btn-link-error', 'btn-link-error-hover'],
  },
}
const SIZE: Record<UiSize, [string, string]> = {
  xs: ['btn-xs', 'btn-xs-square'],
  sm: ['btn-sm', 'btn-sm-square'],
  md: ['btn-md', 'btn-md-square'],
  lg: ['btn-lg', 'btn-lg-square'],
  xl: ['btn-xl', 'btn-xl-square'],
}
const ICON_SIZE: Record<UiSize, string> = {
  xs: 'size-4',
  sm: 'size-4',
  md: 'size-5',
  lg: 'size-5',
  xl: 'size-6',
}

const inert = computed(() => props.disabled || props.loading)
const square = computed(() => !props.label && !slots.default)
const leadingIcon = computed(() => props.loading
  ? 'i-lucide-loader-circle animate-spin'
  : props.icon)

const classes = computed(() => {
  const [look, hover] = LOOK[props.variant][props.color]
  return [
    'btn',
    look,
    inert.value ? '' : hover,
    SIZE[props.size][square.value ? 1 : 0],
  ]
})

// RouterLink for app routes, <a> for URLs, <button> otherwise.
const element = computed(() => {
  const to = props.to
  const href = props.href
    ?? (typeof to === 'string' && (props.external || /^[a-z][a-z\d+.-]*:/i.test(to))
      ? to
      : undefined)
  if (href !== undefined) {
    return {
      is: 'a',
      attrs: {
        'href': inert.value ? undefined : href,
        'target': props.target,
        'rel': props.target === '_blank'
          ? 'noopener noreferrer'
          : undefined,
        'aria-disabled': inert.value || undefined,
      },
    }
  }
  if (to !== undefined) {
    return {
      is: RouterLink,
      attrs: {
        to,
        'target': props.target,
        'aria-disabled': inert.value || undefined,
        'tabindex': inert.value
          ? -1
          : undefined,
      },
    }
  }
  return {
    is: 'button',
    attrs: { type: props.type, disabled: inert.value },
  }
})
</script>

<template>
  <component :is="element.is" v-bind="element.attrs" :class="classes">
    <slot name="leading">
      <span v-if="leadingIcon" :class="[leadingIcon, ICON_SIZE[size]]" class="shrink-0" aria-hidden="true" />
    </slot>
    <span v-if="label || $slots.default" class="truncate"><slot>{{ label }}</slot></span>
    <slot name="trailing">
      <span v-if="trailingIcon" :class="[trailingIcon, ICON_SIZE[size]]" class="shrink-0" aria-hidden="true" />
    </slot>
  </component>
</template>

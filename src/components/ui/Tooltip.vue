<script setup lang="ts">
import {
  TooltipContent,
  TooltipPortal,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
} from 'reka-ui'

export interface TooltipContentOptions {
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
}

// Attrs (class, title, aria-*) go to the trigger: the root renders no element of its own.
defineOptions({ inheritAttrs: false })

withDefaults(defineProps<{
  /** Multi-line text; paragraph breaks are kept. */
  text?: string
  delayDuration?: number
  content?: TooltipContentOptions
  disabled?: boolean
}>(), {
  delayDuration: 700,
})
</script>

<template>
  <TooltipProvider :delay-duration="delayDuration">
    <TooltipRoot :disabled="disabled || !(text || $slots.content)">
      <TooltipTrigger v-bind="$attrs" as-child>
        <slot />
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent
          :side="content?.side ?? 'bottom'"
          :align="content?.align ?? 'center'"
          :side-offset="content?.sideOffset ?? 8"
          :collision-padding="8"
          class="pop-in z-50 flex max-w-xs select-text items-start gap-1 rounded-sm bg-white px-2.5 py-1.5 text-xs text-neutral-900 shadow-sm ring ring-neutral-200"
        >
          <slot name="content">
            <span class="whitespace-pre-line text-wrap">{{ text }}</span>
          </slot>
        </TooltipContent>
      </TooltipPortal>
    </TooltipRoot>
  </TooltipProvider>
</template>

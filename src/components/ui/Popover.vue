<script setup lang="ts">
import {
  HoverCardContent,
  HoverCardPortal,
  HoverCardRoot,
  HoverCardTrigger,
  PopoverContent,
  PopoverPortal,
  PopoverRoot,
  PopoverTrigger,
} from 'reka-ui'
import { computed } from 'vue'

export interface PopoverContentOptions {
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
}

// Attrs (class, title, aria-*) go to the trigger: the root renders no element of its own.
defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  /** `hover` opens on pointer hover (a reka HoverCard); picked once, so re-key to switch. */
  mode?: 'click' | 'hover'
  open?: boolean
  defaultOpen?: boolean
  openDelay?: number
  closeDelay?: number
  content?: PopoverContentOptions
  modal?: boolean
}>(), {
  mode: 'click',
  open: undefined,
  defaultOpen: false,
  openDelay: 0,
  closeDelay: 0,
  modal: false,
})

const emit = defineEmits<{ 'update:open': [boolean] }>()

const hover = props.mode === 'hover'
const parts = hover
  ? {
      Root: HoverCardRoot,
      Trigger: HoverCardTrigger,
      Portal: HoverCardPortal,
      Content: HoverCardContent,
    }
  : {
      Root: PopoverRoot,
      Trigger: PopoverTrigger,
      Portal: PopoverPortal,
      Content: PopoverContent,
    }
const rootProps = computed(() => hover
  ? {
      open: props.open,
      defaultOpen: props.defaultOpen,
      openDelay: props.openDelay,
      closeDelay: props.closeDelay,
    }
  : { open: props.open, defaultOpen: props.defaultOpen, modal: props.modal })
</script>

<template>
  <component :is="parts.Root" v-bind="rootProps" @update:open="(v: boolean) => emit('update:open', v)">
    <component :is="parts.Trigger" v-bind="$attrs" as-child>
      <slot />
    </component>
    <component :is="parts.Portal">
      <component
        :is="parts.Content"
        :side="content?.side ?? 'bottom'"
        :align="content?.align ?? 'center'"
        :side-offset="content?.sideOffset ?? 8"
        :collision-padding="8"
        class="panel-float pop-in z-50 focus:outline-none"
      >
        <slot name="content" />
      </component>
    </component>
  </component>
</template>

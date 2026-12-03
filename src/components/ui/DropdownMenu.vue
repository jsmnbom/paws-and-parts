<script setup lang="ts">
import type { UiSize } from '../../lib/formFields'
import {
  DropdownMenuContent,
  DropdownMenuItem as DropdownMenuItemPrimitive,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import { computed } from 'vue'

export interface DropdownMenuItem {
  label?: string
  description?: string
  /** Leading icon class, e.g. `i-lucide-link`. */
  icon?: string
  disabled?: boolean
  type?: 'item' | 'label' | 'separator'
  onSelect?: (e: Event) => void
}

export interface DropdownMenuContentOptions {
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
}

// Attrs (class, title, aria-*) go to the trigger: the root renders no element of its own.
defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  /** Flat, or grouped (groups are divided by a rule). */
  items: DropdownMenuItem[] | DropdownMenuItem[][]
  content?: DropdownMenuContentOptions
  disabled?: boolean
  size?: UiSize
  modal?: boolean
}>(), {
  size: 'md',
  modal: true,
})

const groups = computed<DropdownMenuItem[][]>(() =>
  (props.items.length && Array.isArray(props.items[0])
    ? props.items as DropdownMenuItem[][]
    : [props.items as DropdownMenuItem[]]).filter(g => g.length),
)

// Nuxt UI's dropdown sizes: [item, icon].
const SIZE: Record<UiSize, [string, string]> = {
  xs: ['p-1 text-xs gap-1', 'size-4'],
  sm: ['p-1.5 text-xs gap-1.5', 'size-4'],
  md: ['p-1.5 text-sm gap-1.5', 'size-5'],
  lg: ['p-2 text-sm gap-2', 'size-5'],
  xl: ['p-2 text-base gap-2', 'size-6'],
}
</script>

<template>
  <DropdownMenuRoot :modal="modal">
    <DropdownMenuTrigger v-bind="$attrs" as-child :disabled="disabled">
      <slot />
    </DropdownMenuTrigger>

    <DropdownMenuPortal>
      <DropdownMenuContent
        :side="content?.side ?? 'bottom'"
        :align="content?.align ?? 'center'"
        :side-offset="content?.sideOffset ?? 8"
        :collision-padding="8"
        class="panel-float pop-in z-50 flex max-h-[var(--reka-dropdown-menu-content-available-height)] min-w-32 flex-col overflow-hidden"
      >
        <div class="relative flex-1 scroll-py-1 overflow-y-auto">
          <div
            v-for="(group, gi) in groups"
            :key="gi"
            class="isolate p-1"
            :class="gi ? 'border-t border-neutral-200' : ''"
          >
            <template v-for="(item, ii) in group" :key="ii">
              <DropdownMenuSeparator v-if="item.type === 'separator'" class="-mx-1 my-1 h-px bg-neutral-200" />
              <DropdownMenuLabel
                v-else-if="item.type === 'label'"
                class="flex w-full items-center font-semibold text-neutral-900"
                :class="SIZE[size][0]"
              >
                {{ item.label }}
              </DropdownMenuLabel>
              <DropdownMenuItemPrimitive
                v-else
                :disabled="item.disabled"
                :text-value="item.label"
                class="group relative flex w-full cursor-default select-none items-start text-neutral-700 outline-none transition-colors before:absolute before:inset-px before:z-[-1] before:rounded-md before:transition-colors before:content-[''] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-75 data-[highlighted]:text-neutral-900 data-[highlighted]:before:bg-neutral-100/50"
                :class="SIZE[size][0]"
                @select="item.onSelect?.($event)"
              >
                <span
                  v-if="item.icon"
                  :class="[item.icon, SIZE[size][1]]"
                  class="shrink-0 text-neutral-400 transition-colors group-data-[highlighted]:text-neutral-700"
                  aria-hidden="true"
                />
                <span class="min-w-0 flex flex-1 flex-col text-start">
                  <span class="truncate">{{ item.label }}</span>
                  <span v-if="item.description" class="truncate text-neutral-500">{{ item.description }}</span>
                </span>
              </DropdownMenuItemPrimitive>
            </template>
          </div>
        </div>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

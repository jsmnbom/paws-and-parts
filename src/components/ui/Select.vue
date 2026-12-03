<script setup lang="ts" generic="T extends string | number, I extends SelectItem<T>">
import type { UiSize } from '../../lib/formFields'
import {
  SelectContent,
  SelectItemIndicator,
  SelectItem as SelectItemPrimitive,
  SelectItemText,
  SelectPortal,
  SelectRoot,
  SelectTrigger,
  SelectViewport,
} from 'reka-ui'
import { computed } from 'vue'
import { useFormField } from './formField'

export interface SelectItem<V extends string | number = string | number> {
  value: V
  label: string
  description?: string
  disabled?: boolean
}

// Attrs (class, title, aria-*) go to the trigger: the root renders no element of its own.
defineOptions({ inheritAttrs: false })

const props = defineProps<{
  modelValue?: T
  items: I[]
  size?: UiSize
  placeholder?: string
  disabled?: boolean
  invalid?: boolean
  id?: string
  ariaLabel?: string
}>()

const emit = defineEmits<{ 'update:modelValue': [T] }>()

defineSlots<{
  /** Trigger content; defaults to the selected item's label. */
  'default'?: (p: { item: I | undefined }) => unknown
  'item-leading'?: (p: { item: I }) => unknown
  'item-label'?: (p: { item: I }) => unknown
  'item-description'?: (p: { item: I }) => unknown
}>()

const field = useFormField(props)
const current = computed(() => props.items.find(i => i.value === props.modelValue))

// Nuxt UI's select-menu sizes: [trigger, gap, chevron, item].
const SIZE: Record<UiSize, [string, string, string, string]> = {
  xs: [
    'px-2 py-1 text-xs pe-7',
    'gap-1',
    'size-4 end-2',
    'p-1 text-xs gap-1',
  ],
  sm: [
    'px-2.5 py-1.5 text-xs pe-8',
    'gap-1.5',
    'size-4 end-2.5',
    'p-1.5 text-xs gap-1.5',
  ],
  md: [
    'px-2.5 py-1.5 text-sm pe-9',
    'gap-1.5',
    'size-5 end-2.5',
    'p-1.5 text-sm gap-1.5',
  ],
  lg: [
    'px-3 py-2 text-sm pe-10',
    'gap-2',
    'size-5 end-3',
    'p-2 text-sm gap-2',
  ],
  xl: [
    'px-3 py-2 text-base pe-11',
    'gap-2',
    'size-6 end-3',
    'p-2 text-base gap-2',
  ],
}
const size = computed(() => SIZE[field.size.value])
</script>

<template>
  <SelectRoot
    :model-value="modelValue"
    :disabled="disabled"
    @update:model-value="(v) => emit('update:modelValue', v as T)"
  >
    <SelectTrigger
      v-bind="$attrs"
      :id="field.id"
      :aria-label="ariaLabel"
      :aria-invalid="field.invalid.value || undefined"
      :aria-describedby="field.describedBy.value"
      class="input-base relative flex items-center text-left"
      :class="[size[0], size[1], field.invalid.value ? 'input-invalid' : 'hover:bg-neutral-100']"
    >
      <span class="flex min-w-0 grow items-center" :class="size[1]">
        <slot :item="current">
          <span v-if="current" class="truncate">{{ current.label }}</span>
          <span v-else class="truncate text-neutral-400">{{ placeholder }}</span>
        </slot>
      </span>
      <span class="i-lucide-chevron-down pointer-events-none absolute shrink-0 text-neutral-400" :class="size[2]" aria-hidden="true" />
    </SelectTrigger>

    <SelectPortal>
      <SelectContent
        position="popper"
        side="bottom"
        :side-offset="8"
        :collision-padding="8"
        class="panel-float pop-in z-50 flex max-h-[min(24rem,var(--reka-select-content-available-height,24rem))] w-[var(--reka-select-trigger-width)] flex-col overflow-hidden"
      >
        <SelectViewport class="relative isolate flex-1 scroll-py-1 overflow-y-auto p-1">
          <SelectItemPrimitive
            v-for="item in items"
            :key="item.value"
            :value="item.value"
            :disabled="item.disabled"
            :text-value="item.label"
            class="group relative flex w-full cursor-default select-none items-start text-neutral-700 outline-none transition-colors before:absolute before:content-[''] before:inset-px before:z-[-1] before:rounded-md before:transition-colors data-[disabled]:cursor-not-allowed data-[disabled]:opacity-75 data-[highlighted]:text-neutral-900 data-[highlighted]:before:bg-neutral-100/50"
            :class="size[3]"
          >
            <slot name="item-leading" :item="item" />
            <span class="min-w-0 flex flex-1 flex-col">
              <SelectItemText class="truncate">
                <slot name="item-label" :item="item">{{ item.label }}</slot>
              </SelectItemText>
              <span v-if="item.description || $slots['item-description']" class="text-neutral-500">
                <slot name="item-description" :item="item">{{ item.description }}</slot>
              </span>
            </span>
            <SelectItemIndicator class="ms-auto inline-flex items-center">
              <span class="i-lucide-check size-4 shrink-0" aria-hidden="true" />
            </SelectItemIndicator>
          </SelectItemPrimitive>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>

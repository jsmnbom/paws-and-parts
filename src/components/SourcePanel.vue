<script setup lang="ts">
import { onKeyStroke } from '@vueuse/core'
import { defineAsyncComponent, ref, watch } from 'vue'
import { useToast } from '../composables/useToast'
import { loadSource } from '../designs/manifest'
import Button from './ui/Button.vue'

// The design's source as a read-only layer over the form. Read-only because live
// edits hot-swapped the design on every keystroke, faster than errors could surface.
const props = defineProps<{
  slug: string
  sourceUrl?: string
  loading: boolean
}>()

const open = defineModel<boolean>('open', { required: true })

const CodeEditor = defineAsyncComponent(() => import('./CodeEditor.vue'))

const toast = useToast()

// Mounted on first open, then only hidden, so reopening is instant.
const mounted = ref(false)
const source = ref('')
let requested = false

// A failed fetch is retried on the next open.
function loadCode() {
  if (requested)
    return
  requested = true
  loadSource(props.slug)
    .then((text) => {
      source.value = text
    })
    .catch((err) => {
      requested = false
      toast.add({
        color: 'error',
        icon: 'i-lucide-triangle-alert',
        title: 'Could not load the source',
        description: err instanceof Error
          ? err.message
          : String(err),
      })
    })
}

watch(open, (isOpen) => {
  if (!isOpen)
    return
  loadCode()
  mounted.value = true
}, { immediate: true })

onKeyStroke('Escape', () => {
  if (open.value)
    open.value = false
})
</script>

<template>
  <Transition
    enter-active-class="transition-transform duration-200 ease-out"
    leave-active-class="transition-transform duration-150 ease-in"
    enter-from-class="translate-x-full"
    leave-to-class="translate-x-full"
  >
    <div
      v-if="mounted"
      v-show="open"
      class="absolute inset-0 z-10 flex flex-col bg-white"
    >
      <div
        class="flex items-center gap-1.5 border-b border-neutral-200 py-2 pr-2 pl-3
               text-xs text-neutral-500"
      >
        <span class="i-lucide-lock size-3 shrink-0" />
        <span class="truncate">Read-only — {{ slug }}/design.py, as it runs.</span>
        <div class="grow" />
        <Button
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-external-link"
          :to="sourceUrl"
          external
          target="_blank"
          title="View on GitHub"
        />
        <Button
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-x"
          title="Close (Esc)"
          @click="open = false"
        />
      </div>
      <Suspense>
        <CodeEditor
          :model-value="source"
          :loading="loading"
          class="min-h-0 grow"
        />
        <template #fallback>
          <div class="flex grow items-center justify-center text-sm text-neutral-400">
            Loading editor…
          </div>
        </template>
      </Suspense>
    </div>
  </Transition>
</template>

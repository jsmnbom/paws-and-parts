<script setup lang="ts">
import type { DesignLink } from '../designs/manifest'
import type { DropdownMenuItem } from './ui/DropdownMenu.vue'
import { useLocalStorage } from '@vueuse/core'
import { ref } from 'vue'
import { useToast } from '../composables/useToast'
import { downloadBytes } from '../lib/download'
import Button from './ui/Button.vue'
import DropdownMenu from './ui/DropdownMenu.vue'

type ExportFormat = '3MF' | 'STEP'

// The export split button and the design's own links, pinned under the form.
const props = defineProps<{
  disabled: boolean
  links: DesignLink[]
  /** Base file name, read when the export starts. */
  filename: () => string
  exportModel: (format: ExportFormat, name: string) => Promise<Uint8Array>
}>()

const emit = defineEmits<{ openCode: [] }>()

const toast = useToast()

// The primary action repeats the last format picked.
const exportFormat = useLocalStorage<ExportFormat>('lab-export-format', '3MF')
const exporting = ref<ExportFormat | null>(null)

const exportItems: DropdownMenuItem[][] = [
  [
    {
      label: '3MF',
      description: 'Works with most 3D programs and slicers. Recommended.',
      icon: 'i-lucide-download',
      onSelect: () => runExport('3MF'),
    },
    {
      label: 'STEP',
      description: 'CAD interchange format.',
      icon: 'i-lucide-download',
      onSelect: () => runExport('STEP'),
    },
  ],
]

async function runExport(format: ExportFormat) {
  if (exporting.value)
    return
  exportFormat.value = format
  exporting.value = format
  try {
    const base = props.filename()
    const bytes = await props.exportModel(format, base)
    downloadBytes(bytes, `${base}.${format.toLowerCase()}`)
  }
  catch (err) {
    console.error('Export failed', err)
    toast.add({
      color: 'error',
      icon: 'i-lucide-triangle-alert',
      title: `${format} export failed`,
      description: err instanceof Error
        ? err.message
        : String(err),
    })
  }
  finally {
    exporting.value = null
  }
}
</script>

<template>
  <footer class="border-t border-neutral-200 px-5 py-2">
    <div class="flex w-full">
      <Button
        class="grow justify-center focus-visible:z-1" color="primary" variant="solid" icon="i-lucide-download"
        :loading="!!exporting" :disabled="!!exporting || disabled" @click="runExport(exportFormat)"
      >
        {{ exporting ? `Exporting ${exporting}…` : `Export ${exportFormat}` }}
      </Button>
      <DropdownMenu :items="exportItems" :disabled="!!exporting || disabled" :content="{ align: 'end' }">
        <Button
          class="focus-visible:z-1" color="primary" variant="solid" icon="i-lucide-chevron-down"
          aria-label="Choose export format" :disabled="!!exporting || disabled"
        />
      </DropdownMenu>
    </div>

    <div class="mt-2 flex justify-between border-t border-neutral-200 pt-1">
      <div class="flex flex-wrap items-center gap-1">
        <Button
          v-for="link in links"
          :key="link.url"
          size="xs"
          variant="ghost"
          color="neutral"
          :icon="link.icon"
          :label="link.label"
          :to="link.url"
          external
          target="_blank"
        />
      </div>
      <!-- Stacked, this lives in the header's overflow menu instead. -->
      <Button
        size="xs"
        variant="ghost"
        color="neutral"
        icon="i-lucide-code"
        label="View code"
        title="View this design's source"
        class="max-lg:hidden"
        @click="emit('openCode')"
      />
    </div>
  </footer>
</template>

<script setup lang="ts">
import type { Preset } from '../lib/protocol'
import Button from './ui/Button.vue'
import Tooltip from './ui/Tooltip.vue'

// The design's presets as chips, plus the resets. Without presets only the
// "Reset all" row remains.
const props = defineProps<{
  presets: Preset[]
  label: string
  active: string | null
  edited: boolean
  description?: string
  canReset: boolean
  /** Sit flush against the top of the pane (nothing above it). */
  flush: boolean
}>()

const emit = defineEmits<{ apply: [Preset], reset: [] }>()

function reapply() {
  const p = props.presets.find(x => x.name === props.active)
  if (p)
    emit('apply', p)
}
</script>

<template>
  <!-- With presets it's bled to the pane edges, a header for the form below. -->
  <div
    v-if="presets.length || canReset"
    :class="presets.length
      ? ['-mx-5 mb-5 border-b border-neutral-200 bg-neutral-50 px-5 py-3', flush ? '-mt-5' : '']
      : '-mt-2 mb-3'"
  >
    <div class="flex items-baseline justify-between gap-2">
      <span v-if="presets.length" class="label-caps text-neutral-500">
        {{ label }} preset
      </span>
      <div class="ml-auto flex items-baseline gap-3">
        <Button
          v-if="edited && active"
          size="xs"
          variant="link"
          color="primary"
          class="p-0"
          :label="`Reset to ${active}`"
          @click="reapply"
        />
        <Button
          v-if="canReset"
          size="xs"
          variant="link"
          color="neutral"
          class="p-0"
          label="Reset all"
          title="Every parameter back to its default"
          @click="emit('reset')"
        />
      </div>
    </div>
    <template v-if="presets.length">
      <div class="mt-2 flex flex-wrap gap-1.5">
        <Tooltip
          v-for="p in presets"
          :key="p.name"
          :text="p.description"
          :delay-duration="0"
        >
          <Button
            size="xs"
            :color="p.name === active ? 'primary' : 'neutral'"
            :variant="p.name === active ? 'solid' : 'outline'"
            @click="emit('apply', p)"
          >
            {{ p.name }}
            <span v-if="p.name === active && edited" class="opacity-75">· edited</span>
          </Button>
        </Tooltip>
      </div>
      <p v-if="description" class="mt-2 text-xs text-neutral-500">
        {{ description }}
      </p>
    </template>
  </div>
</template>

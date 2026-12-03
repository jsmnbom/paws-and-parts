<script setup lang="ts">
import type { PrintabilityReport, ReportStatus } from '../lib/protocol'
import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger } from 'reka-ui'

// Generic renderer for an analysis report: an overall verdict banner followed by
// a flat list of labelled value/status findings. Nothing here is chain-specific —
// it draws whatever items the report carries (see design.py `analyze`).
defineProps<{ report: PrintabilityReport }>()

// Colored classes for the collapsed verdict header (the always-visible summary).
const HEADER_CLASS: Record<ReportStatus, string> = {
  ok: 'bg-green-50 text-green-700 ring-green-200',
  warning: 'bg-amber-50 text-amber-700 ring-amber-200',
  error: 'bg-red-50 text-red-700 ring-red-200',
}
const ALERT_ICON: Record<ReportStatus, string> = {
  ok: 'i-lucide-circle-check',
  warning: 'i-lucide-triangle-alert',
  error: 'i-lucide-circle-x',
}
const ITEM_ICON: Record<ReportStatus, string> = {
  ok: 'i-lucide-check',
  warning: 'i-lucide-triangle-alert',
  error: 'i-lucide-x',
}
const ITEM_CLASS: Record<ReportStatus, string> = {
  ok: 'text-green-600',
  warning: 'text-amber-600',
  error: 'text-red-600',
}
</script>

<template>
  <!-- Collapsed by default to just the colored verdict line; the audience mostly
       knows how to print, so the per-metric detail is opt-in (click to expand). -->
  <CollapsibleRoot v-slot="{ open }" class="w-full">
    <CollapsibleTrigger
      class="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium ring-1 ring-inset"
      :class="HEADER_CLASS[report.overall_status]"
    >
      <span :class="ALERT_ICON[report.overall_status]" class="shrink-0" aria-hidden="true" />
      <span class="grow">{{ report.summary }}</span>
      <span
        class="i-lucide-chevron-down shrink-0 transition-transform"
        :class="{ 'rotate-180': open }"
        aria-hidden="true"
      />
    </CollapsibleTrigger>

    <CollapsibleContent class="collapsible-content">
      <ul class="flex flex-col gap-2 pt-3">
        <li
          v-for="(item, ii) in report.items"
          :key="ii"
          class="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2"
        >
          <div class="flex items-baseline justify-between gap-2">
            <span class="flex items-center gap-1.5 text-sm font-medium text-neutral-800">
              <span v-if="item.status" :class="[ITEM_ICON[item.status], ITEM_CLASS[item.status]]" class="shrink-0" aria-hidden="true" />
              {{ item.label }}
            </span>
            <span class="shrink-0 tabular-nums text-sm font-semibold text-neutral-700">
              {{ item.value
              }}<span v-if="item.unit" class="ml-0.5 text-xs font-normal text-neutral-500">{{ item.unit }}</span>
            </span>
          </div>
          <p v-if="item.detail" class="mt-1 text-xs text-neutral-500">
            {{ item.detail }}
          </p>
        </li>
      </ul>
    </CollapsibleContent>
  </CollapsibleRoot>
</template>

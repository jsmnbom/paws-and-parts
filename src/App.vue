<script setup lang="ts">
import { defineAsyncComponent, provide, ref, watch } from 'vue'
import { useDataConsent } from './composables/useDataConsent'
import { designWorkerKey, useDesignWorker } from './composables/useDesignWorker'
import { useToast } from './composables/useToast'
import { prefetchGenerator } from './lib/prefetch'

// Loaded with the first toast (reka's Toast is ~25 KB the gallery rarely needs),
// then kept mounted so later toasts and exit animations need no remount.
const Toaster = defineAsyncComponent(() => import('./components/ui/Toaster.vue'))
const { toasts } = useToast()
const toasterWanted = ref(false)
watch(() => toasts.value.length, (n) => {
  if (n)
    toasterWanted.value = true
}, { immediate: true })

// The one worker connection for the whole app. boot.ts has already started the
// SharedWorker (before this bundle even loaded); connecting here adopts its port.
// Provided down to every route via inject; the views never construct their own.
const worker = useDesignWorker()
provide(designWorkerKey, worker)

// …except on a connection that looks metered, where warming the engine unasked would
// spend ~17 MB of someone's phone plan. There we stay in `idle` — nothing fetched, the
// gallery still fully browsable — and Generator.vue does the asking if and when the
// user actually opens a design.
if (!useDataConsent().needsConsent.value)
  worker.connect()

// A ready engine means a design is likely next: fetch the generator meanwhile.
watch(worker.status, (s) => {
  if (s === 'ready')
    prefetchGenerator()
}, { immediate: true })
</script>

<template>
  <RouterView />
  <Toaster v-if="toasterWanted" />
</template>

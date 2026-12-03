<script setup lang="ts">
import { defineAsyncComponent, watch } from 'vue'
import { useRouter } from 'vue-router'
import BootProgress from '../components/BootProgress.vue'
import DataWarning from '../components/DataWarning.vue'
import { useDataConsent } from '../composables/useDataConsent'
import { injectDesignWorker } from '../composables/useDesignWorker'
import { getDesign, loadSource } from '../designs/manifest'

// One design's generator (`/m/:slug`). The engine is already booting from the app
// root; this selects the design and shows boot chrome until the engine is ready.
const props = defineProps<{ slug: string }>()

const router = useRouter()
const worker = injectDesignWorker()
const { status, bootStage, bootProgress, bootError } = worker

const AppContent = defineAsyncComponent(() => import('../components/AppContent.vue'))

const meta = () => getDesign(props.slug)

// Runs on a slug change and again once the engine is ready. An unknown slug
// bounces back to the gallery.
function select() {
  const design = meta()
  if (!design) {
    router.replace({ name: 'gallery' })
    return
  }
  if (status.value === 'ready')
    worker.selectDesign(design.slug, loadSource(design.slug))
}
watch(() => props.slug, select, { immediate: true })
watch(status, select)

// `idle` means App.vue held the engine back over data use: opening a design is
// where the download buys something, so ask here.
const { grant } = useDataConsent()
function acceptDownload() {
  grant()
  worker.connect()
}
</script>

<template>
  <!-- Declining returns to the gallery, which works without the engine. -->
  <div v-if="status === 'idle'" class="fixed inset-0 z-50">
    <DataWarning @accept="acceptDownload" @decline="router.push({ name: 'gallery' })" />
  </div>

  <div v-else-if="status === 'booting' || status === 'error'" class="fixed inset-0 z-50">
    <BootProgress :stage="bootStage" :progress="bootProgress" :error="bootError" />
  </div>

  <!-- AppContent shows its own loading state until the schema arrives. -->
  <Suspense v-else-if="meta()">
    <AppContent
      :key="slug"
      :worker="worker"
      :slug="slug"
      :design-name="meta()?.name ?? slug"
    />
  </Suspense>
</template>

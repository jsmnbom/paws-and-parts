<script setup lang="ts">
import type { DesignWorker } from '../composables/useDesignWorker'
import type { Params } from '../composables/useParams'
import { useMediaQuery } from '@vueuse/core'
import { defineAsyncComponent, ref } from 'vue'
import { useErrorToast } from '../composables/useErrorToast'
import { useParams } from '../composables/useParams'
import { usePresets } from '../composables/usePresets'
import { getDesign } from '../designs/manifest'
import { downloadUrl } from '../lib/download'
import ExportFooter from './ExportFooter.vue'
import GeneratorHeader from './GeneratorHeader.vue'
import ParamForm from './ParamForm.vue'
import PresetStrip from './PresetStrip.vue'
import PrintabilityPanel from './PrintabilityPanel.vue'
import SourcePanel from './SourcePanel.vue'
import Alert from './ui/Alert.vue'
import SplitPane from './ui/SplitPane.vue'

// One design's generator body: the form and the viewer. Keyed by slug, so each
// design starts clean; copes with the schema not having arrived yet.
const props = defineProps<{ worker: DesignWorker, slug: string, designName: string }>()

const Viewer = defineAsyncComponent(() => import('./Viewer.vue'))

const { schema, presets, presetLabel, shapes, buildStage, buildPending, fieldErrors, buildError, shapesStale, report, reloadError, reloading } = props.worker
const design = getDesign(props.slug)

// Matches SplitPane's `lg` breakpoint: the header sits in the form pane when wide,
// above both panes when stacked.
const isDesktop = useMediaQuery('(min-width: 1024px)')

const viewerRef = ref<{ captureScreenshot: () => Promise<string | null>, resetView: () => void } | null>(null)
const paramFormRef = ref<{ revealErrors: () => void } | null>(null)
const resetView = () => viewerRef.value?.resetView()
const showCode = ref(false)

const params = ref<Params>({})
const preset = usePresets({
  schema,
  presets,
  presetLabel,
  params,
  onApply: resetView,
})
const { changedFromDefaults, resetAll: resetParams, filename } = useParams({
  slug: props.slug,
  schema,
  params,
  onReplaced: preset.detect,
  onChange: p => props.worker.build(p),
  onRecenter: resetView,
})
const { activePreset, presetEdited, activeDescription, presetGroupLabel, applyPreset } = preset
const exportModel = (format: string, name: string) => props.worker.exportModel(format, params.value, name)

function resetAll() {
  resetParams()
  resetView()
}

useErrorToast(() => buildError.value, 'Build failed')
// An analysis that failed on its own: an error report with no findings (`Report.error`).
useErrorToast(
  () => report.value?.overall_status === 'error' && !report.value.items.length
    ? report.value.summary
    : null,
  'Analysis failed',
)

// Also the way to make a gallery thumbnail: rename the PNG to `thumb.png`.
async function saveScreenshot() {
  const dataUrl = await viewerRef.value?.captureScreenshot()
  if (dataUrl)
    downloadUrl(dataUrl, `${filename()}.png`)
}
</script>

<template>
  <!-- Stacked, SplitPane puts the viewer on top but keeps the DOM (and tab) order
       header → form → export → viewer. -->
  <div class="fixed inset-0 flex flex-col overflow-hidden">
    <GeneratorHeader
      v-if="!isDesktop"
      class="shrink-0"
      compact
      :design-name="designName"
      :experimental="design?.experimental ?? false"
      :has-shapes="!!shapes"
      :can-reset="changedFromDefaults"
      @screenshot="saveScreenshot"
      @open-code="showCode = true"
      @reset="resetAll"
    />

    <SplitPane
      storage-key="lab-layout" :default-size="24" :min-size="18" :max-size="44"
      start-class="bg-white" end-class="bg-neutral-100"
    >
      <template #start>
        <GeneratorHeader
          v-if="isDesktop"
          :design-name="designName"
          :experimental="design?.experimental ?? false"
          :has-shapes="!!shapes"
          @screenshot="saveScreenshot"
          @open-code="showCode = true"
        />

        <div class="relative flex min-h-0 grow flex-col">
          <div class="flex min-h-0 grow flex-col">
            <div class="min-h-0 grow overflow-y-auto px-5 py-5">
              <Alert
                v-if="reloadError" color="error" variant="subtle" icon="i-lucide-circle-alert"
                class="mb-5" title="Design failed to load"
              >
                <template #description>
                  <pre class="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-xs">{{ reloadError }}</pre>
                </template>
              </Alert>
              <div v-if="!schema" class="flex items-center gap-2 text-sm text-neutral-400">
                <span class="i-lucide-loader-circle size-4 shrink-0 animate-spin" />
                Loading design…
              </div>
              <template v-else>
                <PresetStrip
                  :presets="presets"
                  :label="presetLabel"
                  :active="activePreset"
                  :edited="presetEdited"
                  :description="activeDescription"
                  :can-reset="changedFromDefaults"
                  :flush="!reloadError"
                  @apply="applyPreset"
                  @reset="resetAll"
                />
                <ParamForm
                  ref="paramFormRef"
                  v-model="params"
                  :schema="schema"
                  :field-errors="fieldErrors"
                  :preset-group-label="presetGroupLabel"
                />
                <div v-if="report" class="mt-6 border-t border-neutral-200 pt-5">
                  <PrintabilityPanel :report="report" />
                </div>
              </template>
            </div>

            <ExportFooter
              :disabled="!schema"
              :links="design?.links ?? []"
              :filename="filename"
              :export-model="exportModel"
              @open-code="showCode = true"
            />
          </div>

          <SourcePanel v-model:open="showCode" :slug="slug" :source-url="design?.sourceUrl" :loading="reloading" />
        </div>
      </template>

      <template #end>
        <Suspense>
          <Viewer
            ref="viewerRef"
            :shapes="shapes"
            :build-stage="buildStage"
            :build-pending="buildPending"
            :stale="shapesStale"
            @show-error="paramFormRef?.revealErrors()"
          />
          <template #fallback>
            <div class="flex h-full items-center justify-center text-sm text-neutral-400">
              Loading viewer…
            </div>
          </template>
        </Suspense>
      </template>
    </SplitPane>
  </div>
</template>

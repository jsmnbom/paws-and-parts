import type { Shapes } from 'three-cad-viewer'
import type { InjectionKey, Ref } from 'vue'
import type {
  BuildStage,
  FieldError,
  JsonSchema,
  Preset,
  PrintabilityReport,
  WorkerRequest,
  WorkerResponse,
} from '../lib/protocol'
import { computed, inject, onScopeDispose, ref, shallowRef } from 'vue'
import { engineStartedAt, engineUnsupported, startEngine } from '../boot'
import { resolveSchema } from '../lib/resolveSchema'

/** `idle`: no SharedWorker yet (held back over data use); `connect()` leaves it. */
export type BootStatus = 'idle' | 'booting' | 'ready' | 'error'

/** The one engine + active-design bundle App.vue provides to the views. */
export type DesignWorker = ReturnType<typeof useDesignWorker>

export const designWorkerKey: InjectionKey<DesignWorker> = Symbol('designWorker')

export function injectDesignWorker(): DesignWorker {
  const worker = inject(designWorkerKey)
  if (!worker)
    throw new Error('designWorker not provided — App.vue must provide() it above <RouterView>.')
  return worker
}

// A change after a lull is a deliberate act and builds at once; one on the heels
// of another is part of a burst (a slider drag), where only where it lands matters.
const BUILD_IDLE_GAP_MS = 600
const BUILD_TRAILING_MS = 120
const RELOAD_DEBOUNCE_MS = 250

/** Typed read-only view of a ref the composable alone writes. */
function ro<T>(r: Ref<T>): Readonly<Ref<T>> {
  return r
}

/** State of the design currently selected; reset wholesale by `selectDesign`. */
function useDesignState() {
  const schema = ref<JsonSchema | null>(null)
  const presets = ref<Preset[]>([])
  const presetLabel = ref('Preset')
  const shapes = shallowRef<Shapes | null>(null)
  // The worker's current phase, or null when idle.
  const buildStage = ref<BuildStage | null>(null)
  // Set from the moment params change until a result lands, so the debounce
  // window reads as busy too.
  const buildPending = ref(false)
  const fieldErrors = ref<FieldError[]>([])
  // The latest build failed, so the viewer shows an older result.
  const shapesStale = ref(false)
  const report = ref<PrintabilityReport | null>(null)
  const reloadError = ref<string | null>(null)
  const reloading = ref(false)

  function clear() {
    schema.value = null
    presets.value = []
    presetLabel.value = 'Preset'
    shapes.value = null
    buildStage.value = null
    buildPending.value = false
    fieldErrors.value = []
    shapesStale.value = false
    report.value = null
    reloadError.value = null
    reloading.value = false
  }

  return {
    schema,
    presets,
    presetLabel,
    shapes,
    buildStage,
    buildPending,
    fieldErrors,
    shapesStale,
    report,
    reloadError,
    reloading,
    clear,
  }
}

export function useDesignWorker() {
  // --- Engine -------------------------------------------------------------- //
  const status = ref<BootStatus>('idle')
  const bootStage = ref('Starting…')
  const bootProgress = ref(0)
  const bootError = ref<string | null>(null)

  // No SharedWorker (module type) means no app: say so rather than show a blank screen.
  const unsupportedReason = engineUnsupported()
  if (unsupportedReason) {
    status.value = 'error'
    bootError.value = unsupportedReason
  }

  // Lifecycle milestones on the page console: the SharedWorker's own console is a
  // separate inspector context, so this is what a user's screenshot will show.
  let bootStart = 0
  // eslint-disable-next-line no-console
  const log = (...args: unknown[]) => console.info('[lab]', ...args)
  const fmtMs = (ms: number | undefined) => ms === undefined
    ? '—'
    : `${ms.toFixed(1)}ms`

  // Adopts the port boot.ts started at page load, or starts the worker now
  // ("Download and continue"). Idempotent.
  let port: MessagePort | null = null
  function connect() {
    if (port || status.value === 'error')
      return
    status.value = 'booting'
    log('connecting to worker…')
    try {
      port = startEngine()
      bootStart = engineStartedAt()
    }
    catch (err) {
      status.value = 'error'
      bootError.value = (err as Error).message
      return
    }
    port.onmessage = handleMessage
    port.start()
  }

  let nextId = 1
  let latestBuildId = 0
  // The build on screen, so frames can't render out of order.
  let shownBuildId = 0
  let latestReloadId = 0
  let buildTimer: ReturnType<typeof setTimeout> | null = null
  let reloadTimer: ReturnType<typeof setTimeout> | null = null
  const pendingExports = new Map<
    number,
    { resolve: (b: Uint8Array) => void, reject: (e: Error) => void }
  >()

  function send(msg: WorkerRequest, transfer?: Transferable[]) {
    port?.postMessage(msg, transfer ?? [])
  }

  // --- Active design ------------------------------------------------------- //
  const design = useDesignState()
  const { schema, presets, presetLabel, shapes, buildStage, buildPending, fieldErrors, shapesStale, report, reloadError, reloading } = design
  // A failure that belongs to no one field (geometry, a cross-field rule).
  const buildError = computed(() => fieldErrors.value.find(e => e.loc.length === 0)?.msg ?? null)

  function handleMessage(e: MessageEvent<WorkerResponse>) {
    const msg = e.data
    switch (msg.type) {
      case 'boot':
        bootStage.value = msg.stage
        bootProgress.value = msg.progress
        break
      case 'boot-error':
        log('boot FAILED:', msg.message.split('\n')[0])
        status.value = 'error'
        bootError.value = msg.message
        break
      case 'ready':
        // Warm, but no design yet: the active view selects one.
        log(`engine ready in ${((performance.now() - bootStart) / 1000).toFixed(1)}s`)
        status.value = 'ready'
        break
      case 'shapes':
        // Frames come in build order, so an older id is a bug, not a race: drop it.
        if (msg.id < shownBuildId)
          break
        try {
          shapes.value = JSON.parse(msg.data) as Shapes
          shownBuildId = msg.id
          shapesStale.value = false
        }
        catch (err) {
          console.error('Failed to parse shapes', err)
        }
        break
      case 'build-stage':
        if (msg.id === latestBuildId)
          buildStage.value = msg.stage
        break
      case 'build-result':
        if (msg.id === latestBuildId) {
          fieldErrors.value = msg.ok
            ? []
            : (msg.errors ?? [])
          report.value = msg.report ?? null
          shapesStale.value = !msg.ok && shapes.value !== null
          buildStage.value = null
          // A change made during this build is still waiting on its debounce.
          buildPending.value = buildTimer !== null
        }
        break
      case 'build-timing': {
        const cacheNote = msg.cacheHits || msg.cacheMisses
          ? `, sub-part cache ${msg.cacheHits ?? 0} hit / ${msg.cacheMisses ?? 0} miss`
          : ''
        log(
          `build ${msg.id}: geometry ${fmtMs(msg.geometryMs)}, `
          + `tessellate ${fmtMs(msg.tessellateMs)}, analyze ${fmtMs(msg.analyzeMs)}, `
          + `total ${fmtMs(msg.totalMs)}${cacheNote}`,
        )
        break
      }
      case 'build-cancelled':
        // Usually superseded by our own newer build, which keeps `buildPending`. If
        // it was still the latest, a design swap preempted it and nothing follows.
        log(`build ${msg.id} cancelled (superseded)`)
        if (msg.id === latestBuildId) {
          buildStage.value = null
          buildPending.value = buildTimer !== null
        }
        break
      case 'export-result': {
        const p = pendingExports.get(msg.id)
        if (p) {
          pendingExports.delete(msg.id)
          if (msg.bytes)
            p.resolve(msg.bytes)
          else p.reject(new Error(msg.error ?? 'Export failed'))
        }
        break
      }
      case 'log':
        // console.log, not debug: Chrome hides the Verbose level by default.
        if (msg.stream === 'stderr')
          console.warn('[py]', msg.text)
        // eslint-disable-next-line no-console
        else console.log('[py]', msg.text)
        break
      case 'design-reloaded': {
        // No id: a dev HMR reload. A superseded reply must not clobber current state.
        if (msg.id !== undefined && msg.id !== latestReloadId)
          break
        reloading.value = false
        if (msg.ok) {
          reloadError.value = null
          fieldErrors.value = []
          shapesStale.value = false
          // A new schema makes the active view (re)seed its params.
          schema.value = msg.schema
            ? resolveSchema(msg.schema)
            : null
          presets.value = msg.presets ?? []
          presetLabel.value = msg.presetLabel ?? 'Preset'
        }
        else {
          // Keep the last good schema on screen.
          reloadError.value = msg.error ?? 'Design failed to load.'
        }
        break
      }
      case 'reload':
        // Dev only: the worker closed itself because its code changed.
        location.reload()
        break
    }
  }

  /**
   * Request a build of `params`. Latest-wins the whole way down (this debounce,
   * the worker's queue, abandoning an overtaken build), so work in flight stays
   * capped whatever the user does to the form.
   */
  let lastChangeAt = 0
  function build(params: Record<string, unknown>) {
    if (status.value !== 'ready')
      return
    // A reactive proxy isn't structured-cloneable.
    const snapshot = { ...params }
    const now = performance.now()
    const idle = now - lastChangeAt > BUILD_IDLE_GAP_MS
    lastChangeAt = now
    buildPending.value = true

    const dispatch = () => {
      buildTimer = null
      latestBuildId = nextId++
      send({ type: 'build', id: latestBuildId, params: snapshot })
    }

    if (buildTimer)
      clearTimeout(buildTimer)
    if (idle)
      dispatch()
    else buildTimer = setTimeout(dispatch, BUILD_TRAILING_MS)
  }

  /** Debounced, latest-wins: the reply sets `schema`/`presets`, or `reloadError`. */
  function reloadDesign(source: string, slug: string) {
    if (status.value !== 'ready')
      return
    reloading.value = true
    if (reloadTimer)
      clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
      latestReloadId = nextId++
      send({
        type: 'reload-design',
        id: latestReloadId,
        source,
        slug,
      })
    }, RELOAD_DEBOUNCE_MS)
  }

  /**
   * Make `slug` the active design. The previous design's state is cleared at once
   * (its form must not seed the next one), and anything still in flight for it,
   * a build, a reload or an earlier selection's source, is dropped on arrival.
   */
  let selection = 0
  async function selectDesign(slug: string, source: string | Promise<string>) {
    const token = ++selection
    if (buildTimer)
      clearTimeout(buildTimer)
    if (reloadTimer)
      clearTimeout(reloadTimer)
    buildTimer = reloadTimer = null
    latestBuildId = 0
    latestReloadId = 0
    shownBuildId = nextId
    design.clear()

    let text: string
    try {
      text = await source
    }
    catch (err) {
      if (token === selection) {
        const why = err instanceof Error
          ? err.message
          : String(err)
        reloadError.value = `Could not load ${slug}/design.py: ${why}`
      }
      return
    }
    if (token === selection)
      reloadDesign(text, slug)
  }

  function exportModel(format: string, params: Record<string, unknown>, name: string): Promise<Uint8Array> {
    if (!port)
      return Promise.reject(new Error(bootError.value ?? 'The engine is not running.'))
    return new Promise((resolve, reject) => {
      const id = nextId++
      pendingExports.set(id, { resolve, reject })
      send({
        type: 'export',
        id,
        format,
        params: { ...params },
        name,
      })
    })
  }

  // Lets the shared worker drop this tab's state; it keeps running for other tabs.
  // `pagehide` covers tab close, which onScopeDispose doesn't.
  function disconnect() {
    if (!port)
      return
    port.postMessage({ type: 'disconnect' })
    port.close()
    port = null
  }
  window.addEventListener('pagehide', disconnect)

  onScopeDispose(() => {
    if (buildTimer)
      clearTimeout(buildTimer)
    if (reloadTimer)
      clearTimeout(reloadTimer)
    window.removeEventListener('pagehide', disconnect)
    disconnect()
  })

  return {
    // engine
    status: ro(status),
    bootStage: ro(bootStage),
    bootProgress: ro(bootProgress),
    bootError: ro(bootError),
    connect,
    exportModel,
    // active design
    schema: ro(schema),
    presets: ro(presets),
    presetLabel: ro(presetLabel),
    shapes: ro(shapes),
    buildStage: ro(buildStage),
    buildPending: ro(buildPending),
    fieldErrors: ro(fieldErrors),
    buildError,
    shapesStale: ro(shapesStale),
    report: ro(report),
    reloadError: ro(reloadError),
    reloading: ro(reloading),
    selectDesign,
    build,
  }
}

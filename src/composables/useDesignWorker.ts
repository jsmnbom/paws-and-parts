import type { Shapes } from 'three-cad-viewer'
import type { InjectionKey } from 'vue'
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
import { resolveSchema } from '../lib/resolveSchema'

/**
 * `idle` is the pre-boot state: the composable is live but no SharedWorker exists yet,
 * so not a byte of the ~17 MB CAD engine has been requested. `connect()` leaves it.
 */
export type BootStatus = 'idle' | 'booting' | 'ready' | 'error'

/** The reactive worker bundle App.vue provides to the views. */
export type DesignWorker = ReturnType<typeof useDesignWorker>

/** provide/inject key so App.vue can share the one worker with every route. */
export const designWorkerKey: InjectionKey<DesignWorker> = Symbol('designWorker')

/** Inject the shared worker inside a route component (App.vue provides it). */
export function injectDesignWorker(): DesignWorker {
  const worker = inject(designWorkerKey)
  if (!worker)
    throw new Error('designWorker not provided — App.vue must provide() it above <RouterView>.')
  return worker
}

// A change arriving more than this long after the previous one is a discrete
// action — a preset chip, a shape card, one deliberate nudge — and is built at
// once, so a click never feels like it hung. Anything closer together is part of
// a burst (dragging a slider, tapping a stepper) where only where it lands
// matters, and the trailing timer keeps resetting until the burst stops.
const BUILD_IDLE_GAP_MS = 600
const BUILD_TRAILING_MS = 120
const RELOAD_DEBOUNCE_MS = 250

export function useDesignWorker() {
  const status = ref<BootStatus>('idle')
  const bootStage = ref('Starting…')
  const bootProgress = ref(0)
  const bootError = ref<string | null>(null)

  const schema = ref<JsonSchema | null>(null)
  const presets = ref<Preset[]>([])
  // What the active design's presets vary ("Link shape"), for the picker's title.
  const presetLabel = ref('Preset')
  const shapes = shallowRef<Shapes | null>(null)
  // The phase the worker is in, or null when no build is running. Drives the
  // viewer's progress bar; see BuildStage in protocol.ts for why it's this coarse.
  const buildStage = ref<BuildStage | null>(null)
  // True from the moment params change until a result lands — so the debounce
  // window and the worker's queue both read as "busy", not as idle.
  const buildPending = ref(false)
  const fieldErrors = ref<FieldError[]>([])
  // A failure that belongs to no one field — a geometry error, a cross-field
  // rule — as one message, or null. Field-level errors sit next to their field.
  const buildError = computed(() => fieldErrors.value.find(e => e.loc.length === 0)?.msg ?? null)
  // The viewer still shows a previous build's result because the latest one
  // failed: true from a failed build until the next successful frame arrives.
  const shapesStale = ref(false)
  const report = ref<PrintabilityReport | null>(null)
  // The active design's source is exec'd in the worker; a compile/exec traceback
  // (from a bad Code-tab edit) lands here for the editor to surface inline.
  const reloadError = ref<string | null>(null)
  // True while a design swap is in flight (gallery open / Code edit) — the form
  // shows a loading state until the fresh schema arrives.
  const reloading = ref(false)

  // One SharedWorker backs every tab of the origin, so a second tab connects to
  // the already-booted Python instead of re-paying the boot. We
  // talk to it over its MessagePort. SharedWorker (module type) is Baseline; a
  // browser too old to have it can't run the app, so surface a clear message
  // instead of a blank screen (no dedicated-worker fallback).
  function unsupported(message: string) {
    status.value = 'error'
    bootError.value = message
    return {
      status,
      bootStage,
      bootProgress,
      bootError,
      schema,
      presets,
      presetLabel,
      shapes,
      buildStage,
      buildPending,
      fieldErrors,
      buildError,
      shapesStale,
      report,
      reloadError,
      reloading,
      connect: () => {},
      build: () => {},
      exportModel: () => Promise.reject(new Error('SharedWorker unsupported')),
      reloadDesign: () => {},
    }
  }

  if (typeof SharedWorker === 'undefined') {
    return unsupported('This app needs a current browser (SharedWorker support). Please update.')
  }
  // Milestone logging so a confused user can screenshot the console for us. Kept
  // to lifecycle events (not per-build) to avoid drowning the log. The worker is
  // a SharedWorker, whose own console lives in a separate inspector context — so
  // these page-thread logs are what actually shows up in a screenshot.
  let bootStart = 0
  // eslint-disable-next-line no-console
  const log = (...args: unknown[]) => console.info('[lab]', ...args)
  const fmtMs = (ms: number | undefined) => ms === undefined ? '—' : `${ms.toFixed(1)}ms`

  // Nothing is fetched until this is called. Constructing the SharedWorker is what
  // kicks off the multi-megabyte kernel download, so it's deliberately *not* a side
  // effect of calling the composable — App.vue decides when (see useDataConsent).
  // Idempotent: repeat calls (a second tab, an accepted prompt after a retry) no-op.
  let port: MessagePort | null = null
  function connect() {
    if (port || status.value === 'error')
      return
    bootStart = performance.now()
    status.value = 'booting'
    log('connecting to worker…')
    try {
      const sw = new SharedWorker(new URL('../worker/pyodide.worker.ts', import.meta.url), {
        type: 'module',
      })
      port = sw.port
      port.onmessage = handleMessage
      port.start()
    }
    catch {
      // Has SharedWorker but rejects module workers — same "please update" path.
      status.value = 'error'
      bootError.value = 'This app needs a current browser (module SharedWorker support). Please update.'
    }
  }

  let nextId = 1
  let latestBuildId = 0
  // The build whose geometry is currently on screen, so a frame can't be
  // rendered out of order (see the `shapes` case).
  let shownBuildId = 0
  let latestReloadId = 0
  let buildTimer: ReturnType<typeof setTimeout> | null = null
  let reloadTimer: ReturnType<typeof setTimeout> | null = null
  const pendingExports = new Map<
    number,
    { resolve: (b: Uint8Array) => void, reject: (e: Error) => void, format: string }
  >()

  function send(msg: WorkerRequest, transfer?: Transferable[]) {
    port?.postMessage(msg, transfer ?? [])
  }

  function handleMessage(e: MessageEvent<WorkerResponse>) {
    const msg = e.data
    switch (msg.type) {
      case 'boot':
        bootStage.value = msg.stage
        bootProgress.value = msg.progress
        break
      case 'boot-error':
        // First line only — the full trace is on screen and in bootError.
        log('boot FAILED:', msg.message.split('\n')[0])
        status.value = 'error'
        bootError.value = msg.message
        break
      case 'ready':
        // The engine is warm; no design is loaded yet (the active view selects one
        // by slug via reloadDesign, whose reply carries the schema).
        log(`engine ready in ${((performance.now() - bootStart) / 1000).toFixed(1)}s`)
        status.value = 'ready'
        break
      case 'shapes':
        // ocp-tessellate already emits the nested-array Shapes tree that
        // three-cad-viewer.render() consumes directly — just parse it. Frames
        // arrive in build order (the worker runs one build at a time and skips
        // tessellating a superseded one), so an out-of-order id would mean a bug
        // rather than a race — drop it rather than render backwards.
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
          fieldErrors.value = msg.ok ? [] : (msg.errors ?? [])
          report.value = msg.report ?? null
          // Nothing to be stale about before the first frame.
          shapesStale.value = !msg.ok && shapes.value !== null
          buildStage.value = null
          // A change that landed while this build ran is still waiting on its
          // debounce, so the form isn't settled yet even though a result arrived.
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
        // The worker gave up on a build partway through. Normally we superseded
        // it ourselves, and `buildPending` stays set through the successor — from
        // the user's side nothing has finished. If it was still our latest, a
        // design swap preempted it instead and no successor is coming.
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
        // Surface Python stdout/stderr for debugging. Use console.log (not
        // console.debug) for stdout — Chrome hides the Verbose level by default,
        // so debug-level prints never show up.
        // eslint-disable-next-line no-console
        (msg.stream === 'stderr' ? console.warn : console.log)('[py]', msg.text)
        break
      case 'design-reloaded': {
        // Reply to a reloadDesign request (gallery open or Code-tab edit) or a dev
        // HMR reload (no id). A stale reply (superseded by a newer reload) is
        // ignored so an out-of-order success/failure can't clobber current state.
        if (msg.id !== undefined && msg.id !== latestReloadId)
          break
        reloading.value = false
        if (msg.ok) {
          // Dereference pydantic's `$ref`/`$defs` into the flat schema the form
          // renderer reads (see resolveSchema). Updating `schema` drives the
          // active view to (re)seed params, preserving existing values.
          reloadError.value = null
          // The previous design's build state says nothing about this one.
          fieldErrors.value = []
          shapesStale.value = false
          schema.value = msg.schema ? resolveSchema(msg.schema) : null
          presets.value = msg.presets ?? []
          presetLabel.value = msg.presetLabel ?? 'Preset'
        }
        else {
          // Keep the last-good schema on screen; surface the traceback inline.
          reloadError.value = msg.error ?? 'Design failed to load.'
        }
        break
      }
      case 'reload':
        // Dev-only: the SharedWorker is closing itself because its code changed
        // (HMR). Reload onto fresh code; the reload spawns a new worker.
        location.reload()
        break
    }
  }

  /**
   * Request a build of `params`. Latest-wins the whole way down: this debounces
   * bursts, the worker keeps only our newest request, and a build the newest one
   * overtook is abandoned mid-flight — so the amount of work in progress is
   * capped at what the machine can actually keep up with, whatever the user does
   * to the form.
   *
   * The debounce is asymmetric on purpose. A change that follows a lull is a
   * deliberate act and goes out immediately; a change on the heels of another is
   * part of a burst, and only where the burst settles is worth building.
   */
  let lastChangeAt = 0
  function build(params: Record<string, unknown>) {
    if (status.value !== 'ready')
      return
    // Snapshot to a plain object: a Vue reactive proxy isn't structured-cloneable.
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

  /**
   * Debounced, latest-wins design swap. `source` is a `design.py` (a bundled
   * design's source on gallery-open, or the Code editor's contents). Its reply
   * updates `schema`/`presets` on success or `reloadError` on failure.
   */
  function reloadDesign(source: string, slug: string) {
    if (status.value !== 'ready')
      return
    reloading.value = true
    if (reloadTimer)
      clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
      latestReloadId = nextId++
      send({ type: 'reload-design', id: latestReloadId, source, slug })
    }, RELOAD_DEBOUNCE_MS)
  }

  function exportModel(format: string, params: Record<string, unknown>, name: string): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const id = nextId++
      pendingExports.set(id, { resolve, reject, format })
      send({ type: 'export', id, format, params: { ...params }, name })
    })
  }

  // Tell the shared worker to drop this tab's per-port state and close our port.
  // The worker keeps running for other tabs (the browser tears it down once the
  // last port closes). `pagehide` covers tab close / navigation, which does not
  // trigger onScopeDispose. No-ops when we never connected (consent declined).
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
    status,
    bootStage,
    bootProgress,
    bootError,
    schema,
    presets,
    presetLabel,
    shapes,
    buildStage,
    buildPending,
    fieldErrors,
    buildError,
    shapesStale,
    report,
    reloadError,
    reloading,
    connect,
    build,
    exportModel,
    reloadDesign,
  }
}

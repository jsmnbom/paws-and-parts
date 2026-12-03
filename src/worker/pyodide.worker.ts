/// <reference lib="webworker" />
//
// Pyodide worker: loads the CAD stack once, then serves build / export requests.
// Keeping the CAD kernel (hundreds of ms per build) off the main thread keeps the form and
// viewer responsive. Geometry is tessellated by ocp-tessellate inside Python and
// posted to the main thread as a "shapes" message (a plain-JSON Shapes tree).
//
// Runs as a **SharedWorker**: one Python interpreter serves every tab of the
// origin, so a second tab connects to the already-booted backend instead of
// re-paying the boot. Each tab is a MessagePort (`connect`
// below); requests/responses route per port — port identity is implicit in the
// per-connection `port.onmessage` closure, so no sender ids are needed.

import type { BootManifest } from 'virtual:boot-manifest'
import type {
  BuildResult,
  BuildStage,
  JsonSchema,
  Preset,
  WorkerRequest,
  WorkerResponse,
} from '../lib/protocol'
import BOOT_INPUTS_HASH from 'virtual:boot-inputs-hash'
import BAKED_MANIFEST from 'virtual:boot-manifest'
import labStubsSrc from '../python/lab_stubs.py?raw'
import lazyImportsSrc from '../python/lazy_imports.py?raw'
import protoSrc from '../python/proto.py?raw'
import runtimeSrc from '../python/runtime.py?raw'

const PYODIDE_VERSION = 'v314.0.7'
const PYODIDE_INDEX_URL = `https://cdn.jsdelivr.net/pyodide/${PYODIDE_VERSION}/full/`

let pyodide: any = null
let busy = false
// Per-tab build coalescing: each port keeps only its latest pending build.
const pendingBuilds = new Map<MessagePort, { id: number, params: unknown }>()
const exportQueue: { port: MessagePort, id: number, format: string, params: unknown, name: string }[] = []
// The port and id of the build running right now, so host_bridge's shapes
// message (emitted from inside the tessellate phase) reaches the correct tab and
// is attributable to the build that produced it. Set around runBuild only.
let currentBuildPort: MessagePort | null = null
let currentBuildId = 0
// Pending design swap, processed with top priority so the new design is live
// before the next build runs. Carries the requesting port + id when it came from
// a `reload-design` request (reply routes back there); `port: null` marks a dev
// HMR reload (broadcast to all tabs, no id). Latest-wins.
let pendingReload:
  | { source: string, port: MessagePort | null, id?: number }
  | null = null

// Every connected tab. `post` targets one port; `broadcast` fans out to all
// (used for boot progress, which is shared across tabs).
const ports = new Set<MessagePort>()

// Cached so a tab that connects *after* boot can be caught up immediately
// instead of watching a boot it missed. Updated as boot progresses.
type BootState
  = | { kind: 'booting', stage: string, progress: number }
    | { kind: 'ready', msg: WorkerResponse }
    | { kind: 'error', message: string }
let bootState: BootState = { kind: 'booting', stage: 'Starting…', progress: 0 }

function post(port: MessagePort, msg: WorkerResponse, transfer?: Transferable[]) {
  port.postMessage(msg, transfer ?? [])
}

function broadcast(msg: WorkerResponse) {
  for (const p of ports) p.postMessage(msg, [])
}

function boot(stage: string, progress: number) {
  bootState = { kind: 'booting', stage, progress }
  broadcast({ type: 'boot', stage, progress })
}

// --- Timing marks ---------------------------------------------------------- //
//
// Every boot stage, design reload and build phase is a User Timing measure
// (`lab:<name>`), so a profile of this worker (Firefox Profiler's marker chart,
// Chrome's Performance panel "Timings" track) shows which stage each sample
// belongs to. Python is opaque to a JS profiler, so Python measures from its
// side too, over `host_bridge.measure`: the slow imports inside `import build123d`
// are timed by IMPORT_TIMING_ON below, and nest under that stage.

// The boot stages' durations, for the one-line summary logged once ready; null
// afterwards, so later spans (reloads, builds) aren't collected.
let bootSpans: string[] | null = []

function measure(name: string, start: number, end: number = performance.now(), summarize = false) {
  performance.measure(`lab:${name}`, { start, end })
  if (summarize)
    bootSpans?.push(`${name} ${((end - start) / 1000).toFixed(2)}s`)
}

async function span<T>(name: string, fn: () => T | Promise<T>): Promise<T> {
  const start = performance.now()
  try {
    return await fn()
  }
  finally {
    measure(name, start, performance.now(), true)
  }
}

// Wraps `builtins.__import__` for the duration of the boot imports: an absolute
// import of a module not loaded yet that takes >= 20 ms becomes an
// `lab:import <name>` measure (inclusive, so they nest). Already-imported and
// relative imports go straight through.
const IMPORT_TIMING_ON = `
import builtins, sys, host_bridge
from js import performance as _perf
_import = builtins.__import__
def _timed_import(name, globals=None, locals=None, fromlist=(), level=0):
    if level or name in sys.modules:
        return _import(name, globals, locals, fromlist, level)
    t0 = _perf.now()
    try:
        return _import(name, globals, locals, fromlist, level)
    finally:
        t1 = _perf.now()
        if t1 - t0 >= 20:
            host_bridge.measure("import " + name, t0, t1)
builtins.__import__ = _timed_import
`
const IMPORT_TIMING_OFF = 'builtins.__import__ = _import\ndel _timed_import, _import, _perf\n'

// Everything Python boots from is made ahead of time by scripts/gen-boot-assets.mjs
// (`pnpm gen:boot`) and served from public/boot/:
//   snapshot.bin   a memory snapshot of the bare interpreter, the stdlib our boot
//                  uses already imported, which loadPyodide restores
//   site.bin       all of site-packages in one file (see restoreSite)
//   wasm/          the compiled modules (the kernel, numpy, pydantic_core)
// each named by a hash of its contents, and public/boot.json, the manifest that
// lists the current names, the Pyodide version and a hash of what they were made
// from. The manifest is baked into this bundle at build time (virtual:boot-manifest),
// so every asset request can start on the first tick. Nothing is installed at boot,
// and there is no slower path without these files.
const BOOT_ASSETS_URL = new URL(`${import.meta.env.BASE_URL}boot/`, globalThis.location.origin).href

const REGENERATE = 'Run `pnpm gen:boot` and reload.'

async function fetchBootAsset(name: string): Promise<Response> {
  const res = await fetch(`${BOOT_ASSETS_URL}${name}`)
  // A dev server answers a missing file with index.html, status 200.
  if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html'))
    throw new Error(`Boot asset boot/${name} is missing. ${REGENERATE}`)
  return res
}

async function fetchBootBytes(name: string): Promise<Uint8Array> {
  return new Uint8Array(await (await fetchBootAsset(name)).arrayBuffer())
}

// The build already refuses mismatches (vite.config.ts); these are cheap asserts for dev.
function bootManifest(): BootManifest {
  const manifest = BAKED_MANIFEST
  if (!manifest)
    throw new Error(`Boot asset boot.json is missing. ${REGENERATE}`)
  // Bytecode and the snapshot are specific to one Pyodide release.
  if (`v${manifest.pyodide}` !== PYODIDE_VERSION)
    throw new Error(`Boot assets are for Pyodide ${manifest.pyodide}, the worker loads ${PYODIDE_VERSION}. ${REGENERATE}`)
  // The image bakes in the wheels and the mocks: after a change to either (or to
  // the generator) it would silently be the old ones.
  if (manifest.inputs !== BOOT_INPUTS_HASH)
    throw new Error(`Boot assets are out of date (made from inputs ${manifest.inputs}, now ${BOOT_INPUTS_HASH}). ${REGENERATE}`)
  return manifest
}

/**
 * Lay the site-packages image down: u32 header length, a JSON header
 * `{dirs, files: [path, size][]}`, then every file's contents end to end. Each file
 * becomes a view into the one buffer (`canOwn`), so nothing is copied or unpacked.
 */
function restoreSite(image: Uint8Array): void {
  const headerSize = new DataView(image.buffer, image.byteOffset).getUint32(0, true)
  const header: { dirs: string[], files: [string, number][] } = JSON.parse(new TextDecoder().decode(image.subarray(4, 4 + headerSize)))
  for (const dir of header.dirs)
    pyodide.FS.mkdirTree(dir)
  let offset = 4 + headerSize
  for (const [path, size] of header.files) {
    pyodide.FS.writeFile(path, image.subarray(offset, offset + size), { canOwn: true })
    offset += size
  }
}

async function initialize(): Promise<void> {
  const bootStart = performance.now()
  boot('Loading Python runtime…', 0.05)
  const manifest = bootManifest()
  // The compiled modules. Inside a wheel they could only be compiled from bytes,
  // on this thread, every boot. Served as files they compile as they stream in,
  // off this thread, while Python starts — and the browser can keep the compiled
  // code for next time.
  const wasmStart = performance.now()
  const wasmModules: Promise<(WebAssembly.Module | null)[]> = Promise.all(manifest.wasm.map(({ file }) =>
    WebAssembly.compileStreaming(fetch(`${BOOT_ASSETS_URL}${file}`)).catch((err) => {
      console.warn(`[lab] ${file} could not be stream-compiled, loading it as a file:`, err)
      return null
    }),
  ))
    .then((modules) => {
      measure('compile wasm (streamed, in parallel)', wasmStart, performance.now(), true)
      return modules
    })
  const sitePromise = fetchBootBytes(manifest.image)
  sitePromise.catch(() => {}) // awaited below; don't report it as unhandled meanwhile
  const [mod, snapshot] = await Promise.all([
    span('fetch pyodide.mjs', () => import(/* @vite-ignore */ `${PYODIDE_INDEX_URL}pyodide.mjs`)),
    span('fetch snapshot', () => fetchBootBytes(manifest.snapshot)),
  ])
  try {
    pyodide = await span('loadPyodide (snapshot)', () => mod.loadPyodide({ indexURL: PYODIDE_INDEX_URL, _loadSnapshot: snapshot }))
    // Everything the snapshot's interpreter did is shared by every visitor,
    // including the seed `random` took when it was imported: take a fresh one.
    pyodide.runPython('import sys\nif "random" in sys.modules:\n    import random\n    random.seed()\n')
  }
  catch (err) {
    // E.g. a snapshot made by a different Pyodide build (it checks a build id).
    console.warn('[lab] memory snapshot unusable, booting without it:', err)
    pyodide = await span('loadPyodide', () => mod.loadPyodide({ indexURL: PYODIDE_INDEX_URL }))
  }

  pyodide.setStdout({
    batched: (text: string) => broadcast({ type: 'log', stream: 'stdout', text }),
  })
  pyodide.setStderr({
    batched: (text: string) => broadcast({ type: 'log', stream: 'stderr', text }),
  })

  boot('Loading Python packages…', 0.15)
  const site = await span('fetch site image', () => sitePromise)
  await span('restore site-packages', () => restoreSite(site))

  // Bridge: Python (runtime.py's show()) calls builtins.send_data_to_js(payload,
  // "DATA") to hand the tessellated Shapes JSON straight to the main thread.
  // Shapes are produced *during* a build (build_and_show calls show()), so they
  // belong to whichever tab's build is currently running. The scheduler runs one
  // Python call at a time, so `currentBuildPort` is unambiguous while set.
  pyodide.registerJsModule('host_bridge', {
    send_data_to_js(data: string, msgType: string): void {
      if (msgType === 'DATA' && currentBuildPort)
        post(currentBuildPort, { type: 'shapes', id: currentBuildId, data })
    },
    measure,
  })
  await pyodide.runPythonAsync(
    'import builtins, host_bridge\nbuiltins.send_data_to_js = host_bridge.send_data_to_js\n',
  )

  boot('Loading CAD kernel (nanocct)…', 0.25)
  // The stub modules in the image import lab_stubs, and so does lazy_imports.py, so it
  // must be a real importable module (home dir is on sys.path, as for proto).
  pyodide.FS.writeFile('/home/pyodide/lab_stubs.py', new TextEncoder().encode(labStubsSrc))
  await span('lazy imports', () => pyodide.runPythonAsync(lazyImportsSrc))
  // Hand Emscripten each stream-compiled module as an already-loaded library under
  // the path its wheel would have installed it to, in the order the wheels would
  // have loaded them. Python's import system still looks for the file, and the
  // empty one in the image will do: Emscripten answers the dlopen from its table.
  // A module that could not be prepared gets its real bytes there instead, and
  // loads the ordinary way when it is imported.
  await span('instantiate wasm', async () => {
    const em = pyodide._module
    const modules = await wasmModules
    for (const [i, { file, path }] of manifest.wasm.entries()) {
      try {
        if (!modules[i])
          throw new Error('not compiled')
        em.preloadedWasm[path] = await em.loadWebAssemblyModule(modules[i], { loadAsync: true, nodelete: true }, path, {})
      }
      catch (err) {
        console.warn(`[lab] ${file} not preloaded, loading it as a file:`, err)
        pyodide.FS.writeFile(path, await fetchBootBytes(file))
      }
    }
  })

  // import build123d runs actual import logic for the build123d + nanocct and is the
  // slowest part of the boot process
  boot('Loading build123d…', 0.5)
  await pyodide.runPythonAsync(IMPORT_TIMING_ON)
  await span('import build123d', () => pyodide.runPythonAsync('import build123d'))

  boot('Preparing viewer bridge…', 0.9)
  // A model module pulls its shared form/preview helpers in with `from proto
  // import …`. Unlike the other assets (exec'd straight into the global
  // namespace), proto must therefore exist as a real importable module. Write it
  // to Pyodide's home dir, which is on sys.path — mirroring how proto.py sits next
  // to a model.py on sys.path natively. It imports build123d/pydantic, so this
  // must follow install. runtime.py boots *without* a design (ActiveDesign =
  // None); the main thread selects one by slug via `reload-design`.
  pyodide.FS.writeFile('/home/pyodide/proto.py', new TextEncoder().encode(protoSrc))
  await span('runtime.py', () => pyodide.runPythonAsync(runtimeSrc))
  await pyodide.runPythonAsync(IMPORT_TIMING_OFF)

  measure('boot', bootStart)
  broadcast({ type: 'log', stream: 'stdout', text: `boot ${((performance.now() - bootStart) / 1000).toFixed(2)}s: ${bootSpans!.join(', ')}` })
  bootSpans = null

  boot('Ready', 1.0)
  const readyMsg: WorkerResponse = { type: 'ready' }
  bootState = { kind: 'ready', msg: readyMsg }
  broadcast(readyMsg)
}

// --- A build, in cancellable phases --------------------------------------- //
//
// runtime.py splits a build into three calls (geometry -> tessellate ->
// analyze). Python holds this worker's event loop for the whole of each one, so
// the gaps between them are the only moments a queued port message can be
// delivered — and therefore the only place a build can be given up on. Neither
// phase can be interrupted from the outside: the kernel's C++ calls have no interrupt
// points, and CPython's own would need a SharedArrayBuffer (cross-origin
// isolation) we don't have.

/** Hand the event loop a macrotask, so port messages queued behind us land. */
function yieldToMessages(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0))
}

/**
 * Whether the build in flight is already out of date — this tab has queued newer
 * params, or a design swap is waiting (which would invalidate any build). Only
 * meaningful right after `yieldToMessages`, since nothing can arrive otherwise.
 */
function superseded(port: MessagePort): boolean {
  return pendingBuilds.has(port) || pendingReload !== null
}

/**
 * Run one build through its phases, posting a `build-stage` at each boundary and
 * bailing out (`build-cancelled`) as soon as the result stops being wanted. A
 * cancelled build produces no shapes at all: the newer params are one geometry
 * pass away, so the viewer holding its last good frame beats showing one the user
 * has already scrolled past.
 */
async function runBuild(port: MessagePort, id: number, params: unknown): Promise<void> {
  const stage = (s: BuildStage) => post(port, { type: 'build-stage', id, stage: s })
  const py = (expr: string) => pyodide.runPythonAsync(expr) as Promise<string>

  // Per-phase timing, sent to the main thread (not logged here) — the worker's
  // own console is a separate inspector context a page-thread screenshot won't
  // show, but useDesignWorker's `log` does.
  const start = performance.now()
  const times: { geometryMs?: number, tessellateMs?: number, analyzeMs?: number } = {}
  let cache: { cacheHits?: number, cacheMisses?: number } = {}
  const timed = async <T>(phase: keyof typeof times, fn: () => Promise<T>): Promise<T> => {
    const t0 = performance.now()
    try {
      return await fn()
    }
    finally {
      times[phase] = performance.now() - t0
      measure(`build ${phase.replace('Ms', '')}`, t0)
    }
  }
  const postTimes = () => post(port, {
    type: 'build-timing',
    id,
    ...times,
    ...cache,
    totalMs: performance.now() - start,
  })

  const abandon = async () => {
    await py('build_abandon()')
    postTimes()
    post(port, { type: 'build-cancelled', id })
  }

  stage('building')
  pyodide.globals.set('_params_json', JSON.stringify(params))
  const built = JSON.parse(await timed('geometryMs', () => py('build_geometry(_params_json)'))) as BuildResult
  if (built.memo)
    cache = { cacheHits: built.memo.hits, cacheMisses: built.memo.misses }
  if (!built.ok) {
    postTimes()
    post(port, {
      type: 'build-result',
      id,
      ok: built.ok,
      errors: built.errors,
    })
    return
  }

  await yieldToMessages()
  if (superseded(port))
    return abandon()

  stage('tessellating')
  await timed('tessellateMs', () => py('build_tessellate()')) // posts the shapes tree over the host bridge

  await yieldToMessages()
  if (superseded(port))
    return abandon()

  stage('analyzing')
  const result = JSON.parse(await timed('analyzeMs', () => py('build_analyze()'))) as BuildResult
  postTimes()
  post(port, { type: 'build-result', id, ...result })
}

// Re-exec a design source into the running interpreter and hand back the fresh
// schema/presets — no Pyodide reboot. Drives gallery design-selection, the Code
// tab, and dev HMR. Runs through the scheduler so it can't interleave with an
// in-flight build. A bad source resolves to `{ ok: false, error }` (Python
// traceback) rather than throwing; the previous design stays active.
async function doReloadDesign(
  source: string,
): Promise<{
  ok: boolean
  schema?: unknown
  presets?: unknown
  preset_label?: string
  error?: string
}> {
  pyodide.globals.set('_design_src', source)
  const resultStr: string = await span('reload design', () => pyodide.runPythonAsync('reload_design(_design_src)'))
  return JSON.parse(resultStr)
}

async function doExport(params: unknown, format: string, name: string): Promise<Uint8Array> {
  pyodide.globals.set('_params_json', JSON.stringify(params))
  pyodide.globals.set('_fmt', format)
  pyodide.globals.set('_name', name)
  const res = await pyodide.runPythonAsync('export_bytes(_params_json, _fmt, _name)')
  // Python `bytes` may arrive as a PyProxy or an already-converted Uint8Array.
  if (res && typeof res.toJs === 'function') {
    const bytes: Uint8Array = res.toJs()
    res.destroy()
    return bytes
  }
  return res as Uint8Array
}

// --- Scheduler: one Python call at a time. Builds coalesce to latest-wins, and
//     a build that a newer one has overtaken is abandoned at its next phase
//     boundary (see runBuild); exports are queued FIFO so every click gets a
//     response. Work is tagged with its originating port so responses route back
//     to the right tab; two active tabs simply serialize through the one
//     interpreter. ------------------------------------------------------- //

function schedule() {
  if (busy || !pyodide)
    return
  if (pendingReload !== null) {
    const { source, port: replyPort, id } = pendingReload
    pendingReload = null
    busy = true
    doReloadDesign(source)
      .then((res) => {
        const msg: WorkerResponse = res.ok
          ? {
              type: 'design-reloaded',
              id,
              ok: true,
              schema: res.schema as JsonSchema,
              presets: (res.presets as Preset[]) ?? [],
              presetLabel: res.preset_label,
            }
          : {
              type: 'design-reloaded',
              id,
              ok: false,
              error: res.error,
            }
        // A reload-design *request* replies to its originating tab; a dev HMR
        // reload (no port) broadcasts so every tab re-renders.
        if (replyPort)
          post(replyPort, msg)
        else broadcast(msg)
      })
      .catch(err => broadcast({ type: 'log', stream: 'stderr', text: `design reload failed: ${err?.message ?? err}` }))
      .finally(() => {
        busy = false
        schedule()
      })
    return
  }
  const nextBuild = pendingBuilds.entries().next()
  if (!nextBuild.done) {
    const [port, req] = nextBuild.value
    pendingBuilds.delete(port)
    busy = true
    currentBuildPort = port
    currentBuildId = req.id
    runBuild(port, req.id, req.params)
      .catch(async (err) => {
        // A phase threw. Drop whatever it staged so the next build starts clean,
        // then report — the form has nowhere else to learn the build died.
        await pyodide.runPythonAsync('build_abandon()').catch(() => {})
        post(port, {
          type: 'build-result',
          id: req.id,
          ok: false,
          errors: [
            {
              loc: [],
              msg: String(err?.message ?? err),
              type: 'worker_error',
            },
          ],
        })
      })
      .finally(() => {
        currentBuildPort = null
        busy = false
        schedule()
      })
    return
  }
  const exp = exportQueue.shift()
  if (exp) {
    busy = true
    doExport(exp.params, exp.format, exp.name)
      .then(bytes =>
        post(exp.port, {
          type: 'export-result',
          id: exp.id,
          format: exp.format,
          bytes,
        }, [bytes.buffer]),
      )
      .catch(err =>
        post(exp.port, {
          type: 'export-result',
          id: exp.id,
          format: exp.format,
          error: String(err?.message ?? err),
        }),
      )
      .finally(() => {
        busy = false
        schedule()
      })
  }
}

// Drop a departed tab's port and any of its queued work. Python keeps running
// for the other tabs; the browser tears the SharedWorker down once the last
// port closes. An in-flight build for this port still completes but its
// response posts to a now-dead port (harmlessly dropped).
function cleanupPort(port: MessagePort) {
  ports.delete(port)
  pendingBuilds.delete(port)
  for (let i = exportQueue.length - 1; i >= 0; i--) {
    if (exportQueue[i].port === port)
      exportQueue.splice(i, 1)
  }
}

// A new tab connected. Register it, catch it up on boot state (so a late joiner
// isn't stuck watching a boot it missed), then serve its requests.
function connect(port: MessagePort) {
  ports.add(port)
  port.start()

  if (bootState.kind === 'ready') {
    // Finish this tab's progress bar, then hand over the cached schema/presets.
    post(port, { type: 'boot', stage: 'Ready', progress: 1 })
    post(port, bootState.msg)
  }
  else if (bootState.kind === 'error') {
    post(port, { type: 'boot-error', message: bootState.message })
  }
  else {
    post(port, { type: 'boot', stage: bootState.stage, progress: bootState.progress })
  }

  port.onmessage = (e: MessageEvent<WorkerRequest>) => {
    const msg = e.data
    switch (msg.type) {
      case 'build':
        pendingBuilds.set(port, { id: msg.id, params: msg.params }) // coalesce: keep only latest
        schedule()
        break
      case 'export':
        exportQueue.push({
          port,
          id: msg.id,
          format: msg.format,
          params: msg.params,
          name: msg.name,
        })
        schedule()
        break
      case 'reload-design':
        // Latest-wins design swap (a newer request supersedes a queued one). The
        // `slug` rides along for the main-thread HMR bridge; the worker keys only
        // on the source it's handed.
        pendingReload = { source: msg.source, port, id: msg.id }
        schedule()
        break
      case 'disconnect':
        cleanupPort(port)
        break
    }
  }
}

(globalThis as unknown as SharedWorkerGlobalScope).onconnect = (e: MessageEvent) => {
  connect(e.ports[0])
}

initialize().catch((err) => {
  console.error('Pyodide worker failed to initialize:', err)
  bootState = {
    kind: 'error',
    message: formatBootError(err),
  }
  broadcast({ type: 'boot-error', message: bootState.message })
})

// Assemble the fullest description we can for the boot-error screen. `.stack`
// usually already includes the message, but not always (some WASM traps and
// PythonErrors put the human-readable part on `.message` only), so lead with the
// message and append the stack when it adds anything beyond it.
function formatBootError(err: unknown): string {
  if (err == null)
    return 'Unknown error'
  if (typeof err !== 'object')
    return String(err)
  const e = err as { name?: string, message?: string, stack?: string }
  const message = [e.name, e.message].filter(Boolean).join(': ')
  const stack = e.stack ?? ''
  if (stack && !stack.includes(e.message ?? '\0'))
    return [message, stack].filter(Boolean).join('\n\n')
  return stack || message || String(err)
}

// Dev only: a SharedWorker survives page reloads, so after editing worker or
// Python code it would keep serving stale code until every tab closes. On an HMR
// update, tell tabs to reload and close ourselves — the next `new SharedWorker`
// then spawns a fresh instance on the new (no-cache, dev) code. Tree-shaken from
// production builds (`import.meta.hot` is statically undefined there).
if (import.meta.hot) {
  // Design sources (src/designs/<slug>/design.py) are no longer in *this*
  // worker's import graph — the main thread's manifest owns them. Editing one
  // triggers a normal Vite reload on the page; because the SharedWorker survives
  // page reloads, the page reconnects to the *already-booted* backend (no Pyodide
  // reboot) and the Generator re-selects the fresh source via `reload-design`.
  //
  // Any change to code that *is* in the worker graph (worker code,
  // proto/runtime/lazy_imports.py) still needs a fresh interpreter — full reload.
  import.meta.hot.accept(() => {
    broadcast({ type: 'reload' });
    (globalThis as unknown as SharedWorkerGlobalScope).close()
  })
}

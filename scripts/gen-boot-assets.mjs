// Generates everything the worker boots Python from, into public/boot/:
//
//   site.bin       All of site-packages in one file: every wheel listed in
//                  src/python/wheels.py plus Pyodide's own numpy and pydantic,
//                  unpacked, compiled to bytecode and trimmed, and the stand-in
//                  modules from src/python/mocks.py. Pyodide's filesystem is in
//                  memory and starts empty, so the worker lays this down at every
//                  boot instead of installing anything.
//   wasm/          Each compiled module (.so) of those wheels as a served file, so
//                  the worker stream-compiles it while Python starts. In the
//                  image an empty file stands where the module was.
//   snapshot.bin   A memory snapshot of the bare interpreter with the standard
//                  library modules the boot imports already imported.
// and beside it public/boot.json, the manifest the worker reads first: the files
// above, the Pyodide version, and a hash of the inputs (scripts/boot-inputs.mjs).
// Every file in boot/ carries a hash of its contents in its name, so it can be
// cached for good; the manifest is what says which ones are current.
//
// Run it after changing any input (wheels.py, mocks.py, a vendor wheel, the Pyodide
// version, this script): `pnpm gen:boot`. The dev server and the build both refuse
// assets whose recorded hash no longer matches.
//
// Bytecode only: modules ship as `mod.pyc` with no source, which is smaller and
// skips compiling at every boot. The cost is that tracebacks into library code
// show no source lines.
//
// Input wheels: Pyodide's from node_modules/pyodide (or its CDN), PyPI's by the
// exact URLs in wheels.py, ours from vendor/wheels/ (`pnpm fetch:wheels`). Downloads are kept in
// node_modules/.cache/gen-boot/.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { loadPyodide, version as pyodideVersion } from 'pyodide'
import { bootInputsHash, MANIFEST, BOOT_DIR as OUT, ROOT, VENDOR_WHEELS } from './boot-inputs.mjs'

const PY = join(ROOT, 'src/python')
const PYODIDE_DIST = join(ROOT, 'node_modules/pyodide')
const CACHE = join(ROOT, 'node_modules/.cache/gen-boot')
// Pyodide's own packages the stack needs; their dependencies come from its lock.
const BUILTINS = ['numpy', 'pydantic']
// ...except these, which wheels.py replaces with a newer release from PyPI.
const BUILTINS_REPLACED = ['typing-extensions']
// Files of installed packages that nothing reads at runtime (paths relative to
// site-packages): package metadata (the two importlib.metadata users, pydantic and
// ocp_gordon, cope without), type stubs, numpy's C headers and build files,
// orca123d's .proto (input to its code generator only).
const SKIPPED_SUFFIXES = ['.pyi', '.h', '.pxd', '.a', '.c', '.proto']
// Parts of packages that nothing here imports:
//   numpy: f2py (a Fortran build tool) and testing; ma, polynomial, fft, random and
//          ctypeslib, which numpy only loads when asked for by name. numpy.random's
//          compiled modules alone are 1.5 MB that every boot would instantiate.
//   pydantic: the bundled pydantic 1 (pydantic.v1), the mypy plugin, experimental.
// Importing one of them fails with ModuleNotFoundError naming it.
const DROPPED = [
  'numpy/f2py/',
  'numpy/testing/',
  'numpy/ma/',
  'numpy/polynomial/',
  'numpy/fft/',
  'numpy/random/',
  'numpy/ctypeslib/',
  'numpy/_pyinstaller/',
  'pydantic/v1/',
  'pydantic/experimental/',
  'pydantic/mypy.',
]

const read = name => readFileSync(join(PY, name), 'utf8')
const mb = n => `${(n / 1e6).toFixed(2)} MB`
const log = text => console.error(`[gen:boot] ${text}`)

async function newPyodide(options = {}) {
  const py = await loadPyodide(options)
  py.setStdout({ batched: () => {} })
  py.setStderr({ batched: text => console.error('[py]', text) })
  return py
}

// --- The wheel list ---------------------------------------------------------
const builder = await newPyodide()
builder.runPython(read('wheels.py'))
const wheelUrls = builder.globals.get('WHEEL_URLS').toJs()
const localWheels = builder.globals.get('LOCAL_WHEELS').toJs()
const kernelWheel = builder.globals.get('KERNEL_WHEEL')

const lock = JSON.parse(readFileSync(join(PYODIDE_DIST, 'pyodide-lock.json'), 'utf8')).packages
const norm = name => name.toLowerCase().replaceAll('_', '-')
const builtinFiles = []
const seen = new Set(BUILTINS_REPLACED.map(norm))
function visit(name) {
  if (seen.has(norm(name)))
    return
  seen.add(norm(name))
  const pkg = lock[norm(name)]
  pkg.depends.forEach(visit) // dependencies first: the order their modules load in
  builtinFiles.push(pkg.file_name)
}
BUILTINS.forEach(visit)

async function cached(file, url) {
  for (const dir of [PYODIDE_DIST, CACHE]) {
    if (existsSync(join(dir, file)))
      return new Uint8Array(readFileSync(join(dir, file)))
  }
  const res = await fetch(url)
  if (!res.ok)
    throw new Error(`${res.status} for ${url}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  mkdirSync(CACHE, { recursive: true })
  writeFileSync(join(CACHE, file), bytes)
  return bytes
}
function vendored(file) {
  const path = join(VENDOR_WHEELS, file)
  if (!existsSync(path))
    throw new Error(`missing input wheel vendor/wheels/${file}: run \`pnpm fetch:wheels\``)
  return new Uint8Array(readFileSync(path))
}

// In the order their compiled modules must load: Pyodide's, PyPI's, ours, the kernel.
const wheels = [
  ...builtinFiles.map(file => ({ file, bytes: () => cached(file, `https://cdn.jsdelivr.net/pyodide/v${pyodideVersion}/full/${file}`) })),
  ...wheelUrls.map(url => ({ file: url.split('/').pop(), bytes: () => cached(url.split('/').pop(), url) })),
  ...localWheels.map(file => ({ file, bytes: async () => vendored(file) })),
  { file: kernelWheel, bytes: async () => vendored(kernelWheel) },
]

// --- Unpack, trim and compile every wheel (scripts/boot_image.py) ------------
builder.globals.set('_SKIPPED_SUFFIXES', builder.toPy(SKIPPED_SUFFIXES))
builder.globals.set('_DROPPED', builder.toPy(DROPPED))
builder.globals.set('_FONTTOOLS_LITE', read('lite/fonttools_ttlib.py'))
builder.runPython(readFileSync(join(ROOT, 'scripts/boot_image.py'), 'utf8'))
function call(name, ...args) {
  const fn = builder.globals.get(name)
  const result = fn(...args)
  fn.destroy()
  return result
}
for (const wheel of wheels) {
  const data = builder.toPy(await wheel.bytes())
  call('add_wheel', data)
  data.destroy()
}
call('add_mocks', read('mocks.py'))
const site = builder.runPython('SITE')
const wasm = builder.runPython('[(name, body) for name, body in WASM]').toJs()
const fileCount = builder.runPython('len(IMAGE) + len(WASM)')
const siteImage = call('image', false).toJs()
const nodeImage = call('image', true).toJs() // with the real modules, to boot from below

// --- Boot from that image here, the way the worker does ----------------------
function layDown(py, bytes) {
  const headerSize = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headerSize)))
  for (const dir of header.dirs)
    py.FS.mkdirTree(dir)
  let offset = 4 + headerSize
  for (const [path, size] of header.files) {
    py.FS.writeFile(path, bytes.subarray(offset, offset + size))
    offset += size
  }
}
async function bootApp(py) {
  layDown(py, nodeImage)
  py.registerJsModule('host_bridge', { send_data_to_js() {}, measure() {} })
  await py.runPythonAsync('import builtins, host_bridge\nbuiltins.send_data_to_js = host_bridge.send_data_to_js\n')
  py.FS.writeFile('/home/pyodide/lab_stubs.py', read('lab_stubs.py'))
  await py.runPythonAsync(read('lazy_imports.py'))
  await py.runPythonAsync('import build123d')
  py.FS.writeFile('/home/pyodide/proto.py', read('proto.py'))
  await py.runPythonAsync(read('runtime.py'))
}

log(`pyodide ${pyodideVersion}: booting from the new image to see what it imports…`)
const probe = await newPyodide()
await bootApp(probe)
const imported = JSON.parse(probe.runPython(`
import sys, json
_zip = next(p for p in sys.path if p.endswith(".zip"))
json.dumps({
    "stdlib": sorted(
        name for name, mod in sys.modules.items()
        if (getattr(getattr(mod, "__spec__", None), "origin", None) or "").startswith(_zip)
    ),
    "all": sorted(sys.modules),
})
`))

// --- The snapshot: a bare interpreter with those stdlib modules imported -----
// Emscripten takes the program name (argv[0], the `_` environment variable, the
// directory Python derives from them) from process.argv[1]. All of it lands in the
// snapshot, so give it what a browser has instead of this script's path on disk.
process.argv[1] = './this.program'
const bare = await loadPyodide({ _makeSnapshot: true })
bare.setStderr({ batched: () => {} })
const loadedLibs = () => Object.keys(bare._module.LDSO.loadedLibsByName).length
const libsBefore = loadedLibs()
const preimported = imported.stdlib.filter((name) => {
  try {
    bare.runPython(`import ${name}`)
    return true
  }
  catch {
    return false
  }
})
// A compiled module's code lives outside the heap, so a snapshot taken after one was
// loaded restores into a broken interpreter. 314.0.7 doesn't check; we do.
if (loadedLibs() !== libsBefore)
  throw new Error('a pre-imported stdlib module loaded a shared library; the snapshot would be unusable')
const snapshot = bare.makeMemorySnapshot()

// --- Check: the snapshot restores, and the app boots on it from the image ----
await bootApp(await newPyodide({ _loadSnapshot: snapshot }))
log('snapshot restores and the app boots from the image: ok')

// --- Write public/boot/ ------------------------------------------------------
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
// A name never changes meaning, so the host can tell browsers to keep a file for
// a year without asking again (vite.config.ts writes that header for Cloudflare),
// and one deploy's manifest can never pick up another's files.
function emit(name, extension, bytes) {
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12)
  const file = `${name}.${hash}.${extension}`
  mkdirSync(dirname(join(OUT, file)), { recursive: true })
  writeFileSync(join(OUT, file), bytes)
  return file
}
const imageFile = emit('site', 'bin', siteImage)
const snapshotFile = emit('snapshot', 'bin', snapshot)
let wasmBytes = 0
const wasmFiles = wasm.map(([name, body]) => {
  wasmBytes += body.length
  // the .wasm extension decides the MIME type, which streaming compilation needs
  return { file: emit(`wasm/${name}`, 'wasm', body), path: `${site}/${name}` }
})
writeFileSync(MANIFEST, `${JSON.stringify({
  pyodide: pyodideVersion,
  inputs: bootInputsHash(),
  snapshot: snapshotFile,
  image: imageFile,
  wasm: wasmFiles, // in load order
}, null, 2)}\n`)
// For size audits: what a boot imports (not fetched by anything).
mkdirSync(CACHE, { recursive: true })
writeFileSync(join(CACHE, 'imported.json'), `${JSON.stringify({ ...imported, preimported })}\n`)

log(`site.bin: ${fileCount} files, ${mb(siteImage.length)}`)
log(`wasm/: ${wasmFiles.length} modules, ${mb(wasmBytes)}`)
log(`snapshot.bin: ${mb(snapshot.length)}, ${preimported.length} stdlib modules pre-imported`)
process.exit(0)

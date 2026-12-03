// Regenerates the pinned `WHEEL_URLS` block in src/python/wheels.py.
//
// NOT USABLE AS IT STANDS: the pins name local
// `+nanocct` wheels (vendor/wheels/) that this script does not serve to micropip,
// so it would fail or resolve the stock OCP set. scripts/gen-boot-assets.mjs is
// what turns wheels.py into the boot assets.
//
// gen-boot-assets.mjs fetches the CAD stack by exact wheel URL with no dependency
// resolution. This script does that resolution once, offline: it boots Pyodide (same
// version as the worker), applies mocks.py's mock block, installs REQUIREMENTS by name
// (full dependency resolution), then `micropip.freeze()`s the result and writes every
// PyPI-hosted wheel URL back into wheels.py.
//
// Run after changing REQUIREMENTS (or bumping the Pyodide version):
//   node scripts/gen-pyodide-wheels.mjs
//
// The `pyodide` devDependency MUST match PYODIDE_VERSION in src/worker/pyodide.worker.ts.

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { loadPyodide, version as pyodideVersion } from 'pyodide'

const HERE = dirname(fileURLToPath(import.meta.url))
const WHEELS_PY = resolve(HERE, '../src/python/wheels.py')
const MOCKS_PY = resolve(HERE, '../src/python/mocks.py')
const WORKER_TS = resolve(HERE, '../src/worker/pyodide.worker.ts')

const py = readFileSync(WHEELS_PY, 'utf8')

// --- Guard: this Pyodide must match the one the worker loads from the CDN. ---
const workerVersion = /PYODIDE_VERSION\s*=\s*['"]v?([\d.]+)['"]/.exec(readFileSync(WORKER_TS, 'utf8'))?.[1]
if (workerVersion && workerVersion !== pyodideVersion) {
  console.error(
    `✖ pyodide npm (${pyodideVersion}) != worker PYODIDE_VERSION (v${workerVersion}). `
    + `Install matching: pnpm add -D pyodide@${workerVersion}`,
  )
  process.exit(1)
}

// --- Extract REQUIREMENTS (wheels.py) and the mock block (mocks.py), the single sources. ---
const reqMatch = /REQUIREMENTS\s*=\s*\[([\s\S]*?)\]/.exec(py)
if (!reqMatch)
  throw new Error('Could not find REQUIREMENTS = [...] in wheels.py')
const requirements = [
  ...reqMatch[1].matchAll(/"([^"]+)"/g),
].map(m => m[1])

const mockMatch = /# === MOCKS START[^\n]*\n([\s\S]*?)\n# === MOCKS END ===/.exec(readFileSync(MOCKS_PY, 'utf8'))
if (!mockMatch)
  throw new Error('Could not find MOCKS START/END markers in mocks.py')
const mockBlock = mockMatch[1]

console.error(`[gen] pyodide ${pyodideVersion}; resolving ${requirements.length} requirements…`)
const pyodide = await loadPyodide()
pyodide.setStdout({
  batched: () => {},
})
pyodide.setStderr({
  batched: t => console.error('[py]', t),
})
// Same built-in roots gen-boot-assets.mjs bakes in (BUILTINS), so resolution mirrors the browser.
await pyodide.loadPackage([
  'micropip',
  'numpy',
  'typing-extensions',
  'pydantic',
])

pyodide.globals.set('_reqs', pyodide.toPy(requirements))
// The block only *declares* the mocks (`_mock` appends to `_MOCKS`; gen-boot-assets.mjs writes
// their modules into the site-packages image, without micropip). Here they go to
// micropip, so the resolver sees those distributions as satisfied — and the built-in
// typing-extensions (4.15) is uninstalled so it resolves the newer one from PyPI.
await pyodide.runPythonAsync([
  'import micropip',
  '_MOCKS = []',
  'def _mock(name, version, modules):',
  '    _MOCKS.append((name, version, modules))',
  mockBlock,
  'for _name, _version, _modules in _MOCKS:',
  '    micropip.add_mock_package(_name, _version, modules=_modules)',
  'micropip.uninstall("typing-extensions")',
].join('\n'))
await pyodide.runPythonAsync('await micropip.install(list(_reqs), keep_going=True)')
const lockJson = await pyodide.runPythonAsync('micropip.freeze()')

const packages = Object.values(JSON.parse(lockJson).packages)
const wheelUrls = packages
  .map(p => p.file_name)
  .filter(f => typeof f === 'string' && f.startsWith('http'))
  .sort()

// Report the built-in roots the wheels depend on, so gen-boot-assets.mjs's BUILTINS can
// be kept in sync by hand (it must, since nothing resolves dependencies there).
const MOCKS = new Set([
  'cadquery-ocp-novtk',
  'ezdxf',
  'ipython',
  'lib3mf',
  'requests',
  'scikit-learn',
  'scipy',
  'svgwrite',
  'sympy',
  'threejs-materials',
])
const byName = Object.fromEntries(packages.map(p => [
  p.name.toLowerCase(),
  p,
]))
const builtinRoots = new Set()
for (const p of packages) {
  if (!String(p.file_name).startsWith('http'))
    continue
  for (const d of p.depends ?? []) {
    const dep = byName[d.toLowerCase()]
    if (!MOCKS.has(d.toLowerCase()) && dep && !String(dep.file_name).startsWith('http')) {
      builtinRoots.add(dep.name)
    }
  }
}

const block = wheelUrls.map(u => `  "${u}",`).join('\n')
const updated = py.replace(
  // eslint-disable-next-line regexp/no-super-linear-backtracking
  /(# === BEGIN GENERATED WHEEL URLS ===\n)[\s\S]*?(\n\s*# === END GENERATED WHEEL URLS ===)/,
  `$1${block}$2`,
)
if (updated === py && !py.includes(block)) {
  throw new Error('Failed to substitute the generated block — markers missing?')
}
writeFileSync(WHEELS_PY, updated)

console.error(`\n[gen] wrote ${wheelUrls.length} wheel URLs to src/python/wheels.py`)
console.error(`[gen] built-in roots these wheels need (verify BUILTINS in gen-boot-assets.mjs): ${[...builtinRoots].sort().join(', ')}`)

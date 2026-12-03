// What the boot assets in public/boot/ are made from, and one hash over all of it.
//
// scripts/gen-boot-assets.mjs records the hash in public/boot.json;
// vite.config.ts computes it again, so the build fails and the worker refuses to
// boot on assets made from other inputs (an edited mock, a swapped kernel wheel, a
// different Pyodide). Add a file here when the generator starts reading it.

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const VENDOR_WHEELS = join(ROOT, 'vendor/wheels')
export const BOOT_DIR = join(ROOT, 'public/boot')
// Beside boot/, not in it: everything in boot/ is named by its content hash and
// cached for good, and this is the one file that says which names are current.
export const MANIFEST = join(ROOT, 'public/boot.json')

const FILES = [
  'scripts/gen-boot-assets.mjs',
  'scripts/boot-inputs.mjs',
  'scripts/boot_image.py',
  'src/python/wheels.py',
  'src/python/mocks.py',
  'src/python/lite/fonttools_ttlib.py',
  'node_modules/pyodide/package.json', // the Pyodide version
]

/** Every input file, absolute: the list above and the wheels in vendor/wheels/. */
export function bootInputFiles() {
  let wheels = []
  try {
    wheels = readdirSync(VENDOR_WHEELS).filter(name => name.endsWith('.whl')).sort()
  }
  catch {}
  return [...FILES.map(file => join(ROOT, file)), ...wheels.map(name => join(VENDOR_WHEELS, name))]
}

export function bootInputsHash() {
  const hash = createHash('sha256')
  for (const file of bootInputFiles()) {
    hash.update(`${file.slice(ROOT.length)}\0`)
    try {
      hash.update(readFileSync(file))
    }
    catch {
      hash.update('missing')
    }
    hash.update('\0')
  }
  return hash.digest('hex').slice(0, 16)
}

/** The hash recorded by the last `pnpm gen:boot`, or null when there are no assets. */
export function generatedInputsHash() {
  try {
    return JSON.parse(readFileSync(MANIFEST, 'utf8')).inputs ?? null
  }
  catch {
    return null
  }
}

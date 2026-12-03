/// <reference types="vite/client" />

/** Git hash of the build, injected at build time (see vite.config.ts). */
declare const __GIT_HASH__: string

// Monaco's trimmed entry points ship no .d.ts; edcore.main has the same API as the
// main entry, minus the language services (CodeEditor.vue).
declare module 'monaco-editor/esm/vs/editor/edcore.main' {
  export * from 'monaco-editor'
}
declare module 'monaco-editor/esm/vs/basic-languages/python/python.contribution' {}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'

  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

// The hash of what public/boot/ must have been generated from (vite.config.ts).
declare module 'virtual:boot-inputs-hash' {
  const hash: string
  export default hash
}

// public/boot.json, baked in at build time (vite.config.ts `bootInputs`); null when
// `pnpm gen:boot` has not been run.
declare module 'virtual:boot-manifest' {
  export interface BootManifest {
    pyodide: string
    /** Hash of the generator's inputs; must equal virtual:boot-inputs-hash. */
    inputs: string
    snapshot: string
    image: string
    /** Compiled modules in load order: the file under public/boot/ and the path its wheel would have installed it to. */
    wasm: { file: string, path: string }[]
  }
  const manifest: BootManifest | null
  export default manifest
}

// Metadata scraped from each design.py at build time (vite.config.ts `designIndex`).
declare module 'virtual:design-index' {
  const index: {
    slug: string
    name: string
    description?: string
    author?: string
    blank: boolean
    experimental: boolean
    urls: { label: string, url: string }[]
  }[]
  export default index
}

import type { Plugin } from 'vite'
import { execSync } from 'node:child_process'
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { constants as zlibConstants, zstdCompressSync } from 'node:zlib'
import vue from '@vitejs/plugin-vue'
import webpackStatsPlugin from 'rollup-plugin-webpack-stats'
import UnoCSS from 'unocss/vite'
import { defineConfig } from 'vite'
import vueDevTools from 'vite-plugin-vue-devtools'
import { bootInputFiles, bootInputsHash, generatedInputsHash } from './scripts/boot-inputs.mjs'
import { palette } from './uno.config.ts'

// For hosts without SPA routing (e.g. GitHub Pages; Cloudflare uses wrangler.jsonc's
// not_found_handling instead): there's no server-side rewrite, so a deep-link refresh (e.g.
// /reponame/m/chain) would 404. The convention is to serve a copy of index.html
// as 404.html: Pages returns it for any unmatched path, the SPA boots, and
// vue-router resolves the real route client-side. Vite injects base-prefixed
// absolute asset URLs into index.html, so the copy loads assets correctly under
// the project's base. Runs after the bundle is written.
function spaFallback(): Plugin {
  return {
    name: 'spa-404-fallback',
    apply: 'build',
    closeBundle() {
      const dist = fileURLToPath(new URL('./dist', import.meta.url))
      const index = resolvePath(dist, 'index.html')
      if (existsSync(index))
        copyFileSync(index, resolvePath(dist, '404.html'))
    },
  }
}

// index.html's only script is the tiny boot entry, which `import()`s the app (see
// src/boot.ts). Left alone, the app's JS and CSS would start downloading only once
// that entry has arrived and run; these tags let them load alongside it. The CSS is
// a real stylesheet rather than a preload: Vite's preload helper skips a stylesheet
// already linked (a `preload` it would link a second time), and as a render-blocking
// stylesheet nothing paints unstyled. Runs before spaFallback copies the page.
function preloadApp(): Plugin {
  let base = '/'
  return {
    name: 'preload-app',
    apply: 'build',
    configResolved(config) {
      base = config.base
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        if (!bundle)
          return
        const main = Object.values(bundle).find(c =>
          c.type === 'chunk' && /[\\/]src[\\/]main\.ts$/.test(c.facadeModuleId ?? ''))
        if (main?.type !== 'chunk') {
          this.warn('preload-app: no chunk for src/main.ts; the app will load after the boot entry')
          return
        }
        const scripts = new Set<string>()
        const styles = new Set<string>()
        const visit = (fileName: string) => {
          const chunk = bundle[fileName]
          if (chunk?.type !== 'chunk' || scripts.has(fileName) || chunk.isEntry)
            return
          scripts.add(fileName)
          chunk.viteMetadata?.importedCss.forEach(css => styles.add(css))
          chunk.imports.forEach(visit)
        }
        visit(main.fileName)
        return [
          ...[...scripts].map(file => ({
            tag: 'link',
            attrs: { rel: 'modulepreload', crossorigin: true, href: base + file },
            injectTo: 'head' as const,
          })),
          ...[...styles].map(file => ({
            tag: 'link',
            attrs: { rel: 'stylesheet', crossorigin: true, href: base + file },
            injectTo: 'head' as const,
          })),
        ]
      },
    },
  }
}

// The boot assets in public/boot/ (`pnpm gen:boot`) bake in the wheels, the mocks
// and the Pyodide version. This plugin keeps them honest: it hands the worker the
// hash of the current inputs (`virtual:boot-inputs-hash`), which the worker checks
// against the one recorded in the assets' manifest, and it fails a build outright
// when they differ. In dev the inputs are watched, so editing one reloads the
// worker, which then refuses the stale assets with the command to run.
function bootInputs(): Plugin {
  const id = 'virtual:boot-inputs-hash'
  // public/boot.json, baked into the worker so it needn't fetch it before the assets.
  const manifestId = 'virtual:boot-manifest'
  const manifestFile = fileURLToPath(new URL('./public/boot.json', import.meta.url))
  const readManifest = (): { pyodide?: string } | null => {
    try {
      return JSON.parse(readFileSync(manifestFile, 'utf8'))
    }
    catch {
      return null
    }
  }
  const check = (): string | null => {
    const generated = generatedInputsHash()
    if (generated !== bootInputsHash()) {
      return generated
        ? 'public/boot/ is out of date (its inputs changed): run `pnpm gen:boot`'
        : 'public/boot/ has not been generated: run `pnpm gen:boot`'
    }
    // The boot assets, the devDependency and the worker's PYODIDE_VERSION must all
    // name one Pyodide release.
    const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
    const wanted = String(pkg.devDependencies?.pyodide ?? '').replace(/^[\^~=v]+/, '')
    const made = readManifest()?.pyodide
    if (made !== wanted)
      return `public/boot/ was made for Pyodide ${made}, package.json pins ${wanted}: run \`pnpm gen:boot\``
    const worker = readFileSync(new URL('./src/worker/pyodide.worker.ts', import.meta.url), 'utf8')
    const loaded = /const PYODIDE_VERSION = '(v[^']+)'/.exec(worker)?.[1]
    if (loaded !== `v${made}`)
      return `The worker loads Pyodide ${loaded ?? '(PYODIDE_VERSION not found)'}, public/boot/ was made for ${made}`
    return null
  }
  return {
    name: 'boot-inputs',
    resolveId: source => (source === id || source === manifestId
      ? `\0${source}`
      : null),
    load(resolved) {
      if (resolved === `\0${manifestId}`) {
        this.addWatchFile(manifestFile)
        return `export default ${JSON.stringify(readManifest())}`
      }
      if (resolved !== `\0${id}`)
        return null
      for (const file of bootInputFiles())
        this.addWatchFile(file)
      return `export default ${JSON.stringify(bootInputsHash())}`
    },
    buildStart() {
      const problem = check()
      if (problem && this.environment.mode === 'build')
        this.error(problem)
    },
    configureServer(server) {
      const problem = check()
      if (problem)
        server.config.logger.error(`\n  ✖ ${problem}\n`)
    },
  }
}

// The gallery's design list, scraped from each `src/designs/<slug>/design.py` in
// Node, so the page carries only the metadata and each source stays its own lazy
// chunk (manifest.ts's `loadSource`). Name and description come from the module
// docstring (first line, then the rest), the rest from module-level dunders.
const DESIGNS_DIR = fileURLToPath(new URL('./src/designs', import.meta.url))
const DESIGN_FILE = /[\\/]src[\\/]designs[\\/][^\\/]+[\\/]design\.py$/

interface DesignIndexEntry {
  slug: string
  name: string
  description?: string
  author?: string
  blank: boolean
  experimental: boolean
  urls: { label: string, url: string }[]
}

/** A module-level string constant (`__author__ = "…"`). */
function pyString(source: string, name: string): string | undefined {
  const m = source.match(new RegExp(`^${name}\\s*=\\s*(['"])([\\s\\S]*?)\\1`, 'm'))
  return m?.[2]
}

/** A module-level truthy flag (`__blank__ = True`). */
function pyFlag(source: string, name: string): boolean {
  return new RegExp(`^${name}\\s*=\\s*True\\b`, 'm').test(source)
}

/** The module docstring, split like `proto.py`'s `Choice`: first line, then the rest. */
function pyDocstring(source: string): { name?: string, description?: string } {
  const m = source.match(/^\s*[a-z]*("""|''')([\s\S]*?)\1/i)
  if (!m)
    return {}
  const [first, ...rest] = m[2].trim().split('\n')
  const description = rest.join('\n').trim()
  return { name: first.trim() || undefined, description: description || undefined }
}

/** `__urls__ = {"label": "url", …}`: flat strings, so the first `}` closes it. */
function pyUrls(source: string): { label: string, url: string }[] {
  const block = source.match(/^__urls__\s*=\s*\{([\s\S]*?)\}/m)
  if (!block)
    return []
  const pairs = block[1].matchAll(/(['"])(.*?)\1\s*:\s*(['"])(.*?)\3/g)
  return Array.from(pairs, kv => ({
    label: kv[2],
    url: kv[4],
  }))
}

function scrapeDesign(slug: string, source: string): DesignIndexEntry {
  const { name, description } = pyDocstring(source)
  return {
    slug,
    name: name ?? slug,
    description,
    author: pyString(source, '__author__'),
    blank: pyFlag(source, '__blank__'),
    experimental: pyFlag(source, '__experimental__'),
    urls: pyUrls(source),
  }
}

function designIndex(): Plugin {
  const id = 'virtual:design-index'
  return {
    name: 'design-index',
    resolveId: source => (source === id
      ? `\0${id}`
      : null),
    load(resolved) {
      if (resolved !== `\0${id}`)
        return null
      const index: DesignIndexEntry[] = []
      for (const entry of readdirSync(DESIGNS_DIR, { withFileTypes: true })) {
        const file = resolvePath(DESIGNS_DIR, entry.name, 'design.py')
        if (!entry.isDirectory() || !existsSync(file))
          continue
        // Becomes an import of this module in the dev graph: an edit reloads the page.
        this.addWatchFile(file)
        index.push(scrapeDesign(entry.name, readFileSync(file, 'utf8')))
      }
      return `export default ${JSON.stringify(index)}`
    },
    configureServer(server) {
      // A design.py that appears or goes away isn't in the graph yet (or anymore),
      // so the directory itself is watched to rebuild the list.
      server.watcher.add(DESIGNS_DIR)
      const refresh = (file: string) => {
        if (!DESIGN_FILE.test(file))
          return
        const graph = server.environments.client.moduleGraph
        const mod = graph.getModuleById(`\0${id}`)
        if (!mod)
          return
        graph.invalidateModule(mod)
        server.ws.send({ type: 'full-reload' })
      }
      server.watcher.on('add', refresh)
      server.watcher.on('unlink', refresh)
    },
  }
}

// BOOT_ZSTD=1 (the build for Cloudflare Workers static assets, see
// .github/workflows/deploy.yml): store the boot files under dist/boot/
// zstd-compressed and say so in a `_headers` file. Cloudflare then sends our bytes
// as they are to a browser that accepts zstd (all current ones) and re-encodes
// them for one that doesn't, so the worker fetches them like any other file and
// the browser decodes them itself. Two reasons: Cloudflare caps a file at 25 MiB
// (the kernel is 43 MB, the snapshot 31 MB), and it does not compress `.bin`
// files on its own. Level 19 keeps zstd's window at the 8 MB browsers accept.
//
// The same file sets caching. Everything with a content hash in its name (the
// boot files, and Vite's own output in assets/) may be kept for a year without
// revalidating; the boot manifest (boot.json) is always checked (the worker has it
// baked in and no longer fetches it, but tooling may). Cloudflare's default for the rest (index.html) is to revalidate.
//
// Off by default: a host without `_headers` (and `vite preview`) would serve the
// compressed bytes unlabelled.
function zstdBoot(): Plugin {
  let base = '/'
  return {
    name: 'zstd-boot-assets',
    apply: 'build',
    configResolved(config) {
      base = config.base
    },
    closeBundle() {
      if (process.env.BOOT_ZSTD !== '1')
        return
      const dist = fileURLToPath(new URL('./dist', import.meta.url))
      const boot = resolvePath(dist, 'boot')
      let before = 0
      let after = 0
      for (const entry of readdirSync(boot, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile())
          continue
        const file = resolvePath(entry.parentPath, entry.name)
        const raw = readFileSync(file)
        const packed = zstdCompressSync(raw, {
          params: { [zlibConstants.ZSTD_c_compressionLevel]: 19 },
        })
        writeFileSync(file, packed)
        before += raw.length
        after += packed.length
      }
      const forever = 'Cache-Control: public, max-age=31536000, immutable'
      writeFileSync(resolvePath(dist, '_headers'), [
        `${base}boot/*\n  Content-Encoding: zstd\n  ${forever}\n`,
        `${base}boot.json\n  Cache-Control: no-cache\n`,
        `${base}assets/*\n  ${forever}\n`,
      ].join(''))
      console.log(`[zstd-boot] dist/boot: ${(before / 1e6).toFixed(1)} MB -> ${(after / 1e6).toFixed(1)} MB`)
    },
  }
}

// three-cad-viewer bakes its toolbar/tree icons into CSS custom properties as
// inline SVG data URIs (`--tcv-icon-iso: url("data:image/svg+xml,…")`), each with
// tcv's stock blue hardcoded inside it — so the --tcv-* overrides in Viewer.vue
// reskin every bit of the viewer chrome *except* the glyphs you actually look at.
// The colors used across all 37 icons are a closed set, so we remap them here as
// the stylesheet is imported: decode each data URI, swap the palette, re-encode.
// Values are rewritten in place, so tcv's own selectors and cascade survive and
// Viewer.vue needs no icon rules of its own.
//
// Unlike Viewer.vue's rules, these can't be written as var(--c-…): a data URI is
// opaque to the CSS engine, so a var() inside one is never substituted and just
// renders as an invalid color. The literals come from uno.config.ts's palette, so
// it stays the single source rather than a value pasted in here.
const TCV_ICON_COLORS = {
  /** Filled faces, and strokes that *are* the drawing. Matches --tcv-theme-blue. */
  accent: palette.primary[500],
  /** Hairline separating one filled face from the next. */
  outline: palette.neutral[500],
  /** Hidden / empty tree glyphs, which have to read as "off". */
  off: palette.neutral[50],
}

// tcv's own colors, by the role they play inside the glyphs.
const TCV_ACCENT = 'rgb(83,160,227)'
const TCV_INK = ['#444', '#333']
const TCV_OFF = '#ddd'

function encodeSvg(svg: string): string {
  return encodeURIComponent(svg).replace(/[()]/g, c => (c === '('
    ? '%28'
    : '%29'))
}

function recolorIcon(svg: string): string {
  return svg.replace(/<(path|rect|ellipse|text|circle)\b([^>]*)>/g, (_, tag: string, attrs: string) => {
    const mapped = attrs
      .replace(/fill="([^"]*)"/g, (m, v: string) => {
        // Ink as a *fill* is a solid glyph rather than an outline — the tree's
        // collapse chevrons are a filled triangle and nothing else — so it takes
        // the accent, same as an ink stroke on a fill="none" element.
        if (v === TCV_ACCENT || TCV_INK.includes(v))
          return `fill="${TCV_ICON_COLORS.accent}"`
        if (v === TCV_OFF)
          return `fill="${TCV_ICON_COLORS.off}"`
        return m
      })
      .replace(/stroke="([^"]*)"/g, (m, v: string) => {
        if (TCV_INK.includes(v))
          return `stroke="${TCV_ICON_COLORS.outline}"`
        if (v === TCV_ACCENT)
          return `stroke="${TCV_ICON_COLORS.accent}"`
        if (v === TCV_OFF)
          return `stroke="${TCV_ICON_COLORS.off}"`
        return m
      })
    return `<${tag}${mapped}>`
  })
}

// Matches one `--tcv-icon-*: url("data:image/svg+xml,<payload>")` declaration.
// The payload is percent-encoded (tcv writes `#` as %23 and `,` as %2C), so it's
// decoded before substitution rather than matched raw. The `\s*` before the colon
// is load-bearing: upstream writes `--tcv-icon-nav_closed  :` with stray padding.
const TCV_ICON_DECL = /(--tcv-icon-[\w-]+\s*:\s*url\("data:image\/svg\+xml,)([^"]*)(")/g

// tcv ships both a light and a dark icon set, and their source palettes collide —
// `#ddd` is light's hidden-glyph grey but dark's outline stroke — so a single flat
// map can't serve both. Viewer.vue runs tcv with `theme: 'light'`, so only that
// block is remapped, and the dark set (48 KB of icons never shown) is dropped.
const TCV_LIGHT_BLOCK = /\[data-theme="light"\]\s*\{[\s\S]*?\n\}/
const TCV_DARK_BLOCK = /\[data-theme="dark"\]\s*\{[\s\S]*?\n\}/

// tcv's stylesheet also styles the whole page — `body { user-select: none;
// overflow: hidden; background-color: … }`, written for a page that is nothing but
// the viewer. Once a generator has loaded it, it stays for the rest of the session,
// so the gallery could no longer scroll (and no text anywhere could be selected).
// The viewer's own chrome has its own user-select rules, so the page-level rule is
// dropped here.
const TCV_BODY_RULE = /^body\s*\{[^}]*\}/m

function tcvIcons(): Plugin {
  return {
    name: 'tcv-icons',
    // Run ahead of vite:css so the stylesheet is still raw text.
    enforce: 'pre',
    transform: {
      // Declarative filters are evaluated natively by Rolldown, so the handler
      // below is never called for any other module.
      filter: {
        id: /three-cad-viewer[\\/]dist[\\/]three-cad-viewer\.css/,
        code: '--tcv-icon-',
      },
      handler(code) {
        let recolored = 0
        const themed = code.replace(TCV_LIGHT_BLOCK, block =>
          block.replace(TCV_ICON_DECL, (_, head: string, payload: string, tail: string) => {
            recolored++
            return head + encodeSvg(recolorIcon(decodeURIComponent(payload))) + tail
          }))

        const lightOnly = themed.replace(TCV_DARK_BLOCK, '')
        if (lightOnly === themed)
          this.warn('three-cad-viewer\'s CSS has no `[data-theme="dark"]` block to drop — see TCV_DARK_BLOCK in vite.config.ts.')

        const unscoped = lightOnly.replace(TCV_BODY_RULE, '')
        if (unscoped === lightOnly) {
          this.warn(
            'three-cad-viewer\'s CSS no longer has the expected page-level `body` rule; '
            + 'check it does not lock page scrolling — see TCV_BODY_RULE in vite.config.ts.',
          )
        }

        // A tcv upgrade that restructures the theme block would otherwise revert
        // the icons to stock blue with no other symptom.
        if (recolored === 0) {
          this.warn(
            'No --tcv-icon-* declarations were recolored; three-cad-viewer\'s CSS '
            + 'no longer matches the expected shape. Viewer icons will render in '
            + 'tcv\'s stock blue — see tcvIcons() in vite.config.ts.',
          )
        }

        // The icon swaps stay within their lines and the body rule is a few
        // dropped lines, so there is nothing meaningful to map.
        return { code: unscoped, map: null }
      },
    },
  }
}

// Short git hash of the build, surfaced in the UI (links back to the commit on
// GitHub). CI passes it via GIT_HASH (from the workflow); locally we fall back to
// asking git, then to 'dev' outside a git checkout.
function gitHash(): string {
  if (process.env.GIT_HASH)
    return process.env.GIT_HASH
  try {
    return execSync('git rev-parse HEAD').toString().trim()
  }
  catch {
    return 'dev'
  }
}

// Plain Vue 3 + Vite. Fully client-side (no SSR). Pyodide runs in a web worker.
export default defineConfig({
  base: process.env.BASE_URL ?? '/',

  define: {
    __GIT_HASH__: JSON.stringify(gitHash()),
  },

  build: {
    sourcemap: true,
    rollupOptions: {
      output: {
        // Use a supported file pattern for Vite 5/Rollup 4
        // @doc https://relative-ci.com/documentation/guides/vite-config
        assetFileNames: 'assets/[name].[hash][extname]',
        chunkFileNames: 'assets/[name].[hash].js',
        entryFileNames: 'assets/[name].[hash].js',
      },
    },
  },

  plugins: [
    spaFallback(),
    preloadApp(),
    designIndex(),
    bootInputs(),
    zstdBoot(),
    tcvIcons(),
    vueDevTools(),
    UnoCSS(),
    vue(),
    webpackStatsPlugin(),
  ],
  worker: {
    format: 'es',
    plugins: () => [
      bootInputs(),
    ], // the worker is bundled on its own: it imports the hash
  },
  server: {
    // The uv-managed Python dev env lives in ./.venv; don't let its thousands of
    // files churn the dev-server file watcher.
    watch: {
      ignored: ['**/.venv/**'],
    },
  },
  // Pyodide itself comes from its CDN and the Python stack from public/boot/ at
  // runtime; nothing to pre-bundle for them here.
})

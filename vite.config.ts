import type { Plugin } from 'vite'
import { execSync } from 'node:child_process'
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve as resolvePath } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { constants as zlibConstants, zstdCompressSync } from 'node:zlib'
import { NuxtIconBundle } from '@nuxt/icon/vite'
import ui from '@nuxt/ui/vite'
import vue from '@vitejs/plugin-vue'
import webpackStatsPlugin from 'rollup-plugin-webpack-stats'
import { defineConfig } from 'vite'
import vueDevTools from 'vite-plugin-vue-devtools'
import { bootInputFiles, bootInputsHash, generatedInputsHash } from './scripts/boot-inputs.mjs'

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

// The boot assets in public/boot/ (`pnpm gen:boot`) bake in the wheels, the mocks
// and the Pyodide version. This plugin keeps them honest: it hands the worker the
// hash of the current inputs (`virtual:boot-inputs-hash`), which the worker checks
// against the one recorded in the assets' manifest, and it fails a build outright
// when they differ. In dev the inputs are watched, so editing one reloads the
// worker, which then refuses the stale assets with the command to run.
function bootInputs(): Plugin {
  const id = 'virtual:boot-inputs-hash'
  const check = (): string | null => {
    const generated = generatedInputsHash()
    if (generated === bootInputsHash())
      return null
    return generated
      ? 'public/boot/ is out of date (its inputs changed): run `pnpm gen:boot`'
      : 'public/boot/ has not been generated: run `pnpm gen:boot`'
  }
  return {
    name: 'boot-inputs',
    resolveId: source => (source === id ? `\0${id}` : null),
    load(resolved) {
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
// revalidating; the boot manifest (boot.json), which names the current ones, is
// always checked. Cloudflare's default for the rest (index.html) is to revalidate.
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
        const packed = zstdCompressSync(raw, { params: { [zlibConstants.ZSTD_c_compressionLevel]: 19 } })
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
// Unlike Viewer.vue's rules, these can't be written as var(--ui-color-…): a data
// URI is opaque to the CSS engine, so a var() inside one is never substituted and
// just renders as an invalid color. The token therefore has to be resolved to a
// literal at build time — read out of Tailwind's own theme, so --ui-color-* stays
// the single source rather than a hex pasted in here.
const UI_COLORS = { primary: 'pink', neutral: 'zinc' } as const // = ui({ colors })

const tailwindTheme = readFileSync(
  createRequire(import.meta.url).resolve('tailwindcss/theme.css'),
  'utf8',
)

function uiColor(role: keyof typeof UI_COLORS, shade: number): string {
  const name = `--color-${UI_COLORS[role]}-${shade}`
  const value = new RegExp(`${name}:\\s*([^;]+)`).exec(tailwindTheme)?.[1]
  if (!value)
    throw new Error(`tcvIcons: ${name} not found in tailwindcss/theme.css`)
  return value.trim()
}

const TCV_ICON_COLORS = {
  /** Filled faces, and strokes that *are* the drawing. Matches --tcv-theme-blue. */
  accent: uiColor('primary', 500),
  /** Hairline separating one filled face from the next. */
  outline: uiColor('neutral', 500),
  /** Hidden / empty tree glyphs, which have to read as "off". */
  off: uiColor('neutral', 50),
}

// tcv's own colors, by the role they play inside the glyphs.
const TCV_ACCENT = 'rgb(83,160,227)'
const TCV_INK = ['#444', '#333']
const TCV_OFF = '#ddd'

function encodeSvg(svg: string): string {
  return encodeURIComponent(svg).replace(/[()]/g, c => (c === '(' ? '%28' : '%29'))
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
// map can't serve both. main.ts pins the app to light mode, so only that block is
// remapped; the dark set is left as upstream ships it.
const TCV_LIGHT_BLOCK = /\[data-theme="light"\]\s*\{[\s\S]*?\n\}/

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

        const unscoped = themed.replace(TCV_BODY_RULE, '')
        if (unscoped === themed) {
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
    bootInputs(),
    zstdBoot(),
    tcvIcons(),
    vueDevTools(),
    vue(),
    ui({
      ui: {
        colors: UI_COLORS,
        // Help text is paragraphs, not a label: Nuxt UI's stock tooltip is one
        // truncated line (`h-6`, `truncate`). Let it wrap, keep the paragraph
        // breaks proto.py leaves in descriptions, and allow selecting the text.
        // `content` merges with the stock classes; `truncate` in `text` isn't a
        // class tailwind-merge knows to drop for `whitespace-*`, so those win with `!`.
        tooltip: {
          slots: {
            content: 'h-auto max-w-xs items-start py-1.5 select-text',
            text: 'whitespace-pre-line! text-wrap overflow-visible',
          },
        },
      },
    }),
    NuxtIconBundle({
      scan: {
        globInclude: [
          'src/**/*.{vue,jsx,tsx,ts,md,mdc,mdx}',
          'node_modules/@nuxt/ui/dist/**/*.{mjs,js}',
        ],
        globExclude: ['**/*.d.ts', '**/*.d.mts'],
      },
    }),
    webpackStatsPlugin(),
  ],
  worker: {
    format: 'es',
    plugins: () => [bootInputs()], // the worker is bundled on its own: it imports the hash
  },
  server: {
    // The uv-managed Python dev env lives in ./.venv; don't let its thousands of
    // files churn the dev-server file watcher.
    watch: { ignored: ['**/.venv/**'] },
  },
  // Pyodide itself comes from its CDN and the Python stack from public/boot/ at
  // runtime; nothing to pre-bundle for them here.
})

// The design manifest: the engine's view of `src/designs/`, as slug + display
// metadata, with each design's source loaded on demand. Metadata is scraped from
// each `design.py` at build time (`virtual:design-index`, see vite.config.ts), so
// the gallery never downloads a source it doesn't open.

import index from 'virtual:design-index'
import { branding } from '../branding'

/** A per-design outbound footer link. `icon` is resolved here (see ICON_BY_HOST). */
export interface DesignLink {
  label: string
  url: string
  icon: string
}

export interface DesignMeta {
  /** URL slug and directory name, e.g. "chain" → /m/chain. */
  slug: string
  /** Display name (the docstring's first line, falls back to the slug). */
  name: string
  author?: string
  description?: string
  /** Author-provided thumbnail URL, if a `thumb.png` sits in the design dir. */
  thumb?: string
  /** The "start from scratch" starter — rendered distinctly, opens on the Code tab. */
  blank: boolean
  /** Still being worked out: listed, but badged — its geometry and parameters may still move. */
  experimental: boolean
  /** This design's own `design.py` on the forge, pinned to the build's commit. */
  sourceUrl: string
  /** Footer links: the design's `__urls__`, then the auto source link. */
  links: DesignLink[]
}

// Lazy: each design's source is its own chunk, fetched when it's opened.
const sources = import.meta.glob('./*/design.py', {
  query: '?raw',
  import: 'default',
}) as Record<string, () => Promise<string>>

const thumbs = import.meta.glob('./*/thumb.png', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>

// Full literal class names: UnoCSS only generates an icon whose whole class it
// finds in the source, so these can't be built from the host at runtime.
const ICON_BY_HOST: Record<string, string> = {
  'printables.com': 'i-simple-icons-printables',
  'thingiverse.com': 'i-simple-icons-thingiverse',
  'etsy.com': 'i-simple-icons-etsy',
  'youtube.com': 'i-simple-icons-youtube',
  'github.com': 'i-simple-icons-github',
  'patreon.com': 'i-simple-icons-patreon',
  'gumroad.com': 'i-simple-icons-gumroad',
  'ko-fi.com': 'i-simple-icons-kofi',
  'instagram.com': 'i-simple-icons-instagram',
  'discord.com': 'i-simple-icons-discord',
  'discord.gg': 'i-simple-icons-discord',
}
const FALLBACK_ICON = 'i-lucide-external-link'

/** Pick a brand icon for a link URL by its host (leading `www.` stripped). */
function iconForUrl(url: string): string {
  let host: string
  try {
    host = new URL(url).hostname.replace(/^www\./, '')
  }
  catch {
    return FALLBACK_ICON
  }
  // Suffix match so `shop.printables.com` still resolves to printables.
  for (const [domain, icon] of Object.entries(ICON_BY_HOST)) {
    if (host === domain || host.endsWith(`.${domain}`))
      return icon
  }
  return FALLBACK_ICON
}

// Each design links to its own `design.py` at the commit this bundle was built
// from, so the code a visitor opens is the code that just ran. Outside a git
// checkout `__GIT_HASH__` is 'dev', where HEAD is the closest honest answer.
const SOURCE_REF = __GIT_HASH__ === 'dev'
  ? 'HEAD'
  : __GIT_HASH__

function sourceUrlFor(slug: string): string {
  return `${branding.repoUrl}/blob/${SOURCE_REF}/src/designs/${slug}/design.py`
}

/**
 * All designs, in gallery order: finished ones first, then the `__experimental__`
 * ones, then any blank starter(s) — alphabetical within each band.
 */
export const designs: DesignMeta[] = index
  .map(({ urls, ...entry }) => {
    const sourceUrl = sourceUrlFor(entry.slug)
    return {
      ...entry,
      thumb: thumbs[`./${entry.slug}/thumb.png`],
      sourceUrl,
      links: [
        ...urls,
        { label: 'Source', url: sourceUrl },
      ].map(link => ({
        ...link,
        icon: iconForUrl(link.url),
      })),
    }
  })
  .sort((a, b) =>
    Number(a.blank) - Number(b.blank)
    || Number(a.experimental) - Number(b.experimental)
    || a.slug.localeCompare(b.slug))

const bySlug = new Map(designs.map(d => [d.slug, d]))

export function getDesign(slug: string): DesignMeta | undefined {
  return bySlug.get(slug)
}

/** The verbatim `design.py` source, handed to the worker to build. */
export function loadSource(slug: string): Promise<string> {
  const load = sources[`./${slug}/design.py`]
  return load
    ? load()
    : Promise.reject(new Error(`Unknown design: ${slug}`))
}

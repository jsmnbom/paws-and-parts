import { needsConsent } from './dataConsent'

// Warms the generator's chunks before they're needed: the Viewer (three.js +
// three-cad-viewer, ~1.5 MB) then downloads while Python boots or while a card is
// hovered, not after the click. The specifiers are the ones Generator.vue and
// AppContent.vue lazy-load, so these share their chunks.

const idle: (fn: () => void) => void = typeof requestIdleCallback === 'function'
  ? fn => requestIdleCallback(fn, { timeout: 2000 })
  : fn => setTimeout(fn, 200) // Safari

let componentsWarmed = false
const sourcesWarmed = new Set<string>()

/** Warm the generator's components and, given a slug, that design's source. */
export function prefetchGenerator(slug?: string): void {
  idle(() => {
    if (!componentsWarmed) {
      void import('../components/AppContent.vue').catch(() => {})
      // A held-back engine means a metered connection: no 1.5 MB unasked. Not
      // marked warmed, so a later call (once consent is given) still does it.
      if (!needsConsent()) {
        componentsWarmed = true
        void import('../components/Viewer.vue').catch(() => {})
      }
    }
    if (slug && !sourcesWarmed.has(slug)) {
      sourcesWarmed.add(slug)
      void import('../designs/manifest').then(m => m.loadSource(slug)).catch(() => {})
    }
  })
}

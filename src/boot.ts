// The page's entry: starts the engine's SharedWorker before the app is even
// downloaded, then loads the app.
//
// The app is a dynamic import on purpose. Vite bundles every module script of
// index.html into one entry chunk, so a separate `<script src="/src/boot.ts">` would
// still wait for all of the app's JS and CSS; as the only entry this stays a few KB.
//
// The port is kept here unstarted: a MessagePort queues messages until `start()` /
// `onmessage`, so useDesignWorker adopts it later without missing any boot progress.

import { needsConsent } from './lib/dataConsent'

const NO_SHARED_WORKER = 'This app needs a current browser (SharedWorker support). Please update.'
const NO_MODULE_WORKER = 'This app needs a current browser (module SharedWorker support). Please update.'

let port: MessagePort | null = null
let startedAt = 0
let failure: string | null = typeof SharedWorker === 'undefined'
  ? NO_SHARED_WORKER
  : null

/** Why this browser can't run the engine, or null if it can (as far as we know yet). */
export function engineUnsupported(): string | null {
  return failure
}

/** When the SharedWorker was constructed (`performance.now()`), for the ready log. */
export function engineStartedAt(): number {
  return startedAt
}

/**
 * The engine's port, constructing the SharedWorker if it was held back. Idempotent.
 * Throws with a user-facing message when the browser can't run it.
 */
export function startEngine(): MessagePort {
  if (!port && !failure) {
    try {
      startedAt = performance.now()
      // The only place the worker URL is built, so every tab reaches the same worker.
      port = new SharedWorker(new URL('./worker/pyodide.worker.ts', import.meta.url), {
        type: 'module',
      }).port
    }
    catch {
      // Has SharedWorker but rejects module workers.
      failure = NO_MODULE_WORKER
    }
  }
  if (!port)
    throw new Error(failure ?? NO_SHARED_WORKER)
  return port
}

// On a metered-looking connection the worker waits for "Download and continue".
if (!failure && !needsConsent()) {
  try {
    startEngine()
  }
  catch {} // recorded in `failure`, surfaced by useDesignWorker
}

import('./main')

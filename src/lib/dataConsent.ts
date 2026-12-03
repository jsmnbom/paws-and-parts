/**
 * Consent to spend ~17 MB of the user's data on the CAD kernel.
 *
 * Booting the engine downloads Pyodide and the prebuilt boot assets (public/boot/) —
 * the nanocct kernel alone is ~7.5 MB compressed, 43 MB once unpacked. On a phone plan
 * that deserves an ask, so when the connection looks constrained the worker is held
 * back until the user agrees, and the answer is remembered forever after.
 *
 * There is no reliable "is this metered?" API: `navigator.connection` is Chromium-only
 * and Safari/Firefox expose nothing at all. So this is a heuristic, and every check is
 * a *positive* signal — when we can't tell, we don't nag.
 *
 * This asks a different question from the layout breakpoints: "is the viewport narrow"
 * is about a window, "is this a phone" is about a device.
 *
 * Plain functions with no Vue, so the tiny `boot.ts` entry can decide before the app
 * loads; `useDataConsent` is the reactive wrapper.
 */

// Stored as the strings "true" / "false", the format VueUse's useLocalStorage wrote,
// so earlier grants still count.
export const CONSENT_KEY = 'lab-data-consent'

export function hasConsented(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === 'true'
  }
  catch {
    return false // storage blocked
  }
}

export function grantConsent(): void {
  try {
    localStorage.setItem(CONSENT_KEY, 'true')
  }
  catch {}
}

/**
 * Phones only — a tablet is nearly always on wifi, so gating an iPad costs a tap and
 * buys nothing. Two positive signals, and a `false` from the first must not
 * short-circuit the second:
 *
 * - `userAgentData.mobile` is authoritative on Chromium and already phone-only (Chrome
 *   on an Android tablet reports `mobile: false`). Absent everywhere else.
 * - The UA regex is the only signal Safari and Firefox give us. Android *phones* carry
 *   a "Mobile" token that Android tablets omit. Nothing here matches iPadOS by design:
 *   iPadOS 13+ Safari ships a desktop ("Macintosh") UA.
 */
export function isPhone(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } }
  if (nav.userAgentData?.mobile)
    return true
  return /iPhone|Android.*Mobile|Windows Phone/i.test(navigator.userAgent)
}

// Not in TypeScript's lib.dom (Chromium-only).
export interface NetworkInformation extends EventTarget {
  saveData?: boolean
  type?: string
  effectiveType?: string
}

export function networkInformation(): NetworkInformation | undefined {
  return (navigator as Navigator & { connection?: NetworkInformation }).connection
}

export function connectionConstrained(): boolean {
  const c = networkInformation()
  return c?.saveData === true
    || c?.type === 'cellular'
    || ['slow-2g', '2g', '3g'].includes(c?.effectiveType ?? '')
    || isPhone()
}

/**
 * Whether to ask before booting. The stored flag doubles as the cold-cache check: a
 * warm HTTP cache implies a previous grant on this device.
 */
export function needsConsent(): boolean {
  return !hasConsented() && connectionConstrained()
}

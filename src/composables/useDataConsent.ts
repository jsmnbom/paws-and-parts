import { computed, ref } from 'vue'
import { connectionConstrained, CONSENT_KEY, grantConsent, hasConsented, networkInformation } from '../lib/dataConsent'

// Module scope, so App.vue and Generator.vue share one state. The listeners keep it in
// step with other tabs and with the connection changing (as useLocalStorage /
// useNetwork did).
const consented = ref(hasConsented())
const constrained = ref(connectionConstrained())

window.addEventListener('storage', (e) => {
  if (e.key === CONSENT_KEY || e.key === null)
    consented.value = hasConsented()
})
networkInformation()?.addEventListener('change', () => {
  constrained.value = connectionConstrained()
})

/** Reactive view of `lib/dataConsent` (see there for the heuristic). */
export function useDataConsent() {
  return {
    /** Whether to ask before booting. */
    needsConsent: computed(() => !consented.value && constrained.value),
    /** Remember the answer, so this is asked at most once per device. */
    grant: () => {
      grantConsent()
      consented.value = true
    },
  }
}

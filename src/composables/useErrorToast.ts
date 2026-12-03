import { onScopeDispose, watch } from 'vue'
import { useToast } from './useToast'

/**
 * A toast for each distinct `message`: the same failure re-run by the next slider
 * tick doesn't stack copies, and the toast goes when the message clears.
 */
export function useErrorToast(message: () => string | null, title: string) {
  const toast = useToast()
  let shown: { message: string, id: string | number } | null = null
  watch(message, (msg) => {
    if (msg === shown?.message)
      return
    if (shown)
      toast.remove(shown.id)
    shown = msg
      ? { message: msg, id: toast.add({
          color: 'error',
          icon: 'i-lucide-triangle-alert',
          title,
          description: msg,
        }).id }
      : null
  }, { immediate: true })
  // The toaster outlives the view.
  onScopeDispose(() => {
    if (shown)
      toast.remove(shown.id)
  })
}

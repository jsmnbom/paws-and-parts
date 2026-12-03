import { readonly, ref } from 'vue'

export type ToastColor = 'primary' | 'neutral' | 'error' | 'warning' | 'success'

export interface ToastOptions {
  title?: string
  description?: string
  /** Icon class, e.g. `i-lucide-triangle-alert`. */
  icon?: string
  color?: ToastColor
  /** Milliseconds before it closes itself; 0 keeps it until removed. Default 5000. */
  duration?: number
  /** Show the close button (default true). */
  close?: boolean
}

export interface Toast extends ToastOptions {
  id: string
  open: boolean
}

const MAX_TOASTS = 5
// Matches the exit animation in Toaster.vue.
const EXIT_MS = 200

// Module-level: one list for the app, rendered by the Toaster in App.vue.
const toasts = ref<Toast[]>([])
let nextId = 0

function add(options: ToastOptions): Toast {
  const toast: Toast = { ...options, id: `toast-${++nextId}`, open: true }
  toasts.value = [...toasts.value, toast].slice(-MAX_TOASTS)
  return toast
}

function remove(id: string | number) {
  const t = toasts.value.find(t => t.id === id)
  if (!t)
    return
  t.open = false
  setTimeout(() => {
    toasts.value = toasts.value.filter(t => t.id !== id)
  }, EXIT_MS)
}

function clear() {
  toasts.value = []
}

export function useToast() {
  return {
    toasts: readonly(toasts),
    add,
    remove,
    clear,
  }
}

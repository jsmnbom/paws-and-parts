<script setup lang="ts">
import type { ToastColor } from '../../composables/useToast'
import {
  ToastClose,
  ToastDescription,
  ToastPortal,
  ToastProvider,
  ToastRoot,
  ToastTitle,
  ToastViewport,
} from 'reka-ui'
import { useToast } from '../../composables/useToast'
import Button from './Button.vue'
import Progress from './Progress.vue'

// Mounted once, at the app root; the list itself lives in useToast().
const { toasts, remove } = useToast()

const ICON: Record<ToastColor, string> = {
  primary: 'text-primary-500',
  neutral: 'text-neutral-900',
  error: 'text-error-500',
  warning: 'text-warning-500',
  success: 'text-success-500',
}
const FOCUS: Record<ToastColor, string> = {
  primary: 'outline-primary-500/25 focus-visible:ring-primary-500',
  neutral: 'outline-neutral-900/25 focus-visible:ring-neutral-900',
  error: 'outline-error-500/25 focus-visible:ring-error-500',
  warning: 'outline-warning-500/25 focus-visible:ring-warning-500',
  success: 'outline-success-500/25 focus-visible:ring-success-500',
}
const BAR = {
  primary: 'primary',
  neutral: 'neutral',
  error: 'error',
  warning: 'primary',
  success: 'primary',
} as const
</script>

<template>
  <ToastProvider :duration="5000" swipe-direction="right">
    <ToastRoot
      v-for="t in toasts"
      :key="t.id"
      v-slot="{ remaining, duration }"
      :open="t.open"
      :duration="t.duration"
      class="relative flex items-start gap-2.5 overflow-hidden rounded-lg bg-white p-4 shadow-lg ring ring-neutral-200 focus-visible:outline-3 data-[state=closed]:animate-[ui-fade-out_200ms_ease-in] data-[state=open]:animate-[ui-toast-in_200ms_ease-out] data-[swipe=cancel]:translate-x-0 data-[swipe=end]:animate-[ui-toast-swipe-out_200ms_ease-out] data-[swipe=move]:translate-x-[var(--reka-toast-swipe-move-x)] data-[swipe=move]:transition-none"
      :class="FOCUS[t.color ?? 'primary']"
      @update:open="(open: boolean) => { if (!open) remove(t.id) }"
    >
      <span v-if="t.icon" :class="[t.icon, ICON[t.color ?? 'primary']]" class="size-5 shrink-0" aria-hidden="true" />
      <div class="min-w-0 flex flex-1 flex-col">
        <ToastTitle v-if="t.title" class="text-sm font-medium text-neutral-900">
          {{ t.title }}
        </ToastTitle>
        <ToastDescription v-if="t.description" class="text-sm text-neutral-500" :class="{ 'mt-1': t.title }">
          {{ t.description }}
        </ToastDescription>
      </div>
      <ToastClose v-if="t.close !== false" as-child>
        <Button variant="link" color="neutral" icon="i-lucide-x" aria-label="Close" class="shrink-0 p-0" />
      </ToastClose>
      <Progress
        v-if="t.open && remaining > 0 && duration"
        :model-value="remaining / duration * 100"
        :color="BAR[t.color ?? 'primary']"
        size="sm"
        aria-label="Time left"
        class="absolute inset-x-0 bottom-0"
      />
    </ToastRoot>

    <ToastPortal>
      <ToastViewport class="fixed bottom-4 right-4 z-[100] flex w-[calc(100%-2rem)] flex-col gap-4 outline-none sm:w-96" />
    </ToastPortal>
  </ToastProvider>
</template>

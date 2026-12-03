<script setup lang="ts">
import { useLocalStorage } from '@vueuse/core'
import { computed, ref, useId } from 'vue'

// Two panes side by side from `lg` up, the start one resizable (in rem). Below
// `lg` they stack with the end pane on top at 45svh; DOM order stays start, end.
const props = withDefaults(defineProps<{
  defaultSize?: number
  minSize?: number
  maxSize?: number
  storageKey?: string
  startClass?: unknown
  endClass?: unknown
  handleLabel?: string
}>(), {
  defaultSize: 24,
  minSize: 18,
  maxSize: 44,
  storageKey: 'lab-layout',
  handleLabel: 'Resize panels',
})

const clamp = (v: number) => Math.min(props.maxSize, Math.max(props.minSize, v))

// UDashboardGroup kept `{"size":…,"collapsed":…}` under `<key>-panel-controls`;
// take its width over once.
function migrateLegacy(): number | undefined {
  const legacyKey = `${props.storageKey}-panel-controls`
  try {
    const raw = localStorage.getItem(legacyKey)
    if (raw === null)
      return undefined
    localStorage.removeItem(legacyKey)
    const size = Number(JSON.parse(raw)?.size)
    return Number.isFinite(size)
      ? size
      : undefined
  }
  catch {
    return undefined
  }
}

const stored = useLocalStorage<number>(props.storageKey, migrateLegacy() ?? props.defaultSize)
const size = computed({
  get: () => (Number.isFinite(stored.value)
    ? clamp(stored.value)
    : props.defaultSize),
  set: (v: number) => {
    stored.value = Math.round(clamp(v) * 100) / 100
  },
})

const startId = useId()
const dragging = ref(false)
let drag: { x: number, size: number, remPx: number } | null = null

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0)
    return
  e.preventDefault()
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  drag = {
    x: e.clientX,
    size: size.value,
    remPx: Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
  }
  dragging.value = true
}

function onPointerMove(e: PointerEvent) {
  if (drag)
    size.value = drag.size + (e.clientX - drag.x) / drag.remPx
}

function onPointerUp(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement
  if (el.hasPointerCapture(e.pointerId))
    el.releasePointerCapture(e.pointerId)
  drag = null
  dragging.value = false
}

function onKeydown(e: KeyboardEvent) {
  const step = e.shiftKey ? 4 : 1
  const next = {
    ArrowLeft: size.value - step,
    ArrowRight: size.value + step,
    Home: props.minSize,
    End: props.maxSize,
  }[e.key]
  if (next === undefined)
    return
  e.preventDefault()
  size.value = next
}
</script>

<template>
  <div
    class="flex min-h-0 flex-1 overflow-hidden max-lg:flex-col-reverse"
    :class="dragging ? 'cursor-ew-resize select-none' : ''"
    :style="{ '--split-size': `${size}rem` }"
  >
    <div
      :id="startId"
      class="relative flex min-h-0 min-w-0 flex-col max-lg:flex-1 lg:w-[var(--split-size)] lg:shrink-0"
      :class="[startClass, dragging ? 'pointer-events-none' : '']"
    >
      <slot name="start" />
    </div>
    <div
      role="separator"
      tabindex="0"
      aria-orientation="vertical"
      :aria-label="handleLabel"
      :aria-controls="startId"
      :aria-valuenow="size"
      :aria-valuemin="minSize"
      :aria-valuemax="maxSize"
      class="relative w-px shrink-0 cursor-ew-resize touch-none select-none outline-none transition-colors before:absolute before:inset-y-0 before:z-1 before:content-[''] before:-left-1.5 before:-right-1.5 focus-visible:bg-primary-500 max-lg:hidden"
      :class="dragging ? 'bg-primary-500' : 'bg-neutral-200'"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @keydown="onKeydown"
      @dblclick="size = defaultSize"
    />
    <div
      class="relative flex min-h-0 min-w-0 flex-1 flex-col max-lg:h-[45svh] max-lg:flex-none"
      :class="[endClass, dragging ? 'pointer-events-none' : '']"
    >
      <slot name="end" />
    </div>
  </div>
</template>

import type { Ref } from 'vue'
import type { JsonSchema, Preset } from '../lib/protocol'
import type { Params } from './useParams'
import { computed, ref } from 'vue'
import { defaultsFor } from './useParams'

/**
 * A design's presets. One covers every field not flagged `preset_stable` (the
 * user's own, like the chain's link count) and is applied by replacement.
 */
export function usePresets(opts: {
  schema: Readonly<Ref<JsonSchema | null>>
  presets: Readonly<Ref<Preset[]>>
  presetLabel: Readonly<Ref<string>>
  params: Ref<Params>
  /** After a preset was applied: it rewrote the design, so reframe the view. */
  onApply: () => void
}) {
  const { schema, presets, presetLabel, params } = opts

  // Re-derived on seed (`detect`), so a shared link lights the right chip.
  const activePreset = ref<string | null>(null)

  const presetFields = computed(() =>
    Object.entries(schema.value?.properties ?? {})
      .filter(([, p]) => !p.preset_stable)
      .map(([name]) => name),
  )

  /** What the form would hold if `p` were applied: defaults with the preset over them. */
  function presetTarget(p: Preset): Params {
    return {
      ...defaultsFor(schema.value!),
      ...p.params,
    }
  }

  function matchesPreset(p: Preset): boolean {
    const target = presetTarget(p)
    return presetFields.value.every(name => params.value[name] === target[name])
  }

  /** Light the preset the current params exactly match, if any. */
  function detect() {
    activePreset.value = schema.value
      ? presets.value.find(matchesPreset)?.name ?? null
      : null
  }

  function applyPreset(p: Preset) {
    if (!schema.value)
      return
    const next = presetTarget(p)
    for (const [name, prop] of Object.entries(schema.value.properties)) {
      if (prop.preset_stable && params.value[name] !== undefined)
        next[name] = params.value[name]
    }
    params.value = next
    activePreset.value = p.name
    opts.onApply()
  }

  // Editing a preset's field marks the chip rather than clearing it.
  const presetEdited = computed(() => {
    const p = presets.value.find(x => x.name === activePreset.value)
    return !!p && !matchesPreset(p)
  })

  const activeDescription = computed(() =>
    presets.value.find(p => p.name === activePreset.value)?.description,
  )

  // The rule ParamForm draws above the preset's fields; none without presets.
  const presetGroupLabel = computed(() => {
    if (!presets.value.length)
      return undefined
    if (!activePreset.value)
      return presetLabel.value
    return `${presetLabel.value} · ${activePreset.value}${presetEdited.value ? ', edited' : ''}`
  })

  return {
    activePreset,
    presetEdited,
    activeDescription,
    presetGroupLabel,
    applyPreset,
    detect,
  }
}

import type { Ref } from 'vue'
import type { JsonSchema, ParamValue } from '../lib/protocol'
import { useDebounceFn, useLocalStorage } from '@vueuse/core'
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { decodeParams, encodeParams, exportFilename } from '../lib/paramsUrl'

export type Params = Record<string, ParamValue>

export function defaultsFor(s: JsonSchema): Params {
  const defaults: Params = {}
  for (const [name, prop] of Object.entries(s.properties))
    defaults[name] = (prop.default as ParamValue) ?? prop.sliderMin ?? prop.minimum ?? 0
  return defaults
}

/**
 * The form's values for one design: seeded from defaults, then the values stored
 * for it, then the URL; mirrored back to both; built on every change.
 */
export function useParams(opts: {
  slug: string
  schema: Readonly<Ref<JsonSchema | null>>
  params: Ref<Params>
  /** After the params were replaced wholesale (seeded or reset). */
  onReplaced: () => void
  /** Every change, the initial seed included. */
  onChange: (p: Params) => void
  /** A field flagged `recenter` changed. */
  onRecenter: () => void
}) {
  const { slug, schema, params } = opts
  const route = useRoute()
  const router = useRouter()

  // Stored the way the URL carries them (non-defaults, as strings), so they go
  // back through `decodeParams`, which drops fields the design no longer has.
  const storedParams = useLocalStorage<Record<string, string>>(`lab-params:${slug}`, {})

  // A schema change keeps the values of fields that still exist, so a reload
  // doesn't reset the form; on first load, a shared link wins over stored values.
  watch(schema, (s) => {
    if (!s)
      return
    const kept: Params = {}
    for (const name of Object.keys(s.properties)) {
      if (params.value[name] !== undefined)
        kept[name] = params.value[name]
    }
    params.value = {
      ...defaultsFor(s),
      ...decodeParams(storedParams.value, s),
      ...decodeParams(route.query, s),
      ...kept,
    }
    opts.onReplaced()
  }, { immediate: true })

  const writeUrl = useDebounceFn((p: Params) => {
    if (!schema.value)
      return
    const query = encodeParams(p, schema.value)
    storedParams.value = query
    router.replace({
      name: 'generator',
      params: { slug },
      query,
    })
  }, 200)

  // `immediate`: the schema may have arrived before this (lazy) component mounted,
  // in which case the seed above ran before this watcher existed and must build too.
  watch(params, (p) => {
    if (Object.keys(p).length) {
      opts.onChange(p)
      writeUrl(p)
    }
  }, { deep: true, immediate: true })

  // Fields that rearrange the whole design (`recenter`) reframe the view; every
  // other change keeps the camera.
  const recenterKey = computed(() =>
    Object.entries(schema.value?.properties ?? {})
      .filter(([, prop]) => prop.recenter)
      .map(([name]) => `${name}=${params.value[name]}`)
      .join('|'),
  )
  watch(recenterKey, () => opts.onRecenter())

  // The same test the URL encoding makes.
  const changedFromDefaults = computed(() =>
    !!schema.value && Object.keys(encodeParams(params.value, schema.value)).length > 0,
  )

  /** Every parameter back to its default, and the stored ones forgotten. */
  function resetAll() {
    if (!schema.value)
      return
    params.value = defaultsFor(schema.value)
    storedParams.value = {}
    opts.onReplaced()
  }

  /** Base file name for exports and screenshots: the slug plus the changed params. */
  function filename(): string {
    return schema.value
      ? exportFilename(params.value, schema.value, slug)
      : slug
  }

  return { changedFromDefaults, resetAll, filename }
}

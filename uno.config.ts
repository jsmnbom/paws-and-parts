import type { CSSObject, VariantObject } from 'unocss'
import { colors } from '@unocss/preset-wind4/colors'
import { defineConfig, presetIcons, presetWind4 } from 'unocss'

// The app's two palettes; vite.config.ts's tcvIcons() takes literals from here too.
export const palette = {
  primary: colors.pink,
  neutral: colors.zinc,
} as const

// `--c-primary-500` etc., for CSS that can't use utilities (Viewer.vue's tcv overrides).
const paletteVars = Object.entries(palette)
  .flatMap(([role, shades]) => Object.entries(shades).map(([s, v]) => `--c-${role}-${s}:${v};`))
  .join('')

// Status colours: bare `text-error` / `bg-error/10` mean the 500 shade, as in Nuxt UI.
function withDefault<T extends Record<number, string>>(shades: T) {
  return { ...shades, DEFAULT: shades[500] }
}

// Square corners everywhere (the old Nuxt UI `--ui-radius: 0`); `rounded-full` stays.
const square = Object.fromEntries(
  'DEFAULT xs sm md lg xl 2xl 3xl 4xl'.split(' ').map(k => [k, '0']),
)

function iconSet(name: string) {
  return () => import(`@iconify-json/${name}/icons.json`, {
    with: { type: 'json' },
  }).then(m => m.default)
}

// Button looks, copied from Nuxt UI's button theme with its tokens resolved to
// light-mode shades. Shortcuts sort before plain utilities, so a class passed by
// the caller (`p-0`, `text-neutral-400`) wins over these.
const FOCUS = 'focus-visible:outline-3 focus-visible:outline-offset-0'
const buttons: Record<string, string> = {
  'btn': 'inline-flex items-center rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-75 aria-disabled:opacity-75 aria-disabled:pointer-events-none',
  'btn-xs': 'px-2 py-1 text-xs gap-1',
  'btn-sm': 'px-2.5 py-1.5 text-xs gap-1.5',
  'btn-md': 'px-2.5 py-1.5 text-sm gap-1.5',
  'btn-lg': 'px-3 py-2 text-sm gap-2',
  'btn-xl': 'px-3 py-2 text-base gap-2',
  // Icon only.
  'btn-xs-square': 'p-1 text-xs gap-1',
  'btn-sm-square': 'p-1.5 text-xs gap-1.5',
  'btn-md-square': 'p-1.5 text-sm gap-1.5',
  'btn-lg-square': 'p-2 text-sm gap-2',
  'btn-xl-square': 'p-2 text-base gap-2',

  // Hover/active styles are separate (`-hover`) so Button can leave them off when
  // disabled: a `disabled:` reset or `:not(:disabled)` guard would either lose to
  // the hover rule or outweigh a caller's `hover:` class.
  'btn-solid-primary': `text-white bg-primary-500 outline-primary-500/25 ${FOCUS}`,
  'btn-solid-primary-hover': 'hover:bg-primary-500/75 active:bg-primary-500/75',
  'btn-solid-error': `text-white bg-error-500 outline-error-500/25 ${FOCUS}`,
  'btn-solid-error-hover': 'hover:bg-error-500/75 active:bg-error-500/75',
  'btn-solid-neutral': `text-white bg-neutral-900 outline-neutral-900/25 ${FOCUS}`,
  'btn-solid-neutral-hover': 'hover:bg-neutral-900/90 active:bg-neutral-900/90',

  'btn-outline-primary': `ring ring-inset ring-primary-500/50 text-primary-500 outline-primary-500/25 ${FOCUS} focus-visible:ring-primary-500`,
  'btn-outline-primary-hover': 'hover:bg-primary-500/10 active:bg-primary-500/10',
  'btn-outline-error': `ring ring-inset ring-error-500/50 text-error-500 outline-error-500/25 ${FOCUS} focus-visible:ring-error-500`,
  'btn-outline-error-hover': 'hover:bg-error-500/10 active:bg-error-500/10',
  'btn-outline-neutral': `ring ring-inset ring-neutral-300 text-neutral-700 bg-white outline-neutral-900/25 ${FOCUS} focus-visible:ring-neutral-900`,
  'btn-outline-neutral-hover': 'hover:bg-neutral-100 active:bg-neutral-100',

  'btn-ghost-primary': `text-primary-500 outline-primary-500/25 ${FOCUS}`,
  'btn-ghost-primary-hover': 'hover:bg-primary-500/10 active:bg-primary-500/10',
  'btn-ghost-error': `text-error-500 outline-error-500/25 ${FOCUS}`,
  'btn-ghost-error-hover': 'hover:bg-error-500/10 active:bg-error-500/10',
  'btn-ghost-neutral': `text-neutral-700 outline-neutral-900/25 ${FOCUS}`,
  'btn-ghost-neutral-hover': 'hover:bg-neutral-100 active:bg-neutral-100',

  'btn-link-primary': `text-primary-500 outline-primary-500/25 ${FOCUS}`,
  'btn-link-primary-hover': 'hover:text-primary-500/75 active:text-primary-500/75',
  'btn-link-error': `text-error-500 outline-error-500/25 ${FOCUS}`,
  'btn-link-error-hover': 'hover:text-error-500/75 active:text-error-500/75',
  'btn-link-neutral': `text-neutral-500 outline-neutral-900/25 ${FOCUS}`,
  'btn-link-neutral-hover': 'hover:text-neutral-700 active:text-neutral-700',
}

// Everything Uno emits goes in cascade layers (`properties, theme, base, uno`), so any
// unlayered CSS (three-cad-viewer's and Monaco's stylesheets, scoped component
// styles) beats the reset and utilities whatever its specificity or load order.
// That includes the `@property` fallback for browsers without it (`*{--un-…}`),
// which unlayered would override every utility that sets one of those variables.
const LAYER_ALIAS: Record<string, string | null> = {
  properties: 'properties',
  theme: 'theme',
  // presetWind4's reset, then ours.
  base: 'base',
  preflights: 'base',
}

// `hover:` only where the device can hover, as in Tailwind 4: a tap on a touch
// screen otherwise leaves the hover style stuck. Ordered ahead of the preset's
// pseudo-class variant, which would claim `hover:` first.
const hoverIfHoverable: VariantObject = {
  name: 'hover-if-hoverable',
  order: -1,
  match(matcher) {
    if (!matcher.startsWith('hover:'))
      return
    return {
      matcher: matcher.slice(6),
      handle: (input, next) => next({
        ...input,
        selector: `${input.selector}:hover`,
        // `$$` nests it inside any parent already there (a breakpoint).
        parent: [input.parent, '@media (hover: hover)'].filter(Boolean).join(' $$ '),
      }),
    }
  },
}

// Tailwind 4's property lists, which also cover outline-color (focus rings).
const TRANSITION_COLORS = 'color,background-color,border-color,outline-color,text-decoration-color,fill,stroke,--un-gradient-from,--un-gradient-via,--un-gradient-to'
function transition(property: string): CSSObject {
  return {
    'transition-property': property,
    // Literal defaults: the preset's theme vars are only emitted when its own rules use them.
    'transition-timing-function': 'var(--un-ease,cubic-bezier(.4,0,.2,1))',
    'transition-duration': 'var(--un-duration,150ms)',
  }
}

export default defineConfig({
  outputToCssLayers: {
    cssLayerName: layer => (layer in LAYER_ALIAS
      ? LAYER_ALIAS[layer]
      : 'uno'),
  },
  content: {
    pipeline: {
      // Icon and class names also live in .ts (manifest.ts, branding.ts, icon maps).
      include: ['src/**/*.{vue,ts}'],
    },
  },
  presets: [
    presetWind4(),
    presetIcons({
      collections: {
        'lucide': iconSet('lucide'),
        'simple-icons': iconSet('simple-icons'),
      },
      extraProperties: {
        'display': 'inline-block',
        'vertical-align': 'middle',
      },
    }),
  ],
  variants: [hoverIfHoverable],
  rules: [
    [
      'transition-colors',
      transition(TRANSITION_COLORS),
    ],
    [
      'transition',
      transition(`${TRANSITION_COLORS},opacity,box-shadow,transform,translate,scale,rotate,filter,-webkit-backdrop-filter,backdrop-filter,display,content-visibility,overlay,pointer-events`),
    ],
  ],
  theme: {
    colors: {
      primary: withDefault(palette.primary),
      neutral: palette.neutral,
      error: withDefault(colors.red),
      warning: withDefault(colors.yellow),
      success: withDefault(colors.green),
      info: withDefault(colors.blue),
    },
    radius: square,
  },
  shortcuts: {
    ...buttons,
    // A form field's label (Nuxt UI's form-field `label` slot).
    'field-label': 'block font-medium text-neutral-700',
    // The small all-caps section label (preset strip, form rule).
    'label-caps': 'text-[10px] font-medium uppercase tracking-wider',
    // Text-like inputs and select triggers (Nuxt UI's `outline` input variant).
    'input-base': 'w-full rounded-md border-0 bg-white text-neutral-900 ring ring-inset ring-neutral-300 placeholder:text-neutral-400 transition-colors outline-primary-500/25 focus-visible:outline-3 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-75',
    'input-invalid': 'ring-error-500 outline-error-500/25 focus-visible:ring-error-500',
    // Floating panels: popover, dropdown, select list.
    'panel-float': 'bg-white shadow-lg rounded-md ring ring-neutral-200',
    // Pair with reka's CollapsibleContent (Nuxt UI's collapsible animation).
    'collapsible-content': 'data-[state=open]:animate-[ui-collapsible-down_200ms_ease-out] data-[state=closed]:animate-[ui-collapsible-up_200ms_ease-out] data-[state=closed]:overflow-hidden',
    'pop-in': 'data-[state=open]:animate-[ui-scale-in_100ms_ease-out] data-[state=delayed-open]:animate-[ui-scale-in_100ms_ease-out] data-[state=instant-open]:animate-[ui-scale-in_100ms_ease-out] data-[state=closed]:animate-[ui-scale-out_100ms_ease-in]',
  },
  preflights: [
    {
      getCSS: () => [
        `:root{${paletteVars}}`,
        'html,body,#app{height:100%;margin:0}',
        // A stacking context, so no z-index inside the app rises above portalled overlays.
        '#app{isolation:isolate}',
        // Nuxt UI's base layer, light only.
        `body{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;color:${palette.neutral[700]};background-color:#fff;color-scheme:light}`,
        'a:focus-visible{outline-offset:0}',
        '@keyframes ui-scale-in{from{opacity:0;transform:scale(.95)}to{opacity:1;transform:scale(1)}}',
        '@keyframes ui-scale-out{from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(.95)}}',
        '@keyframes ui-collapsible-down{from{height:0;overflow:hidden}to{height:var(--reka-collapsible-content-height);overflow:hidden}}',
        '@keyframes ui-collapsible-up{from{height:var(--reka-collapsible-content-height);overflow:hidden}to{height:0;overflow:hidden}}',
        '@keyframes ui-toast-in{from{transform:translateY(100%)}to{transform:none}}',
        '@keyframes ui-fade-out{from{opacity:1}to{opacity:0}}',
        '@keyframes ui-toast-swipe-out{from{transform:translateX(var(--reka-toast-swipe-end-x))}to{transform:translateX(100%)}}',
      ].join('\n'),
    },
  ],
})

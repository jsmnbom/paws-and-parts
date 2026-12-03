# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**build123d-lab** — a browser playground for parametric 3D-printable **designs**.
Everything runs client-side: Python (build123d) executes in a web worker via
Pyodide + nanocct (OCCT compiled to WebAssembly), geometry is tessellated with ocp-tessellate and rendered with
three-cad-viewer. No server. See `README.md` for the stack table.

**Engine vs. content.** `build123d-lab` is the reusable engine (the Vue app shell,
`ParamForm`/`Viewer`, worker, protocol, `proto.py` SDK, `runtime.py`, and the
build/deploy/wheel tooling). **Paws & Parts** is this repo's content: the
`src/designs/` gallery + `src/branding.ts`. The engine depends only on two seams —
the **design manifest** (`src/designs/manifest.ts`) and the **branding config**
(`src/branding.ts`) — never on a specific design's internals, so it stays cheap to
extract later. A single design ("chain") is just one bundled entry.

## Commands

Toolchain is managed with [mise] (`.mise.toml` pins Node 25, pnpm 10, Python 3.13, uv).

```sh
mise install          # toolchain
pnpm install          # JS/TS deps
uv sync --extra dev   # Python dev env, for authoring/type-checking src/python natively

pnpm fetch:wheels     # the kernel + ported wheels into vendor/wheels/ (needs gh)
pnpm gen:boot         # build public/boot/ from the wheels; rerun after changing them,
                      # mocks.py, wheels.py or the Pyodide version (see below)

pnpm dev              # Vite dev server (http://localhost:5173)
pnpm typecheck        # vue-tsc --noEmit
pnpm build            # typecheck + production build to dist/
uv run ruff format src/python   # formatting only (see below)
```

The user runs `ruff format` and tests themselves — don't run them. To verify a
change, instruct the user how to exercise it (dev server, or the native
round-trip below), rather than running a test suite (there is none).

Exercise the Python contract natively — same source the worker runs (`design.py`
is imported by name, with `proto.py` on `sys.path`, so pydantic can resolve the
design's forward refs):

```sh
uv run python -c "import sys; sys.path.insert(0,'src/python'); \
  sys.path.insert(0,'src/designs/chain'); import proto, design; \
  D = proto.load_design(vars(design)); print(D(D.Parameters()))"
```

## The single-source-of-truth contract

To add a design, follow `.claude/skills/add-design/SKILL.md` (the `add-design`
skill): it is one new `src/designs/<slug>/design.py`, nothing else to register.

The seam is defined in `src/python/proto.py` (the design-authoring **SDK**) and
implemented by each `src/designs/<slug>/design.py` (chain is the reference one).
`proto.py` is the one place that states the whole contract — read its module
docstring first.

A design module exposes exactly one **`Design` subclass**:

- `class Chain(Design[Parameters])` — the generic arg binds the pydantic
  `Parameters` type (auto-extracted in `Design.__init_subclass__`), so the form
  schema is available via `Chain.Parameters.model_json_schema()` before any
  geometry exists.
- **Instantiating** `Chain(params)` *builds* the geometry into `self` (a
  build123d `Compound`, like `BasePartObject`) — construction **is** the build.
- `Chain.analyze(self) -> Report` (optional) returns the printability report,
  reading `self` directly. `Chain.PRESETS` (optional) are curated starting points
  — `Preset(name, description, params=Parameters(...))`, so each holds a *real
  validated* `Parameters` and everything it doesn't name keeps the field default —
  titled by `PRESET_LABEL` ("Link shape"). A preset is applied by **replacement**
  — schema defaults, the preset's `params` over them, then every field flagged
  `preset_stable=True` (a `json_schema_extra` hint: the chain's link count,
  layout, center skip) restored to the user's value. `Design.presets_json()` drops
  the stable fields on the way out, so a preset can never name one. Designs declare
  their stable fields first, so the form can rule off where the preset's territory
  starts.
- Gallery metadata is the module **docstring** (first line = name, rest =
  description) plus optional `__author__`, `__urls__` (`{label: url}` → per-design
  footer links, icons auto-derived from the URL host), `__blank__ = True` and
  `__experimental__ = True` — the latter marking a design that isn't finished
  (geometry/params still moving, not print-verified): it gets an "Experimental"
  badge on its gallery card *and* in the generator header, and sorts after the
  finished designs in the gallery.
  `__urls__` is for *outbound* links only: `manifest.ts` appends a "Source" link
  pointing at that design's own `design.py` at the build's commit (`__GIT_HASH__`,
  `HEAD` in a dev build), so no design hardcodes a repo URL.
  `manifest.ts` scrapes them from the source text for the gallery card / generator
  footer (co-located so they can't drift; no Python boot needed to read them).
- The generator header has a **Screenshot** button that saves a clean PNG of the
  current view (via the viewer's `captureScreenshot`, axes/marker stripped). It's a
  general-purpose save, and also the way to make a design's gallery-card
  **thumbnail**: an optional `src/designs/<slug>/thumb.png` (globbed by
  `manifest.ts`; cards fall back to a box icon when absent) — take a screenshot and
  rename it to `thumb.png` in the design's directory.

`runtime.py` binds to this via `proto.load_design(namespace)`, holding the active
subclass as `ActiveDesign` — it never reaches for loose `build`/`analyze` globals.
The engine boots **without** a design; the frontend selects one by slug and
`reload_design(source)` loads it as the `design` module and rebinds `ActiveDesign`.
Keep the contract clean; don't leak chain-specifics into
`proto.py`/the worker/runtime/frontend.

- Cross-field rules (`link_width >= link_thickness`, etc.) live in a pydantic
  `@model_validator(mode="after")`, **not** duplicated in JS. The form learns
  about violations by attempting a build and rendering the returned
  `ValidationError` inline. There is no separate client-side validation.
- A parameter is declared with one of `proto.py`'s field helpers — `SliderField` /
  `ChoiceField` / `SelectField` / `CardsField` / `ToggleField` — which wrap
  pydantic's `Field`: they take the validation bounds *and* the widget hints,
  stamping a `widget` discriminator
  (`"slider"`/`"shape"`/`"select"`/`"cards"`/`"toggle"`) into
  `json_schema_extra` that the form switches on. **The helper you call is what
  picks the widget**; `Option(value, label, description, wire=...)` is the shared
  option type for `SelectField`/`CardsField` (`wire` is an optional preview both
  render). A field's **attribute docstring** is its description — `proto.BaseModel`
  sets `use_attribute_docstrings=True`, which is why `reload_design` must give the
  design a real module identity (below). Add a new parameter type by adding a
  helper there + a branch in `ParamField.vue`. All four also take
  `recenter=True` (the chain's `layout`): the viewer normally holds the user's
  camera across rebuilds, but a flagged field — like applying a preset, which
  always does it — reframes on the new geometry instead (`Viewer.resetView()`);
  and `advanced=True` (the knob's fillets/tolerances), which files the field under
  a closed "Advanced" disclosure at the end of the form instead of the main run of
  controls — a display hint, not a parameter, so nothing extra reaches the params
  object, the URL or the export filename. "How to show the form" stays
  co-located with the design. Schema→field resolution is in
  `src/components/ParamForm.vue` (grouping, `show_if`, dependent bounds) and one
  field is drawn by `ParamField.vue`, over the `Field` union in
  `src/lib/formFields.ts`; `src/lib/resolveSchema.ts` flattens pydantic's
  `$ref`/`$defs` first. Help text is written hard-wrapped and **unwrapped** by
  `proto` on the way out (`_unwrap`: paragraph breaks and list items kept — field
  descriptions via `BaseModel.model_json_schema`, plus `Choice`/`Option`/preset
  descriptions), so the form shows it `whitespace-pre-line` in an info popover
  (hover + click on desktop, tap elsewhere). A changed field shows a revert-to-
  default button (`Field.default`); "Reset all" sits in the preset strip and the
  compact header menu.
- The printability report is a flat list of findings built with `proto.Report`
  (`r.add(label, value, ...)`, auto-rolled `overall_status`/`summary`; `value` is
  numeric). Its `to_dict()` is mirrored by `PrintabilityReport` in `protocol.ts` and
  rendered generically by `PrintabilityPanel.vue`. The generic checks are `Report`
  methods (`check_geometry` / `check_bed_contact` / `check_overlap` /
  `check_floating` — each adds a finding, owning default thresholds/wording any
  design can reuse), alongside the printing constants `FIRST_LAYER_HEIGHT` /
  `MAX_OVERHANG_DEG`; design-specific choices (which face is the footprint, brim
  messaging, the chain's link lean) stay in the design's `analyze`.
- **Speed, opt-in per design.** `Design.FAST_PATCH = True` (chain, infinity-cube)
  runs build + analyze under `build123d_utils_jas.apply_fast_patch()`, scoped per
  call by `proto.fast_patch(enabled)` so other designs keep stock build123d. The
  patch makes `copy`/`moved` share the TopoDS and `bounding_box()` default to the
  **coarse** box — pass `optimal=True` wherever a box feeds a threshold
  (`check_floating` does). Separately, `@proto.memo` caches a pure sub-part builder
  `f(params, *args)` across builds, keyed on the fields it *actually read* (a
  recording proxy of `params`; properties/methods are followed through, but
  `model_dump()`/`vars()` defeat it) and handing out copies. `reload_design` calls
  `clear_memo()`; per-build hits/misses reach the `build-timing` console log.
  `Design.analyze`'s default is an empty report — a design opts into checks by
  calling the methods.
- `proto.py`'s `Choice` is a lightweight enum-like whose members are static
  methods (docstring → label/description) and whose SVG previews are generated
  from the *real* build123d outline, so previews can't drift from the geometry.

## Runtime architecture

Data flows main thread ↔ worker over a typed message protocol in
`src/lib/protocol.ts` (`WorkerRequest`/`WorkerResponse`). Read it first when
touching cross-boundary code.

- **Routing / views.** `src/main.ts` uses `createWebHistory` (real paths, no hash;
  `BASE_URL` carries a subpath if the host needs one). `/` → `src/views/Gallery.vue` (design cards
  from `manifest.ts`); `/m/:slug` → `src/views/Generator.vue` (the form+viewer for
  one design). `App.vue` constructs the **one** worker at the app root and
  `provide()`s it (`designWorkerKey`) so its boot warms while the gallery is
  browsed; both views inject it. Deep links are the host's job: on Cloudflare
  `wrangler.jsonc` serves `index.html` for unknown paths (`dist/404.html`, from the
  `spaFallback` Vite plugin, is the same trick for hosts like GitHub Pages).
- `src/worker/pyodide.worker.ts` — boots Pyodide once, then serves requests. Boot
  installs nothing: it restores a memory snapshot, lays site-packages down from one
  image and preloads the stream-compiled wasm modules (all from `public/boot/`, see
  "Python packages and boot assets"), then runs `lazy_imports.py` → `import
  build123d` → writes `proto.py` to the FS (it must be *importable*) → `runtime.py`.
  Each stage is timed, and the worker logs a one-line `boot …s:` summary. It
  boots with **no design**; the main thread sends `reload-design` (a bundled
  design's source) to bind one. A `host_bridge` JsModule lets
  Python post the tessellated Shapes tree straight to the main thread. Scheduler
  runs one Python call at a time: design reloads and builds **coalesce to
  latest-wins**, exports are FIFO. A build runs as **three Python calls**
  (`runBuild`: geometry → tessellate → analyze) with a macrotask yield between
  them, so a build the user has already superseded is **abandoned at the next
  phase boundary** (`build_abandon`, a `build-cancelled` reply, no frame). Those
  boundaries are the only place cancellation is possible at all: while Python
  runs, the worker's event loop is blocked, and the kernel's C++ calls have no interrupt
  points (CPython's own would need a `SharedArrayBuffer`, i.e. cross-origin
  isolation, which we don't set up).
- `src/python/runtime.py` — holds the active seam as `ActiveDesign` (bound by
  `reload_design`), and exposes worker-facing helpers: `get_schema_json`, the
  build phases `build_geometry` (validate → `ActiveDesign(params)`, staged in
  `_staged`) / `build_tessellate` / `build_analyze` / `build_abandon`,
  `export_bytes` (STEP via build123d; 3MF OrcaSlicer project via
  orca123d; reuses the last *finished* build, `_last_built`, when the requested
  params equal it, else builds), and `reload_design` (gallery select / dev hot-reload; returns
  `{ok, schema?, presets?, error?}`, surfacing a bad edit's traceback instead of
  throwing). It loads the source as a **real `design` module** (registered in
  `sys.modules`, source in `linecache`) rather than exec'ing it into a dict: that
  is what lets pydantic resolve the design's string annotations *and* read each
  field's attribute docstring back out of the source. A failed load restores the
  previous module and leaves `ActiveDesign` bound.
- `src/composables/useDesignWorker.ts` — worker lifecycle + reactive state (schema,
  shapes, `buildStage`/`buildPending`, fieldErrors, `buildError` (the form-level
  message), `shapesStale` (latest build failed, viewer shows an older result),
  report, `reloadError`, `reloading`), debounced `build` and `reloadDesign`, export. `build`'s debounce is
  asymmetric: a change following a lull (> `BUILD_IDLE_GAP_MS`) is a deliberate act
  and dispatches immediately, one on the heels of another is part of a burst and
  only its settling value is built (`BUILD_TRAILING_MS`). `buildStage` is what the
  worker is doing right now; `BuildProgress.vue` draws it as a hairline bar over
  the viewer (hidden for the first 200 ms, so quick rebuilds pass unremarked).
- `src/components/` — `BootProgress`, `BuildProgress` (the per-build bar, distinct
  from the boot bar), `ParamForm` (+ `ParamField`, one control), `Viewer`
  (three-cad-viewer
  wrapper), `PrintabilityPanel`, `ShapeSelect`, `ShapePreview`, `AppContent` (the
  form + viewer body), `CodeEditor` (lazy Monaco; loads only when the source view is
  first opened, so Monaco never touches the main bundle). The source view is
  **read-only** and presented as a layer that slides over the form inside the
  controls pane (a "Code" button in the header opens it; ✕ / Esc closes it) — live
  edits hot-swapping the design on every keystroke outran the error surface, so
  `CodeEditor` doesn't emit and `AppContent` doesn't call `reloadDesign`. With no
  authoring path, `BLANK` designs are filtered out of the gallery
  (`src/views/Gallery.vue`) while still reachable at `/m/<slug>`.
- Failures are loud: a build error is an alert at the *top* of `ParamForm`, a
  toast (`AppContent`, one per distinct message; also for "Analysis failed" and
  export failures) and, while `shapesStale`, a banner over the viewer whose "Show
  error" scrolls the form to it.
- `localStorage` keys: `lab-params:<slug>` (the last non-default params per design,
  in the URL's encoding; seeded as defaults → stored → URL query, cleared by
  "Reset all"), `lab-export-format`, `lab-layout` (pane sizes).
- `vite.config.ts`'s `tcvIcons()` also strips three-cad-viewer's page-level
  `body { overflow: hidden; user-select: none }` rule, which otherwise stays loaded
  after visiting a generator and stops the gallery scrolling.

Full regeneration on every parameter change (no incremental updates) — each
change re-runs `ActiveDesign(params)` and re-tessellates the whole design. First
load downloads about 17 MB and boots in a second or two; the boot progress bar
covers it and is a separate UI state from the sub-second per-build bar (`BuildProgress.vue`).

In dev, editing a `src/designs/<slug>/design.py` triggers a Vite page reload;
because the **SharedWorker survives page reloads**, the page reconnects to the
already-booted backend (no Pyodide reboot) and the Generator re-selects the fresh
source via `reload-design` — effectively a hot-swap with no boot bar. Editing an engine asset (worker/`proto.py`/`runtime.py`/…) still does a full
reload *and* reboots the interpreter (those are in the worker's import graph).

## Python packages and boot assets — these move together

**Nothing is installed in the browser.** Everything Python boots from is made
ahead of time by `pnpm gen:boot` (`scripts/gen-boot-assets.mjs`, with its Python
half in `scripts/boot_image.py`) and served from `public/` (git-ignored):

- `boot/site.<hash>.bin` — all of site-packages in one file: every wheel unpacked,
  compiled to **bytecode only** (no `.py`; tracebacks into library code have no
  source lines), trimmed (no metadata, type stubs, headers; parts of numpy and
  pydantic nothing imports — the `DROPPED` list), plus the stand-in modules. The
  worker lays it down into Pyodide's in-memory filesystem (`restoreSite`).
- `boot/wasm/…<hash>.wasm` — each compiled module (the kernel, numpy,
  pydantic_core) as a served file. The worker stream-compiles them while Python
  starts and hands them to Emscripten as already-loaded libraries; in the image an
  empty file stands where each module was.
- `boot/snapshot.<hash>.bin` — a Pyodide memory snapshot of the bare interpreter
  with the stdlib modules the boot imports already imported (private Pyodide API:
  `_makeSnapshot` / `_loadSnapshot`). It cannot hold packages.
- `boot.json` — the manifest: those file names, the Pyodide version, and a hash of
  the generator's inputs.

The generator boots the app in Node from the image it is about to write (once
plainly, once on the snapshot), so a bad trim or mock fails there, not in the
browser.

**Inputs** (`scripts/boot-inputs.mjs` lists and hashes them):

- `src/python/wheels.py` — the wheel list, data only: `REQUIREMENTS` (the human
  pins), `WHEEL_URLS` (exact PyPI URLs), `LOCAL_WHEELS` and `KERNEL_WHEEL`.
  Pyodide's own packages (numpy, pydantic and their deps) are named in the
  generator (`BUILTINS`) and come from the Pyodide release.
- `vendor/wheels/` (git-ignored) — the wheels that are not on PyPI: the **nanocct**
  kernel (nanobind bindings for OCCT 8.0.2, a trimmed build: only the classes the
  stack imports are bound, OCCT linked statically into one module, fonts/text in,
  IGES/glTF/STL/mesh readers out, no docstrings) and the packages ported to it
  (build123d, ocpsvg, ocp_gordon, orca123d, build123d-utils-jas, each `+nanocct`).
  `pnpm fetch:wheels` unpacks them from a draft GitHub release (needs a logged-in
  `gh` with write access); the tag is in that script in `package.json`.
- `src/python/mocks.py` — stand-ins for packages build123d imports at load but this
  app doesn't ship (IPython, ezdxf, scipy, lib3mf, threejs-materials, requests,
  svgwrite). Each module is a `lab_stubs.Stub` factory: holding one is fine,
  *calling* one raises `StubbedError` by name. Two are real code: scipy's
  `cKDTree.query_pairs` (every `Wire` goes through it) and fontTools, replaced by
  `src/python/lite/fonttools_ttlib.py` (the two font tables build123d reads).
- The Pyodide version (`pyodide` devDependency).

**Staleness is enforced.** The manifest records the inputs' hash; a Vite plugin
(`bootInputs` in `vite.config.ts`) gives the worker the current hash
(`virtual:boot-inputs-hash`) and fails `pnpm build` on a mismatch. So after
changing any input, run `pnpm gen:boot` — until then the worker refuses to boot
with that instruction.

Coupled invariants still kept by hand:
- `PYODIDE_VERSION` in `pyodide.worker.ts` **must equal** the `pyodide`
  devDependency (the worker checks the manifest's version against it).
- `typing-extensions`: build123d 0.13 needs ≥ 4.16 but Pyodide 314.x ships 4.15, so
  the generator leaves Pyodide's out (`BUILTINS_REPLACED`) and `WHEEL_URLS` carries
  the PyPI wheel. Drop that once Pyodide's own is new enough.
- `src/python/lazy_imports.py` (run by the worker before `import build123d`) makes
  installed-but-rarely-used packages import on first use (`lab_stubs.lazy`:
  svgelements, ocp_gordon, imagesize).
- `runtime.py` replaces build123d's `IGESControl_Controller.Init_s` with a no-op:
  the trimmed kernel has no IGES and `export_step` calls it.
- **`pyproject.toml` no longer mirrors the browser.** Native authoring still runs
  stock build123d on OCP (and `cadquery-ocp-stubs`), while the browser runs the
  nanocct ports. Designs must stick to the build123d API; nothing in
  `src/designs/` or the engine may import `OCP.*` or `nanocct.*` directly.
- `scripts/gen-pyodide-wheels.mjs` (`pnpm gen:wheels`, which resolved
  `REQUIREMENTS` into `WHEEL_URLS` with micropip) **cannot be used as it stands**:
  it doesn't know the local `+nanocct` wheels. `WHEEL_URLS` is hand-maintained
  until that is merged into `gen:boot`.

## Deploy

Cloudflare Workers static assets (`wrangler.jsonc`, `.github/workflows/deploy.yml`
on `main`): fetch wheels → `pnpm gen:boot` → `BOOT_ZSTD=1 pnpm build` →
`wrangler deploy`. `BOOT_ZSTD=1` (the `zstdBoot` plugin) stores everything under
`dist/boot/` zstd-compressed and writes `dist/_headers` marking it
`Content-Encoding: zstd`; Cloudflare serves those bytes as-is to browsers that
accept zstd and re-encodes for the rest. That is required, not an optimisation:
Cloudflare caps a file at 25 MiB (kernel 43 MB, snapshot 31 MB uncompressed) and
does not compress `.bin` itself. The same `_headers` gives the content-hashed files
(`boot/*`, `assets/*`) a year of immutable caching and makes `boot.json`
revalidate. A plain `pnpm build` (no `BOOT_ZSTD`) is for hosts without `_headers`
and for `vite preview`.

## Linting / type-checking

`ruff` is **formatting only** — `[tool.ruff.lint] select = []` makes `ruff check`
a no-op. Type-checking of `src/python` is Pylance (Pyright) in the editor (see
`.vscode/settings.json`), against `cadquery-ocp-stubs` (the native env is still
stock OCP; see the `pyproject.toml` note above).

[mise]: https://mise.jdx.dev

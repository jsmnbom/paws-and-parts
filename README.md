# Paws & Parts

A browser playground for parametric 3D-printable designs, running entirely
client-side. Python ([build123d]) runs in the browser via [Pyodide] + [nanocct];
geometry is tessellated with ocp-tessellate and rendered with [three-cad-viewer].
No server. Paws & Parts is the design gallery; **build123d-lab** is the reusable
engine underneath it.

## Stack

| Concern            | Choice                                            |
| ------------------ | ------------------------------------------------- |
| App framework      | Vue 3 + Vite (plain, client-side only)            |
| UI components      | Nuxt UI (standalone Vue mode) + Tailwind CSS      |
| Python runtime     | Pyodide **v314.0.7**, in a web worker               |
| CAD kernel         | nanocct **8.0.2.1** (OpenCascade 8.0.2 with nanobind bindings, a trimmed WebAssembly build) |
| CAD library        | build123d **0.13.1.dev481**, ported to nanocct (+ build123d-utils-jas **0.2.0**) |
| Tessellation       | ocp-tessellate **3.7.0**                          |
| 3D viewer          | three-cad-viewer **5.0.0** (bundles three **0.184.0**) |
| Parameter modeling | pydantic                                          |

The pinned versions above move together — see `src/python/wheels.py`.

## Toolchain

Managed with [mise] (Node, pnpm, Python, uv) — `.mise.toml` pins the versions.

```sh
mise install          # Node 25, pnpm 10, Python 3.13, uv
pnpm install          # JS/TS dependencies
uv sync --extra dev   # Python dev env (build123d + pydantic) for authoring/type-checking src/python
```

## Develop

Python is not installed in the browser at boot: `pnpm gen:boot` bakes the pinned
wheels into `public/boot/` ahead of time, and the dev server and the build refuse
assets that are out of date.

```sh
pnpm fetch:wheels     # kernel + ported wheels into vendor/wheels/ (not on PyPI; needs gh)
pnpm gen:boot         # build public/boot/ from them; rerun after changing the pins or mocks
pnpm dev              # Vite dev server (http://localhost:5173)
pnpm typecheck        # vue-tsc
pnpm build            # type-check + production build to dist/
```

Each design in `src/designs/<slug>/design.py` (a `Design` subclass; see
`src/python/proto.py`) can be exercised natively — it's the same source the worker
runs, though natively it runs on stock build123d + OCP, not the nanocct port:

```sh
uv run python -c "import sys; sys.path.insert(0,'src/python'); \
  sys.path.insert(0,'src/designs/chain'); import proto, design; \
  D = proto.load_design(vars(design)); print(D(D.Parameters()))"
uv run ruff format src/python   # ruff is formatting-only; type-checking is Pylance (see .vscode/settings.json)
```

## Architecture

- **`src/python/proto.py`** — the design-authoring SDK: the `Design` seam, the
  `Report` builder, and the field helpers. States the whole contract.
- **`src/designs/<slug>/design.py`** — one design: a single `Design` subclass that
  is the source of truth for both the form and the geometry (`chain` is the
  reference one). `src/designs/manifest.ts` bundles them for the gallery.
- **`src/python/wheels.py`**, **`mocks.py`** — what goes into the browser's
  site-packages: the pinned wheels, and stand-ins for packages build123d imports
  but the app doesn't ship. Build-time inputs only.
- **`scripts/gen-boot-assets.mjs`** — turns those into `public/boot/`: one image
  of site-packages as bytecode, the compiled modules as separately served `.wasm`
  files, and a memory snapshot of the interpreter, all named by content hash.
- **`src/python/runtime.py`** — binds the seam (`load_design`), tessellates with
  ocp-tessellate and posts the result to the viewer over a host bridge, and exposes
  schema / build / export / hot-reload helpers.
- **`src/worker/pyodide.worker.ts`** — boots Pyodide from those assets once, then
  serves latest-wins build requests and STEP / 3MF exports.
- **`src/composables/useDesignWorker.ts`** — worker lifecycle + reactive state.
- **`src/components/`** — `BootProgress`, `BuildProgress`, `ParamForm` (generated
  from the JSON schema), `Viewer` (three-cad-viewer wrapper), `PrintabilityPanel`.

First load downloads about 17 MB and boots in a second or two; a boot progress bar
covers it. After that, each parameter change re-runs the design and re-tessellates
the whole thing.

## Deploy

Cloudflare Workers static assets, from GitHub Actions on `main`
(`.github/workflows/deploy.yml`, `wrangler.jsonc`): fetch wheels, `pnpm gen:boot`,
`BOOT_ZSTD=1 pnpm build`, `wrangler deploy`. The `BOOT_ZSTD` build stores the boot
files zstd-compressed with a `_headers` file, which keeps each under Cloudflare's
25 MiB per-file limit and sets long-lived caching for the hashed files. It needs
the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets.

## AI use disclaimer

In the interest of transparency about its use: I used AI primarily for tedious,
mechanical work — large refactors, renames, boilerplate — where the outcome is
easy to verify. I also leaned on it for implementation *inspiration*, but in
practice much of that was reverted: I'd take the idea, decide I preferred a
different approach, and reimplement it my own way. The design decisions and the
final shape of the code are mine.

[build123d]: https://github.com/gumyr/build123d
[Pyodide]: https://pyodide.org
[nanocct]: https://github.com/bernhard-42/nanocct
[three-cad-viewer]: https://github.com/bernhard-42/three-cad-viewer
[mise]: https://mise.jdx.dev

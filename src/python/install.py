"""Pyodide-only: install the CAD stack.

Runs once at worker boot, after the built-in deps are loaded (see
pyodide.worker.ts). Mocks out OS-level and scientific packages the CAD stack declares
but that are unusable (or unnecessary) in the browser, then installs the WebAssembly
OCP wheels plus build123d and ocp-tessellate — by **direct wheel URL with
``deps=False``**, so no PyPI metadata is fetched and no dependency resolution runs at
boot (every transitive dep is either mocked below, a Pyodide built-in loaded via
``loadPackage`` in the worker, or another URL in ``_WHEEL_URLS``).

``REQUIREMENTS`` is the human-editable source of truth for versions; ``_WHEEL_URLS`` is
generated from it. The pinned ``*-OCP.wasm`` wheels are custom OpenCascade builds
published to PyPI (see github.com/Yeicor/OCP.wasm); their exact post-release stamps are
matched to build123d 0.13.0 (OCP 8) / ocp-tessellate 3.4.2. The JS-side viewer,
three-cad-viewer 5 (an npm dependency), consumes ocp-tessellate's nested-array shapes
format unchanged. Bump the Python set together, then regenerate ``_WHEEL_URLS``:

    node scripts/gen-pyodide-wheels.mjs
"""

from js import performance  # type: ignore[reportMissingImports]

# Timestamps for the boot timing (emitted as measures further down, once the
# wheels are in): what this file costs before any wheel is installed.
_t_start = performance.now()


# What the MOCKS block below declares: (distribution name, version, {module: source}).
# The worker writes the modules straight into site-packages (further down), with no
# package manager involved — importing micropip alone cost 0.3 s of boot.
# gen-pyodide-wheels.mjs execs the block and feeds the same list to
# ``micropip.add_mock_package``, where name and version satisfy the resolver.
_MOCKS: list[tuple[str, str, dict[str, str]]] = []


def _mock(name: str, version: str, modules: dict[str, str]) -> None:
  _MOCKS.append((name, version, modules))


# Source-of-truth pins. After editing, run: node scripts/gen-pyodide-wheels.mjs
REQUIREMENTS = [
  "cadquery-ocp-novtk-OCP.wasm==8.0.1.1.post202609241841",
  "pydantic==2.12.5",
  "build123d==0.13.0",
  "ocp-tessellate==3.4.2",
  "orca123d==0.1.2",
  "fonttools==4.63.0",
  "build123d-utils-jas==0.2.0",
]

# === MOCKS START (gen-pyodide-wheels.mjs execs this block to resolve REQUIREMENTS) ===
# --- Mock browser-unusable build123d deps our pipeline never exercises ---
# build123d imports these at package load but only touches them on code paths the
# chain generator mostly never hits: IPython for Jupyter-repr helpers, ezdxf for
# DXF import/export (we only build, tessellate, and export STEP/STL/SVG). Each
# stubbed module returns a ``lab_stubs.Stub`` for any attribute (PEP 562 module
# __getattr__), so the load-time imports — and even class-body accesses like
# ``ezdxf.units.MM`` or the ``version=ezdxf.DXF2013`` default — resolve without
# pulling the real wheels and their heavy dependency trees (pygments,
# prompt_toolkit, etc.). ``Stub`` does what a MagicMock did here, without
# importing ``unittest.mock`` (and argparse, difflib, pprint… behind it) at boot.
_MAGIC = "from lab_stubs import stub_module\n__getattr__ = stub_module(__name__)\n"
_mock(
  "ipython",
  "8.37.0",
  modules=dict.fromkeys(
    ["IPython", "IPython.lib", "IPython.lib.pretty", "IPython.display"], _MAGIC
  ),
)
# ``ezdxf.colors`` is the one submodule we do exercise: build123d's ExportSVG
# (used for the shape-preview SVGs, see design.py) colour path does
# ``match color: ... case RGB() as rgb:``, and a class pattern requires ``RGB`` to
# be a real class — a stub raises "called match pattern must be a class". So
# give this submodule the real ``RGB``/``aci2rgb`` (a tiny, dependency-free part of
# ezdxf) while everything else stays a stub. ``aci2rgb`` is only reached for
# non-default colours, which this app never uses; the black default hits the
# ColorIndex branch instead.
_EZDXF_COLORS = (
  "from lab_stubs import stub_module\n"
  "from typing import NamedTuple\n"
  "class RGB(NamedTuple):\n"
  "    r: int = 0\n"
  "    g: int = 0\n"
  "    b: int = 0\n"
  "    def to_floats(self):\n"
  "        return (self.r / 255, self.g / 255, self.b / 255)\n"
  "def aci2rgb(index):\n"
  "    return RGB(0, 0, 0)\n"
  "__getattr__ = stub_module(__name__)\n"
)
_mock(
  "ezdxf",
  "1.4.2",
  modules={
    "ezdxf": _MAGIC,
    "ezdxf.colors": _EZDXF_COLORS,
    "ezdxf.math": _MAGIC,
    "ezdxf.units": _MAGIC,
    "ezdxf.entities": _MAGIC,
    "ezdxf.entities.boundary_paths": _MAGIC,
  },
)

# --- Mock the heavy scientific stack (scipy / scikit-learn / sympy) ---
# build123d and its ocp_gordon dependency import these at module load, but only
# ever call into them on code paths the chain generator never touches (convex
# hulls, Voronoi rounds, Bezier fitting, STL primitive detection). They are among
# the largest wheels Pyodide would fetch, so skipping them is the single biggest
# win for worker boot time. Empty mocks are not enough: the load-time
# ``from scipy... import ...`` lines must resolve, so each stubbed module exposes
# exactly the symbols imported at boot. Each is a ``lab_stubs.Stub``, which raises
# ``StubbedError`` naming itself if actually called, so an unexpected code path
# fails loudly instead of returning wrong geometry.
def _stubs(*names):
  return "from lab_stubs import Stub\n" + "".join(
    f"{n} = Stub(__name__ + '.{n}')\n" for n in names
  )


_mock(
  "scipy",
  "1.18.0",
  modules={
    "scipy": "",
    "scipy.integrate": _stubs("quad"),
    "scipy.optimize": _stubs("minimize", "minimize_scalar")
    + "class OptimizeResult(dict): pass\n",
    "scipy.spatial": _stubs("ConvexHull", "Voronoi"),
  },
)
_mock(
  "scikit-learn",
  "1.9.0",
  modules={"sklearn": "", "sklearn.cluster": _stubs("DBSCAN")},
)
_mock("sympy", "1.14.0", modules={"sympy": ""})

# --- Satisfy build123d's dependency resolution without letting micropip create dummy
# modules that would shadow the real ones the -OCP.wasm wheels provide.
_mock("cadquery-ocp-novtk", "8.0.1.1.0", modules={})

# --- Mock lib3mf: build123d only uses it for 3MF/STL meshing (b3d.Mesher), a code
# path this app never exercises — STEP export is build123d's own, and 3MF export
# goes through orca123d, which tessellates via OCP's BRep_Tool and writes the zip
# itself (no lib3mf). But build123d/mesher.py does ``from lib3mf import Lib3MF`` at
# package load, so the module must exist for ``import build123d`` to succeed. A
# stub keeps that import working while dropping the heavy real
# ``lib3mf-OCP.wasm`` wheel; any accidental use of Mesher would fail loudly
# instead of returning geometry.
_mock("lib3mf", "2.4.1", modules={"lib3mf": _MAGIC})

# --- Mock threejs-materials: build123d 0.13 imports it at package load
# (exporters3d.py, for PBR materials in glTF export) and bd_materials (a real,
# pure-Python dependency) reaches it lazily when a shape's ``material.pbr`` look is
# resolved. This app assigns no materials and never exports glTF, so neither path
# runs — but the real wheel would pull in Pillow, pygltflib (and its
# dataclasses-json/marshmallow tree) and platformdirs at boot. A stub module
# keeps the load-time ``from threejs_materials import ...`` working.
_mock(
  "threejs-materials", "1.2.5", modules={"threejs_materials": _MAGIC}
)

# --- Mock requests: build123d/exporters3d.py does ``import requests`` at package
# load, for one function that uploads a STEP file to a URL, which this app never
# calls (threejs-materials, the other user, is mocked above). The real package and
# its urllib3/idna/certifi/charset-normalizer tree cost ~1.5 s of boot to import,
# so the worker no longer loads the Pyodide built-in and an empty module stands in:
# the load-time import resolves, and any accidental use fails loudly.
_mock("requests", "2.34.2", modules={"requests": ""})

# === MOCKS END ===

# --- Install the WebAssembly OCP wheels plus build123d and ocp-tessellate ---
# ocp-tessellate does the actual meshing (see runtime.py's show()); its only
# non-mocked deps are pure-python (webcolors / cachetools / imagesize) and numpy,
# which the worker loads via loadPackage before this runs.
#
# GENERATED from REQUIREMENTS by scripts/gen-pyodide-wheels.mjs — do not edit by hand.
# The full closure of the pinned wheels (the five above plus their non-mocked,
# non-builtin transitive deps), each resolved to an exact PyPI URL so install runs with
# deps=False and never hits the PyPI metadata API at boot.
_WHEEL_URLS = [
  # === BEGIN GENERATED WHEEL URLS ===
  "https://files.pythonhosted.org/packages/01/f9/575c8d760eae1fc99651b7cc5efd96ad5379ca4d6b53750b0fb4fe983f34/imagesize-2.0.1-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/0b/84/74f748a3232155a19f09c74cdf7f19cb07623542c48c01a8d06b4f98c836/cadquery_ocp_novtk_ocp_wasm-8.0.1.1.post202609241841-cp314-cp314-pyemscripten_2026_0_wasm32.whl",
  "https://files.pythonhosted.org/packages/13/5e/29c3d8c4b290dee82387468a33ac06c663518a167963cdb9ff48e6bbd8f9/cadquery_ocp_proxy-8.0.1.1.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/16/a2/da58cdab8a6978376d66c909b06f4a1c9aafbd23163540741c75a51b675e/build123d-0.13.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/1e/a3/bc588e2dd19274f715e95a89f5998098d8fb9301349e2545a84b1042df5e/svgpathtools-1.8.0-py2.py3-none-any.whl",
  "https://files.pythonhosted.org/packages/2a/61/4f22974be46a3d16b11422db01422eddd020e52ee7ab42902add3f8c9c0a/bd_materials-0.2.5-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/2c/47/c99d5268f354002ce80f8d029cd9d7d872969da1de8b93d32de4dc56d6f4/fonttools-4.63.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/3e/dc/ffc8307cd048f4f1e28d95cff6fe694af74f2bae771af6da272701d9646a/ocp_gordon-0.3.1-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/48/2c/6c9bb53db56c8a12a736d2158a8b842a5993b96daabc29d90a098e840280/svgelements-1.9.6-py2.py3-none-any.whl",
  "https://files.pythonhosted.org/packages/49/d3/b8441a820a491ddfc024b0b0cf0393375b75ea13866d9c66727e54c2fc80/typing_extensions-4.16.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/6c/f5/d07cc8aec1ce477930fda90c981c356c9215f23b65a2108af2d8a8eb101d/ocp_tessellate-3.4.2-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/72/76/20fa66124dbe6be5cafeb312ece67de6b61dd91a0247d1ea13db4ebb33c2/cachetools-5.5.2-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/7b/98/f6aa7fe0783e42be3093d8ef1b0ecdc22c34c0d69640dfb37f56925cb141/anytree-2.13.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/d1/8a/6bc5abdae29b244ef55d7629c61105a4d30cc180216f1a00b08692c48796/orca123d-0.1.2-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/d1/f4/c6a34e9d6c329d47e4812c26952c1d6a1cb54ba0594ff0a7ffaa25ec38e8/build123d_utils_jas-0.2.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/f0/33/12020ba99beaff91682b28dc0bbf0345bbc3244a4afbae7644e4fa348f23/webcolors-24.8.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/f1/a5/4143c35ee979c5decc985ba4621f50fae1ec6977adf8ab0429c2a74be668/ocpsvg-0.7.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/ff/8e/43d45cf3e18e3f455e4b5ab333a7c27b8e38c4e535f7346b7148ce08eb65/trianglesolver-1.2-py3-none-any.whl",
  # === END GENERATED WHEEL URLS ===
]

# --- Put the mocks and the wheels in place ---
import asyncio
import importlib
import shutil
import sysconfig
from pathlib import Path

import host_bridge  # type: ignore[reportMissingImports]
from pyodide.ffi import to_js  # type: ignore[reportMissingImports]
from pyodide.http import pyfetch  # type: ignore[reportMissingImports]

# Pyodide's own "unpack this wheel and load its shared libraries" — what
# ``loadPackage`` and micropip both call. Private, but micropip depends on it too.
from pyodide_js._api import install as _install_buffer  # type: ignore[reportMissingImports]

_SITE = Path(sysconfig.get_path("purelib"))

# A mocked module that has submodules becomes a package (``scipy/__init__.py``),
# any other a plain file (``scipy/spatial.py``) — the layout micropip's mocks had.
for _, _, _modules in _MOCKS:
  for _name, _source in _modules.items():
    _parts = _name.split(".")
    if any(_other.startswith(_name + ".") for _other in _modules):
      _file = _SITE.joinpath(*_parts, "__init__.py")
    else:
      _file = _SITE.joinpath(*_parts[:-1], _parts[-1] + ".py")
    _file.parent.mkdir(parents=True, exist_ok=True)
    _file.write_text(_source)

# Pyodide's built-in typing-extensions (4.15.0, loaded as a pydantic dep by the
# worker's loadPackage) makes way for the PyPI wheel in _WHEEL_URLS: build123d 0.13
# requires >=4.16 and imports ``typing_extensions.sentinel``, which 4.15 lacks, and
# no Pyodide 314.x ships a newer one. Removing its files first gives the wheel a
# clean slot instead of 4.16 code under a stale 4.15 dist-info. Nothing has
# imported typing_extensions yet at this point.
for _stale in [_SITE / "typing_extensions.py", *_SITE.glob("typing_extensions-*.dist-info")]:
  if _stale.is_dir():
    shutil.rmtree(_stale)
  else:
    _stale.unlink(missing_ok=True)

host_bridge.measure("write mocks", _t_start, performance.now(), True)


async def _fetch(url: str) -> bytes:
  response = await pyfetch(url)
  response.raise_for_status()
  return await response.bytes()


async def _install(url: str, data: bytes) -> None:
  await _install_buffer(to_js(data), url.rsplit("/", 1)[-1], str(_SITE))


# The OCP wheel goes in on its own, and its fetch is timed apart from its install,
# so the boot timing (pyodide.worker.ts's `lab:` measures and its summary line)
# shows what the kernel costs apart from the pure-Python wheels, and download apart
# from unpacking + compiling its one large .so (shared libraries in a wheel are
# dlopened as it is installed).
_OCP_URLS = [u for u in _WHEEL_URLS if "/cadquery_ocp_novtk_ocp_wasm-" in u]
_OTHER_URLS = [u for u in _WHEEL_URLS if u not in _OCP_URLS]

_t0 = performance.now()
for _url, _data in zip(_OTHER_URLS, await asyncio.gather(*map(_fetch, _OTHER_URLS))):
  await _install(_url, _data)
host_bridge.measure("install other wheels", _t0, performance.now(), True)

for _url in _OCP_URLS:
  _t0 = performance.now()
  _data = await _fetch(_url)
  host_bridge.measure("fetch OCP wheel", _t0, performance.now(), True)

  _t0 = performance.now()
  await _install(_url, _data)
  host_bridge.measure("install OCP wheel", _t0, performance.now(), True)
del _data

importlib.invalidate_caches()

# --- Import-on-first-use for installed packages most designs never reach ---
# build123d/text.py imports fontTools and ocpsvg imports svgelements at package
# load, but they only run for text and SVG import. ``lab_stubs.lazy`` hands those
# imports placeholders and loads the real package the first time one is used.
# (svgpathtools stays eager: ExportSVG, which draws the shape previews, needs it.)
import lab_stubs  # type: ignore[reportMissingImports]

lab_stubs.lazy("fontTools", "svgelements")

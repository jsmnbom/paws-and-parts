"""Stand-in modules for packages build123d imports but this app does not ship.

Build-time only: scripts/gen-boot-assets.mjs runs this file and writes each
declared module into the site-packages image (public/boot/site.bin), compiled.
Nothing here runs in the browser; the modules it declares do, and most of them
import ``lab_stubs`` (written next to ``proto.py`` by the worker).

Each ``_mock(distribution, version, {module: source})`` declares one package. A
module with submodules becomes a package directory, any other a single file.
Distribution name and version only matter to scripts/gen-pyodide-wheels.mjs, which
hands the same declarations to micropip so its resolver treats them as installed.
"""

_MOCKS: list[tuple[str, str, dict[str, str]]] = []


def _mock(name: str, version: str, modules: dict[str, str]) -> None:
  _MOCKS.append((name, version, modules))


# === MOCKS START (gen-pyodide-wheels.mjs execs this block to resolve REQUIREMENTS) ===
# --- Mock browser-unusable build123d deps our pipeline never exercises ---
# build123d imports these at package load but only touches them on code paths the
# chain generator mostly never hits: IPython for Jupyter-repr helpers, ezdxf for
# DXF import/export (we only build, tessellate, and export STEP/3MF). Each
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
    # nanocct port of build123d (0.13.1.dev481): import_dxf.py, uv_write.py and the
    # sheet operations import these at load.
    **dict.fromkeys(
      [
        *(
          f"ezdxf.entities.{m}"
          for m in "arc circle ellipse hatch line lwpolyline mtext point polyline solid spline text".split()
        ),
        "ezdxf.filemanagement",
        "ezdxf.lldxf",
        "ezdxf.lldxf.const",
        "ezdxf.zoom",
      ],
      _MAGIC,
    ),
  },
)


# --- Mock scipy ---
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


# The nanocct port of build123d (0.13.1.dev481, newer than 0.13.0) builds every
# Wire through ``scipy.spatial.cKDTree(points).query_pairs(r)`` (Wire._make_wire,
# to pick which coincident end vertex survives), so that one call is real: a
# sort-and-sweep along x, checked against scipy's own results (empty input and
# coincident points included).
_CKDTREE = """
import numpy as np


class cKDTree:
    def __init__(self, data):
        d = np.asarray(data, dtype=float)
        self._d = d.reshape(d.shape[0], -1) if d.ndim != 2 else d

    def query_pairs(self, r, p=2.0, eps=0, output_type="set"):
        if p != 2.0 or eps:
            raise NotImplementedError("only p=2, eps=0")
        d, pairs = self._d, set()
        order = np.argsort(d[:, 0], kind="stable") if len(d) else np.empty(0, int)
        xs = d[order, 0]
        for a in range(len(order)):
            hi = np.searchsorted(xs, xs[a] + r, side="right")
            if hi <= a + 1:
                continue
            cand = order[a + 1 : hi]
            i = order[a]
            near = cand[np.linalg.norm(d[cand] - d[i], axis=-1) <= r]
            pairs.update((min(i, j), max(i, j)) for j in near.tolist())
        pairs = {(int(i), int(j)) for i, j in pairs}
        if output_type == "ndarray":
            return np.array(sorted(pairs), dtype=np.intp).reshape(-1, 2)
        return pairs
"""
_mock(
  "scipy",
  "1.18.0",
  modules={
    "scipy": "",
    # No ``quad``: svgpathtools tries ``from scipy.integrate import quad`` and, when
    # that fails, measures lengths with its own code. A stub there would be called.
    "scipy.integrate": _stubs("solve_ivp"),
    "scipy.optimize": _stubs("minimize", "minimize_scalar", "brentq"),
    "scipy.sparse": _stubs("coo_matrix"),
    "scipy.sparse.csgraph": _stubs("connected_components"),
    "scipy.spatial": _stubs("ConvexHull", "Voronoi") + _CKDTREE,
  },
)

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
# (exporters3d.py, for PBR materials in glTF export). This app never exports glTF
# (and bd_materials, its other user, is mocked below) — but the real wheel would
# pull in Pillow, pygltflib (and its dataclasses-json/marshmallow tree) and
# platformdirs at boot. A stub module keeps the load-time
# ``from threejs_materials import ...`` working.
_mock("threejs-materials", "1.2.5", modules={"threejs_materials": _MAGIC})

# --- Mock bd_materials: build123d 0.13 imports ``FinishedMaterial`` and ``resolve``
# from it at package load (build_common.py and three topology modules), for the
# ``material`` property on shapes and builders. Importing the real package builds
# its whole catalogue of metals, plastics, woods… (5,000 lines of dataclass
# instances), which this app never reads: no design assigns a material.
# ``FinishedMaterial`` has to be a real class, since build123d tests values with
# ``isinstance(value, FinishedMaterial)``; nothing can be an instance of this one,
# so a shape's material stays ``None``. Naming a material (``resolve``) fails
# loudly, and so does anything else reached for.
_BD_MATERIALS = (
  "from lab_stubs import StubbedError, stub_module\n"
  "class FinishedMaterial:\n"
  "    def __init__(self, *args, **kwargs):\n"
  "        raise StubbedError(\n"
  "            'bd_materials is stubbed out in the browser build '\n"
  "            '(see src/python/mocks.py)'\n"
  "        )\n"
  "def resolve(name):\n"
  "    raise StubbedError(\n"
  "        f'material {name!r} needs bd_materials, which is stubbed out in the '\n"
  "        'browser build (see src/python/mocks.py)'\n"
  "    )\n"
  "__getattr__ = stub_module(__name__)\n"
)
_mock("bd_materials", "0.2.5", modules={"bd_materials": _BD_MATERIALS})

# --- Mock requests: build123d/exporters3d.py does ``import requests`` at package
# load, for one function that uploads a STEP file to a URL, which this app never
# calls (threejs-materials, the other user, is mocked above). The real package and
# its urllib3/idna/certifi/charset-normalizer tree cost ~1.5 s of boot to import,
# so the worker no longer loads the Pyodide built-in and an empty module stands in:
# the load-time import resolves, and any accidental use fails loudly.
_mock("requests", "2.34.2", modules={"requests": ""})

# --- Mock svgwrite: its only user is svgpathtools' own SVG *writer* (``disvg`` /
# ``wsvg`` / ``paths2Drawing``, imported by ``svgpathtools/__init__``). build123d and
# ocpsvg use svgpathtools for path maths and parsing only, and ExportSVG writes its
# XML itself, so nothing here ever draws through svgwrite — but importing it pulls
# in ``urllib.request`` and ``http.client``. A stub keeps the load-time
# ``from svgwrite import Drawing, text`` working; calling it raises ``StubbedError``.
_mock("svgwrite", "1.4.3", modules={"svgwrite": _MAGIC})

# --- fontTools: a small real module instead of the package ---
# build123d/text.py is the only user, and all it does is open a font file and read
# its family, style and variable-instance names (the glyphs are drawn by the
# kernel, through FreeType). src/python/lite/fonttools_ttlib.py does exactly that
# in under 200 lines, where the real package is 5.7 MB; it gave the same names as
# fontTools for every font on the machine it was written on. The worker and
# gen-boot-assets.mjs hand its source in as ``_FONTTOOLS_LITE``.
_mock(
  "fonttools",
  "4.63.0",
  modules={"fontTools": "", "fontTools.ttLib": globals().get("_FONTTOOLS_LITE", "")},
)

# === MOCKS END ===

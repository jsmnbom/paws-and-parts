"""Imports that wait until first use. Run by the worker before ``import build123d``.

Site-packages is already in place (the worker lays it down from the image
scripts/gen-boot-assets.mjs made), so these packages are installed; what they
cost is their import, which most designs never need:

* ocpsvg imports svgelements at package load, but only uses it for SVG import.
* build123d imports ocp_gordon for Gordon surfaces (``Face.make_gordon_surface``),
  and ocp_gordon reads its own version through ``importlib.metadata`` (and so
  ``email``) when imported.
* ocp-tessellate imports imagesize (for image faces), which imports
  ``urllib.request``.

``lab_stubs.lazy`` hands those imports placeholders and loads the real package the
first time one is used. (svgpathtools stays eager: ExportSVG, which draws the
shape previews, needs it.)
"""

import lab_stubs  # type: ignore[reportMissingImports]

lab_stubs.lazy("svgelements", "ocp_gordon", "imagesize")

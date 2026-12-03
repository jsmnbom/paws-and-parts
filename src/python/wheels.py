"""The wheels that make up the browser's site-packages. Data only.

Build-time only: scripts/gen-boot-assets.mjs reads these lists, fetches the wheels
and bakes them into public/boot/ (site.bin and the served .wasm modules). Change something here, then run ``pnpm gen:boot``; the dev server and the
build refuse boot assets made from other inputs.

Pyodide's own packages (numpy, pydantic and what they need) are listed in the
generator, since they come from the Pyodide release, not from here.
"""

# Source-of-truth pins. On this branch they describe the set below; nothing
# resolves them (scripts/gen-pyodide-wheels.mjs would put the OCP set back).
REQUIREMENTS = [
  "nanocct==8.0.2.1",  # local wasm build, vendor/wheels/
  "pydantic==2.12.5",
  "build123d==0.13.1.dev481+nanocct",  # nanocct-tests patch on build123d@0a3c974
  "ocp-tessellate==3.7.0",  # runs on OCP or nanocct, from PyPI
  "orca123d==0.1.2+nanocct",  # converted with convert_to_nanocct.py
  "build123d-utils-jas==0.2.0+nanocct",  # converted with convert_to_nanocct.py
]

# From PyPI: the closure of the pins minus mocked and Pyodide-provided packages,
# each as an exact URL, so nothing is resolved when the assets are generated.
WHEEL_URLS = [
  # === BEGIN GENERATED WHEEL URLS ===
  "https://files.pythonhosted.org/packages/01/f9/575c8d760eae1fc99651b7cc5efd96ad5379ca4d6b53750b0fb4fe983f34/imagesize-2.0.1-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/1e/a3/bc588e2dd19274f715e95a89f5998098d8fb9301349e2545a84b1042df5e/svgpathtools-1.8.0-py2.py3-none-any.whl",
  "https://files.pythonhosted.org/packages/2a/61/4f22974be46a3d16b11422db01422eddd020e52ee7ab42902add3f8c9c0a/bd_materials-0.2.5-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/48/2c/6c9bb53db56c8a12a736d2158a8b842a5993b96daabc29d90a098e840280/svgelements-1.9.6-py2.py3-none-any.whl",
  "https://files.pythonhosted.org/packages/49/d3/b8441a820a491ddfc024b0b0cf0393375b75ea13866d9c66727e54c2fc80/typing_extensions-4.16.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/72/76/20fa66124dbe6be5cafeb312ece67de6b61dd91a0247d1ea13db4ebb33c2/cachetools-5.5.2-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/7b/98/f6aa7fe0783e42be3093d8ef1b0ecdc22c34c0d69640dfb37f56925cb141/anytree-2.13.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/f0/33/12020ba99beaff91682b28dc0bbf0345bbc3244a4afbae7644e4fa348f23/webcolors-24.8.0-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/ff/8e/43d45cf3e18e3f455e4b5ab333a7c27b8e38c4e535f7346b7148ce08eb65/trianglesolver-1.2-py3-none-any.whl",
  "https://files.pythonhosted.org/packages/83/05/f7f3c3be809da7ef0424c8db678eb87d95c54ed85230a7d8775a9a4a85c3/ocp_tessellate-3.7.0-py3-none-any.whl",
  # === END GENERATED WHEEL URLS ===
]

# The wheels below are not on PyPI. For now they sit in one tar on a draft release
# of this repository (``pnpm fetch:wheels`` unpacks it into vendor/wheels/; a draft
# is only visible with write access, so that needs a logged-in ``gh``). A new set
# means a new release and a new tag in package.json's fetch:wheels script.

# From vendor/wheels/: packages ported to nanocct, not on PyPI.
LOCAL_WHEELS = [
  "build123d-0.13.1.dev481+nanocct-py3-none-any.whl",
  "ocpsvg-0.7.0+nanocct-py3-none-any.whl",
  "ocp_gordon-0.3.1+nanocct-py3-none-any.whl",
  "orca123d-0.1.2+nanocct-py3-none-any.whl",
  "build123d_utils_jas-0.2.0+nanocct-py3-none-any.whl",
]

# From vendor/wheels/: the CAD kernel. The trimmed nanocct build: only the classes
# the stack imports are bound, OCCT is linked statically into one extension module,
# IGES/glTF/STL/mesh readers are left out, fonts and text are in, no docstrings.
KERNEL_WHEEL = "nanocct-8.0.2.1-cp314-cp314-pyemscripten_2026_0_wasm32.whl"

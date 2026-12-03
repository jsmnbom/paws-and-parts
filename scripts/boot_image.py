"""Turns wheels into the site-packages image. Run inside Pyodide by gen-boot-assets.mjs.

Here, not in the generator's own JavaScript, because the bytecode has to be
compiled by the Python that will run it. The generator sets ``_SKIPPED_SUFFIXES``,
``_DROPPED`` and ``_FONTTOOLS_LITE`` before running this file, then calls
``add_wheel`` per wheel, ``add_mocks`` once, and ``image``.
"""

import importlib.util, io, json, sysconfig, zipfile
from importlib._bootstrap_external import _code_to_hash_pyc

SITE = "/" + sysconfig.get_path("purelib").lstrip("/")  # Node's sysconfig says //lib
IMAGE = {}  # path relative to site-packages -> contents
WASM = []   # (path relative to site-packages, module bytes), in load order


def _bytecode(name, source):
    """(name, contents) of a module as sourceless bytecode; as it is if it won't compile."""
    try:
        code = compile(source, f"{SITE}/{name}", "exec", dont_inherit=True)
    except (SyntaxError, ValueError):
        return name, source  # not importable on this Python anyway
    # No source ships, so there is nothing to check a hash against: unchecked.
    return name + "c", _code_to_hash_pyc(code, importlib.util.source_hash(source), False)


def _unpack(data):
    """A wheel's files as they belong in site-packages, and its compiled modules."""
    wheel = zipfile.ZipFile(io.BytesIO(bytes(data)))
    files, modules = {}, []
    for info in wheel.infolist():
        name = info.filename
        if name.endswith("/") or ".dist-info/" in name:
            continue
        if ".data/" in name or ".libs/" in name:
            # Neither layout is handled: a .data directory installs outside the
            # package, bundled shared libraries must load in dependency order.
            raise RuntimeError(f"{name}: wheels with .data or .libs directories are not supported")
        if name.endswith(tuple(_SKIPPED_SUFFIXES)) or name.startswith(tuple(_DROPPED)):
            continue
        body = wheel.read(info)
        if name.endswith(".so"):
            modules.append((name, body))
        elif name.endswith(".py"):
            name, body = _bytecode(name, body)
            files[name] = body
        else:
            files[name] = body
    return files, modules


def add_wheel(data):
    files, modules = _unpack(data)
    IMAGE.update(files)
    WASM.extend(modules)


def add_mocks(source):
    scope = {"_FONTTOOLS_LITE": _FONTTOOLS_LITE}
    exec(source, scope)
    for _, _, modules in scope["_MOCKS"]:
        for module, text in modules.items():
            # A module with submodules is a package directory, any other one file.
            is_package = any(other.startswith(module + ".") for other in modules)
            path = module.replace(".", "/") + ("/__init__.py" if is_package else ".py")
            name, body = _bytecode(path, text.encode())
            IMAGE[name] = body


def image(real_modules):
    """The site-packages image: u32 header length, a JSON header
    {dirs, files: [path, size][]}, then every file's contents end to end. A compiled
    module is an empty file (the worker loads it from wasm/), or the module itself
    when the image is for running here in Node."""
    entries = dict(IMAGE)
    entries.update((name, body if real_modules else b"") for name, body in WASM)
    files = sorted(entries.items())
    dirs = sorted({f"{SITE}/{name}".rpartition("/")[0] for name, _ in files})
    header = json.dumps({"dirs": dirs, "files": [[f"{SITE}/{name}", len(body)] for name, body in files]}).encode()
    return len(header).to_bytes(4, "little") + header + b"".join(body for _, body in files)

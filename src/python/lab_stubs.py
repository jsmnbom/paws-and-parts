"""Stand-ins for packages build123d imports at load but this app rarely or never uses.

build123d (and ocpsvg) import their whole dependency set at package load and touch
some of it at module level — type aliases, default arguments, lookup tables — so a
dependency can't simply be left out or imported late. Two stand-ins, both of which
survive that import-time handling without ``unittest.mock`` (whose own import costs
more than most of what it replaced):

* ``Stub`` — for a package that is **not installed** (``install.py``'s mocks: ezdxf,
  IPython, lib3mf, threejs-materials). It accepts anything import-time code does
  with it and stays a stub for ever, as a ``MagicMock`` would — except that *calling*
  one raises ``StubbedError``, so a code path that really needs the package fails
  there, by name.

* ``lazy(...)`` — for a package that **is installed** but only needed on a code path
  most designs never reach (fontTools for text, svgelements for SVG import). The
  import yields placeholders; the first real use of one imports the package for real
  and swaps every placeholder a module holds for the object it stood for.

The worker writes this file next to ``proto.py`` so the mock modules can import it.
"""

import importlib
import importlib.abc
import importlib.machinery
import sys
import types
from typing import Any

_BINARY = "add sub mul truediv floordiv mod pow and or xor lshift rshift matmul".split()


# --- Stub: a package that isn't there ------------------------------------- #


class StubbedError(NotImplementedError):
  """Something from a stubbed-out package was called."""


class Stub:
  """Anything from a package that is not installed."""

  def __init__(self, name: str = "stub"):
    self._name = name

  def __repr__(self):
    return f"<stub {self._name}>"

  def __getattr__(self, name: str):
    if name.startswith("__"):  # protocol probes (copy, pickle, typing) get a plain "no"
      raise AttributeError(name)
    return Stub(f"{self._name}.{name}")

  def __call__(self, *args, **kwargs):
    # Holding a stub is fine (imports, defaults, annotations); *using* one means a
    # code path reached a package this app doesn't ship — say so, rather than hand
    # back another stub and let it fail somewhere unrelated (or not at all).
    raise StubbedError(
      f"{self._name} was called, but its package is stubbed out in the browser build "
      "(see the MOCKS block in install.py)"
    )

  def __getitem__(self, key):
    return Stub(f"{self._name}[]")

  def __iter__(self):
    return iter(())

  def __len__(self):
    return 0

  def __bool__(self):
    return True

  def __enter__(self):
    return self

  def __exit__(self, *exc):
    return False

  def __mro_entries__(self, bases):
    return ()

  def __instancecheck__(self, instance):
    return False

  def __subclasscheck__(self, subclass):
    return False


for _op in _BINARY:
  setattr(Stub, f"__{_op}__", lambda self, other: Stub(self._name))
  setattr(Stub, f"__r{_op}__", lambda self, other: Stub(self._name))


def stub_module(module_name: str):
  """The PEP 562 ``__getattr__`` of a stubbed module: every attribute is a ``Stub``."""

  def __getattr__(name: str):
    if name.startswith("__"):
      raise AttributeError(name)
    return Stub(f"{module_name}.{name}")

  return __getattr__


# --- lazy: a package that is there, imported on first use ------------------ #

_lazy_roots: set[str] = set()


class Lazy:
  """Placeholder for ``<module>.<path>`` of a lazily imported package.

  Import-time handling (being bound to a name, put in a ``Union`` or an ``X | Y``
  alias, used as an annotation) leaves it a placeholder. Using it — calling it,
  reading an attribute, ``isinstance`` against it, subclassing it — loads the real
  package and forwards.
  """

  def __init__(self, module: str, path: tuple[str, ...]):
    self._module = module
    self._path = path

  def __repr__(self):
    return f"<lazy {self._module}:{'.'.join(self._path)}>"

  def _real(self) -> Any:
    _load(self._module.partition(".")[0])
    obj: Any = importlib.import_module(self._module)
    for part in self._path:
      try:
        obj = getattr(obj, part)
      except AttributeError:
        if not isinstance(obj, types.ModuleType):
          raise
        # ``from pkg import submodule`` of a submodule pkg doesn't import itself
        obj = importlib.import_module(f"{obj.__name__}.{part}")
    return obj

  def __getattr__(self, name: str):
    if name.startswith("_"):  # typing/copy/pickle probes: stay a placeholder
      raise AttributeError(name)
    return getattr(self._real(), name)

  def __call__(self, *args, **kwargs):
    return self._real()(*args, **kwargs)

  def __getitem__(self, key):
    return self._real()[key]

  def __iter__(self):
    return iter(self._real())

  def __mro_entries__(self, bases):
    return (self._real(),)

  def __instancecheck__(self, instance):
    return isinstance(instance, self._real())

  def __subclasscheck__(self, subclass):
    return issubclass(subclass, self._real())

  def __or__(self, other):
    return LazyUnion((self, other))

  def __ror__(self, other):
    return LazyUnion((other, self))


class LazyUnion:
  """``Lazy | X``: an alias that stays unresolved until something is checked against it."""

  def __init__(self, members: tuple):
    self._members = members

  def __repr__(self):
    return " | ".join(map(repr, self._members))

  def __or__(self, other):
    return LazyUnion((*self._members, other))

  def __ror__(self, other):
    return LazyUnion((other, *self._members))

  def _real(self) -> tuple:
    out: list = []
    for m in self._members:
      if isinstance(m, LazyUnion):
        out.extend(m._real())
      elif type(m) is Lazy:
        out.append(m._real())
      elif m is None:
        out.append(type(None))
      else:
        out.append(m)
    return tuple(out)

  def __instancecheck__(self, instance):
    return isinstance(instance, self._real())

  def __subclasscheck__(self, subclass):
    return issubclass(subclass, self._real())


class _LazyModule(types.ModuleType):
  def __getattr__(self, name: str):
    if name.startswith("__"):  # the import system probing __path__, __all__, …
      raise AttributeError(name)
    return Lazy(self.__name__, (name,))


class _LazyFinder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
  def find_spec(self, fullname, path=None, target=None):
    if fullname.partition(".")[0] not in _lazy_roots:
      return None
    return importlib.machinery.ModuleSpec(fullname, self, is_package=True)

  def create_module(self, spec):
    return _LazyModule(spec.name)

  def exec_module(self, module):
    pass


_finder = _LazyFinder()


def lazy(*roots: str) -> None:
  """Import these top-level packages lazily from now on (no-op for one already loaded)."""
  for root in roots:
    if root not in sys.modules:
      _lazy_roots.add(root)
  if _finder not in sys.meta_path:
    sys.meta_path.insert(0, _finder)


def _load(root: str) -> None:
  """Import ``root`` for real and swap out every placeholder modules hold for it."""
  if root not in _lazy_roots:
    return
  _lazy_roots.discard(root)
  stale = {
    name: mod
    for name, mod in sys.modules.items()
    if type(mod) is _LazyModule and name.partition(".")[0] == root
  }
  for name in stale:
    del sys.modules[name]
  try:
    for name in sorted(stale):
      importlib.import_module(name)
  except BaseException:
    for name in list(sys.modules):  # drop the half-imported package, stay lazy
      if name.partition(".")[0] == root:
        del sys.modules[name]
    sys.modules.update(stale)
    _lazy_roots.add(root)
    raise

  # Names bound at import time (``from fontTools.ttLib import TTFont``, ``import
  # svgelements``) still hold placeholders. Forwarding covers most uses, but an
  # ``except TTLibError:`` clause needs the real class — so rebind them all.
  for mod in list(sys.modules.values()):
    namespace = getattr(mod, "__dict__", None)
    if not isinstance(namespace, dict):
      continue
    for key, value in list(namespace.items()):
      if type(value) is _LazyModule and stale.get(value.__name__) is value:
        namespace[key] = sys.modules[value.__name__]
      elif type(value) is Lazy and value._module.partition(".")[0] == root:
        namespace[key] = value._real()

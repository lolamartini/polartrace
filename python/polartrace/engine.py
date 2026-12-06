"""A connection to the Polartrace engine.

Two back ends answer the same JSON requests:

* ``native``: the engine linked into Python (``polartrace._native``, built from
  ``crates/pt-py`` by maturin when the package is installed). No process, no
  pipes; the GIL is released while the engine runs.
* ``process``: a persistent ``pt api`` process, which reads one JSON request
  per line and answers with one JSON line.

``Engine()`` uses the native module when it is importable and otherwise
starts the process. Every command of the engine is available as a method:
``eng.trace(prescription=p, wl=0.55, ...)`` sends ``{"cmd": "trace", ...}``.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional


class PolartraceError(RuntimeError):
    """The engine answered a request with an error."""


def _is_error(answer: Any) -> bool:
    """An error answer: ``{"error": "..."}``, with ``"internal": true`` when the engine hit a bug."""
    return isinstance(answer, dict) and isinstance(answer.get("error"), str) and set(answer) <= {"error", "internal"}


def _raise_errors(requests: List[Dict[str, Any]], answers: List[Any]) -> None:
    for r, a in zip(requests, answers):
        if _is_error(a):
            raise PolartraceError("%s: %s" % (r["cmd"], a["error"]))


def find_binary(binary: Optional[str] = None) -> str:
    """Locate the ``pt`` executable.

    Order: the ``binary`` argument, ``$POLARTRACE_PT``, a copy bundled in the
    package (``polartrace/bin/pt``), the repository build
    (``target/release/pt`` above this package), then ``pt`` on ``$PATH``.
    """
    here = Path(__file__).resolve().parent
    exe = "pt.exe" if os.name == "nt" else "pt"
    candidates = [binary, os.environ.get("POLARTRACE_PT"), str(here / "bin" / exe),
                  str(here.parent.parent / "target" / "release" / exe)]
    for c in candidates:
        if c and Path(c).is_file() and os.access(c, os.X_OK):
            return c
    on_path = shutil.which("pt")
    if on_path:
        return on_path
    raise FileNotFoundError(
        "could not find the Polartrace engine 'pt': build it with `cargo build --release` "
        "in the repository, or set POLARTRACE_PT to its path")


def native_module():
    """The linked engine module, or ``None`` when it was not built."""
    try:
        from . import _native  # type: ignore
        return _native
    except ImportError:
        return None


class Engine:
    """The engine. Use as a context manager, or call :meth:`close`.

    ``backend``: ``"auto"`` (default: native if available, else the process),
    ``"native"`` or ``"process"``. ``binary`` picks the ``pt`` executable for
    the process back end (and implies it).

    >>> with Engine() as eng:
    ...     fo = eng.first_order(prescription=p, wl=0.5876)
    """

    def __init__(self, binary: Optional[str] = None, backend: str = "auto"):
        if backend not in ("auto", "native", "process"):
            raise ValueError("backend must be 'auto', 'native' or 'process'")
        self._native = None if (backend == "process" or binary) else native_module()
        if backend == "native" and self._native is None:
            raise ImportError("the native module polartrace._native is not built: install the package with "
                              "`pip install ./python` (needs a Rust toolchain) or use backend='process'")
        self._proc = None
        self.binary = None
        if self._native is None:
            self.binary = find_binary(binary)
            # stderr goes to a file, not a pipe: nobody reads it while the engine runs, and a full pipe would block it
            self._stderr = tempfile.TemporaryFile(mode="w+", encoding="utf-8")
            self._proc = subprocess.Popen([self.binary, "api"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                          stderr=self._stderr, text=True, encoding="utf-8", bufsize=1)
        self._lock = threading.Lock()

    @property
    def backend(self) -> str:
        """``"native"`` or ``"process"``."""
        return "native" if self._native is not None else "process"

    # ── raw calls ──
    def call(self, request: Dict[str, Any]) -> Any:
        """Send one request (a dict with ``cmd``) and return the decoded answer."""
        return self.call_many([request])[0]

    def call_many(self, requests: Iterable[Dict[str, Any]]) -> List[Any]:
        """Send several requests at once (pipelined) and return their answers in order."""
        reqs = list(requests)
        if not reqs:
            return []
        for r in reqs:
            if not isinstance(r, dict) or "cmd" not in r:
                raise ValueError("a request must be a dict with a 'cmd' key")
        # encode everything first: a request that cannot be sent (NaN, an unserialisable value) must not leave
        # the process with some lines of the batch written and no one to read their answers
        lines = [json.dumps(r, allow_nan=False) for r in reqs]
        if self._native is not None:
            out = [json.loads(a) for a in self._native.call_many(lines)]
            _raise_errors(reqs, out)
            return out
        with self._lock:
            if self._proc.poll() is not None:
                raise PolartraceError("the engine process has exited" + self._stderr_tail())
            self._proc.stdin.write("".join(line + "\n" for line in lines))
            self._proc.stdin.flush()
            out = []
            for _ in reqs:
                line = self._proc.stdout.readline()
                if not line:
                    self._proc.wait(timeout=5)
                    raise PolartraceError("the engine stopped answering" + self._stderr_tail())
                out.append(json.loads(line))
        _raise_errors(reqs, out)
        return out

    def _stderr_tail(self) -> str:
        try:
            self._stderr.seek(0)
            err = self._stderr.read().strip()
        except Exception:
            return ""
        return (": " + err[-2000:]) if err else ""

    # ── every engine command as a method ──
    def __getattr__(self, name: str):
        if name.startswith("_"):
            raise AttributeError(name)

        def command(request: Optional[Dict[str, Any]] = None, **fields: Any) -> Any:
            req = dict(request or {})
            req.update(fields)
            req["cmd"] = name
            return self.call(req)

        command.__name__ = name
        command.__doc__ = "Engine command %r: keyword arguments are the request's fields." % name
        return command

    def version(self) -> str:
        """The engine's version string."""
        return str(self.call({"cmd": "version"}).get("version", "?"))

    # ── lifetime ──
    def close(self) -> None:
        if self._proc is not None and self._proc.poll() is None:
            try:
                self._proc.stdin.close()
                self._proc.wait(timeout=5)
            except Exception:
                self._proc.kill()
        if self._proc is not None:
            try:
                self._proc.stdout.close()
                self._stderr.close()
            except Exception:
                pass

    def __enter__(self) -> "Engine":
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def __del__(self):
        try:
            self.close()
        except Exception:
            pass

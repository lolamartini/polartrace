"""The workbench UI's source, web/ui/*.js joined in file-name order.

The UI is one script (a single function scope shared by all of it), kept in
parts so each is a readable size: 00-core.js opens the function and the last
part closes it. The parts are not separate modules; they are only ever used
joined, by web/build.py and the tools that read the UI.
"""
import pathlib

PARTS = pathlib.Path(__file__).resolve().parent / "ui"


def ui_source() -> str:
    return "".join(p.read_bytes().decode("utf-8") for p in sorted(PARTS.glob("*.js")))

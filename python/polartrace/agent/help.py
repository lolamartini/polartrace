"""The engine's reference, served a section at a time.

The full agent spec and the lens-design playbook are bundled with the package
(``polartrace/agent/docs``, copies of ``docs/agent-spec.md`` and
``docs/agents/lens-design-playbook.md`` kept identical by a test). An agent
asks for the index, then only the sections or commands it needs.
"""
from __future__ import annotations

import re
from pathlib import Path
from typing import Dict, List, Tuple

DOCS = Path(__file__).resolve().parent / "docs"
FILES = {"spec": "agent-spec.md", "playbook": "lens-design-playbook.md"}


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def _sections(doc: str) -> List[Tuple[str, str, str]]:
    """(slug, title, text) for every ## and ### section of a bundled document."""
    text = (DOCS / FILES[doc]).read_text(encoding="utf-8")
    out: List[Tuple[str, str, str]] = []
    cur_title = ""
    cur: List[str] = []
    for line in text.splitlines():
        m = re.match(r"^(##|###) (.+)$", line)
        if m:
            if cur_title:
                out.append((_slug(cur_title), cur_title, "\n".join(cur).strip()))
            cur_title, cur = m.group(2).strip(), [line]
        elif cur_title:
            cur.append(line)
    if cur_title:
        out.append((_slug(cur_title), cur_title, "\n".join(cur).strip()))
    return out


def topics() -> Dict[str, List[str]]:
    return {doc: [s for s, _, _ in _sections(doc)] for doc in FILES}


def help_text(topic: str = "") -> str:
    """``""``: the index. A section slug or title word (``"optimization"``, ``"p-prescription"``,
    ``"playbook"``, ``"playbook/tolerancing"``): that section. A command name (``"mtf"``,
    ``"pol_synth"``): every line of the spec that documents it."""
    topic = (topic or "").strip()
    if not topic or topic in ("index", "topics"):
        t = topics()
        return ("Polartrace reference. Ask help(topic) for one of these sections, or help(<command name>), "
                "e.g. help('mtf').\n\nspec: " + ", ".join(t["spec"]) +
                "\n\nplaybook (how to run a lens-design job): " + ", ".join("playbook/" + s for s in t["playbook"]) +
                "\n\n'playbook' alone gives the whole playbook; 'spec' alone the whole spec (~10k tokens).")
    doc = "spec"
    key = topic
    if topic.startswith("playbook"):
        doc, key = "playbook", topic[len("playbook"):].lstrip("/ ")
    elif topic.startswith("spec"):
        key = topic[len("spec"):].lstrip("/ ")
    if not key:
        return (DOCS / FILES[doc]).read_text(encoding="utf-8")
    secs = _sections(doc)
    k = _slug(key)
    for s, title, text in secs:
        if s == k:
            return text
    hits = [text for s, title, text in secs if k and k in s]
    if hits:
        return "\n\n".join(hits)
    if doc == "spec":
        lines = _command_lines(key)
        if lines:
            return "Spec lines for %r:\n" % key + "\n".join(lines)
    return "No section or command %r. %s" % (topic, help_text(""))


def _command_lines(name: str) -> List[str]:
    text = (DOCS / FILES["spec"]).read_text(encoding="utf-8")
    pat = re.compile(r"(^|[\s(`,])" + re.escape(name) + r"($|[\s:`(,])")
    return [l for l in text.splitlines() if pat.search(l)]

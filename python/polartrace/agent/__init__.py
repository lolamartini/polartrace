"""Polartrace for AI agents: a workspace of named designs (:class:`Workspace`), compact answers
(:func:`compact`), the reference a section at a time (:func:`help_text`) and an MCP server
(``python -m polartrace.mcp``). See docs/agents/README.md."""
from .compact import compact
from .help import help_text
from .workspace import Workspace, WorkspaceError, apply_variable, material

__all__ = ["Workspace", "WorkspaceError", "apply_variable", "compact", "help_text", "material"]

"""Copy the agent documents into the Python package, which serves them through the MCP `help` tool.

    python3 tools/sync_agent_docs.py

docs/ holds the originals; python/polartrace/agent/docs/ the copies. A test
(python/tests/test_agent.py) fails when they differ.
"""
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAIRS = {"docs/agent-spec.md": "python/polartrace/agent/docs/agent-spec.md",
         "docs/agents/lens-design-playbook.md": "python/polartrace/agent/docs/lens-design-playbook.md"}

if __name__ == "__main__":
    for src, dst in PAIRS.items():
        shutil.copyfile(ROOT / src, ROOT / dst)
        print("%s -> %s" % (src, dst))

# Polartrace for AI agents

Polartrace can be driven by an AI agent. Give the agent a lens-design task
("a 75 mm f/4 camera lens, ±12°, under 95 mm long") and it uses the engine
directly: it starts a design, evaluates, optimizes, swaps glasses, tolerances,
and writes the files and the report. It does not need to read the repository.

There are three ways in, from least to most code:

| Way | For | Needs |
|---|---|---|
| **MCP server** `python -m polartrace.mcp` | Claude Code, Claude Desktop, IDE agents, any MCP client | the Python package |
| **Python workspace** `polartrace.agent.Workspace` | agents that write and run Python, notebooks, your own agent loop | the Python package |
| **Raw JSON API** `pt api` / `polartrace.Engine` | anything else; the full engine with no helpers | the `pt` binary or the package |

All three speak the same engine API ([agent spec](../agent-spec.md)). The MCP
server and the workspace add what an agent needs on top of it:

* **Designs held by name.** Create a design once, then refer to it; the
  prescription is not resent with every call.
* **Checked edits with undo.** Edits are small operations (`set`, `insert`,
  `delete`, `setting`), applied all or nothing. The engine validates the
  result before it is kept.
* **Optimizer results applied.** `optimize` writes the new values (and the
  winning glass of a glass search) into the design and reports before and after.
* **Requirements stored with the design.** Every change reports how many
  pass and which fail.
* **Compact answers.** Floats are rounded, long arrays are summarized as
  min/max/mean, and bulky text is left out. A 150 kB `trace` answer comes back
  as 2 kB. The full answer goes to a file with `save_to`.
* **Documentation on demand.** The `help` tool serves the spec and the
  [lens-design playbook](lens-design-playbook.md) one section or one command
  at a time.
* **Files stay in one directory.** Tools read and write only under `--root`.

## Install

The package needs the engine, either linked in (built by maturin) or as the
`pt` executable:

```bash
cargo build --release                 # builds target/release/pt
pip install maturin && pip install -e python
```

Without maturin, the package finds `target/release/pt` on its own when run from
the repository. You can also set `POLARTRACE_PT=/path/to/pt`, or put
`python/` on `PYTHONPATH`. Check it with:

```bash
python -m polartrace.mcp --help
```

## Connect an agent

**Claude Code** (from the directory where designs should be kept):

```bash
claude mcp add polartrace -- python -m polartrace.mcp --root .
```

Inside this repository, `.mcp.json` already declares the server, so Claude
Code offers it when you open the project. The repository also ships a skill,
`.claude/skills/polartrace-lens-design/`, that teaches the design procedure.
Copy it to `~/.claude/skills/` to use it in other projects.

**Claude Desktop**: add to `claude_desktop_config.json` (Settings → Developer → Edit config):

```json
{
  "mcpServers": {
    "polartrace": {
      "command": "python",
      "args": ["-m", "polartrace.mcp", "--root", "C:\\Users\\you\\Documents\\lens-designs"]
    }
  }
}
```

**Other MCP clients**: the command is `python -m polartrace.mcp` (or
`polartrace-mcp` once installed), over stdio. Options:

| Option | Default | Meaning |
|---|---|---|
| `--root DIR` | current directory | the only directory the tools read and write |
| `--autosave` | off | write `<root>/<design>.request.json` after every change |
| `--backend` | `auto` | `native` (linked engine), `process` (`pt api`) or `auto` |
| `--binary PATH` | found automatically | the `pt` executable for the process back end |

## The tools

| Tool | Does |
|---|---|
| `help` | the reference: index, a section, the playbook, or one command |
| `new_design` | a starting design from focal length, f-number, and field (singlet, achromat, triplet, paraboloid) |
| `create_design` | a design from a prescription you write (material shorthand: `"N-BK7"`, `"main/SiO2/Malitson"`, `1.5`) |
| `load_design` / `save_design` | read a request JSON, workbench `.ptdesign.json`, `.jsonl` or Zemax `.zmx` / write a request JSON |
| `show_design` | one line per row, with the beam, wavelengths, and requirements |
| `edit_design` / `undo` / `copy_design` | checked edits, all or nothing; undo; variants |
| `evaluate` | every metric, requirements with margins, optional design review, and polarization |
| `compare_designs` | two designs metric by metric |
| `optimize` | local or global (multi-start, glass search), applied to the design |
| `tolerance` | sensitivity and Monte Carlo, summarized |
| `run_command` | any of the engine's ~80 commands, with the design filled in, compacted, or saved |
| `write_report` | the printable HTML report |
| `list_designs` | what is in the workspace |

The tool list costs an agent about 2.5k tokens of context. A typical design
step answers in 200–2,500 characters. A full job runs in seconds: start, optimize, glass
search, AR coating, polarization check, 100-trial Monte Carlo, MTF, ghosts,
save and report together took 5.5 s.

## Field test

A fresh Claude Code agent was given only these tools: no shell, no repository, and no skill. Its brief: "a
50 mm f/3.5 machine-vision lens, ±14°, F/d/C, worst-field RMS spot < 12 µm, distortion within ±1 %,
track < 70 mm, spherical surfaces, and catalog glasses; tolerance it, save it, write a report".
It read the playbook, started from a Cooke triplet, and tried changing the stop position,
higher-index glasses (N-LAK9 / N-SF5) and a fourth element. It ended with a triplet plus
field flattener that meets all seven requirements (7.0 µm worst field, −0.48 % distortion,
56.7 mm track). It holds 10.7 µm at the Monte Carlo p90 and is saved with its report.
That took 74 tool calls in 8 minutes. It reported the thin tolerance margin and the
missing AR coatings without being asked.

The run showed where the tools were awkward:
* custom operands got no beam, so a distortion operand silently did nothing;
* `create_design` required `ambient`;
* the playbook did not mention the edge-thickness check or that the tolerance criterion averages fields.

These are fixed and tested (`test_custom_operands_get_the_design_beam`, `test_create_design_defaults`).

## From Python

```python
from polartrace.agent import Workspace

ws = Workspace(root="designs")
ws.new("cam", kind="triplet", efl=75, fno=4, field_deg=12,
       requirements=[{"metric": "max_rms_spot_um", "op": "<", "value": 10}])
V = [{"row": i, "param": "curvature"} for i in range(6)] + [{"row": 5, "param": "thickness", "min": 5}]
print(ws.optimize("cam", V, {"spot_weight": 1, "efl": {"value": 75, "weight": 3000}})["after"])
print(ws.tolerance("cam", {"radius_frac": 0.005, "thickness_mm": 0.05}, {"trials": 200, "seed": 1})["monte_carlo"])
ws.save("cam"); ws.report("cam")
```

Each method returns the same answer as the MCP tool of the same purpose.
`ws.engine` is the plain `polartrace.Engine` for anything else.

## How it is built

```
python/polartrace/agent/
  compact.py      result compaction (pure function, unit-tested)
  workspace.py    named designs, edits, optimizer write-back, file access under the root
  help.py         serves docs/agent-spec.md and the playbook by section or command
  mcp_server.py   MCP over stdio (JSON-RPC 2.0, standard library only)
  docs/           copies of docs/agent-spec.md and docs/agents/lens-design-playbook.md
python/polartrace/mcp.py   `python -m polartrace.mcp`
python/tests/test_agent.py tests (run by CI)
```

The workspace holds no physics: every number comes from the engine through
the same JSON API the workbench and the Python package use. The optimizer
write-back mirrors `set_var` in `crates/pt-api/src/optimize.rs`. If the
optimizer gains a parameter, add it to `apply_variable` in `workspace.py`
(an unknown parameter raises an error rather than being skipped).

After editing `docs/agent-spec.md` or the playbook, run
`python3 tools/sync_agent_docs.py`. A test fails while the copies differ.

## Next steps

Ideas for later, roughly in order of value:

1. **Per-command JSON schemas** generated from the Rust request structs. These
   would let `run_command` validate fields before calling, and give MCP
   clients typed tools for the most-used commands (spots, mtf, ghosts, coating_scan).
2. **Images for multimodal agents.** Return the layout, spot diagram, and MTF
   as PNG content (MCP image content), rendered from the report's SVGs. An
   agent that can see a ray fan diagnoses faster than one reading numbers.
3. **Long jobs with progress.** Large Monte Carlo runs, global searches and
   non-sequential traces could report progress through MCP progress
   notifications and be cancellable.
4. **Benchmarks for agents.** A set of briefs with known good designs
   (achromat, Cooke triplet, double Gauss, polarization-critical fold) and
   a script that runs an agent on each, then scores requirements met, time
   and tool calls. This catches regressions in the tools and the playbook.
5. **A design journal.** A log of every edit and optimization with its
   metrics, saved next to the design, so a person can review how the agent
   got there.
6. **Remote transport.** Serve MCP over streamable HTTP for hosted agents,
   with one workspace root per session.

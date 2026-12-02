# Brief: prepare the CCA self-scan of fsm-compatible

## Goal (owner, 2026-12-01)

Run CCA 1.0 on Pi + fsm-compatible with GLM-5.3-flash, and point it at the compatibility code itself. The run must answer two questions:

1. **Callgraph and extern model.** Can CCA build a correct callgraph and correct extern assumptions for this code? Where extern modelling is needed for the rest of pi-mono (the Pi host APIs the plugin calls into), write an `extern-model.md` so CCA can model those dependencies correctly instead of guessing.
2. **Self-hosting.** Does the plugin run CCA correctly on itself, end to end, with Analysis followed by EqClass in the same root?

This task is **preparation for question 1** only. The real run happens later in a separate lane.

## Facts already established (coordinator, 2026-12-01)

- **Code under scan.** `/home/dev/workspace/ai-tools/pi-mono/my-plugins/fsm-compatible/src`: 132 `.ts` files, about 10k lines. It is committed at `c9caffa1c`. Uncommitted changes since then: a NativeFsmPool cwd fix and `package.json` test wiring.
- **CCA repo.** `/home/dev/workspace/work-fv/c-code-verify/.local/analysis-decouple` at `307af3c8a` (CCA 1.0). It is read-only: do not modify it.
  - At init, CCA reads `<workspace>/_cca_analysis/extern-model.md` (and `eqclass-hint.md`) into `shared_inputs` (`scripts/cca_runtime/initialization.py:51`).
  - Workers must read it. See `skills/cca/analysis_extern-playbook.md` and `analysis_sp-td-playbook.md`, and the extern-model sections of `eqclass-batch.yaml` and `skills/cca/eqclass-playbook.md`.
  - Example of the expected style, a black-box framework contract profile: `skills/config/extern-model.md` (CANN). Its rules: registration is not a call; record what is assumed; leave `unknown-dispatch`/`unknown-runtime` unknown instead of guessing.
- **CCA TypeScript front end.** `scripts/gen_funclist.py` `_extract_typescript`, with edges added in `scripts/cca_runtime/source_scan.py`.
  - Definitions it records: functions, methods, constructors (registered by class name), arrow and function-expression values, and anonymous callbacks named after their callee (kind `lambda`).
  - Edges it adds: the last name segment of each call, matched by name; import aliases are not resolved.
- **Probe I ran.** `gen_funclist.parse_all` on a copy of `src` with `/home/dev/cca-lanes/pi-e2e/cca-python/bin/python3`:
  - 134 files, 133 parsed, 1 skipped;
  - 979 definitions: 335 function, 323 lambda, 297 method, 24 constructor;
  - 3353 call names;
  - 75 duplicated names, led by `map` 75, `filter` 43, `on` 33, `catch` 32, `some` 30 and `close` 19.
  - `tree_sitter_javascript` is missing from the CCA venv, so JS files are skipped. It is not in `scripts/requirements-cca.txt`.
- **Pi host.** Pi 1.5.2 at `~/.local/bin/pi`. Its types are under the plugin's `node_modules/@earendil-works/*` or the Pi install dir; `readlink -f $(which pi)` locates the install.
- **Other externs.** FSM dev `use-fsm` at `0faba1f`: daemon wire protocol, `mcp-server-fsm-client` MCP stdio, the `mcp-server-fsm-hook` CLI, and the OC HTTP routes the daemon calls on the plugin bridge. Node built-ins and `vendor/pi-subagents` are also externs.

## What to deliver

Write all files under `/home/dev/workspace/ai-tools/pi-mono/my-plugins/fsm-compatible/docs/cca-self-scan/`:

1. **`extern-model.md`**, a contract profile for every external boundary the plugin depends on, in the CANN example's style and strength. It must cover:
   - **Pi `ExtensionAPI`.** Registration vs invocation: `pi.on(event, handler)`, `registerTool` execute, commands and renderers are callbacks the host invokes, not calls. For each lifecycle event the plugin uses, give:
     - when the host fires it;
     - ordering;
     - what the handler's return value means, for example `agent_before_settle` returning `continue`/`custom_message`;
     - its concurrency.

     Also cover session/message APIs, `ctx` objects, and model/provider access.
   - **pi-ai / pi-tui** surfaces the plugin uses.
   - **Node built-ins with semantics that matter:** `child_process` spawn/exit/signals; `http` server request/response lifecycle; `net` sockets; `fs` atomicity; `AbortSignal`; timers.
   - **FSM side.**
     - Daemon requests the plugin sends, with responses and failure modes.
     - The client MCP protocol.
     - The hook CLI contract: argv, stdin/stdout JSON, exit codes 0/2/other, timeout.
     - Which OC HTTP routes the daemon/client/hook call on the bridge, and what they expect.

     Base this on `use-fsm` source. `my-plugins/fsm-compatible/docs/obligations/SRC1-opus.md` already lists 90 such obligations; reuse it and cite sources.
   - **`vendor/pi-subagents`** surfaces used.

   Mark every assumption as an assumption, cite source files for each contract, and leave dispatch you cannot pin down as `unknown-dispatch`.
2. **`callgraph-assessment.md`.** Is CCA's TS callgraph adequate here?
   - Run the front end read-only on a `/tmp` copy, plus `source_scan` if feasible without writing into a workspace.
   - Sample its edges against the real code. Classify false positives (name collisions such as builtin `.map`/`.on` matched to lambdas named `map`/`on`, same-named methods in different classes) and false negatives (import aliases, callbacks passed by reference, host-invoked handlers, dynamic `this[...]`). Give rough counts per class.
   - Say what the extern model or the scope settings must do so workers can correct the graph.
   - Recommend the scan scope and exclusions: which dirs and test files, whether lambdas should be nodes, and an estimated node count. This is a recommendation, not a decision.
3. **`launch-notes.md`.** How the later run should be set up, following CCA 1.0's daily entry in `skills/cca/SKILL.md`:
   - a frozen copy of the plugin as the workspace, so the real repo stays clean;
   - where `extern-model.md` must be placed before the entry prompt;
   - the intent text, meaning what the analysis should look for (correctness of FSM-compatibility behaviour against the extern contracts);
   - suggested `CCA_PARA`/`CCA_MAX_BATCH` for this 4-CPU/5 GB machine and a GLM endpoint that rate-limits bursty use (429 code 1302). Include a rough duration estimate with the reasoning shown.

## Rules

- Read-only everywhere except the output directory and `/tmp`. No commits.
- One heavy command at a time. Wrap long commands in `timeout`.
- Create `extern-model.md` early and append section by section, so an interruption loses little.
- Final reply: file paths, a one-paragraph answer to "is CCA's callgraph adequate, and what does the extern model fix", and the recommended scope and node count.

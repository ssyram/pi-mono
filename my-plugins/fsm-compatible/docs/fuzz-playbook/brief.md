# Brief: FSM-compatibility playbooks and fuzzing on the new Mock engine

This is the material for whoever designs and writes the playbooks. It fixes the
target (Q) and lists what exists. It does not prescribe the design (P/D) or the
implementation (I): you own those.

## 1. Q — the target

### Q.I (what is wanted)

1. **Pi with `fsm-compatible` must behave exactly like OpenCode (fork fmv3-beta.21)
   on every FSM standard action, behavior, and semantics of FSM dev 0.12.0.** How
   each host connects to FSM may differ (Pi is a dual, not a copy). Outside
   FSM-support functionality, differences are allowed.
2. **Evidence must be convincing, not just green.** The owner asked: "how can you
   convince me this compatibility is for SURE and COMPLETE?" A run that passes
   only shows that what was tested matches. The playbooks and fuzzing must
   (a) reach FSM behaviors the six fixed plots do not, and (b) be able to detect
   a deviation when one exists.
3. **Playbooks must be human readable.** A person should read the Markdown and
   understand the scenario. The engine's own principle: prose is for humans,
   blocks are behavior; one Markdown file is one function.
4. **Fuzzing is built on the new playbook system** (`mock2.mjs`, three management
   units), not on ad-hoc scripts outside it.

### Q.A (accepted facts / constraints)

- **Mock engine.** `/home/dev/workspace/ai-tools/mock-with-pi` at `37606d8`.
  - Rust `mock-llm-server` is built: `target/release` and `target/debug`.
  - Playbook runtime `playbook/mock2.mjs` (v2). `node_modules` with `yaml` is present.
  - `node playbook/tests2/pi-e2e2.mjs` passes on this machine: real Pi, 3 requests.
- **Host under test.**
  - Pi 1.5.2. Find the binary with `which pi`, or use `my-plugins/fsm-compatible/scripts/dual/resolve-pi-cli.mjs`.
  - Plugin: `/home/dev/workspace/ai-tools/pi-mono/my-plugins/fsm-compatible`.
    - Load it with `pi -e <plugin>/src/index.ts`.
    - Config fields: `dataDir`, `clientCommand`, `hookCommand`, `capacity`, `timeoutMs`, `modelSource`.
    - Env overrides: `FSM_COMPATIBLE_CONFIG`, `FSM_DATA_DIR`, `FSM_COMPATIBLE_CLIENT`, `FSM_COMPATIBLE_HOOK`.
- **Reference host.** OC fork `~/.local/opt/opencode/v1.18.31-fmv3-beta.21/bin/opencode`. Source is at `~/.local/src/hc-fmv3-beta.21`.
- **FSM.** `/home/dev/workspace/ai-tools/use-fsm` at `0faba1f`. Binaries are in `target/release/`:
  - `mcp-server-fsm`, with subcommands `serve`, `register-skill`, `capabilities`;
  - `mcp-server-fsm-client`;
  - `mcp-server-fsm-hook`.
- **Toolchain.** Run `. ~/.local/toolchain/env.sh` for gcc, tmux and git paths. git is at `/home/dev/.local/opt/git-debian/usr/bin/git`.
- **Machine.**
  - 4 CPU, 5 GB RAM, no swap. A prior run of 10 parallel agents crashed it.
  - Run one heavy process group at a time.
  - Keep AF_UNIX socket paths short, for example a data dir under `/tmp/x`.
- **Do not modify** use-fsm, the OC fork, or Pi itself.
  - Changes to mock-with-pi go only under `playbook/`, for new playbooks, programs and tests.
  - Changes to fsm-compatible are allowed only as real defect fixes, each with a unit test.
- **Run artifacts** go to gitignored `target/` dirs, or `/tmp`.

### Q.E (experience to build on)

- **Six fixed plots** (v2 `reference`, `idle-resume`, `soft-review`; v3 `native-agents`, `semantic-stop`, `semantic-wait`) replay on Pi exactly against the OC goldens, twice.
  - Report: `my-plugins/fsm-compatible/docs/research/dual-replay-0.12-linux-20261119.md`.
  - Plots: `my-plugins/hc-fsm-reference/{plots-dev,golden-dev}` and `.../v3/...`.
  - Plot engine: Python, in `hc-fsm-reference/src` and `v3/src`.
  - Pi runner: `fsm-compatible/scripts/dual/run-plot.mjs`.
- **That replay caught 12 real mismatches** (M1–M12). Pi defects were fixed in the plugin. Read the report to see which kinds of deviation exact matching catches.
- **Legitimate Pi≠OC differences are a closed set**, D1–D9, in `my-plugins/fsm-compatible/docs/design/subagent/dual-legitimate-differences.md`. Do not invent new classes.
- **Current convincing argument and its admitted gaps**: `my-plugins/fsm-compatible/docs/convincing.md`.
  - No plot calls `agent_status`.
  - The watcher judge half has not run end to end.
  - There is no Pi-vs-OC comparison of the CCA mock.
  - There are only 6 plots.
  - Nothing yet shows that the tests can catch an injected deviation.
- **Obligation list (in progress).** `my-plugins/fsm-compatible/docs/obligations/SRC1-opus.md` has 90 entries from the FSM source angle.
  - It covers MCP tools, hook argv/exit codes, identity walk, permission gate, Stop, judge HTTP calls, watcher and evidence routes.
  - Use it as the map of what FSM does.
  - `SPEC.md` next to it defines the entry format.
- **The engine's real Pi-duality method** is in `playbook/docs/next-language/expectations.md` ("真实 Pi 对偶") and `subplans/pb-2-pi-duality-suite.md`:
  - capture every provider request;
  - compare each request frontier with the real next assistant;
  - tamper with text, args, IDs and results, and require rejection with no tool executed.
- **The CCA moc18a integration** (`playbook/integrations/cca/moc18a/`) runs a full CCA Analysis→EqClass on native OC with FSM dev. It is the engine's "representative target".
- **GLM providers often return 429.** Claude subscription quota is limited. Keep subagent use minimal.

## 2. What the new playbook system offers (inventory, not a recipe)

Authoritative docs, all in `mock-with-pi/playbook/docs/next-language/`:
- `language.md`: author syntax;
- `runtime.md`: execution contract;
- `external-program-protocol.md`: the external-program ABI;
- `expectations.md`: acceptance obligations;
- `overview.md`: map of the above.

The v1 engine and its README describe `mock.mjs` and remain valid history. Read the docs yourself. The list below only maps the space.

- **Three management units.**
  - RV: Response + Validation.
  - User: stop and match the next user input.
  - Segment: call a Markdown function, or an external program.
  - Labels (`$label:` on the first line of a unit's first block) and `pass.to` jumps work at unit boundaries.
- **Response.**
  - `say`/`assistant` text, plus adjacent `call <tool>` blocks.
  - Two call forms: the short form uses the YAML as args; the full form uses `tool:` + `args:`.
  - Adjacent calls form one assistant message with several tool calls.
  - Tool names and args must be the host's real ones. For Pi FSM tools the names look like `fsm_fsm_enter`; check the real tool list in captures.
- **Validation.**
  - Per call: `toolResult` case lists (`exact`, `contains`, `judge`/`judger` command, `otherwise`, plus optional `pass.to`).
  - Per batch: `aggregation` (command + cases), which runs after all real results of the batch arrive.
  - Affine rule: at most one jump owner per batch.
- **Matching.** Ordered first-match. Optional translation, then atomic match. Data sources: user input, tool results, program result, system prompt, compaction info.
- **Functions.**
  - `segment` with `path: other.md` and `with:` args.
  - Frontmatter `params` and `vars`.
  - `{{ params.x }}` / `{{ vars.x }}` substitution.
  - `save:` stores program outputs.
  - Loops via `pass.to` back to a label; step and depth budgets stop runaway loops.
- **External programs** (segment/aggregation/judge).
  - Input: stdin envelope `{transcript: <file path of the full request JSON>, pointer, with}`.
  - Output: one JSON object with `result` (to cases), `values` (to save), `pointer`, or `assistant` (the next Response, with or without tools).
  - Programs must be deterministic functions of the transcript prefix, because history is rebuilt per request.
  - `volatile: true` is a cache barrier.
  - Any crash or bad output is a hard stop, never "no match".
- **Hosts.**
  - One playbook can serve Pi, OC and CC. Transport adapters map tool names and args; see `examples2/full-showcase/transport/` (`mount.mjs --host pi|oc|cc`).
  - Mount: `mock-llm-server add "<command>" --name <n>`. Point the host's provider baseUrl at `http://127.0.0.1:<port>/<n>/v1`.
- **Worked examples.**
  - `examples2/full-showcase/` (`showcase.md`, `functions/round.md`, `programs/*.mjs`, `tests/`) exercises nearly every construct.
  - `examples2/loop-import.md`.
  - Real Pi E2E jobs: `tests2/pi-e2e2.mjs`, `tests2/independent/jobs/run-full-showcase-pi.mjs`.
- **Test entry.**
  - `node playbook/tests2/run-local-suite.mjs` (`--list` to preview).
  - Failures keep raw requests, replies and process status first.

## 3. Open space for the design (not decided here)

These are possible directions, not instructions:
- which FSM behaviors to target, using SRC1 and the gaps in `convincing.md`;
- whether fuzzing varies inputs (args, ordering, concurrency, timing, invalid calls, Stop at different states, crashes and aborts) through segment programs and loops;
- how the oracle works: OC run as reference and compared with the Pi run under the same playbook (a dual), FSM-level invariants, or both;
- how to show the playbooks can detect deviations, for example by injecting faults into a copy of the plugin;
- how to keep runs small enough for this machine.

You choose. Write your Q→P→D reasoning down, then implement.

## 4. Deliverables expected back

- Playbooks and programs, human readable. Place them under `mock-with-pi/playbook/integrations/fsm/` or another location you justify.
- A design document recording P, D and R: what is covered, the oracle, why it can detect deviations, and what remains uncovered. Place it next to the playbooks.
- Actually run fuzzing on Pi (and on OC where it is the reference), with raw evidence paths, exit codes and counts. Report what was found, including any plugin defects; fix those in fsm-compatible with tests.
- Do not commit. The coordinator reviews and commits.

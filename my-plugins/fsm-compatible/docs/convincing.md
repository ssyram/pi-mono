# How closely Pi's FSM support matches OpenCode (FSM dev 0.12.0)

Date: 2026-11-19. Platform: Linux arm64.

Versions under test:

- FSM: `use-fsm` dev `0faba1f` (0.12.0, wire 7).
- OC: the OpenCode fork `1.18.31-fmv3-beta.21`.
- Pi: the official Pi `1.5.2` with the plugin `my-plugins/fsm-compatible`.

## Conclusion

On the FSM behaviour the six plots and the two real CCA runs exercise, Pi matches OC.

- **Behaviour Pi shares with OC by construction.**
  - Stop decisions come from the same FSM hook binary.
  - Gate decisions and FSM tool calls go through the same daemon and client.
  - Stop and watcher reminder text reaches the model unchanged.
- **Behaviour shown equal by experiment.** The six OC golden plots, re-collected for dev 0.12, replay on Pi with exact matching, twice each.
  - Checked exactly: tool tables, tool results, hook argv/input/stdout/stderr, Stop verdicts, completion notices, inboxes and final messages.
- **Where Pi and OC legitimately differ.** The only differences are the declared ones in `docs/design/subagent/dual-legitimate-differences.md`.
  - D7 tool-surface snapshot.
  - D8 self-row projection in `agent_list`.
  - No D9 skip fired.
  - No new difference class was added.

Evidence tags: [源证] I read the code or artifact myself. [转述] A delegated agent reported it, with a path you can check. [推导] It follows from the two above.

## Line 1: same code path (by construction)

| FSM obligation | OC plugin (`use-fsm/opencode-plugin/fsm-plugin.js`) | Pi plugin | Basis |
|---|---|---|---|
| Stop decision | `createStopHookRunner`, `:1129-1142`: `stop` for main, else `subagent-stop`. Payload `{session_id, agent_id, last_assistant_message, cwd}`. argv `<hook> <sub> --emit json --agent-cli opencode` (`:647`) | `src/gates/stop-gate.ts:93-95` uses the same sub selection and payload. `src/gates/hook-runner.ts:24-28` uses the same argv. | [源证] |
| Stop decoding | Exit code 0 means allow, 2 means block, anything else is an error. JSON can only add validated fields. | `hook-runner.ts` `decodeHookResult` is a port of this. Unit tests cover allow, block, error and malformed JSON. | [源证] |
| Text of a blocked Stop | The hook's `reason`, which is the full envelope `⛔ FSM Stop：现在不能停。…`. | Continues the turn with the hook's `reason` byte for byte. The old TS re-implementation `stop-analysis.ts` is deleted. | [源证] |
| Gate, tool calls, identity | `mcp-server-fsm-client` plus the daemon | The same binaries (`clientCommand`/`hookCommand`) | [源证] |
| Watcher reminders | The watcher reads `GET /session/{id}` for agent, model and variant, then calls `POST prompt_async` with `metadata.kind="fsm_watch_advisory"`. | The bridge answers these routes as fmv3 OC does. A live test (`test/watch-advisory-live.test.ts`) uses the real daemon, client and Pi. The reminder arrives byte-identical. | [转述] `docs/research/watcher-bridge-0.12-20261119.md` |
| Evidence collection | `GET /session/status?directory=` plus `/session` rows with `directory` | The bridge filters by directory. A foreign directory returns `{}`, the same as the daemon's own test `evidence.rs:6196-6230`. | [转述] same report |

Every FSM decision that comes from the hook or the daemon is computed by the same binary on both sides. That leaves wiring: inputs, timing and how the result is delivered. Lines 2–4 test that wiring. [推导]

## Line 2: OC goldens replayed on Pi (exact matching)

### 2.1 Goldens (OC side)

The six plots were re-collected on this machine with `hc-fsm-reference`:

- v2: reference, idle-resume, soft-review.
- v3: native-agents, semantic-stop, semantic-wait.

Each plot passed a diagnostic collect, a real collect and a fresh replay. [转述] `hc-fsm-reference/docs/linux-dev-recollect.md`, Round 2. The original macOS plots and goldens were not changed.

Every plot change has a source citation:

- **All six plots:** the tool table goes from 26 to 27 tools. OC fmv3 adds `agent_status` (`tool/agent.ts:24-33,656-670`). Each golden records its exact definition.
- **native-agents:** `agent_list` gains a `run`/`last` column and a summary line (`agent.ts:327-340`).
- **semantic-stop and semantic-wait:** the four `live_work` checks are removed. FSM commit `3b8a28f` (#223) deleted that fact. The remaining five Stop facts are still recorded exactly.
- **semantic-stop only:**
  - The continuation profile changes from `build` to `general`, because fmv3 keeps the session's own profile (`session/prompt.ts:1213`).
  - Completion reports go from 5 to 1, because fmv3 reports only real completions. Pauses are still checked exactly in `stop_phases`.

I read the harness diff in full. No change loosens matching. [源证]

- **Hook correlation:** pairing changed from a wall-clock gate to pairing by order. The total-count equality check `unmatched hook invocation exists` (`src/hook_phase_observation.py:49-51`) still applies. Argv and payload are still compared as exact JSON.
- **Wall clock:** only OC's wall-clock timestamp becomes a placeholder. The rest of the envelope is matched byte for byte by regex, and the run number and clock must agree with each other.
- **v3 Stop envelope:** it is rebuilt exactly from the `/stop-check` facts. Stdout, stderr and exit code are all compared exactly.
- **Linux-only environment fixes:** the hook wrapper re-execs under bash so the FSM identity walk works on Linux, the git path can be set by env, and the bash default timeout is longer. macOS behaviour is unchanged.

### 2.2 Pi replay results

[转述] `docs/research/dual-replay-0.12-linux-20261119.md`. I re-checked three `outcome.json` files: [源证] `mwno77zbumc7`, `mwnoa3whv7d1` and `mwnoahqgvaib` each have `failure: null` and the expected finalMessage.

| Plot | Sweep B | Sweep C (final code) | finalMessage (same as OC) |
|---|---|---|---|
| reference | `/tmp/fsm-dual/mwno0yhdtix8` exit 0 | `mwno77zbumc7` exit 0 | `Computed result: 21 + 21 = 42` |
| idle-resume | `mwno1qlftqkj` 0 | `mwno89e1uudv` 0 | `Idle-resume result: 42` |
| soft-review | `mwno279gttyk` 0 | `mwno8v63uybm` 0 | `Soft-review result: 42` |
| native-agents | `mwno2oyhtwo4` 0 | `mwno9gauv0wz` 0 | `Subagent result: 42 + 6 = 48` |
| semantic-stop | `mwno3kmpu41q` 0 | `mwnoa3whv7d1` 0 | `Semantic Stop result: 42` |
| semantic-wait | `mwno5tgruecj` 0 | `mwnoahqgvaib` 0 | `Semantic wait result: 42 + 7 = 49` |

Twelve mismatches came up during replay. Each was classified as follows (details are in the report).

- **Real Pi defects (fixed in the plugin, with unit tests):**
  - M1: `agent_status` was missing.
  - M2: agent tool descriptions and parameters still used the fmv2.1 versions.
  - M6/M7: the judge's `StructuredOutput`, `glob`, `grep` and `read` lacked OC's descriptions and schema.
  - M8: a cross-tree `agent_send` receipt was missing its describe line.
  - The fmv3 run ledger and completion envelope (`run="N" ended=…`).
  - Stop-blocked turns wrongly ended the run.
  - Cancellation wording.
  - Roster retirement.
  - Removal of the `build`/`general` profile switch.
- **Runner or platform issues (load timeouts, timer leak, snapshot race):** M3, M4, M5, M10, M11.
- **M9, needs care:** the Pi-side runner builds the Stop verdict file from the plugin's `stop-decisions.jsonl`. It now includes `reason_body`. That field comes from the real hook's JSON output (`hook-runner.ts:43`, written by `stop-gate.ts:106`). It is not something the plugin rebuilds. The OC-side expectation (H7) is unchanged. [源证]
- **Allowed differences:**
  - D7: tool-surface snapshot refreshed from the new golden.
  - D8: the self-row projection follows the new 9-column header.

### 2.3 Unit and type checks

[源证] I re-ran both myself:

- `npx tsc --noEmit -p tsconfig.json` reports 0 errors.
- `timeout 900 npm test` passes 180/180 (`/tmp/builds/unit5.log`).

## Line 3: real model running the real CCA v2 flow (Pi only)

[转述] `/home/dev/cca-lanes/pi-cca2-glm53-r1/REPORT.md`. [源证] The lane `/home/dev/cca-lanes/pi-e2e/logs` contains `A_DONE` and `E_DONE`.

- **Setup:** official Pi plus fsm-compatible, with `zai-000-g-l/glm-5.3-flash` as both main agent and workers. Deployed with the CCA repo's own `setup_cca_v2.py` and entered with `cca_v2_entry.py`. Small C sample (5 functions).
- **Analysis:** A_PREPARE → A_LOOP (6 worker tasks, para 2) → A_SYNTH → A_DONE. `callgraph.db` shows 5/5 produced and known, with no errors.
- **EqClass:** in the same root session. E_LOOP ran 4 tasks in layers, coverage 5/5 → E_DONE.
- No fsm-compatible defects found.

This line shows that a full FSM flow with nesting, concurrency, gate review and phase hand-off works on Pi with a real model. It is not a byte-level comparison with OC. Real models are not deterministic, so byte-level comparison is Line 2's job.

## Line 4: full CCA mock on OC (validates the mock)

[转述] `/home/dev/cca-lanes/moc18a-lin9/REPORT.md`. [源证] `result.json` has `status: ok, problems: []`. Pushed as `mock-with-pi` `f74aa8b`.

- **Run:** the moc18a CCA mock ran on native OC fmv3 + FSM dev with a 6-node, 3-edge graph at para 2. Analysis and EqClass both completed and 9/9 workers were accepted.
- **Why this counts:** the mock now uses only checked-in, cross-platform code. The private Pilot library was replaced.
- **What it shows:** it validates the deterministic CCA scenario on the OC side. A Pi replay of moc18a is not done (see the gaps below).

## Open gaps (not proven)

1. **No plot calls `agent_status`.** The tool table matches exactly, and its receipt text is covered by unit tests and source parity, but not by a golden.
2. **The watcher's judge half was not driven end to end.** The live test covers delivery only. No real FSM ever produced a finding by itself in these runs.
3. **moc18a on the Pi side has not been run.** The CCA scenario has a real-model Pi run (Line 3) and an OC mock run (Line 4), but no Pi-vs-OC byte-level comparison of it.
4. **The v4 and fuzz plots are missing.** They were never committed, so the earlier 14/14 cannot be reproduced. This round has 6 plots.
5. **The OC goldens were collected only on Linux.** They reflect fmv3-beta.21 + dev 0.12 and were not re-run on macOS.
6. **Not committed.** All fsm-compatible and hc-fsm-reference changes are uncommitted.

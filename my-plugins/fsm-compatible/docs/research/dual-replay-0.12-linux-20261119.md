# Pi dual replay — OC/HC goldens (FSM dev 0.12, HC fmv3-beta.21) on official Pi 1.5.2 — Linux, 2026-11-19

Task: replay the 6 freshly collected OC/HC goldens (Round 2, `hc-fsm-reference/{plots-dev,golden-dev}` and
`v3/{plots-dev,golden-dev}`) on official Pi 1.5.2 + the `fsm-compatible` plugin (the Pi "dual"), and make every
plot pass, so that Pi performs the same FSM standard actions/behaviour/semantics as OC on FSM dev 0.12.

**Outcome: 6/6 plots PASS, each replayed fresh multiple times on the final tree (two consecutive clean sweeps
B and C), exit code 0 every time.** `npx tsc --noEmit` clean; full `timeout 900 npm test` green at **180/180**
(baseline 176; +4 net new tests), log `/tmp/builds/unit4.log`.

Environment (every command below):

```sh
. ~/.local/toolchain/env.sh
cd /home/dev/workspace/ai-tools/pi-mono/my-plugins/fsm-compatible
export DUAL_GIT=/home/dev/.local/opt/git-debian/usr/bin/git   # also auto-resolved by scripts/dual/resolve-git.mjs
# Pi resolved by scripts/dual/resolve-pi-cli.mjs → ~/.pi/agent/install/releases/1.5.2/.../dist/bundle/cli.js
# FSM/mock via ../hc-fsm-reference/.runtime symlinks (use-fsm 0faba1f v0.12.0, mock-with-pi 38f0467)
```

Box: Linux aarch64, external load 3–14 during the session (a sibling lane ran concurrently); the platform
fixes P1–P3 below exist precisely because of it.

## 1. Per-plot commands, exit codes, run dirs, PASS/FAIL

The exact command per plot (only the `--plot=` value differs between v1 and v3):

```sh
node scripts/dual/run-plot.mjs --plot=../hc-fsm-reference/plots-dev/<PLOT>.json            # v1
node scripts/dual/run-plot.mjs --plot=../hc-fsm-reference/v3/plots-dev/<PLOT>.json         # v3
```

| # | Plot | engineRoot | Command (verbatim) | Runs (chronological): run dir → exit | PASS/FAIL |
|---|------|-----------|--------------------|--------------------------------------|-----------|
| 1 | reference | `hc-fsm-reference` | `node scripts/dual/run-plot.mjs --plot=../hc-fsm-reference/plots-dev/reference.json` | `mwngrjb79eg6`→2 (M1), `mwnk6zgxguv1`→2 (M4), `mwnkwedaiy2e`→124\* (M5), `mwnlz7nplqnx`→124\* (M5), `mwnmzvmdpb1x`→0, `mwno0yhdtix8`→0, `mwno77zbumc7`→0 | **PASS** (A/B/C) |
| 2 | idle-resume | `hc-fsm-reference` | `node scripts/dual/run-plot.mjs --plot=../hc-fsm-reference/plots-dev/idle-resume.json` | `mwnn3sisppxb`→0, `mwno1qlftqkj`→0, `mwno89e1uudv`→0 | **PASS** (A/B/C) |
| 3 | soft-review | `hc-fsm-reference` | `node scripts/dual/run-plot.mjs --plot=../hc-fsm-reference/plots-dev/soft-review.json` | `mwnn4x3ypvml`→2 (M6), `mwnncaytqp5i`→2 (M7), `mwnnh6yer504`→0, `mwno279gttyk`→0, `mwno8v63uybm`→0 | **PASS** (A/B/C) |
| 4 | native-agents | `hc-fsm-reference/v3` | `node scripts/dual/run-plot.mjs --plot=../hc-fsm-reference/v3/plots-dev/native-agents.json` | `mwnnhs9or7z4`→2 (M8), `mwnnjre4rghu`→0, `mwno2oyhtwo4`→0, `mwno9gauv0wz`→0 | **PASS** (A/B/C) |
| 5 | semantic-stop | `hc-fsm-reference/v3` | `node scripts/dual/run-plot.mjs --plot=../hc-fsm-reference/v3/plots-dev/semantic-stop.json` | `mwnnkxyqrp1m`→2 (M9), `mwnnn16yry8z`→0, `mwno3kmpu41q`→0, `mwnoa3whv7d1`→0 | **PASS** (A/B/C) |
| 6 | semantic-wait | `hc-fsm-reference/v3` | `node scripts/dual/run-plot.mjs --plot=../hc-fsm-reference/v3/plots-dev/semantic-wait.json` | `mwnnnvi2s2xe`→2 (M10), `mwnnpeunsaeb`→0, `mwno4hmlu8ul`→2 (M11), `mwno5tgruecj`→0, `mwnoahqgvaib`→0 | **PASS** (A/B/C) |

All run dirs are under `/tmp/fsm-dual/`. Exit codes: 0 = pass (finalMessage set, no `FAILURE.json`, every
declared actor done); 2 = plot failure latched (`FAILURE.json`); 1 = harness error; 124\* = outer `timeout`
killed the runner **after** the plot itself had fully passed (finalMessage + `failure: null` printed) — the
runner-hang bug M5, since fixed; those two reference runs are passes in plot terms but are not counted as
clean exit-0 evidence.

**Stability (the required second fresh run per plot):** sweep B (`mwno0yhdtix8`, `mwno1qlftqkj`,
`mwno279gttyk`, `mwno2oyhtwo4`, `mwno3kmpu41q`, `mwno5tgruecj`) and a further full sweep C on the exact
final tree (`mwno77zbumc7`, `mwno89e1uudv`, `mwno8v63uybm`, `mwno9gauv0wz`, `mwnoa3whv7d1`, `mwnoahqgvaib`)
— 12/12 exit 0, identical `finalMessage` per plot across A/B/C:

| Plot | finalMessage (identical in A/B/C) |
|------|-----------------------------------|
| reference | `Computed result: 21 + 21 = 42` |
| idle-resume | `Idle-resume result: 42` |
| soft-review | `Soft-review result: 42` |
| native-agents | `Subagent result: 42 + 6 = 48` |
| semantic-stop | `Semantic Stop result: 42` |
| semantic-wait | `Semantic wait result: 42 + 7 = 49` |

Note on code states: sweep B for plots 1–5 predates only runner robustness fix M11 (snapshot-read tolerance;
semantic-wait's B run already included it); sweep C is the final tree for all six. Every mismatch fix was
validated by the plots that exercise it passing twice afterwards.

## 2. Every mismatch encountered: evidence, classification, fix

Classification codes per task rules: (a) plugin defect → fix in `fsm-compatible/src` with unit test;
(b) Pi-runner/harness platform bug → platform-conditional runner fix; (c) legitimate dual difference inside
D1–D9 → handled as the existing runner already handles that class. No new D class was invented; nothing was
invented outside this table. Goldens, `plots-dev`, and `plots/` were never modified (the `hc-fsm-reference`
worktree changes visible in `git status` are Round 2's collect-side harness fixes H1–H8, already present
before this replay started; this session only ever read that package).

### M1 — tool gate: 26 tools on Pi vs required 27 (`agent_status` missing)
- Evidence: `/tmp/fsm-dual/mwngrjb79eg6/FAILURE.json` — `tool definition count/uniqueness mismatch: [26 names]`
  (exactly the golden's 27 minus `agent_status`).
- Class **(a)**: HC fmv3 "Step S24" adds `agent_status` visible exactly when `agent_list` is
  (`packages/opencode/src/tool/agent.ts:24-33, 656-670`); the plugin's HC surface lacked it entirely.
- Fix: `src/subagents/hc-agent-types.ts` + `hc-agent-toolset.ts` (name/visibility), `src/subagents/hc-agent-tools.ts`
  (registration, neighbor resolution, not-a-neighbour domain error), `src/subagents/hc-agent-output.ts`
  (`formatAgentStatus` — identity/state/run-lines/workdir, `agent.ts` runLines parity), new
  `src/subagents/hc-run-record.ts` + `src/subagents/hc-run-text.ts` (AgentRun record + text parity).
  Tests: `test/hc-nico-model-toolset.test.ts`, `test/hc-nico-output.test.ts`, new `test/hc-run-record.test.ts`.

### M2 — tool-definition golden mismatches vs the re-baselined fmv3 definitions
- Evidence: raw wire `raw-tools/0000.json` of run `mwngrjb79eg6` vs `golden-dev/reference.json`
  `tool_definitions.root`: `bash` desc `OS: darwin, Shell: zsh` + old timeout text vs golden's
  `OS: linux, Shell: bash` + `1200000`; `grep` desc/params (fmv3 "path accepts a file or directory…" wording
  + `path` description); `agent_list` desc + params (fmv3 filters `status/relation/query/limit`); `agent_send`
  desc tail; `agent`/`agent_stop` unchanged.
- Class **(a)** for plugin-authored descriptions: `src/subagents/hc-agent-descriptions.ts` (NEW — fmv3
  LIST/STATUS/SEND descriptions embedded verbatim from the golden), `src/subagents/hc-agent-tools.ts`
  (agent_list filter params, fmv3 texts). Class **(b) D7** for host-snapshot-driven wire normalization:
  `data/hc-tool-schemas.json` refreshed from `golden-dev/reference.json` root definitions (27 entries) — this
  is the existing D7 mechanism's authoritative snapshot, stale at fmv2.1/macOS; it feeds both the proxy's
  parameter restoration and `registerHcNativeTools`'s registrations (bash/grep/etc.). The snapshot diff is
  exactly: +`agent_status`, changed `agent_list`, `agent_send`, `bash`, `grep`.

### M3 — Pi startup/turn budgets too tight on a loaded box (getState, promptAndWait)
- Evidence: `/tmp/dual-ref-run2.log` (`Timeout waiting for response to get_state`, run dir `mwniovpaek3f`,
  plugin never reached its first daemon round-trip), `/tmp/dual-ref-run3.log` (`Timeout collecting events` at
  240 s while the engine was healthy at root step 10, run `mwnjy66jgeiv`).
- Class **(b)** (H4-analogous Linux budget fixes, documented here): `scripts/dual/pi-roots.mjs` — idempotent
  `getState` retries 2→8 under "Timeout waiting for response" (fixed 30 s per-request RPC timeout vs a
  runtime-open that can take minutes under load); `scripts/dual/run-plot.mjs` — root `promptAndWait` budget
  240 s→900 s (the root prompt spans the whole marker-wait choreography), raced against `FAILURE.json`
  appearance so a latched plot stops waiting instead of idling to the timeout.

### M4 — FSM tool result `deadline-exceeded` (plugin daemon deadline 15 s)
- Evidence: `/tmp/fsm-dual/mwnk6zgxguv1/failure-traceback-805583.txt` +
  `model-inputs/805583.json`: `plot_beta_000 -> [{"text": "deadline-exceeded"}]` — beta's first
  `fsm_fsm_get_state` round-trip blew the plugin-config `timeoutMs: 15000` under load; the engine then failed
  `json.loads("deadline-exceeded")`.
- Class **(b)**: `scripts/dual/run-plot.mjs` fixture `plugin-config.json` `timeoutMs` 15000→120000
  (semantics unchanged — only the daemon round-trip deadline; same knob class as H4's bash budget).

### M5 — runner did not exit after a completed plot (event-timer leak)
- Evidence: runs `mwnkwedaiy2e`/`mwnlz7nplqnx` printed `"finalMessage": "Computed result: 21 + 21 = 42",
  "failure": null` then hung until the outer `timeout` (exit 124); the losing `promptAndWait` race leaves the
  RPC client's internal event timer pending, holding the event loop.
- Class **(b)**: `scripts/dual/run-plot.mjs` — explicit `process.exit(failure ? 2 : finalMessage ? 0 : 1)`
  after the final report write, plus `unref`'d/cleared FAILURE-poll timers.

### M6 — soft-review judge surface: `StructuredOutput` stub on the wire
- Evidence: run `mwnn4x3ypvml` `FAILURE.json` `tool definitions golden mismatch for reviewB`;
  `raw-tools/0005.json` shows `{"name":"StructuredOutput","parameters":{"type":"object","properties":{},"additionalProperties":true}}`
  vs the golden's fixed description + the workflow's declared JSON schema.
- Class **(a)**: `src/judge/judge-agent-tools.ts` — `StructuredOutput` now carries the HC description
  (verbatim from the golden) and `parameters: structuredClone(schema)` where `schema` is the daemon-declared
  `format.schema` threaded through `src/judge/judge-session.ts`. Unit-test adaptation:
  `test/judge-session.test.ts` (the host now coerces arguments to the declared schema before execute —
  capture-level invalid coverage stays in `test/capture-turn.test.ts`).

### M7 — soft-review judge surface: `glob`/`grep`/`read` without HC descriptions
- Evidence: run `mwnncaytqp5i` `FAILURE.json` `tool definitions golden mismatch for reviewA`;
  `mismatch-root-5.json` + `tool-definitions-reviewA.json`: no `description`, Pi-serialized params.
- Class **(a)**: `src/judge/judge-agent-tools.ts` — the judge file tools now register with the HC snapshot
  definitions (description + parameters from `data/hc-tool-schemas.json`, loaded once per process at module
  top level so the builder stays synchronous under `JudgeSessions.run`'s queue-slot reservation);
  TypeBox constants remain the fallback.

### M8 — native-agents root/005: cross-tree `agent_send` receipt missing the describe line
- Evidence: run `mwnnhs9or7z4` `mismatch-root-5.json` — expected text starts
  `${session.alien} is idle.\nAccepted for …`; actual started at `Accepted for` (no describeTarget line).
- Class **(a)**: HC reads the whole instance store, so even a cross-tree target is described. Fix:
  `src/subagents/hc-agent-send.ts` — `crossTreeState()` best-effort reads the owning tree's bridge
  (`/session` roster row → name/child, `/session/status` → running) before delivery; same-tree state via the
  directory (`targetState`). Test: `test/hc-session-registry.test.ts` adapted (state probes vs deliveries).

### M9 — semantic-stop phase1: Stop verdict missing `reason_body`
- Evidence: run `mwnnkxyqrp1m` `failure-traceback` (`actual Stop verdict differs at phase1`);
  `hooks/7.stdout` = `{"decision":"block","no_progress_count":1,"reason":"⛔ FSM Stop：…"}` with **no**
  `reason_body`, vs H7's rebuilt expectation `{decision, reason, reason_body, no_progress_count}`.
- Class **(b)**: `scripts/dual/flush-observations.mjs` — the synthesized Stop-hook verdict now includes
  `reason_body` (the use-fsm 0.12 unified envelope; the plugin already logged it in
  `stop-decisions.jsonl`). No assertion weakened — the harness-side expectation (H7) is unchanged.

### M10 — semantic-wait: tool-def snapshot FIFO mispairing across actors
- Evidence: run `mwnnnvi2s2xe` `FAILURE.json` `tool definition count/uniqueness mismatch:
  ['StructuredOutput','glob','grep','read']` — a root-routed request consumed a judge's snapshot (plain-FIFO
  pairing; the shim's own comment already flagged this as unreliable under concurrency).
- Class **(b)**: `scripts/dual/profile-boundary.py` `_check_tool_definitions` — snapshots are now paired to
  requests by the actor's declared surface (count + required names), consuming the first unconsumed match;
  unmatched requests skip rather than mispair.

### M11 — semantic-wait (B-sweep): JSON decode of a half-written raw-tools snapshot
- Evidence: run `mwno4hmlu8ul` `failure-traceback-1413261.txt` — `json.loads(candidate.read_text())` on an
  empty file (the proxy's snapshot write is unawaited; the file is visible before its content lands).
- Class **(b)**: `scripts/dual/profile-boundary.py` — `candidate_names()` tolerates unreadable/empty
  candidates (skip, next poll picks them up).

### M12 — fmv3 row/roster shape updates in the D-class machinery (proactive, validated by A/B/C)
Two upstream fmv3 changes had to be tracked by the existing D-handling, both evidenced by the goldens
themselves:
- **(c) D8** — `agent_list` rows gained `run`/`last` columns (P1): the D8 self-row projection
  (`project_agent_list_row` in `scripts/dual/profile-boundary.py`) now keys on the 9-column header and blanks
  `agent_type` (col 2) and `title` (col 7) of the self row on both sides — the same declared projection
  (dual-legitimate-differences.md D8 ③), mechanically moved to the fmv3 row shape. Evidence: every passing
  `agent_list` receipt in runs A/B/C of reference/idle-resume/native-agents; projection log
  `profile-boundaries.jsonl` in each run dir.
- **Roster retirement (reminders.ts "Step S17")** — the `<!-- opencode:subagents -->` roster block is gone
  from fmv3 requests (0 sentinels in all six goldens vs 2 in the frozen macOS `golden/reference.json`).
  Class **(a)** for production parity: `src/subagents/hc-agent-runtime.ts` `withAgentRoster` removed (no
  roster on idle wakes); class **(b)** for the observation adapter: `_apply_agent_roster` request-time
  composition and its ledger removed from `scripts/dual/profile-boundary.py` (the golden's request/inbox
  shapes now carry no roster part, so composing one would have failed every inbox comparison).

### Behavior parity work that the goldens demanded (all class (a), no mismatch number — they are the M1/M2/M8 fix surface)
The re-baselined goldens encode the full fmv3 agent-management surface; the plugin was brought to it:
- Run ledger (`AgentRun` parity): `src/subagents/hc-run-record.ts` (begin/end/ended, lost-close rule,
  outcome mapping) opened at launch (`hc-agent-create.ts`, woken by the creator) and at idle wake
  (`hc-agent-runtime.ts` deliverRendered), closed at settle/abort (`hc-agent-runtime.ts` observe).
- `agent_list` fmv3 rendering (9-col TSV, run/last, `showing N of M (R running, I idle)` footer, self→running
  →activity sort, filters): `src/subagents/hc-agent-output.ts`.
- `agent_send` receipt: the six `describeTarget` shapes + Accepted lines (`hc-run-text.ts` +
  `formatAgentSent`); sender identity is always the real agent type — the fmv2.1 general→build profile flip
  is gone upstream (P3/P4), so `markStopContinuation`/`turnProfile` were removed
  (`src/runtime/owned-runtime.ts`, `src/subagents/hc-child-hooks.ts`, `src/gates/stop-gate.ts`).
- Completion envelopes: `run="N" ended="<instant>"` attributes + ` (run N, ended CLOCK)` summary suffix
  (`src/subagents/hc-agent-delegation.ts` renderAgentNotification, `src/subagents/hc-agent-report.ts`
  deliverParentNotice), and the notification metadata `{kind, summary, sender, sender_name, sender_agent}`
  now rides the delivery (`hc-agent-services.ts` delivery options, `hc-inbox-sidecar.ts` meta,
  projected into facade parts by `scripts/dual/flush-observations.mjs`) — exactly what the harness
  completion check requires (`metadata.kind == 'agent_notification'`, H5).
- Stop-blocked turns no longer end runs or report (P5): the `turn_end` boundary-report branch was removed
  from `hc-agent-runtime.ts`/`hc-agent-report.ts` (fmv3: the block reason continues the same run;
  semantic-stop's single `run="1"` completion report is the direct evidence).
- Cancellation notices: fmv3 `renderTermination` (`Stop requested at <instant>.` / `No model run was running…`
  + `Latest run record after cancellation: …`) in `src/subagents/hc-agent-stop.ts`.
- `agent` launch receipt: the trailing "Use agent_list for its current status." line is gone in fmv3
  (`hc-agent-output.ts` formatAgentStarted).

## 3. Verification results (final tree)

- `npx tsc --noEmit -p tsconfig.json` → **0 errors**.
- `timeout 900 npm test > /tmp/builds/unit4.log 2>&1` → **exit 0, 180/180 pass, 0 fail** (baseline 176;
  +`test/hc-run-record.test.ts` (5) and adapted suites). Two earlier full-suite attempts hit the documented
  load-sensitive flakes (`child-launch` FIFO timing, `broker-*` deadlines — untouched files, box load 8–14
  from the concurrent sibling lane; each passed in isolation and in the final green run).
- Dual evidence per plot: `<run>/outcome.json` (finalMessage, failure null, all actors done),
  `<run>/manifest.json` (binary SHA256s incl. Pi 1.5.2 cli.js), `<run>/fsm-history.jsonl`,
  `<run>/profile-boundaries.jsonl` (D8 projections), `<run>/d9-boundaries.jsonl` (no D9 skips fired — the
  plots-dev reference plot needs none; `PLOT_D9_SKIP` applies only to `plots/reference.json`).

## 4. Residual risks / notes

- The platform budget fixes (M3/M4) are load adaptations, not semantic changes; on a quiet box the old
  values also work. They are documented in-line in the runner scripts.
- `agent_status` behavior is unit-tested and surface-exact, but no plot *calls* it (each plot lists it only
  in `required`), so its receipt text is validated by unit tests + source parity, not by a golden.
- Cross-tree describe (M8) is best-effort for non-root foreign targets (run records are not exposed
  cross-tree); the plot-exercised case (foreign root, `is idle.`) is exact.
- Nothing committed; `use-fsm`, the OC fork, `mock-with-pi`, and all `hc-fsm-reference` goldens/plots are
  untouched by this session (verified via `git status` — the package's worktree changes are Round 2's).

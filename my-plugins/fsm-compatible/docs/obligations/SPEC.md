# Obligation collection spec (read this first)

Goal: enumerate EVERY behavior/service that FSM dev 0.12.0 (use-fsm `0faba1f`, wire 7) provides, and for each one what the HOST agent runtime (OpenCode fork `1.18.31-fmv3-beta.21`, or any equivalent host) must supply for it to work: which API/hook/route/env/process contract, and with what exact semantics. Several independent collectors each look from one assigned angle; their lists will be unioned and diffed, and items missing from some angle send that angle back for more work. So: completeness from YOUR angle matters more than polish. If you notice something outside your angle, still list it, tagged `outside-angle`.

## Paths
- FSM: `/home/dev/workspace/ai-tools/use-fsm` (docs/, README*, CHANGELOG*, crates/{server,client,hook,...}, opencode-plugin/, experiments/, skills/, tests). Version 0.12.0, HEAD `0faba1f`. Previous release baseline for history: `216f7aab` (0.11.0).
- OC fork (host) source: `~/.local/src/hc-fmv3-beta.21` (packages/opencode, packages/plugin, packages/sdk).
- Real consumer: `/home/dev/workspace/work-fv/c-code-verify/.local/analysis-decouple` (skills/cca-v2, scripts/cca_runtime, scripts/setup_cca_v2.py, cca_v2_entry.py, cca_v2_watch.py).

## Forbidden sources (independence)
Do NOT read `/home/dev/workspace/ai-tools/pi-mono/my-plugins/` (fsm-compatible is the system under test; hc-fsm-reference is a prior coverage list used later as a check). Do not read other collectors' outputs in `docs/obligations/`. Read-only everywhere: do not modify or build anything; write only your one output file.

## Entry format (one per obligation, Markdown, exactly these fields)

```
### <ANGLE>-<NN> <short name>
- category: one of [mcp-tools, identity-binding, permission-gate, stop-gate, subagent-lifecycle, judge, watcher-advisory, host-state-evidence, workflow-registry, daemon-lifecycle-storage, config-env, error-timeout, notices-text, other:<name>]
- behavior: what FSM does / offers (observable)
- trigger: when it happens (tool call, lifecycle event, timer, CLI, ...)
- host-requirement: what the host must provide/call/answer (API, route, hook event, argv/env/stdin, process tree, timing); "none" if purely internal
- semantics: exact required contract (fields, values, status codes, byte-exact texts, ordering, failure behavior)
- source: file:line (or doc path#section, commit) — every entry needs at least one
- confidence: read-code | read-doc | inferred
```

Granularity rule: one entry = one externally observable behavior with one contract. Split when contracts differ (e.g. allow vs block exit codes may be one entry; `stop` vs `subagent-stop` with different payloads are two). Do not merge whole subsystems into one entry.

## Output file ending
After the entries, add:
- `## Gaps` — what you could not determine or did not have time to read (paths).
- `## Coverage note` — which files/dirs you actually read, so the coordinator can tell what your angle covered.

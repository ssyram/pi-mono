# Callgraph assessment: CCA 1.0 TypeScript front end on fsm-compatible

Date 2026-12-01. CCA at `307af3c8a` (read-only). Code: `my-plugins/fsm-compatible/src` working tree
(`c9caffa1c` plus the uncommitted NativeFsmPool cwd fix; the `package.json` change is outside `src`).

## Short answer

**Not adequate as an execution graph. Adequate as a candidate list that workers must correct.**
About one edge in six is a sound, resolvable call. Of the 4797 candidate edges:

- a third have no call site (they come from a nested callback's body);
- 35% go to name-only `external:*` nodes;
- most of the rest connect by method name only, across unrelated classes and lambdas.

It also misses the edges that matter for this plugin: host-invoked handlers, Node event callbacks
and injected-interface calls.

It does find every function definition, and it resolves imported free functions and constructors
well. Workers can use it if:

- the scope drops dead modules;
- the extern model tells them which edges are registrations rather than calls;
- the intent/prepare step adds host entries and the injected-interface edges explicitly.

## 1. What was run

All read-only, on a copy (`/tmp/cca-selfscan-probe/ws/src`, 132 `.ts` + 1 `.mjs` + 1 `.c`), with
`/home/dev/cca-lanes/pi-e2e/cca-python/bin/python3 -B` (no bytecode written into the CCA repo):

1. `cca_runtime.source_scan.extract(scope_document({"scan_roots": ["src"]}, root))`. This is the same
   call `initialization.initialize` makes (`scripts/cca_runtime/initialization.py:30-31`), minus
   state/DB writes. It runs `gen_funclist.parse_all(include_tests=True)` and then the name-matching
   edge builder (`source_scan.py:111-250`).
2. Python classifiers over the result (`/tmp/cca-selfscan-probe/tools/*.py`). They check each edge
   against the source line at its call site, the caller's imports, and whether the caller lexically
   encloses the callee.

Probe scripts and `extract.json` remain in `/tmp/cca-selfscan-probe/` for re-inspection.

## 2. Raw output

| Item | Value |
|---|---|
| files seen / parsed / skipped | 134 / 133 / 1 (`broker/daemon-request.mjs`: `tree_sitter_javascript` missing from the venv and from `scripts/requirements-cca.txt`) |
| parse degradation | 1 of 133 files has tree-sitter ERROR nodes (warning only) |
| definition nodes | 979: 335 function, 323 lambda, 297 method, 24 constructor (978 TS + 1 C, `runtime/host-identity-macos.c`) |
| `external:*` name nodes | 235 (231 "unresolved name", 4 fan-out-limited: `close`, `find`, `filter`, `abort`) |
| raw candidate edges | 4797 |
| test functions dropped | 0 (no test dirs under `src/`; `test/` is outside the scan root) |
| nodes with zero in-edges | 104 (roots: `extension`, `main`, renderers, handlers, dead-module entry points) |

The coordinator's probe (979 definitions; 323 lambdas; 1 file skipped) is reproduced exactly.

## 3. How the front end builds edges (why the numbers look like this)

- **Calls per definition.** `_extract_typescript` collects calls over the definition's **whole
  subtree** (`gen_funclist.py:552-557`, `_scan_calls_generic` walks every descendant), so each
  definition owns every call inside its nested callbacks as well. Nested arrow functions passed as
  call arguments become their own `lambda` node, named after the callee (`gen_funclist.py:595-605`).
- **Call-site lookup.** `source_scan.py` searches for the call name only between the definition's
  start line and the **next definition's start line** (`source_scan.py:170-177, 196-204`). A call
  inside a nested callback therefore lies outside that window: the edge is emitted with a
  `definition-anchor-no-resolved-callsite`. The nested lambda node emits the same call again, so the
  call is counted twice.
- **Matching.** A callee is matched by last name segment: same-file definitions first, otherwise
  every same-language definition with that name. At more than 16 candidates
  (`NAME_FANOUT_LIMIT`), the name becomes an `external:*` node instead. Import specifiers and
  receiver types are never consulted.

## 4. Edge classification (all 4797 edges, mechanically checked)

| Class | Edges | % | Verdict |
|---|---|---|---|
| to `external:*` name node | 1685 | 35.1 | boundary by name only. Mixes Node/JS built-ins (`push`, `now`, `stringify`), Pi APIs (`registerTool`, `sendMessage`, `getSessionId`), FSM-irrelevant DOM-like names, **and in-scope functions reached through an injected value** (`daemonRequester`, `nativeChild`, `fn`, `listener`). |
| anchorless (no call site inside the caller's own window) | 1527 | 31.8 | 1200 are **double attribution**: the same call is also emitted from the nested lambda that really contains it. Most of the remaining ~330 are calls in nested callbacks whose lambda node did not get the call name. |
| member call with built-in-looking name (`.map`, `.get`, `.push`, `.on`, `.catch`, `.find`, `.close`, `.abort`, ...) connected to an in-scope def of the same name | 422 | 8.8 | **false positive** (name collision) in almost all sampled cases, e.g. `parts.push(...)` -> `oc-messages.ts::push` lambda; `byId.get(...)` -> `managed-bootstrap.ts::get`. |
| other member call `x.f()` | 302 | 6.3 | **type-dependent.** Sample of 18: ~7 right (`pool.invoke`, `health.registerStartup`, `this.descendants`), ~11 wrong (`reply.text()` -> renderer `text`, `ctx.isIdle()` -> an object-literal `isIdle`, `SessionManager.open` -> `child-runs.ts::open`, `ctx.ui.notify` -> `native-runtime.ts::notify`). |
| bare call, same file | 272 | 5.7 | **true positive** (sample 18/18 correct, e.g. `writeChildMetadata`, `freezeValue`, `isChannelUnusable`). |
| bare call, callee imported from that module | 255 | 5.3 | **true positive**. |
| `new T()` -> constructor in scope | 214 | 4.5 | **true positive** (mostly `new RuntimeError`, 187 edges). |
| bare call not imported (parameter, local or Node built-in shadowing a def name) | 63 | 1.3 | **false positive**: `resolve(...)` (Promise resolver or `path.resolve`) -> `child-runs.ts::resolve`; `request(...)` (injected `DaemonRequester`) -> `delegation-bus.ts::request`; `open(...)` (fs) -> `runtime-resources.ts::open`. |
| `this.f()` same file / other | 42 | 0.9 | mostly true. |
| other | 15 | 0.3 | - |

**Lambda nodes.** There are 712 edges into lambda nodes. Checked against lexical containment (does
the caller enclose the lambda?):

| Lambda-edge kind | Edges | Verdict |
|---|---|---|
| caller does **not** enclose the lambda (pure name collision: any `.catch(` or `.map(` anywhere connects to every lambda named `catch`/`map`, capped at 16) | 353 | false positive |
| enclosing function -> synchronous array callback (`map`, `filter`, `some`, `find`, `sort`, ...) | 187 | acceptable: the callback does run inside the call |
| enclosing function -> **async registration** callback (`catch`, `on`, `then`, `setTimeout`, `own`, `setInterval`, `subscribe`, `once`) | 132 | **registration recorded as a call**: the callback runs later, in another turn, or never |
| enclosing function -> callback given to an in-scope user function (`executeHcTool`, `installStopGate`, `withFileMutationQueue`, ...) | 40 | dispatch-dependent: right only if the callee invokes it synchronously |

### Rough totals

- **Sound edges**: about 790. That is 272 + 255 + 214 + ~40 `this.` + ~7/18 of 302 member calls; 16% of 4797.
- **Clear false positives**: about 1600. That is 422 built-in-member collisions + 353 non-enclosing lambda
  collisions + 1200 double-attributed anchorless edges, which overlap with the lambda rows, + 63
  unimported bare calls; roughly 35-40% once overlaps are removed.
- **Extern/name-only**: 1685, which needs the extern model (§6).
- **Precision on internal (non-extern) edges**: about 25-30%.

### Examples on the paths that matter

- **`agent_before_settle` Stop handler** (`gates/stop-gate.ts:L86`, node named `on`): 31 out-edges.
  - Correct: `lastAssistantText`, `mountReviewerUI`, `stopContinuationText`, `dualStopLog`, and `hook.run` among its candidates.
  - Wrong, from name collisions: 9 `abort` targets (MCP transport, judge session, child runs, canonical lease, ...) and 5 `run` targets in `hc-native-surface.ts`. They come from `abort.abort()` on a local `AbortController` and `hook.run(...)` on an injected `HookRunner`.
  - `binding()` (an injected closure) connects to 4 unrelated `binding` lambdas.
- **Permission gate** (`gates/permission-gate.ts:L31`): 12 out-edges, 8 right. All 4 errors are
  `binding()` collisions.
- **`FsmBroker.invokeAdmitted`**: `this.options.transport.call(...)` connects to 4 `call` defs, of which
  only `mcp-transport.ts::call` is real. `this.entries.get` style calls connect to 3 unrelated `get`s.
  `requestMutation`, `registerAndConfirmSource`, `acquireCanonicalLease`, `requireDaemonOk` are right.

### Effect on EqClass: spurious strongly connected components

Tarjan over the raw internal edges (self-loops ignored):

| Graph | Nodes | Internal edges | Non-trivial SCCs | Largest |
|---|---|---|---|---|
| full scan | 979 | 2728 | 4 | **140** (+3, 2, 2) |
| recommended scope (§7) | 772 | 1914 | 5 | **67** (+3, 2, 2, 2) |

The big component mixes:

- tool `execute` lambdas;
- `simpleTool`/`executeHcTool`;
- `FsmBroker.invokeAdmitted`, `acquireCanonicalLease`, `waitForLease`;
- `stopHcAgent`/`sendHcAgent`;
- `abort`/`cancel`/`close`/`setTimeout` lambdas.

It is glued together by the name collisions above (`abort`, `close`, `call`, `get`, `run`). The
real code has no recursion of this shape **[A, from reading the members]**. CCA's EqClass is
bottom-up over SCCs (`scc-analysis-playbook.md`), so a 67-140 node SCC becomes one large
joint task and serializes the phase. **Retracting the collision edges in Analysis, or at the latest
before EqClass starts, is the single most important graph correction for run time.**

## 5. False negatives (edges the graph lacks)

| Class | Count (rough) | Evidence |
|---|---|---|
| **Host-invoked handlers** (`pi.on`, `registerTool.execute`, `registerCommand.handler`, renderers, bridge HTTP handlers) | 14 `pi.on` + 22 `register*` + ~28 `execute` + 13 bridge routes | there is no `HOST -> handler` edge, and nothing marks them as entries. The handler lambdas show up only as callees of their registrar (wrong direction, §4). |
| **Node event callbacks** (`child.on("close")`, `req.on("data")`, `res.once("close")`, `addEventListener("abort")`, `setTimeout`) | ~60 registrations | same as above; recorded as calls from the registrar. |
| **Calls through injected interfaces** (`request(...)` = `DaemonRequester`, `hook.run`, `this.options.transport.call`, `this.handlers.*`, `deps.*`, `extras.*`) | 56 member calls on `deps`/`options`/`extras`/`handlers` + ~40 bare calls on injected function values | the real target is decided in `runtime/owned-runtime.ts`, which builds the values. The scan connects them by name to whatever matches, or to `external:*`. |
| **Named functions passed by reference** (`every(isAdmissionIdentifier)`, `filter(isTextBlock)`, `map(oneLine)`, `addEventListener("abort", onAbort)`) | ~60 genuine call-argument references (258 matches including object-shorthand values) | no edge from the higher-order call to the referenced function. |
| **Dynamic import** (`await import("pi-subagents/external-runs")`, `import(...)` of the child bundle) | 4 | outside the graph. |
| **Cross-process re-entry** (an FSM client/hook process calls back into the bridge while the plugin awaits it) | 3 paths: Stop hook -> judge `POST /session/*/message`; `fsm_try_transition` soft check -> judge; watcher -> `prompt_async` | not representable as an in-process edge; must come from the extern model §4-§5. |
| import aliases (`import {a as b}` from a relative module), computed `this[x]()` | **0** | none in this code. The general concern does not apply. |
| optional calls `f?.()` | 20 | captured only when the name matches; same as other bare calls. |

## 6. What the extern model and scope settings must do

1. **Tell workers which edges are registrations.** `extern-model.md` §1.2, §3 and the `edge_focus`
   entries `host-event-registration`, `host-tool-and-command-registration`, `node-event-callbacks`
   classify `pi.on`/`register*`/`.on(`/`.catch(`/`.then(`/`setTimeout(`/`addEventListener(` as
   `registered_as`. Workers should **retract** the 132 registration-as-call lambda edges and
   re-attach each callback to its trigger (host event, Node event).
2. **Give host entries.** The intent `## 入口与理由` should list as ENTRY:
   - `src/extension.ts` `extension` (the factory);
   - every `pi.on` handler (with its event);
   - every tool `execute`;
   - every command `handler`;
   - the bridge route handlers in `protocol/oc-server.ts`.

   Leave `entries` in the scope file empty (= analyse all, `prepare-playbook.md` §一), because the
   handler IDs are lambda nodes named `on`/`execute` and are awkward to pin. Use the intent
   ENTRY table instead.
3. **Resolve injected interfaces once, in prepare.** `extern-model.md` §7 lists the five injected
   interfaces and their single production value. In the Prepare "model-related first scan" step,
   Main should add direct edges from the call sites to:
   - `createDaemonRequester` (the returned closure);
   - `createHookRunner().run`;
   - `McpTransport.call`;
   - `createOcHandlers` methods;
   - `hostModelSource`.

   About 100 edges in all. Everything else in those classes stays `unknown-dispatch`.
4. **Retract name collisions.** A short rule for workers, in the intent's user-requirements section:
   "a member call `x.f()` whose receiver is a built-in (array, Map, Set, Promise, string, AbortController,
   ChildProcess, IncomingMessage) is extern even when an in-scope definition is named `f`". This
   removes ~420 built-in-member edges and ~350 non-enclosing lambda edges.
5. **Treat `external:*` name nodes as externs.** Name nodes for Pi APIs, Node APIs and FSM
   requests are covered by the extern model. Name nodes that are really in-scope injected functions
   (`daemonRequester`, `nativeChild`, `listener`, `fn`, `operation`, `coordinatorUrl`, ...) should be
   reclassified `active` with an edge to the real target, or explained as `unknown-dispatch`.
6. **Install `tree_sitter_javascript`** in the run venv, or accept that
   `broker/daemon-request.mjs` (the daemon wire helper, 75 lines) is invisible. If it stays
   invisible, the extern model §3.3/§4.1 already models it as a black box. That is acceptable,
   because it is a separate process. **Recommendation: accept it as extern;** do not change the
   CCA venv for this run.

## 7. Recommended scope (a recommendation, not a decision)

**Scan root `src`, with these exclusions:**

| Exclude | Reason |
|---|---|
| 18 of the 21 files in `children/` (all except `subagent-command.ts`, `native-fsm-pool.ts`, `native-child-record.ts`): `authorize-native-action`, `child-bootstrap`, `child-inbox`, `child-metadata`, `child-runs`, `delegation-bus`, `launch-queue`, `native-agent-tools`, `native-child-bootstrap`, `native-child-coordinator`, `native-child-registry`, `native-child-session`, `native-child-snapshot`, `native-runtime`, `parent-extension-args`, `prepare-native-child`, `root-launches`, `tmux-session`. | not reachable from `src/index.ts` by any static or dynamic import (`openNativeChildren` in `native-runtime.ts:48` has no importer in `src/`; tests import parts of it). This is the older native-children path, replaced by the `subagents/hc-*` path. |
| `binding/bind-new-child.ts`, `runtime/managed-bootstrap.ts`, `runtime/recover.ts`, `install/plan.ts` | unreachable from `index.ts` (imported only by tests or other unreachable modules). |
| `types/pi-subagents-external-runs.d.ts` | declaration only. |
| `runtime/host-identity-macos.c` | macOS-only native helper, compiled separately; Linux path is `host-identity.ts`. Model as extern. |
| `broker/daemon-request.mjs` | separate process; skipped anyway without the JS grammar; modelled in extern §4.1. |

Use path exclusions in the scope file, not function exclusions. `children/subagent-command.ts`,
`children/native-fsm-pool.ts` and `children/native-child-record.ts` **are** reachable (via
`commands/command-aliases.ts` and `runtime/owned-runtime.ts`), so exclude the 18 other
`children/*.ts` files one by one, not the whole directory. `launch-notes.md` has the full scope file.

**Tests:** `test/` is outside `src` and is not scanned; keep it that way. Tests are evidence for
workers, not obligations.

**Lambdas as nodes:** the front end has no switch for this. CCA nodes are whatever `gen_funclist` emits, so lambda nodes stay unless excluded one by one. Recommendation:

- **Keep them.** Removing them would push their calls back into the enclosing function, which
  is already where the anchorless duplicates sit, and would lose the registration/trigger split
  that the extern model needs.
- The 149 synchronous array-callback lambdas (`map`, `filter`, `some`, `find`, `sort`, ...) are cheap
  for workers; they could be excluded as functions if node count matters. That needs ~149
  `{"function": id}` exclusions and is not worth the risk.

**Estimated node count with the recommended exclusions** (from the probe, reachable modules only):

| Node type | Count |
|---|---|
| definition nodes | **~772**: 292 function, 211 method, 252 lambda (149 sync-array + 103 other), 17 constructor |
| `external:*` name nodes | ~200: 235 minus those used only in excluded files, not computed exactly |
| analysed objects in total | **~970** |
| candidate edges | ~3500 (3535 among reachable nodes including extern targets) |
| non-blank LOC | 7390 |

CCA dispatches an extern draft for every reachable `external:*` node
(`cca_runtime/extern_marks.py:24-33`, "fn/extern alike owe drafts"), so these count toward the work.

Without exclusions: 979 definitions + 235 extern name nodes = 1214 objects.

## 8. Residual risks of this assessment

- The FP/TP verdicts in §4 come from mechanical rules plus manual review of about 100 sampled edges, not a full manual audit. Read the percentages as ±5 points.
- Lexical containment for lambdas uses brace matching on source text, which can misjudge lines
  containing braces in strings or regexes.
- The reachability analysis follows relative `import`/`import()` strings only. A module loaded by a
  path computed at runtime (e.g. a child extension bundle written by `writeChildExtensionBundle`)
  would look unreachable. That code lives in the excluded `children/` path, so the result is
  consistent: the path is unreachable from `index.ts` either way.
- `source_scan` was called directly, not via `cca_state.py init`. Init additionally applies
  `--input` corrections and entries. Node and edge admission are the same
  (`initialization.py:57-75`).

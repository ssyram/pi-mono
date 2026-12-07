# extern-model.md: black-box host and protocol contracts (fsm-compatible profile)

> **Purpose.** Describe the external boundaries that `my-plugins/fsm-compatible/src` calls into or is
> called from: the Pi extension host (`@earendil-works/pi-coding-agent` 1.x, installed Pi 1.5.2),
> `pi-ai` / `pi-tui` / `pi-agent-core`, Node built-ins, the FSM dev side (`use-fsm` @ `0faba1f`:
> daemon wire, `mcp-server-fsm-client`, `mcp-server-fsm-hook`, OC HTTP routes on the plugin bridge),
> and `vendor/pi-subagents`.
> **Nature.** Human-asserted framework assumptions, distilled from declaration files and source.
> They belong in goal/assumptions for human confirmation; they are not results of analysing the
> code under scan. Where the winner of a dispatch, the firing condition or the runtime guarantee is
> not pinned by a cited source, the contract stays `unknown-dispatch` / `unknown-runtime`; no edge is
> added by name.
> **Placement.** Copy this file to `<workspace>/_cca_analysis/extern-model.md` before `init`
> (`scripts/cca_runtime/initialization.py:51` reads it into `shared_inputs.extern_model`).
> **Status.** Complete (2026-12-01): §1 Pi host, §2 Pi libraries, §3 Node, §4 FSM, §5 bridge routes, §6 pi-subagents, §7 dispatch, §8 weakest contract, edge_focus.

## Terms

- **host**: the Pi process that loads the extension (`src/index.ts` -> `src/extension.ts`).
- **registration**: a call such as `pi.on(e, h)`, `pi.registerTool({execute})`, `pi.registerCommand`,
  `pi.registerMessageRenderer`, `server.on("request", h)`, `child.on("exit", h)`. It stores a
  candidate callback. **Registration is not a call**: it produces no edge `caller -> h`.
- **trigger**: the host-side condition that invokes a registered callback (an event, a tool call from
  the model, a request arriving on a socket). Edges `HOST -> h` are entry edges, not edges from the
  registering function.
- **[A]**: an assumption: stated from documentation, types or convention, not from a cited
  implementation line. **[S]**: backed by a cited source line. **[T]**: backed by a `.d.ts` type only
  (shape, not behaviour).
- Citation prefixes: `PCA/` = `node_modules/@earendil-works/pi-coding-agent/dist/`, `PAI/` = `.../pi-ai/dist/`,
  `TUI/` = `.../pi-tui/dist/`, `FSM/` = the `use-fsm` checkout, `SRC1` = `docs/obligations/SRC1-opus.md`,
  `src/` = the code under scan.

## Version note

- The brief names Pi 1.5.2. On 2026-12-01 the managed install points at **1.7.0**
  (`~/.pi/agent/install/current-version`; `~/.local/bin/pi -> ~/.pi/agent/bin/pi`, a launcher that
  execs `install/releases/<current>/node_modules/.bin/pi`). Release 1.5.2 is still on disk. The plugin's
  own `node_modules/@earendil-works/pi-coding-agent` is 1.3.0 (types only, `peerDependencies` says 1.0.3).
- Every behavioural citation below was checked in **both** 1.5.2 and 1.7.0 for the paths used
  (`emitToolCall` without try/catch, `emitBoundary`, `emitInput`, `agent_before_settle` boundary,
  default `toolExecution = "parallel"`). They agree. **[A]** The run uses whatever `current-version`
  is at launch; if it moves again, re-check §1.3 and §1.4.
- Citation roots: `PCA/` = `~/.pi/agent/install/releases/1.7.0/node_modules/@earendil-works/pi-coding-agent/dist/`,
  `PAC/` = `.../pi-agent-core/dist/`.

## 1. Pi `ExtensionAPI` (host -> plugin)

### 1.1 Loading and the factory

- The host imports `src/index.ts` (re-export of `src/extension.ts`) and calls the default export
  `ExtensionFactory(pi)` once per extension runtime. **[S]** `src/extension.ts:13`. The factory only
  registers `session_start` and `session_shutdown`; everything else is registered later from inside
  the `session_start` handler (`openOwnedRuntime`, `registerCommandAliases`, `installNotReadyGate`).
- A **new runtime** (new factory call, fresh `pi`) is created on reload and on session replacement
  (`new`/`resume`/`fork`). **[S]** `PCA/core/agent-session.js:3113-3137` (reload: shutdown then
  `session_start{reason:"reload"}`), `PCA/core/agent-session-runtime.js:125-330` (replacement).
  **[A]** Module-level state in the plugin survives across runtimes in the same process because jiti
  caches modules; per-runtime state must hang off the factory closure.
- **Stale `pi`/`ctx`.** After replacement or reload the old runner is invalidated; every getter and
  action on an old `ctx` (and `pi.getActiveTools` etc.) **throws** `"This extension ctx is stale..."`.
  **[S]** `PCA/core/extensions/runner.js:488-497, 619-700`. Any plugin code that captures `ctx` in a
  closure (timers, HTTP handlers, `child-inbox.ts:81` `context = ctx`) may throw on use after
  replacement; the extern guarantee is only "throws", never "returns a stale value".

### 1.2 Registration is not invocation

| Registration in plugin | Callback stored | Invoked by (trigger) | Edge rule |
|---|---|---|---|
| `pi.on(event, h)` (14 sites) | `h(event, ctx)` | host event dispatch, §1.3 | no edge registrar -> `h`; `h` is an entry |
| `pi.registerTool({execute, renderCall?, renderResult?, prepareArguments?})` (15 sites) | `execute(toolCallId, params, signal, onUpdate, ctx)` | the model issuing a tool call with that `name`, after all `tool_call` handlers allowed it | entry; `execute` runs concurrently with other tools (§1.4) |
| `pi.registerCommand(name, {handler})` (7 sites: `subagent`, `new`, `undo`, `redo`, `usage`, `exit`, `fsm-commands`) | `handler(args, cmdCtx)` | user typing `/name` or `sendUserMessage("/name", {expandPromptTemplates:true})` | entry; receives `ExtensionCommandContext` |
| `registerToolRenderer` / `renderCall` / `renderResult` (`tools/hc-edit-renderers.ts`) | render fns | TUI redraw, any number of times, only in `mode==="tui"` | entry; must be pure and synchronous **[A]** |
| `pi.events.on(channel, h)` (`children/delegation-bus.ts:64-73`) | `h(data)` | any extension's `pi.events.emit(channel, data)` | entry; see §1.6 |
| returned `off()` from `pi.on` | - | plugin calls it | `off()` removes the handler; already-snapshotted dispatch still runs it once **[S]** `runner.js:87` `snapshotEventHandlers` copies the list per emit |

Record each as `registered_as`; never as `direct_edge` from the registering function.

### 1.3 Lifecycle events used by the plugin

Dispatch common to all `emit*` paths: extensions are visited **in load order**, each extension's
handlers in registration order, **sequentially with `await`** (one handler finishes before the next
starts). **[S]** `runner.js:827-853`.

| Event | Plugin sites | When the host fires it | Ordering | Return value meaning | Error / concurrency |
|---|---|---|---|---|---|
| `session_start` `{reason: "startup"\|"reload"\|"new"\|"resume"\|"fork", previousSessionFile?}` | `extension.ts:15`, `runtime/managed-bootstrap.ts:15`, `children/child-inbox.ts:81`, `subagents/hc-child-hooks.ts:93` | once per runtime, after the session is bound and before the first prompt is processed; `PCA/core/agent-session.js:2786` | before any `input`/`agent_*` of that runtime; after `session_shutdown` of the previous runtime | ignored (`emit` only keeps results for `session_before_*`) | a throw is caught and reported via `emitError`; the host continues **[S]** `runner.js:841-849`. Because it is awaited, a slow handler (e.g. `openOwnedRuntime`, `extension.ts:34`) delays session start **[A]** (whether the TUI accepts input before the await resolves is `unknown-runtime`). |
| `session_shutdown` `{reason: "quit"\|"reload"\|"new"\|"resume"\|"fork", targetSessionFile?}` | `extension.ts:43`, `child-inbox.ts:101` | before the runtime is torn down, only if some handler exists (`emitSessionShutdownEvent`, `runner.js:81`) | last event of the runtime | ignored | throw is caught. **[A]** On SIGKILL/crash it is not fired at all. On `quit`, the host may exit after awaiting handlers; work started with `void` inside the handler is not awaited. |
| `input` `{text, images?, source: "interactive"\|"rpc"\|"extension", streamingBehavior?}` | `runtime/not-ready-gate.ts:5`, `children/child-bootstrap.ts:66` | for every submitted prompt (TUI, RPC, `pi.sendUserMessage`), before template expansion, `PCA/core/agent-session.js:1745` | chained: each handler sees the previous transform | `{action:"continue"}` = pass; `{action:"transform", text, images?}` = replace text for later handlers and the run; `{action:"handled"}` = stop chain and drop the prompt (no run); `undefined` = continue **[S]** `runner.js:1215-1250` | throw is caught, treated as continue. **Not** fired for `/command` text that matched an extension command (commands are dispatched first, `agent-session.js:1713`). |
| `tool_call` `{toolName, toolCallId, parentToolCallId?, input}` | `runtime/not-ready-gate.ts:10`, `gates/permission-gate.ts:31` | for each model-issued tool call, after argument validation, before `execute`, `PAC/agent-loop.js:500` via `PCA/core/agent-session.js:385` | for one assistant message, preparation of calls is **sequential** (each call's `tool_call` chain finishes before the next call is prepared), also in parallel mode `PAC/agent-loop.js:410-432` | `undefined` = allow; `{block:true, reason?, terminate?}` = stop chain, tool not executed, error tool result with `reason`; a non-block result is kept but later handlers still run. `event.input` is **mutable in place** **[S]** `types.d.ts:1005-1012`, `runner.js:971-985` | **no try/catch in `emitToolCall`**: a throwing handler aborts the chain, and `prepareToolCall` turns it into an error tool result with the message (the call is blocked, fail-closed) `PAC/agent-loop.js:536-542`. Nested calls via `ctx.executeTool` also fire `tool_call` with `parentToolCallId`. |
| `agent_start` `{}` | `child-inbox.ts:91` | when an agent loop starts (each `_startRun`) `agent-session.js:964` | before `turn_start` of that run | ignored | throw caught |
| `agent_before_settle` `BoundaryState{entries, continue, context:{contextMessages, pendingMessages, canContinue,...}, outcome:"completed"\|"aborted"\|"error"}` | `gates/stop-gate.ts:86` | when the run would end, before `agent_settled`, only if a handler is registered `agent-session.js:1639-1660` | handlers **chained**: each sees `entries`/`continue` as left by earlier ones | `BoundaryResult{entries?, continue?}`: `entries` **replaces** the draft list (not appends); `continue:true` requests one more provider request. The plugin returns `{entries:[{type:"custom_message", customType:"fsm-compatible:stop", content, display:true}], continue:true}` to continue the same turn with the Stop-hook reason, or `undefined` to let the host stop. After all handlers: drafts committed, then if `continue \|\| queued` and `context.canContinue` the loop continues; `continue` without `canContinue` is reported invalid and the run **settles** `agent-session.js:1650-1656` | throw is caught (`runner.js:794`), that handler's result is lost. If a handler's entries fail validation, **all** entries are dropped and `continue=false` (`runner.js:815-818`). An abort during the boundary forces settle. The handler runs while the session is still "streaming" (not idle). |
| `agent_settled` `{aborted}` | `runtime/owned-runtime.ts:213`, `child-inbox.ts:95` | after the run fully settles and no retry/compaction/queued continuation will run `agent-session.js:740-760` | after `agent_before_settle` returned "stop" | ignored | throw caught. `sendMessage(..., {triggerTurn:true})` and `prompt()` called **during** this dispatch are **deferred** until all `agent_settled` handlers return (`_deferredSettledActions`, `agent-session.js:1705-1707, 1976-1979`). `ctx.isIdle()` inside the handler: **unknown-runtime** (the code at `child-inbox.ts:97` assumes it may be false). |

Events the plugin does **not** subscribe to (`before_agent_start`, `context`, `tool_result`, `turn_end`,
`session_before_*`, `message_*`) have no plugin handler; do not invent edges to them.

### 1.4 Tool execution (`registerTool` -> `execute`)

- `execute(toolCallId, params, signal, onUpdate, ctx: ExtensionToolContext)`; `params` already passed
  TypeBox validation (and `prepareArguments` if given). **[S]** `types.d.ts:539`, `PAC/agent-loop.js:497-498`.
- **Concurrency.** Default `toolExecution` is `"parallel"` (`PAC/agent.js:147`): all prepared calls of
  one assistant message run concurrently (`Promise.all`, `PAC/agent-loop.js:450`) unless the host is
  configured sequential or one tool in the batch declares `executionMode:"sequential"`. The plugin does
  not set `executionMode` **[S]** (grep of `src/`). Two FSM tool calls in one message therefore race;
  plugin-side serialisation must come from its own code (e.g. `broker-channel`).
- **Errors.** A thrown error or rejected promise from `execute` becomes an `isError:true` tool result
  with the message; the loop continues. A resolved result with `isError:true` is also an error result.
  `onUpdate` calls after `execute` settles are dropped. **[S]** `PAC/agent-loop.js:568-597`.
- **Abort.** `signal` aborts on user Escape / `ctx.abort()`. The host does **not** wait for `execute`
  to observe it beyond the promise; a tool that ignores `signal` keeps running. **[A]**
- `onUpdate(partial)` may be called any number of times before resolve; it only affects UI. **[T]**
- `ctx.executeTool(name, args)` re-enters `tool_call` hooks and never rejects for tool failures. **[S]** `types.d.ts:296-306`.

### 1.5 Messaging, entries and tools (`pi.*` actions)

All `pi.*` actions are **fire-and-forget**: they return `void`; the async work is started and its
rejection is routed to `emitError` (`agent-session.js:2871-2890`). `await pi.sendUserMessage(...)`
(as in `subagents/hc-agent-runtime.ts:135`, `:151`) awaits `undefined`, **not** delivery.

| API | Contract |
|---|---|
| `pi.sendUserMessage(content, {deliverAs?: "steer"\|"followUp", expandPromptTemplates?})` | Runs `prompt()` with `source:"extension"`: fires `input` handlers (including this plugin's `not-ready-gate`/`child-bootstrap`), then: if streaming and **no** `deliverAs` -> **throws** "Agent is already processing" (reported via `emitError`, message lost) `agent-session.js:1758-1760`; if streaming with `deliverAs` -> queued as steer/followUp; if idle -> starts a run; no model/auth -> throws (lost). During `agent_settled` dispatch -> deferred. `child-inbox.ts:71-72` decides idle-vs-steer with a separately sampled `isIdle()`: a race window exists **[A]**. |
| `pi.sendMessage({customType, content, display, details?}, {triggerTurn?, deliverAs?: "steer"\|"followUp"\|"nextTurn"})` | `agent-session.js:1955-1992`: `nextTurn` -> held for next user turn; streaming and `triggerTurn!==false` -> steer (default) or followUp; idle and `triggerTurn` -> starts a run (deferred while `agent_settled` is dispatching); streaming without trigger -> appended at end of turn; idle without trigger -> appended immediately, no run. |
| `pi.appendEntry(customType, data)` | synchronous append of a custom (non-LLM) session entry `agent-session.js:2891-2897`. **[A]** Durability: written through `SessionManager` to the JSONL file; fsync not guaranteed. |
| `pi.getActiveTools()` / `pi.setActiveTools(names)` / `pi.getAllTools()` | `setActiveTools` replaces the active set; unknown and `hidden` names are ignored silently **[T]** `types.d.ts:1340-1344`. Throws when the runner is stale. |
| `pi.getThinkingLevel()` | current level; synchronous. |
| `pi.events` (`EventBus`) | see §1.6 |

### 1.6 `pi.events` (shared in-process bus)

- `emit(channel, data)` is a synchronous `EventEmitter.emit`; each `on` handler is wrapped in an
  async function whose rejection is caught and logged via `console.error`. **[S]** `PCA/core/event-bus.js:1-24`.
- Consequences: the emitter never sees handler errors; handlers start synchronously in registration
  order but their async parts interleave; there is no ordering guarantee between async continuations.
- **unknown-dispatch:** which extension emits `DELEGATION_*_EVENT` channels consumed in
  `children/delegation-bus.ts` (pi-subagents vendor code, another extension, or the plugin itself) is
  decided at runtime by load set; do not connect emitter and handler by channel name alone.

### 1.7 `ctx` objects

- `ExtensionContext` (`types.d.ts:238-277`), used in event handlers and `execute`: `ui`, `mode`,
  `hasUI`, `cwd`, `sessionManager` (read-only view: `getSessionId`, `getSessionFile`, `getEntries`,
  `getEntry`, `getLeafId`, `getHeader`, `getBranch`), `modelRegistry`, `model` (may be `undefined`),
  `isIdle()`, `signal` (undefined when not streaming), `abort()`, `shutdown()`, `getContextUsage()`.
  All are **getters evaluated at call time** (`runner.js:627-700`): `ctx.model` read later returns the
  model at that later time, not at capture time.
- `ctx.ui.notify(msg, level)` is fire-and-forget; in `print`/`json` mode it is a no-op or log **[A]**.
- `ExtensionCommandContext` (only in command handlers, `types.d.ts:311-352`): adds `waitForIdle()`,
  `newSession()`, `navigateTree(id)`, `fork`, `switchSession`, `reload`. After `newSession`/`fork`/
  `switchSession`/`reload` resolve, the old `ctx` and `pi` are **stale** (§1.1). `newSession` and
  `navigateTree` resolve `{cancelled}`; cancellation comes from `session_before_*` handlers in any
  extension. `command-aliases.ts:19-90` uses `waitForIdle`, `newSession`, `navigateTree`, `shutdown`.
- `ctx.shutdown()`: requests graceful exit; the mode decides what happens; `session_shutdown{quit}` is
  emitted **[A]** (path is mode-specific: `unknown-runtime`).

### 1.8 Models and providers

- `ctx.model: Model<any> | undefined`, `ctx.modelRegistry.find(provider, id)` returns a model or
  `undefined`; `modelRegistry.stream(model, context, options)` streams with request-time auth.
  **[T]** Used by `judge/host-model-source.ts:10-17` and `runtime/owned-runtime.ts:84,184`.
- **[A]** `registry.stream` can fail at request time (no auth, 4xx/5xx, 429), returning an error
  stop reason inside the stream rather than throwing; the plugin's judge treats `stopReason` in
  `{error, aborted, length}` as "no verdict" (`judge-session.ts:125-127`).
- `SessionManager.open(file)` (`children/native-child-session.ts:76`) reads a session JSONL directly,
  outside the host's session; it does not take a lock **[A]**, so concurrent writes by the child Pi
  process can be observed half-written (last line truncated).

## 2. Pi libraries used as code (`pi-coding-agent` values, `pi-agent-core`, `pi-ai`, `pi-tui`)

These are **called** by the plugin (direct edges plugin -> extern), unlike §1 where the host calls the
plugin. The plugin imports types from `pi-ai` only (`Model`, `AssistantMessage`, `ToolResultMessage`):
**pi-ai has no runtime boundary** in this code.

| Import (site) | Contract the callers may assume |
|---|---|
| `createBashToolDefinition(cwd, {spawnHook})` (`gates/shell-tool-alias.ts:18`) | returns a `ToolDefinition` whose `execute(id, params, signal, onUpdate, ctx)` spawns a shell in `cwd`, streams partial output via `onUpdate`, resolves a result with `content[]` and `isError`; a non-zero exit is a resolved result, not a throw **[A]**; timeout/abort kill the process tree **[A]**. `spawnHook(context)` may rewrite `{command, cwd, env}` before spawn **[T]**. |
| `createReadToolDefinition` / `createWriteToolDefinition` / `createEditToolDefinition` / `createFindToolDefinition` / `createGrepToolDefinition` / `createLsToolDefinition` (`gates/file-tool-aliases.ts:91-93`, `gates/search-tool-aliases.ts`) and `createWriteTool` (`tools/hc-native-surface.ts:1`) | same shape; paths relative to the `cwd` given at construction. Errors (missing file, edit text not found) are thrown and become `isError` tool results (§1.4) **[A]**. Write is not atomic (plain overwrite) **[A]**. The plugin calls `execute` through an `unknown` cast (`file-tool-aliases.ts:59-86`): argument shape is unchecked at compile time; correctness depends on the built-in schema of the installed Pi version (**unknown-runtime** across versions). |
| `renderDiff`, `getMarkdownTheme` (`tools/hc-edit-renderers.ts:8`, `tui/nico-fleet-adapter.ts:17`) | pure render helpers, TUI only; no I/O **[A]**. |
| `Text` from `pi-tui` (`tools/hc-edit-renderers.ts:9`) | a TUI component; constructing it has no side effects **[A]**. |
| `getAgentDir()` (`subagents/hc-agent-runtime.ts:1`, `children/native-runtime.ts:2`) | returns `~/.pi/agent` or the `PI_CODING_AGENT_DIR` override **[A]**; does not create it. |
| `SessionManager.open(file)` (`children/native-child-session.ts:76`) | see §1.8. |
| `new Agent({getApiKey, streamFn, initialState, finishTurn})` from `pi-agent-core` (`judge/judge-session.ts:119`) | independent in-process agent, **not** the host session: no extension events, no `tool_call` hooks, no permission gate. `agent.prompt(text)` resolves when the run ends; it **throws** if a run is already active `PAC/agent.js:248`. `agent.abort()` aborts the current run's signal; `waitForIdle()` resolves after `agent_end` listeners `PAC/agent.d.ts:113-119`. `finishTurn` returning `{action:"end"}` stops after the current turn; `{action:"continue"}` forces one more request; `undefined` = normal scheduling `PAC/types.d.ts:119-131`. **[A]** The provider stream may never settle after `abort()` (the plugin guards this with `waitForIdleBounded`, `judge-session.ts:134-141`). |

## 3. Node built-ins whose semantics matter

Node is a black box here (no Node source in scope). Contracts are from the Node 22 documentation
(`engines.node >= 22.19.0`, `package.json`); all are **[A]** unless a plugin source line is cited for
how the plugin relies on them. The weakest-contract rule (§8) applies to anything not listed.

### 3.1 `child_process` (`spawn`, `execFile`)

Sites: `process/owned-process.ts:15` (all helper processes, via `readJsonProcess`), `gates/hook-runner.ts:59`
(Stop/permission hook), `subagents/hc-agent-workdir.ts:1`, `children/tmux-session.ts:1` (`execFile`).

- `spawn` returns synchronously. A missing binary or `EACCES` is reported **asynchronously** via the
  `"error"` event; `"close"` may then still fire with `code === null`/negative errno (Node emits
  `close` after `error` when stdio was opened) — **unknown-runtime** whether `close` follows `error`
  in every failure mode. `owned-process.ts:18-23` resolves `closed` only on `close`; if `close` never
  follows `error`, `closed` never resolves (callers bound it with `deadline` timers).
  `hook-runner.ts:76` rejects on `error` and ignores the later `close` via `settled`.
- `"exit"` fires when the process ends; `"close"` fires after `exit` **and** all stdio streams closed.
  A grandchild inheriting stdout keeps `close` from firing after the child exits.
- `close(code, signal)`: exactly one of `code`/`signal` is non-null for a normal end.
- `child.kill(sig)` sends the signal and returns `false` if it could not be delivered; it does **not**
  wait. SIGTERM may be ignored; SIGKILL cannot. Signals go to the **child only**, not its process
  group: grandchildren (e.g. a shell's children, tmux) survive.
- Writing to `stdin` of an exited child raises `EPIPE` as an `"error"` event on `child.stdin`; without
  a listener it would crash the process. Both sites install one (`hook-runner.ts:82`,
  `read-json-process.ts:37`).
- `shell:false` everywhere: argv is passed verbatim, no shell expansion **[S]**.
- `execFile` buffers stdout/stderr up to `maxBuffer` (default 1 MiB) and errors past it.

### 3.2 `http` server (bridge, `protocol/oc-server.ts`)

- `createServer(cb)`: `cb(req, res)` is invoked **once per request**, possibly **concurrently** for
  different connections and pipelined/keep-alive requests; the plugin starts `void this.handle(...)`
  without serialisation (`oc-server.ts:31-33`). Handlers therefore interleave at every `await`.
- `listen(0, "127.0.0.1", cb)`: binds an ephemeral loopback port; `error` (EADDRINUSE etc.) is emitted
  instead of `cb` (`oc-server.ts:46-52` wires both).
- `req` is a readable stream: `data`* then `end`, or `error`/`aborted`; if the client disconnects
  early, `end` may never fire and `close` fires instead. `readBody` (`oc-server.ts:121-141`) listens
  to `data`/`end`/`error` only: a client that disconnects mid-body leaves the promise **pending**
  (**unknown-runtime** whether `error` is always emitted on `req` in Node 22 for that case).
- `res.writeHead` after headers were sent throws `ERR_HTTP_HEADERS_SENT`; `res.end` after `end` is
  ignored or errors. `res.on("close")` fires when the response finished **or** the connection was
  lost; `writableFinished` distinguishes them (`native-fsm-stream.ts:9`, `oc-server.ts:89`).
- `server.close(cb)` stops accepting and calls `cb` when existing connections end;
  `closeAllConnections()` (Node >= 18.2) destroys them. In-flight handlers keep running after their
  sockets die.
- Default `server.requestTimeout` is 300 s and `headersTimeout` 60 s (Node 18+): a long-polling
  `/fsm-compatible/native-fsm` or `/native-child` request older than `requestTimeout` may be cut by
  the server **[A]**.

### 3.3 `http` client over a Unix socket (`broker/daemon-request.mjs`)

- `request({socketPath, ...})` connects to the daemon's `server.sock`. `ENOENT`/`ECONNREFUSED` (daemon
  down) arrive as `error`. `req.destroy(err)` on deadline emits `error` with `err`.
- `response` fires once headers arrive; body completeness is only known at `end`; `aborted`/`error`
  if the connection drops.
- The helper is a **separate Node process** per request (`daemon-request.ts:18-31`): every daemon
  call costs a process spawn (~50-100 ms) **[A]**. Exit code 1 with empty stdout on any failure:
  the parent sees only `transport-failed` (§5.1).

### 3.4 `net`

- No direct `node:net` import in `src/` **[S]** (grep). Sockets appear only under `http` (§3.2, §3.3).

### 3.5 `fs` atomicity

| Pattern (site) | Guarantee assumed |
|---|---|
| `writeFile(temp) ; rename(temp, final)` (`children/child-inbox.ts:33-34`, `child-metadata.ts:41-42`, `subagents/hc-session-registry.ts:28-29`) | `rename` within one filesystem is atomic on POSIX: readers see the old or the new file, never a partial one. **Not** durable across power loss without `fsync` (none is called). Temp names must be unique per writer; two concurrent writers to the same final path race last-writer-wins. |
| `writeFile(path, data, {flag: "wx"})` (`coordination/canonical-lease.ts:70`, `judge/judge-file-tools.ts:108`) | `O_CREAT|O_EXCL`: fails with `EEXIST` if the file exists; atomic create-if-absent on local filesystems (not on NFS). |
| `mkdir(path)` without `recursive` (`canonical-lease.ts:60`) | atomic create-if-absent; `EEXIST` otherwise. Used as a lock. |
| plain `writeFile` / `writeFileSync` (`judge-session.ts:150`, `hc-agent-workdir.ts:47`, `hc-native-surface.ts:171`, `root-launches.ts:98`, `prepare-native-child.ts:41-49`) | truncate-then-write: a concurrent reader can see an empty or partial file. |
| `appendFile` / `appendFileSync` (`hc-inbox-sidecar.ts:10`, `hc-agent-runtime.ts:133`, `owned-runtime.ts:76`, `stop-gate.ts:74`) | `O_APPEND`: each write lands at the end. A single `write(2)` of <= `PIPE_BUF` is not guaranteed atomic for regular files across processes; lines from concurrent appenders **may interleave** for large records. |
| `readdir` + `readFile` + `unlink` (`child-inbox.ts` poll) | no snapshot: entries may vanish between `readdir` and `readFile` (`ENOENT`). |

### 3.6 `AbortSignal` / `AbortController`

- `controller.abort()` sets `signal.aborted` synchronously and dispatches `"abort"` listeners
  synchronously, once. Listeners added after abort are **not** called; callers must check `aborted`
  first (`hook-runner.ts:57`, `read-json-process.ts:16` do).
- `{once: true}` listeners are removed after firing; others must be removed explicitly to avoid leaks
  (`hook-runner.ts:63`, `read-json-process.ts:51` do).
- Aborting does not stop any work by itself; it only notifies.

### 3.7 Timers

- `setTimeout(fn, ms)`: `fn` runs **no earlier** than `ms`, possibly much later under load; negative
  or `NaN` delays become 1 ms; delays > 2^31-1 ms overflow to 1 ms (`DEFAULT_HOOK_TIMEOUT_MS = 900000`
  is safe).
- `timer.unref()`: the timer does not keep the process alive. If the event loop would otherwise be
  empty, the process can exit **before** the timer fires (e.g. the SIGKILL escalation at
  `owned-process.ts:44`, `hook-runner.ts:68`).
- `setInterval(...).unref()` (`child-inbox.ts:110`) polls until `clearInterval`; overlapping async
  bodies are possible unless guarded (the plugin uses a `processing` flag).

### 3.8 Process-level

- `process.exitCode = 1` (`daemon-request.mjs`) sets the code without forcing exit; pending handles
  delay exit.
- An **unhandled promise rejection** terminates the Node process by default (Node >= 15). Every
  `void promise` in the plugin (e.g. `child-inbox.ts:83`, `:92`, `owned-runtime.ts` gate moves)
  without a `.catch` is a potential **host crash**. A grep of the whole Pi 1.7.0 `dist/` finds
  `unhandledRejection` only in `bundle/chunks/codemode-worker.js` (a worker), not in the main CLI
  process **[S, by absence]**; so Node's default (`--unhandled-rejections=throw`) applies unless the
  user's `NODE_OPTIONS` changes it. Pi's own `EventBus` and `emit*` paths catch handler errors (§1.3,
  §1.6); a rejected `void` promise started inside a handler escapes those catches.

## 4. FSM side (`use-fsm` @ `0faba1f`, wire contract 7)

Source checkout: `/home/dev/workspace/ai-tools/use-fsm` (HEAD `0faba1f`, verified 2026-12-01).
`SRC1-NN` refers to `docs/obligations/SRC1-opus.md`, which carries `crates/...:line` citations for
each entry; they are repeated here only where the plugin depends on them. Everything in §4 is
**[S]** via SRC1 unless marked.

### 4.1 Transport the plugin uses to reach the daemon

- The plugin does **not** speak to the daemon socket from the host process. Each request spawns
  `node broker/daemon-request.mjs` (`broker/daemon-request.ts:18-31`), which reads
  `<dataDir>/auth.token`, connects to `<dataDir>/server.sock`, sends `x-fsm-auth` (SRC1-02), and prints
  `{status, body}` as one JSON line; on **any** failure it exits 1 with empty stdout (§3.3).
- Route allowlist inside the helper (`daemon-request.mjs:15-19`): `GET /health /capabilities
  /session/source /actors`; `POST /evidence/collect /evidence/live-work /stop-reset /session/register
  /identity/acquire /actor/acquire /evidence/source-auth /check-permission /stop-check /gate/suppress
  /gate/release`. Any other route is a local `bad-route` failure, not a daemon call.
- **Identity by process tree.** The daemon resolves the caller by walking the **peer pid**'s parents to
  the first non-shell ancestor (SRC1-24). The helper's parent is the Pi process, so the AgentKey is
  the Pi process. A helper started from a different process (e.g. a child Pi) yields a different
  AgentKey. **[A]** This holds only if Node spawns the helper directly (no shell); `shell:false` is set.
- Error mapping in the plugin (`daemon-request.ts:34-48`, `read-json-process.ts`):

| Situation | What the plugin sees |
|---|---|
| daemon down, socket missing, token unreadable, deadline, non-JSON body, body > 1 MiB | helper exit 1 -> `RuntimeError("transport-failed")` |
| deadline before spawn / abort | `deadline-exceeded` / `cancelled` |
| HTTP non-2xx | resolved `{status, body}`; caller decides (`requireDaemonOk` -> `transport-failed`) |
| 403 bad token (`auth token missing or invalid ...`, SRC1-03) | resolved 403 |
| mutation route failed after spawn (`requestMutation`) | `delivery-unknown`: the daemon **may** have applied it |

### 4.2 Daemon requests the plugin sends

| Route (plugin site) | Request | Response / failure modes | Source |
|---|---|---|---|
| `GET /capabilities` (`broker/broker-channel.ts:46`, `broker/daemon-capabilities.ts`) | - | `{server_version, skill_schema_version, features[], wire_contract_version: 7}`; plugin requires the contract it knows | SRC1-80 |
| `POST /session/register` (`broker/register-source.ts:19`) | `{session_id, cwd?, transcript_path?, opencode_server_url?}` | always 200 `null` (best effort); resolve failure is a silent no-op, so success does **not** prove registration. `opencode_server_url` is **always overwritten**, including to absent (SRC1-25) | SRC1-19, -25 |
| `GET /session/source?session=` (register-source confirm) | - | `{session_id, cwd, transcript_path, opencode_server_url, agent_pid, kind}` or 404 `SourceUnavailable` | SRC1-20 |
| `POST /identity/acquire` (`broker/fsm-broker.ts:62`) | `{session_id, agent_id, tool_name, agent_cli:"opencode", opencode_server_url}` | `{ok:true}`; 400 on empty tool name or unresolvable caller. **Blocks up to 10 s** while a fresh slot for the same `(AgentKey, tool_name)` exists; the client's `take` waits <= 1 s, then 403 `IdentityNotFound`. The slot must be put **before** the MCP `tools/call` reaches the client | SRC1-14, -26, -05 |
| `POST /actor/acquire` (`fsm-broker.ts:92`, `subagents/hc-agent-runtime.ts:116`) | `{session_id, agent_id}` | `{ok:true}`; claims a pending dispatch for a **new** actor (FIFO, 30 min TTL); 400 on empty ids | SRC1-16, -27 |
| `POST /check-permission` (`gates/permission-gate.ts:19`, `children/authorize-native-action.ts:11`) | `{session_id, agent_id, tool_name, tool_input}` | `{allowed:true}` / `{allowed:false, reason}` (no `ok` envelope); `tool_input` missing or non-object -> **deny**; names/fields matched verbatim and case-sensitive against the workflow YAML; restore failure -> error status | SRC1-17, -81 |
| `POST /gate/suppress` / `/gate/release` (`gates/gate-moves.ts:20`) | `{session_id, agent_id, reason}` reasons `ask-start`, `ask-end`, `main-tool-start` | `{ok:true}`; only `agent_id=="main"` has effect; advisory | SRC1-21 |
| `POST /evidence/source-auth` (`runtime/recover.ts:20`) | `{session_id, password: string\|null}` | `{ok:true}`; memory only, lost on daemon restart; collect without it -> 409 `SourceAuthMissing` | SRC1-22, -71 |
| `GET /actors` (`owned-runtime.ts:172,201`, `hc-agent-runtime.ts:84`) | - | `{actors:[{session_id, agent_id, fsm_name, state_id, is_terminal, stack_depth, no_progress_count}]}`, read-only | SRC1-18 |
| (allowlisted, not called in `src/`) `/health`, `/stop-check`, `/stop-reset`, `/evidence/collect`, `/evidence/live-work` | - | reached only through the hook binary (§4.4) | SRC1-15, -16, -22 |

Daemon error bodies are `{"error": "..."}` with the status map of SRC1-13 (403 identity/tool, 400
schema, 409 token/state conflicts, 404 not found, 504 actor timeouts, 500 default).

### 4.3 MCP client (`mcp-server-fsm-client`, stdio JSON-RPC)

- Spawned once per root broker channel (`broker/broker-channel.ts:51`, `McpTransport`,
  `broker/mcp-transport.ts:26-35`) with env `FSM_DATA_DIR`, `OPENCODE_SERVER_URL=<bridge>`,
  `OPENCODE_SERVER_PASSWORD=<bridge password>` (`owned-runtime.ts:116,124`). Its parent is the Pi
  process, so the AgentKey equals the helper's (§4.1).
- Startup: probes `GET /capabilities`; contract < 7 -> stderr diagnostic and **exit 1**; probe failure
  -> serves anyway (SRC1-51). Writes nothing to stderr otherwise. Starts a background **watch loop**
  for the process lifetime (SRC1-79): it polls the daemon and may POST advisories to the bridge (§5).
- Framing: one JSON object per line on stdout. The plugin accepts `initialize` protocol versions
  `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05` (`mcp-transport.ts:82`); answers `ping`; routes
  `notifications/progress` by numeric `progressToken`; any malformed line, unmatched id or non-numeric
  id **poisons the whole transport** (`fail`, all pending reject `delivery-unknown`). **[A]** The
  client may also send `notifications/claude/channel` (SRC1-76) — it is ignored by the plugin
  (unknown method, no id), which is correct only if the client uses the OC URL path (it does when
  `opencode_server_url` is registered, SRC1-75).
- Tools (`tools/list`, SRC1-53): `fsm_enter`, `enter_fsm`, `exit_fsm`, `fsm_get_state`,
  `fsm_submit_self_check`, `fsm_try_transition`, `fsm_get_history`, `fsm_set_const_var`, `fsm_set_var`,
  `fsm_get_var_committed`, `fsm_get_var_pending`, `fsm_dispatch_subagent`. Results are MCP
  `{content:[{type:"text", text}], isError?}`; daemon errors surface as tool errors `HTTP <status>: <body>`.
- **One daemon connection per tool call** (SRC1-52): identity and the per-(session, agent) `fsm_lock`
  are held for the whole call; `fsm_try_transition` can hold them for **minutes** (hard checks,
  LLM reviewers, finish script; SRC1-55). A concurrent second FSM call for the same agent waits on the
  lock **[A]** (daemon-side; wait bound not pinned: `unknown-runtime`).
- `fsm_try_transition` soft checks call **back into the bridge** (§5: `POST /session`,
  `POST /session/{id}/message`, `/abort`, `GET /session...`) using `plan.opencode_server_url` and
  Basic auth `opencode:<OPENCODE_SERVER_PASSWORD>` (SRC1-59..-64). So a plugin tool call can be
  re-entered by an HTTP request into the same Pi process while it is awaiting the MCP reply.
- `fsm_dispatch_subagent` is accepted only for `agent_id=="main"` and when the state allows it
  (SRC1-89); the queued FSM is claimed by the **next new** actor (SRC1-27).

### 4.4 Hook CLI (`mcp-server-fsm-hook`)

- Invocation by the plugin (`gates/hook-runner.ts:25-31`): argv
  `<hook> <sub> --emit json --agent-cli opencode`, env = Pi env + `FSM_DATA_DIR` + `OPENCODE_SERVER_URL`
  + `OPENCODE_SERVER_PASSWORD`, stdin = one JSON object written **and closed**, stderr drained and
  discarded. Same argv/env contract as `use-fsm/opencode-plugin/fsm-plugin.js:635-657`. The plugin
  only uses `sub ∈ {stop, subagent-stop}` (`stop-gate.ts:93`); permission and identity go to the
  daemon directly (§4.2), not through the hook.
- stdin fields read: `session_id` (missing -> `"unknown"`), `agent_id` (missing -> `"main"`;
  `stop` forces `"main"`), `last_assistant_message`, `cwd`; unknown fields ignored; malformed JSON ->
  all fields absent (SRC1-31, -38).
- **Exit codes** (SRC1-36, -40..-42, -45):
  - `0` = allow (stop permitted);
  - `2` = block (do not stop; continue with `reason`);
  - anything else, signal, spawn error, timeout = **transport failure**. The plugin maps this to
    "host default applies" (stop), plus a warning (`stop-gate.ts:101-104`, `hook-runner.ts:37`).
- `--emit json` stdout: **one** line `{"decision":"allow"|"block", "reason"?, "reason_body"?,
  "no_progress_count"?, "hook_diagnostic_codes"?}`; `decision` mirrors the exit code. The plugin
  trusts the exit code and uses JSON fields only if `decision` matches (`decodeHookResult`,
  `hook-runner.ts:35-47`).
- **Soft gate policy inside the hook** (SRC1-42): daemon unreachable or `/stop-check` > 15 s ->
  **allow** (exit 0); daemon HTTP error/parse failure -> **block**; evidence or judge failure -> block.
  Analyze route runs evidence (`/evidence/source-auth`, `/evidence/collect` <= 95 s) then an LLM judge
  (<= 600 s) through the OC HTTP backend on the bridge (§5) (SRC1-43, -44).
- **Timeout.** Plugin default `DEFAULT_HOOK_TIMEOUT_MS = 900000` (15 min), kill = SIGTERM then
  SIGKILL after 10 s (`hook-runner.ts:6-8, 64-69`); OC plugin uses the same 900 s default and 10 s
  grace (`fsm-plugin.js:145-150`). An abort (user Escape via `mountReviewerUI`) kills the hook and is
  reported as `HookAbortedError` (no warning).
- The hook **never** starts the daemon; it retries 5x/200 ms only if a service manager says it is
  running (SRC1-47).

### 4.5 Environment contract

`FSM_DATA_DIR` must be identical for helper, client, hook and daemon (SRC1-48); `OPENCODE_SERVER_URL`
must be present in **every** hook/client env or the registered URL is cleared (SRC1-25, -34);
`OPENCODE_SERVER_PASSWORD` must match the bridge password (§5). The plugin sets all three
(`owned-runtime.ts:116-120`). `FSM_STOP_ANALYSIS` passes through from the Pi env (SRC1-46).

## 5. OC HTTP routes served by the plugin bridge (`protocol/oc-server.ts`)

The bridge is an OpenCode-API look-alike on `http://127.0.0.1:<ephemeral>` (`oc-server.ts:44-53`).
Auth: **no** `Authorization` header is accepted (OC parity); a present header must be
`Basic base64("opencode:<password>")`, else 401 (`oc-server.ts:63-72`). Errors map through
`statusForError` (`oc-route.ts:51-58`): `OcHttpError` -> its status; `RuntimeError` `not-ready`,
`owner-unavailable`, `queue-full`, `deadline-exceeded`, `transport-failed`, `protocol-invalid` -> 503;
everything else 500.

| Route | Called by (FSM source) | What the caller expects | Plugin handler |
|---|---|---|---|
| `GET /session` | daemon evidence roster (SRC1-68) | array of `{id, parentID?\|null, title?, time.updated (ms), directory}` incl. all child sessions; children linked by `parentID`; 401/403 -> `SourceAuthRejected` | `handlers.roster()` (`oc-handlers.ts`) |
| `GET /session/status[?directory=]` | daemon evidence roster, live-work, busy-child (SRC1-65, -68, -70) | map `id -> {type: "idle"\|"busy"\|"retry"}`; absent = idle | `handlers.statuses(directory)` |
| `GET /session/{id}` | client watcher before advisory (SRC1-75) | session record with `agent` and `model{providerID, id, variant}`; failure -> advisory not sent | `handlers.session(id)` |
| `GET /session/{id}/children` | daemon live-work / busy-child (SRC1-65, -70) | array of `{id, title?}` | `handlers.children(id)` |
| `GET /session/{id}/message` | daemon evidence transcript (SRC1-69) | JSON array of message-v2 `{info, parts}`; non-array -> stale snapshot | `handlers.messages(id)` |
| `POST /session` `{title:"fsm-gate"}` | hook Stop judge, client soft review, client watcher (SRC1-62) | 2xx JSON with non-empty `id`; sent **exactly once**, no retry | `handlers.createSession(body)` -> judge session |
| `POST /session/{id}/message` `{system, tools{...}, format{type:"json_schema", schema}, parts}` | same (SRC1-63) | **synchronous**: final assistant message-v2 with `info.role=="assistant"`, `info.sessionID==id`, `info.time.completed` or `info.error{name,data}`, verdict in a `tool` part `tool=="StructuredOutput"`, `state.status=="completed"`; repeated POSTs to the same id for repair turns and long-lived watcher sessions | `handlers.postMessage(id, body)` -> `JudgeSessions.run` (an in-process `pi-agent-core` `Agent`, §2) |
| `POST /session/{id}/abort` | judge failure cleanup (SRC1-64) | JSON `true` = confirmed; `false`/other -> retried | `handlers.abort(id)` |
| `POST /session/{id}/prompt_async` `{agent?, model?, variant?, parts:[{type:"text", text, metadata:{kind:"fsm_watch_advisory", v:1}}]}` | client watcher advisory (SRC1-75, -67) | **exactly 204, empty body**; inject into the running main session (queue if busy) | `handlers.promptAsync` -> `advisories.accept`; delivered later on `agent_settled` via `pi.sendMessage` (`watch/drain-advisories.ts:25`) |
| `GET /config/providers` | watcher context tracking (SRC1-64) | `providers[].models[modelID].limit{context,input,output}` | **not served** -> 404 (`oc-route.ts:44-46`). **[A]** Watcher then treats the window as unknown; effect: `unknown-runtime` |
| `POST /fsm-compatible/agent-message` `{target, message}` | **plugin itself** from another Pi process (`subagents/hc-session-registry.ts:51`) | `{ok:true}` or 404 when not delivered | `handlers.agentMessage` |
| `POST /fsm-compatible/native-child`, `/native-fsm`, `/launch-ack` | plugin child process (`children/native-child-bootstrap.ts:48`) | NDJSON progress/result frames for `native-fsm` (`native-fsm-stream.ts`) | **not wired** on the root bridge: `owned-runtime.ts:88-112` passes no `nativeChild`/`nativeFsm`/`launchAck`, so they return 404. `children/native-runtime.ts:48` (`openNativeChildren`) is not imported anywhere in `src/` **[S, by grep]**: treat that subtree as unreachable from `index.ts` unless a test harness calls it. |

Concurrency: every request runs its own `handle()` concurrently (§3.2); a judge `POST /message` can be
in flight while the same Pi process is inside a tool `execute` or the `agent_before_settle` Stop hook
that caused it (the hook's judge calls back into this bridge). `JudgeSessions.run` rejects a second
concurrent run on the same session id with `queue-full` -> 503 (`judge-session.ts:107-108`).

## 6. `vendor/pi-subagents` (0.81.0)

Compiled into `.build/nico/` by `scripts/build-nico-bridge.mjs`; the plugin imports the **built JS**
(`../../.build/nico/...`) by relative path. The scan must treat `.build/` and `vendor/` as **extern**
(not in scope). Surfaces:

| Import (site) | Contract |
|---|---|
| `createDefaultChildSessionFactory(options)` (`subagents/hc-nico-host.ts:3`, `hc-nico-factory.ts:1`) -> `ChildSessionFactory{create(launch), dispose()}` | `create` starts an **in-process** child Pi `AgentSession` (loads `@earendil-works/pi-coding-agent` from the host), with the given `cwd`, `storage`, `model`, `tools`, and extra `ChildHookExtension{name, factory(pi)}` extensions (the plugin injects `hc-child-hooks.ts`). `factory.dispose()` aborts and disposes attached children; detached children keep running. `vendor/pi-subagents/src/runs/shared/child-session.ts:45-160, 460` |
| `ChildSession` | `prompt(text)` resolves when the run ends (also after abort); `steer`/`followUp` queue; `abort()`; `dispose()` fires `session_shutdown` to the child's extensions and resolves after them, bounded by `shutdownTimeoutMs` (default 5 s); `subscribe(listener)` delivers `ChildSessionEvent`s synchronously in emit order **[A]**; `messages`, `sessionFile`, `sessionId`, `modelId` readable. `child-session.ts:105-122` |
| `projectChildSessionEventForJson(event)` | pure projection for JSON logging. `child-session.ts:31` |
| `registerExternalRun` / `updateExternalRun` / `unregisterExternalRun` (`tui/nico-fleet-adapter.ts:10`; dynamic `import("pi-subagents/external-runs")` in `tui/hc-fleet-external.ts:38`) | process-global registry on `globalThis[Symbol.for(...)]` (shared by every module copy); `register` **throws** on duplicate `(sessionId, id)` or when 100 runs are cached; `update` throws if not registered; `unregister` returns `false` if absent. `vendor/pi-subagents/src/api/external-runs.ts:7, 77-85, 207-240`. The dynamic import fails (rejects) when pi-subagents is not installed in the host: `unknown-runtime` per host. |
| `openSubagentFleet`, `SubagentFleetStatus`, `renderFleetTranscript` (`tui/nico-fleet-adapter.ts:13-16`) | TUI widgets; invoke `FleetActionHandlers` callbacks supplied by the plugin on user action -> those callbacks are **host-invoked entries**, not edges from `registerNicoFleetStatus`. |

Child-extension hooks (`hc-child-hooks.ts:93` `pi.on("session_start")`, `:71` `setActiveTools`) run
inside the child session with the **child's** `pi`, under the same §1 contracts.

## 7. Dispatch rules for edge recovery

Add a **direct** edge only when the target is named in source and resolved uniquely. In this code base:

```text
registered(pi.on, E, h)          ⇒ entry(h, trigger=E)              (no edge registrar → h)
registered(registerTool, n, x)   ⇒ entry(x.execute, trigger=model tool call n)
registered(registerCommand, n, h)⇒ entry(h, trigger=user "/n")
registered(server, route, h)     ⇒ entry(h, trigger=HTTP route)      (§5; caller is out-of-process)
registered(child.on/req.on, ev, h) ⇒ entry(h, trigger=Node event ev) (§3)
x.f(...) with x: a class instance whose type is pinned by a constructor in scope
                                 ⇒ direct edge → <Class>.f
x.f(...) with x: parameter typed by an interface with several in-scope implementations
                                 ⇒ unknown-dispatch, candidates listed
```

Known `unknown-dispatch` points (do not resolve by name):

- `DaemonRequester`, `HookRunner`, `JudgeModelSource`, `OcHandlers`, `ChildSessionFactory` are
  interfaces injected through constructors/options; tests inject fakes. In production
  `createDaemonRequester` (`broker/daemon-request.ts:18`), `createHookRunner` (`gates/hook-runner.ts:25`),
  `hostModelSource` (`judge/host-model-source.ts:10`), `createOcHandlers` (`protocol/oc-handlers.ts:26`)
  and `createDefaultChildSessionFactory` are the only values passed in `src/`. **[S, by grep]**
  An edge through them is resolvable only by following the value from `owned-runtime.ts`.
- `pi.events` channels (§1.6) and `FleetActionHandlers` (§6).
- Which extensions run before/after this plugin in `tool_call`, `input`, `agent_before_settle` (load
  order is a host configuration): a `block`, `handled` or `entries` replacement by another extension
  changes what this plugin sees. Treat other extensions as absent unless the run config pins them.
- `create*ToolDefinition(...).execute` (§2): body is in Pi, not in scope.

## 8. Weakest contract (anything not listed)

Any other host, library or FSM call: may throw or reject; may return `undefined`, an empty array or an
error object; may resolve late or never; may run the callback zero or more times; may observe stale
state. Never assume success, ordering, exactly-once delivery, durability or that the external side
repairs inputs. A `void` promise is never awaited by anyone.

## edge_focus (for the Analysis first scan)

```yaml
edge_focus:
  - id: host-event-registration
    patterns: ["pi.on(", ".on(\"session_start\"", ".on(\"tool_call\"", ".on(\"agent_before_settle\"", ".on(\"agent_settled\"", ".on(\"input\""]
    relation: registered_as
    evidence_rule: registration emits an entry for the handler with the event as trigger; no edge from the registering function; return-value semantics per extern-model §1.3
    expected_fact_kind: registered_as
    position_bridge: handler params are (event, ctx) per §1.3 table
  - id: host-tool-and-command-registration
    patterns: ["pi.registerTool(", "pi.registerCommand(", "registerToolRenderer", "renderCall", "renderResult"]
    relation: registered_as
    evidence_rule: execute/handler/render functions are host-invoked entries; execute may run concurrently with other tools (§1.4)
    expected_fact_kind: registered_as
    position_bridge: execute(toolCallId, params, signal, onUpdate, ctx)
  - id: host-actions
    patterns: ["pi.sendMessage(", "pi.sendUserMessage(", "pi.appendEntry(", "pi.setActiveTools(", "ctx.newSession(", "ctx.navigateTree(", "ctx.waitForIdle("]
    relation: calls_extern
    evidence_rule: fire-and-forget unless documented otherwise (§1.5, §1.7); a later re-entry into plugin handlers (input, agent_start) is a host-mediated trigger, not a direct edge
    expected_fact_kind: direct_edges
    position_bridge: none
  - id: node-event-callbacks
    patterns: [".on(\"close\"", ".on(\"error\"", ".on(\"data\"", ".on(\"end\"", "once(\"close\"", "addEventListener(\"abort\"", "setTimeout(", "setInterval("]
    relation: registered_as
    evidence_rule: callback is invoked by Node per §3; record ordering (exit/close, abort once) as assumptions
    expected_fact_kind: registered_as
    position_bridge: none
  - id: http-bridge-routes
    patterns: ["parseOcRoute", "OcServer", "createOcHandlers", "/fsm-compatible/"]
    relation: dispatches
    evidence_rule: route -> handler edges follow oc-server.ts handle(); callers are FSM processes per §5, out of scope
    expected_fact_kind: direct_edges
    position_bridge: request body -> handler argument as in oc-server.ts
  - id: fsm-daemon-requests
    patterns: ["path: \"/", "requestMutation(", "requireDaemonOk("]
    relation: calls_extern
    evidence_rule: each request is an out-of-process call with the response/failure table of §4.1-4.2
    expected_fact_kind: direct_edges
    position_bridge: body fields per §4.2
  - id: injected-interfaces
    patterns: ["DaemonRequester", "HookRunner", "JudgeModelSource", "OcHandlers", "ChildSessionFactory", "this.options."]
    relation: function_pointer
    evidence_rule: resolve only by following the value from owned-runtime.ts; otherwise unknown_dispatch
    expected_fact_kind: unknown
    position_bridge: none
```

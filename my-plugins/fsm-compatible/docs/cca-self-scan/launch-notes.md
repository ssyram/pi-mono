# Launch notes: CCA 1.0 self-scan of fsm-compatible on Pi (GLM-5.3-flash)

These notes are preparation only; nothing here has been run. The commands follow the CCA 1.0 daily entry
(`skills/cca/SKILL.md`):

1. `skills/install-cca.sh` registers the four fixed names.
2. Start the host in the project directory with `CCA_HOME` and the cca-python venv on `PATH`.
3. One sentence enters `CCodeAnalyze-decoupled`.
4. The **same root** then enters `CCodeEqClass-decoupled`.

The host here is Pi + fsm-compatible, not opencode. The Pi launch shape is copied from the
working lane `/home/dev/cca-lanes/c2-pi-r2/` (`pi-run.sh`, `fsm-compatible.config.json`,
`run-c2-pi-r2-client.sh`), which runs the 1.0 contract on Pi.

Placeholders: `L` = the new lane directory (for example `/home/dev/cca-lanes/c3-selfscan`; keep
it short, because the daemon socket lives under it and AF_UNIX paths are limited to 108 bytes).
`P` = `/home/dev/workspace/ai-tools/pi-mono/my-plugins/fsm-compatible`.
`R` = `/home/dev/workspace/work-fv/c-code-verify/.local/analysis-decouple` (CCA, `307af3c8a`, read-only).

## 0. Conflicts to settle before launch

- **The plugin is both the host and the subject.** Pi runs fsm-compatible from `P/src/index.ts`
  while CCA reads a **copy** of the same source. Never point the workspace at `P`: CCA writes
  `_cca_analysis/` and git commits into the workspace (`cca_runtime/submission_git.py:10-60` commits with
  `git add --force` into the enclosing repo, which would be pi-mono).
- **The running plugin must not change during the run.** If someone edits `P/src` mid-run, child
  sessions or a resumed session load different code from the snapshot under analysis. Freeze it
  by recording `git -C P stash list`/`git -C P diff --stat` at launch, and do not edit `P` until E_DONE.
- **One CCA lane at a time** on this 4-CPU / 5.9 GB / no-swap machine
  (`CCA-1.0-OC-then-Pi-brief.md`; lane c2-pi attempt 1 died with its tmux server under memory
  contention). Wait until the c2-pi / c2-pi-r2 lane has stopped.

## 1. Frozen workspace (a copy of the plugin source, its own git repo)

```sh
L=/home/dev/cca-lanes/c3-selfscan
P=/home/dev/workspace/ai-tools/pi-mono/my-plugins/fsm-compatible
mkdir -p "$L/workspace" "$L/logs" "$L/pi-sessions"
# Source under analysis: src/ only, plus package.json/tsconfig.json for context (not scanned).
cp -r "$P/src" "$L/workspace/src"
cp "$P/package.json" "$P/tsconfig.json" "$L/workspace/"
# Optional reference material for workers (outside scan roots, read-only evidence):
cp -r "$P/test" "$L/workspace/test"
cp -r "$P/docs/obligations" "$L/workspace/obligations"
# Record provenance, then make the workspace its own git repo (CCA commits here, not into pi-mono).
git -C "$P" rev-parse HEAD > "$L/logs/plugin-head.txt"          # expect c9caffa1c...
git -C "$P" diff --stat -- src package.json > "$L/logs/plugin-dirty.txt"
git -C "$L/workspace" init -q && git -C "$L/workspace" add -A && \
  git -C "$L/workspace" -c user.name=cca -c user.email=cca@local commit -qm "seed: fsm-compatible src @ $(cat $L/logs/plugin-head.txt) + worktree"
```

Do not copy `node_modules`, `vendor/` or `.build/`. They are externs (`extern-model.md` §2 and §6). If a
worker needs to read a Pi type, it can read it at its absolute path under `P/node_modules` or
`~/.pi/agent/install/releases/<v>/`.

## 2. Where `extern-model.md` goes (before the entry prompt)

`initialize()` reads `<workspace>/_cca_analysis/extern-model.md` into `shared_inputs.extern_model`
exactly once, at `init` (`R/scripts/cca_runtime/initialization.py:51-55`). After init the file
is not re-read, and a second init fails with "already initialized" (`cca_runtime/command_dispatch.py:84`).
So place the file **before** sending the entry sentence:

```sh
mkdir -p "$L/workspace/_cca_analysis"
cp "$P/docs/cca-self-scan/extern-model.md" "$L/workspace/_cca_analysis/extern-model.md"
```

`scope_document` auto-excludes `_cca_analysis` from the scan (`source_scan.py:62-69`), so the file
does not become source. No `eqclass-hint.md` is needed.

### Scope file (Main writes it during A_PREPARE; give it in the entry text so Main uses it)

Place it under `_cca_analysis/prepare/` as the prepare playbook says (`skills/cca/prepare-playbook.md` §一).
Pre-writing it is allowed; Main passes it with `--scope-file`:

```sh
mkdir -p "$L/workspace/_cca_analysis/prepare"
cat > "$L/workspace/_cca_analysis/prepare/scope.json" <<'EOF'
{
  "source_scope": {
    "scan_roots": ["src"],
    "exclusions": [
      {"path": "src/children/authorize-native-action.ts", "reason": "unreachable from src/index.ts (legacy native-children path)"},
      {"path": "src/children/child-bootstrap.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/child-inbox.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/child-metadata.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/child-runs.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/delegation-bus.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/launch-queue.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/native-agent-tools.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/native-child-bootstrap.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/native-child-coordinator.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/native-child-registry.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/native-child-session.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/native-child-snapshot.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/native-runtime.ts", "reason": "unreachable from src/index.ts (openNativeChildren has no importer)"},
      {"path": "src/children/parent-extension-args.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/prepare-native-child.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/root-launches.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/children/tmux-session.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/binding/bind-new-child.ts", "reason": "unreachable from src/index.ts"},
      {"path": "src/runtime/managed-bootstrap.ts", "reason": "unreachable from src/index.ts (tests only)"},
      {"path": "src/runtime/recover.ts", "reason": "unreachable from src/index.ts (tests only)"},
      {"path": "src/install/plan.ts", "reason": "unreachable from src/index.ts (tests only)"},
      {"path": "src/types", "reason": "ambient declarations only"},
      {"path": "src/runtime/host-identity-macos.c", "reason": "macOS-only native helper; modelled as extern"},
      {"path": "src/broker/daemon-request.mjs", "reason": "separate helper process; modelled as extern (extern-model §4.1)"}
    ]
  },
  "entries": []
}
EOF
```

`entries: []` means "analyse everything". The host entries (factory, `pi.on` handlers, tool
`execute`s, command handlers, bridge routes) belong in `intent.md` `## 入口与理由`, which Main writes;
the intent text below asks for them. See `callgraph-assessment.md` §7 for the reasoning and
the expected size: ~772 definition nodes plus ~200 extern name nodes.

## 3. Lane infrastructure (same pattern as c2-pi-r2)

```sh
# private daemon + registration (FSM dev binaries first on PATH)
export FSM_DATA_DIR="$L/fsm-data"
PATH=/home/dev/workspace/ai-tools/use-fsm/target/release:$PATH mcp-server-fsm start
PATH=/home/dev/workspace/ai-tools/use-fsm/target/release:$PATH bash "$R/skills/install-cca.sh"   # run ONCE (2nd run 409s, see CCA-1.0-REPORT)
```

Write these from the c2-pi-r2 files, replacing every `c2-pi-r2` path with `$L`:

- **`$L/fsm-compatible.config.json`:** `dataDir`, `clientCommand = $L/run-client.sh`, `clientArgs = [<use-fsm>/target/release/mcp-server-fsm-client]`, `hookCommand = <use-fsm>/target/release/mcp-server-fsm-hook`, `cwd = $L/workspace`, `allowedAgentNames: ["general"]`, `capacity: 2`, `timeoutMs: 120000`, `modelSource: {}`.
- **`$L/run-client.sh`:** exports `CCA_HOME=$R`, `FSM_DATA_DIR`, `CCA_PARA`, `CCA_MAX_BATCH`, `PYTHONNOUSERSITE=1`, `CCA_RESIDENT_REQUIRED=1`, `PYTHONDONTWRITEBYTECODE=1`, `VIRTUAL_ENV`, and cca-python on `PATH`; runs `cd $L/workspace`; then `exec "$@"`. Hard gates (`cca_gate.py`) run in this MCP client process, so `CCA_*` must be set here as well as in the Pi env.
- **`$L/pi-run.sh <phase> [pi-session-id]`:** a copy of `c2-pi-r2/pi-run.sh`. It launches `setsid nohup ~/.local/bin/pi -ne -e $P/src/index.ts -e ~/.pi/agent/extensions/provider-profiles/index.ts --model zai-000-g-l/glm-5.3-flash --session-dir $L/pi-sessions [--session <id>] -p "$(cat $L/logs/<phase>-prompt.txt)"`. Use `setsid nohup`, not a bare tmux pane: c2-pi attempt 1 died with its tmux server.

The cca-python venv is `/home/dev/cca-lanes/pi-e2e/cca-python`. It matches `requirements-cca.txt`
but lacks `tree_sitter_javascript`; that is acceptable, because the `.mjs` helper is excluded.

## 4. Entry sentences and intent text

`$L/logs/analysis-prompt.txt` (one paragraph):

```text
进入 CCodeAnalyze-decoupled，对当前目录 src/ 下的 TypeScript 项目（Pi 扩展 fsm-compatible）执行完整分析。
范围文件已在 _cca_analysis/prepare/scope.json，初始化时用 --scope-file 传入；_cca_analysis/extern-model.md 是外部边界模型，必须读。
分析目标与 worker 要求见下文，写入 intent.md 的「用户意图与需求」。
```

Then add the **intent text**: what the analysis should look for. Main splits it into intent.md
`## 用户意图与需求` (worker clauses) and Main-only clauses:

```text
分析目标：判断 fsm-compatible 的 FSM 兼容行为相对 extern-model.md 中的外部合同是否正确。重点：
1. 门禁语义。permission gate（tool_call）对每个非 FSM 工具调用都要取得 daemon 的真实裁决：任一传输/解析失败都必须 block（fail-close）；FSM 投影工具绕过门禁的条件不能被普通工具名冒用。Stop gate（agent_before_settle）只有在 hook 以 exit 2 判 block 时才继续本轮；其余结果（exit 0、hook 不可用、超时、中断）按宿主默认停止。检查返回值是否符合 extern-model §1.3 的 BoundaryResult 语义（entries 是替换，不是追加；continue 需要 canContinue）。
2. 身份桥。/identity/acquire 必须先于 MCP tools/call，且 (session_id, agent_id, tool_name) 与 FSM 侧 slot 对齐（extern §4.2、SRC1-05/-14/-26）。同一 agent 的并发 FSM 调用（宿主默认并行执行工具，extern §1.4）不得串号或死锁。
3. 失败与时序。daemon/client/hook 的每种失败（extern §4.1 表）都要映射到明确结果。delivery-unknown 之后不能当作成功或安全重试。超时与 AbortSignal 要释放资源（子进程、lease、定时器、HTTP 连接）。void promise 不得产生未处理 rejection（extern §3.8：主进程会崩溃）。
4. Bridge 路由。OC HTTP 路由返回形状与状态码必须满足 FSM 调用方的期望（extern §5 表）：prompt_async 返回 204 空体；POST /session/{id}/message 是同步的 message-v2 响应；roster/status 形状正确。并发请求与重入（hook/client 在插件等待期间回调 bridge）不能破坏状态。
5. 生命周期。session_start 重入、session_shutdown、reload/new/fork 之后旧 ctx 失效（extern §1.1）。子会话（pi-subagents）的创建、绑定与清理。
Worker 方法要求：注册（pi.on、registerTool、registerCommand、.on/.once/addEventListener、setTimeout、.then/.catch）不是调用，按 extern-model edge_focus 记 registered_as，不当作直接边。接收者是内建对象（数组、Map、Set、Promise、字符串、AbortController、ChildProcess、IncomingMessage/ServerResponse）的成员调用 x.f() 不连到同名项目函数，应撤回这类扫描候选边。经注入接口（DaemonRequester、HookRunner、OcHandlers、JudgeModelSource、ChildSessionFactory）的调用，只按 extern-model §7 给出的唯一生产值连边，否则记 unknown-dispatch。外部合同未写的，一律按 §8 最弱合同处理。
入口：ENTRY 应包含 src/extension.ts 的 extension 工厂、每个 pi.on handler（注明事件）、每个工具 execute、每个命令 handler，以及 protocol/oc-server.ts 的 bridge 路由处理。
```

EqClass, after A_DONE, in the **same root**: `$L/logs/eqclass-prompt.txt`:

```text
进入 CCodeEqClass-decoupled，在同一项目上继续自底向上的等价类分析。
```

Resume Pi with the **Pi session file id** (the UUID in the `pi-sessions/*.jsonl` file name), not the
FSM root `ses_...` id. Pi rejects the latter (known friction, `pi-cca2-glm53-r1/REPORT.md`).

Monitoring, read-only:

```sh
/home/dev/cca-lanes/pi-e2e/cca-python/bin/python3 $R/scripts/cca_sql_watch.py --workspace $L/workspace --phase analysis
```

You can also use the daemon `store history` and `logs/pi-<phase>.log`. Do not prompt the root
during the run.

## 5. Parallelism and batch size

**Recommendation: `CCA_PARA=2`, `CCA_MAX_BATCH=4`** (set both in `pi-run.sh` and `run-client.sh`).

Reasoning:

- **Memory.** On Pi, every worker is a child `AgentSession`. Each one also loads the plugin, its
  own broker channel, and an `mcp-server-fsm-client` process. The machine has 5.9 GB and no swap,
  and roughly 1.6 GB is used at idle.
  - Rough budget per concurrent worker: Pi child plus plugin ~250-350 MB, MCP client ~30 MB, and
    gate/python subprocesses ~80 MB in bursts.
  - Add the root Pi (~400 MB), the daemon, and `cca_service.py`.
  - So PARA=2 is about 1.5 GB of headroom use. PARA=4 is about 2.5 GB, and once the rest of the box
    is busy, that comes too close to the OOM/tmux-death failure seen in c2-pi attempt 1.
- **Rate limit.** The GLM coding endpoint returns HTTP 429 code 1302 on bursts. In earlier lanes,
  PARA=2 gave **zero** 429s (`CCA-1.0-REPORT.md`, OC lane totals). Each worker makes one model
  request at a time, and the root is mostly idle while it waits, so PARA=2 means about 2-3
  concurrent streams.
- **Batch size.** `CCA_MAX_BATCH` caps how many targets one worker task takes. In this code most
  functions are short (7390 LOC / 772 nodes ≈ 10 lines each), and the synchronous array lambdas
  are tiny. So 4 per batch (the default) keeps the task count down without making one worker
  context huge. Do not go above 6: a batch has to read the extern model (~540 lines) plus 4-6
  functions with their callers, which is a sizeable GLM context.
- If 429s show up (`pi-*.log` / provider errors), lower PARA to 1. Do not raise batch size to
  compensate.

## 6. Duration estimate (rough)

Inputs:

- ~772 definition nodes + ~200 extern name nodes. Each extern node also owes a draft
  (`cca_runtime/extern_marks.py:24-33`).
- Analysis batches ≈ (772 + 200) / 4 ≈ **245 worker tasks**. Externs batch separately from functions
  (`package_material.py:65-67`), so the real count is a bit higher: **~250**.
- The observed per-task wall time comes from lanes on GLM-5.3-flash with PARA=2.

| Lane | Phase | Tasks | Wall time | Per task (effective, at PARA=2) |
|---|---|---|---|---|
| OC c1-oc | Analysis | 3 | 11.5 min | ≈ 3.8 min (includes prepare + synth overhead) |
| OC c1-oc | EqClass | 3 | 7 min | ≈ 2.3 min |
| Pi pi-e2e (v2) | Analysis | 6 | 26 min | ≈ 4 min |
| Pi pi-e2e (v2) | EqClass | 4 | 11 min | ≈ 2.7 min |

Those tasks covered 1-2 C functions each. Here a 4-target batch of TS functions, with extern-model
reading and possible edge retractions, is heavier: assume **6-8 min per Analysis task** and
**4-5 min per EqClass task** of wall time per worker.

- **Analysis:** 250 tasks × 7 min ÷ 2 parallel ≈ **14-15 h**, plus prepare. Prepare means init, the
  model-related first scan (injected-interface edges), and intent.md, which takes ~30-60 min given
  ~970 nodes and the scope file. Synth adds ~30 min. Total **≈ 15-17 h**.
- **EqClass:** bottom-up over SCC layers. It only runs on non-extern nodes (~772 / 4 ≈ 195 tasks).
  At 4.5 min ÷ 2 that is **≈ 7-8 h**, *if* the collision-driven 67-node SCC has been broken in
  Analysis (`callgraph-assessment.md` §4). If it has not, the SCC becomes one joint task
  (`scc-analysis-playbook.md`), which on GLM-flash may hit context limits or need several retries.
  Budget an extra 1-3 h, or a stall.
- 429 retries: add 10-20% if they appear.
- **Overall ≈ 22-28 h** wall time for both phases with PARA=2.

Running with PARA=4 would roughly halve this, but carries the OOM risk in §5. A smaller first
run is a reasonable alternative:

- Scope it to `src/gates`, `src/broker`, `src/protocol`, `src/process`, `src/runtime` and `src/judge`
  (the same exclusions as above apply inside `runtime/`): 306 definition nodes + ~141 extern name
  nodes, ~115 Analysis tasks + ~80 EqClass tasks, **~10-12 h** for both phases. Calls out of the core
  into `subagents/`, `tools/` and `records/` then become `external:*` name nodes, so the extern model
  covers them only by the weakest contract.
- That answers question 1 (callgraph + extern correctness) on the FSM-critical core before
  spending a day on the whole tree.

## 7. Checklist at launch

- [ ] The c2-pi / c2-pi-r2 lane is stopped (no `pi`, `mcp-server-fsm`, `cca_service.py` from it); `free -m` shows ≥ 3.5 GB available.
- [ ] `$L/workspace` is a fresh git repo seeded from `P/src` and contains no `_cca_analysis/` apart from `extern-model.md` and `prepare/scope.json`.
- [ ] `logs/plugin-head.txt` and `logs/plugin-dirty.txt` are recorded; `P` is not edited until E_DONE.
- [ ] Private daemon is running; 4 names are registered once; `FSM_DATA_DIR` is identical in `pi-run.sh`, `run-client.sh` and the config.
- [ ] `CCA_HOME=$R`, `CCA_PARA=2`, `CCA_MAX_BATCH=4` and cca-python on `PATH` are set in **both** wrappers.
- [ ] The Pi version (`~/.pi/agent/install/current-version`) is the one that `extern-model.md` §Version note was checked against (1.7.0).
- [ ] Monitoring is read-only; no prompts are sent to the root during the run.

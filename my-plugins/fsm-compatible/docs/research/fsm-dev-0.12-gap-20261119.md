# FSM dev 0.12 适配：现状与差距（2026-11-19）

## 目的（owner 原话归纳）

1. fsm-compatible 完整支持 FSM 最新 dev（`0faba1f`，0.12.0，wire 7）。
2. 用 `../mock-with-pi` 的完整 Mock 让 Pi 完美执行。
3. GLM-5.3-flash 跑通 CCA v2 Analysis→EqClass（`work-fv/.../analysis-decouple/skills/cca-v2/`）。
4. 交付 `convincing.md`：凭什么相信 Pi 对 FSM 标准动作/行为/语义与 OC 100% 一致。
   Pi/OC 接入方式对偶而非对等，FSM 之外允许不同。

## 基线事实

- [源证] 上一轮对偶基线：FSM `216f7aab`（0.11.0）、HC `1.18.31-fmv2.1`，14/14 剧本（`hc-fsm-reference`）。全部在 macOS `/Users/ssyram` 完成。
- [源证] 本机是全新 Linux arm64（Debian 13），无 sudo；原有 Rust/C 工具链、mock 二进制、`.runtime/` 证据、HC golden 的实跑环境均不在。
- [源证] 已在 `~/.local/toolchain` 建用户级工具链（gcc-14 extracted debs + rustup 1.100 + perl modules + tmux 3.5a），`use-fsm` dev 与 `mock-with-pi` release 均已构建成功。
- [源证] OC fork `1.18.31-fmv3-beta.21` 下载到 `~/.local/opt/opencode/v1.18.31-fmv3-beta.21`（PATH 上的 `opencode` 仍是 fmv2.1，未改）。

## dev 相对 216f7aab 的 FSM 侧变化（与宿主接入相关部分）

| 变化 | 位置 | 对 Pi 的义务 |
|---|---|---|
| Stop 统一信封：`⛔ FSM Stop：现在不能停。\n当前状态：…\n状态详情与可用迁移：调用 fsm_get_state。\n理由：…`；hook `--emit json` 增 `reason_body`、`hook_diagnostic_codes` | hook main.rs `stop_block_message`/`StopOutput` | Pi 自写的阻止文本必须与 hook 逐字一致；最好直接复用 hook 判定而非自复刻 |
| OC Stop 改为宿主原生 `experimental.session.stop`（callback 决定 block/allow，宿主负责续行），删除 idle 推回与 compaction guard | fsm-plugin.js | Pi `agent_before_settle` 本就是原生回调，语义对齐：阻止→同回合续行，reason 原文 |
| Stop 不再取 live_work；judge 只看 roster/日志 | hook #223 | Pi 不得再把 live-work/busy-child 塞进 Authoritative facts |
| Watcher 提醒统一信封（`⚠️ FSM watchdog` + 状态行 + 入口行），OC 投递先 `GET /session/{id}` 取 agent/model/variant 再 prompt_async，part 带 `metadata.kind="fsm_watch_advisory"` | client watcher.rs | 桥需服务 `GET /session/{id}`（已有 meta）；prompt_async 需接受 metadata/agent/model 字段 |
| Evidence 名册加 host_status：`GET /session/status?directory=<cwd>`，按 `/session` 行 `directory` 过滤 | server evidence.rs | 桥 status 需接受 directory 查询；roster 行需带 `directory` |
| 版本门槛：插件检查 `/global/health` 版本 ≥ fmv3-beta.18 | fsm-plugin.js | OC 侧专属；Pi 无对应宿主版本门槛（合法差异） |

## CCA v2 流程依赖

- [源证] CCA 脚本 `cca_runtime/fsm_transport.py` 直接调用宿主 OC HTTP：`GET /session/<id>`、`GET /session/status`、`POST /session/<id>/abort`，经 `OPENCODE_SERVER_URL`。Pi 侧必须让该变量指向插件桥并服务这些路由。
- [源证] worker 通过 `agent(description,prompt,subagent_type="general",cwd=batch.cwd)` 创建；dispatch 由 `reserve` 用 main 身份直接调 daemon 登记，子会话 created 时 acquire。
- [源证] `mock-with-pi/playbook/integrations/cca/moc18a` 依赖开发机私有 Pilot 库（`.pi/research/gate-latency-mock-148`、`.local/cca-newtree-sut-20261117`），本机不存在 → [未闭合] 原 moc18a 剧本无法在本机原样运行。

## 主要阻塞与处理方向

1. moc18a 私有依赖缺失：需要在本机可用的 CCA Mock 剧本（使用 playbook 引擎 + CCA 真实脚本），或请 owner 提供 Pilot 库。
2. HC golden 对偶在 Linux 需要重新 collect（golden 是 0.11/fmv2.1 快照，dev 后 Stop 文本已变，旧 golden 不再是对的期望）。

# 模型采用与文件正确性实验

这个目录提供合成文件、期望生成器和测试支持代码。它们不属于插件运行时，也不会在普通单元测试中自动调用收费模型。

实验回答三个不同问题：模型会不会选择新工具、调用是否成功、最终文件是否精确正确。完整结论和条件见 [实测报告](../../docs/test-reports/hash-read-edit-test-report.md)，公开计数与文件指纹见 [model-results.json](../../docs/test-reports/data/model-results.json)。

## 测试安排

| 方式 | 会话安排 | 数据与目的 |
| --- | --- | --- |
| RPC 四回合 | 每模型一个新 Pi 进程，依次发送四条用户消息 | 小文件、长文件、后续编辑及 CRLF；主要用于历史基线和另行采样 |
| subagent 短任务 | 每模型一个新会话，一条提示包含四项修改 | 检查真实工具选择与最终三个文件 |
| subagent 长任务 | 每模型一个新会话，六个连续阶段、54 项要求 | 在同组六文件上反复改变行数、版本和内容 |
| Luna 弱提醒 | 相同长任务与期望，只加一句可回退的工具偏好 | 配对观察选择变化，不宣称普遍因果效果 |

“任务正文无工具提醒”不等于模型不知道工具：正常工具描述和全局指引仍可见。历史 RPC 基线禁用了上下文文件，当前 subagent 测试保留全局偏好；两者不是只改变接口的严格对照。

## 先运行不需要凭据的部分

从插件目录执行：

```sh
node --test test/*.test.ts
npm run check
python3 eval/adoption/test_long_workload.py
python3 -m py_compile eval/adoption/*.py
```

`test_long_workload.py` 核对六阶段期望生成，包含未改规则行、记录列、CRLF 和历史顺序。不要根据模型结果反过来修改这些期望。

## 准备子代理任务

```sh
python3 eval/adoption/prepare_subagents.py
python3 eval/adoption/prepare_long.py
python3 eval/adoption/prepare_long.py luna
```

这些命令只生成临时工作目录、私有 agent 定义、写入隔离配置和 manifest，不启动模型。最后一个命令只准备 Luna，避免为单模型复测创建其他会话。

manifest 包含：

- `task`：给模型的直接任务文本。
- `models`：模型名、独立工作目录及 invocation-private 扩展绑定。
- `expected` / `expectedPhases`：测试进程使用的期望，不交给模型。
- `temporaryRoot` / `artifactRoot`：本次样本与本地证据目录。

准备代码中的 `MODELS` 使用本机 provider 别名，例如 `codex-002/gpt-6-luna`，不是所有 Pi 安装都有的官方 provider 名。复跑前用 `pi --list-models` 确认实际可用 ID，并调整模型映射、扩展路径。认证使用你已有的 Pi 配置；这里没有模型凭据，也不应把凭据放进 manifest 或工作流参数。

这套 subagent profile 还依赖本机宿主的 `task` 工具及其门禁。白名单显式包含 task、原生文件工具和两个 hash 工具，启动时检查 task 可见；缺少它会使所有非任务调用被挡住。**task 不是 hash 插件本身的依赖**。在其他宿主上复跑，应先配置相应扩展，而不是关掉真实门禁来伪造成功。

## 启动独立子代理

在提供 subagent 工具的 Pi 会话中，只把 manifest 的 `task` 和 `models` 传入工作流；不要把期望答案一起交给模型。工作流主体示例：

```js
const results = await runs.all(args.models.map(model => ({
  key: model.key,
  agent: "fixture-editor",
  task: args.task,
  cwd: model.cwd,
  model: model.model,
  context: "fresh",
  worktree: false,
  output: false,
  acceptance: false,
  extensionBindings: model.bindings,
  timeoutMs: 900000
})));
return results;
```

使用异步工作流并等待原生完成通知，不通过模型定时轮询。每个模型独立目录；同一个目录不能同时交给多个写入者。

`agent_profile` 只增加宿主要求的任务启动/完成指令，没有额外的 hash 偏好。初始四模型和长任务的直接正文没有工具选择提醒；Luna 弱提醒轮次的唯一附加文字及其基线标识记录在该轮 manifest。

## 隔离、记录与收集

`observer.ts` 不新增编辑工具，也不改变提示；它记录实际系统提示和工具结果，限制文件工具路径在合成目录内。bash 经 macOS `sandbox-exec` 约束，只能在该工作目录写入。

这部分测试支持代码针对已运行的 macOS 环境。其他平台需要提供等效隔离，不能默默去掉写入限制。插件本身的接口与这套实验隔离代码是两回事。

长任务可在扩展绑定里传入固定的 `captureFiles`。observer 在工具返回后记录这些合成文件的原始字节；记录不进入模型上下文。它可以确认某个完整阶段状态出现过，但看不到单次脚本内部所有瞬间，因此未观测到不等于未执行。

模型完成后，将实际会话路径按模型 key 写入该轮 `native-sessions.json`，例如：

```json
{"luna":"/path/to/session.jsonl"}
```

然后运行：

```sh
python3 eval/adoption/collect_subagents.py /path/to/manifest.json
```

收集器保存最终文件到 `actual/`，按完整字节比对期望，读取原生工具返回统计 API 结果，生成 `results.json` 与 `report.md`，最后删除**本次生成的临时工作目录**。只使用自己生成的 manifest，不要把任意目录填进去。

宿主前置门禁可能早于扩展 observer，所以正式统计优先使用原生会话；observer 日志没有返回，不代表没有失败。调用正常返回也不代表完成了文件任务，工作流 `ok=true` 更不能替代结果比较。

## 结果如何发布

原始会话、系统提示、阶段捕获和本机绝对路径只保存在插件 `.pi/`，由 `.gitignore` 排除。公开 JSON 保留固定条件、逐模型计数和文件结果指纹，不包含认证信息或完整系统提示。

哈希工具的成功率、编辑调用采用率、最终文件匹配数和阶段观测数应分别报告。单次配对或少数合成任务不足以支持“所有模型都采用”“普遍零失败”或“节省多少 token”的结论。

历史 readId 轮次只用于说明为什么改设计。当前脚本面向文件哈希协议，不提供旧插件实现的兼容模式，也不能覆盖旧的原始记录。

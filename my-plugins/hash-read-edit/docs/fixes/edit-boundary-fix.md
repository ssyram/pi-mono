# 编辑边界修正（历史 readId 版本）

这是旧快照方案的根因/修复记录，不是当前实现清单。EOF/CR 字节回归仍保留；SnapshotStore、计数及会话身份 guard 已按用户最终协议删除，改用宿主 AbortSignal 和整文件版本检查。当前契约见 [architecture.md](../design/hash-read-edit/architecture.md)。

## 1. 现象与最小复现

独立实现审查按既定五维度报告三个源码可推导问题，尚不是运行证据：
- `a\nb`：替换第 1 行为空，同时删除第 2 行，拼接后 `\n` 被 EOF 规范化删光；预期应拒绝不可表示的空最终行。
- `a\n\nb`：删除第 3 行后，不能靠只去一个结束符就同时保留空行和无末尾换行，预期提交前拒绝。
- 会话身份在 ID 预留后切换，或整文件删除无新快照时，仅检查 store.active 不足以保证最终提交属于原会话。
- `a\nb\n`：替换首行为 `x\r`，生成 LF 会让字面 CR 被解释为 CRLF；无结束符 `a\r` 后插入同类。

## 2. 根因

逐操作的有效性不蕴含组合后的 EOF 可表达性；会话身份检查只在持久计数回调而非最终提交 guard；字面 CR 与生成 LF 的组合缺少可逆性约束。

## 3. 参考对照

本任务没有引入第三方编辑算法；参考是 architecture.md 的原始字节保真、EOF 状态与会话归属契约，以及 file-text 的 LF/CRLF 解析定义。独立审查给出的逐步轨迹如 §1，不以实现现状反向修改用户目标。

## 4. 修复方案

- planEdits：整个批次拼接后、去末尾结束符前，确认剩余的最终逻辑行不是空行；否则拒绝。
- planOne：逐条生成边界检查 CR+LF 是否会吞掉字面 CR；仅拒绝不能按原行定义可逆表达的组合。
- SnapshotStore：构造时接收 assertCurrent 回调；assertActive 同时检查 active 与当前 sessionId/store 身份；预留 ID 与最终提交共用这一 guard。

## 5. 正确性论证

- 最终行检查作用于整个 composition，覆盖逐操作检查遗漏的相互影响；空文件删除仍允许。
- 所有提交前路径使用同一个会话 guard，整文件删除不依赖结果快照才能被检查。
- 生成 LF 之前检查其前置 CR 是内容还是结束符，排除不可逆解释，不改变原始未修改切片。
- 拒绝均发生在 rename 前，原文件不被主动修改；已提交操作仍不因迟到取消误报失败。

## 6. 回归及新增用例

- file-edit：两个批量/删除空末行例子提交前拒绝，字节不变。
- file-edit：replace/multiline/unterminated-anchor 的字面 CR 边界；可保留的 CRLF 情况仍成功。
- extension：编辑等待原生队列时 manager 身份切换，无 shutdown，释放队列后拒绝；包括删除所有行。无错误会话计数条目，无临时文件。
- file-edit：最终 commit guard 身份失败清理临时文件；现有取消、过期、闭区间用例保持通过。

## 7. 代码更新清单

- edit-plan.ts：whole-batch EOF 检查与生成边界验证。
- snapshots.ts：注入、调用会话身份 guard。
- extension.ts：统一 guard；测试 fixture 注入对应 guard。
- test/file-edit.test.ts、test/extension.test.ts：上述回归（按文件概念和行数需要拆为专项测试）。

不提交 git；实际运行结果写 docs/test-reports/hash-read-edit-test-report.md。

## 8. 文档同步清单

- architecture.md、detailed-design.md：明确批量最终空行、CR 边界与共享会话 guard。
- README.md：说明不可表达的 CR/LF 组合提交前拒绝。
- .pi/AI-learning.md：记录单项有效性不能代替组合有效性、guard 必须覆盖无结果快照路径。

# 无状态文件哈希协议：函数契约

本文件细化 [架构](architecture.md)中的 P1–P6，替代旧快照方案。下文 pre 表示前置条件，post 表示后置条件；文件哈希、行锚点和编辑批次沿用 [README](../../../README.md) 的含义。用户已确认接口并授权直接实现；不保留旧字段和旧工具别名。

## 类型与复用

FileText/Line 沿用 file-text.ts：完整 bytes/text、BOM、绝对行字符区间和 stat。Edit 是 schema 推导的 tagged union；EditPlan 只包含新 text 与修改后 ChangedRange[]。
LineWindow 私有于格式模块：body、nextOffset、lineCount，不保留原文引用供下次使用。没有 Snapshot、Store、缓存、计数器、持久条目或生命周期状态。
复用 Node crypto/fs 与宿主 withFileMutationQueue，路径复用 resolveUserPath；不新增依赖。

## hash.ts

`fileHash(bytes: Uint8Array): string` / `lineHash(text: string): string`：分别调用共同的固定宽度编码，输出六/两字符 Base62。
pre：bytes 是完整原文件；行字符串来自合法 UTF-8 文本。
过程：SHA-256 高 64 bit → mod 62^width → 有限 width 次取余/除基。相同输入结果确定，左补零；循环最多六次，无状态或副作用。
post：输出固定长度，不能保证无碰撞。哈希只证明当前摘要匹配。

## file-text.ts

`loadFile(path, signal?)`：检查取消 → open → stat 限制普通单链接文件/16 MiB → 固定 chunk 读至上限加一 → stat 检查读取期变化 → parseFile → finally close。
`parseFile(path, bytes, stat)`：验证 UTF-8/NUL/长度和文件种类 → 识别 BOM → 按 LF 连续分割，区分 CRLF → 形成真实行，不补虚构 EOF 行。
post：BOM 加各行 text/ending 精确重建原字符串，UTF-8 编码重建 bytes；失败不写文件。循环索引严格向 EOF 递增，有限终止。文件系统/bytes 是信任边界；二次 stat 不承诺外部 ABA 检测。

## read-format.ts

`formatWindow(file, offset, limit, budget): LineWindow | undefined`：要求正安全整数 offset/limit，limit≤2000；遍历请求窗口，先计费完整带锚点行，再加入输出。预算不够时零行抛 OutputBudgetError，否则停止；没有真实行返回 undefined。
post：只有完整行，nextOffset=offset+lineCount。循环由 limit 和文件行数限制，字节预算包含保留的头部空间；无缓存。

`formatRead(file, offset, limit): string`：先生成 `file hash:${fileHash(file.bytes)}`，再加窗口/body/nextOffset，空窗口返回明确说明。标题总是第一行，包括空文件/越界读取。依赖 formatWindow 的完整行和输出预算契约，输出不超 48 KiB。无外部副作用。

## edit-schema.ts

输入信任边界：`ReadParameters` 保留 path/offset/limit；`EditParameters` 必须恰含 file-path、file-hash、edits，文件哈希匹配六字符 Base62，锚点匹配正整数冒号两字符 Base62。所有对象拒绝额外字段，edits 非空且最多 128。
replace/delete 的 end 为可选闭区间末行；description 明确 30–32 包括三行。insert_before/after 用 anchor，text 是新内容。

## edit-plan.ts

`resolveAnchor(file, anchor): number`：解析行号 → 检查安全整数和对应行存在 → 校验 lineHash(current.text) 等于参数摘要；失败抛 Error，不重定位。
pre：调用者已验证完整文件哈希。post：当前版本中指定位置的两字符行哈希成立；不额外声称已读资格或行语义身份。

`planEdits(file, edits): EditPlan`：
1. 按 op 解析全部锚点，检查闭区间 end≥start；范围首尾映射到完整字符区间，末行包含在 to 中。
2. 验证新字符串无 NUL/非法 surrogate；CRLF 输入规范化后按目标风格组合。空最终行和生成 LF 吞 CR 的不可表达组合拒绝。
3. 按 from/to 排序；拒绝真正重叠、严格内部插入、同点重复插入。边界插入不消费范围，允许与替换/删除同批，零宽起点插入排在范围前。
4. 从左到右一次切片拼接，累计新行范围；检查整个批次的 EOF 表达，保留 BOM/原 EOF 状态，检查最终文件大小。
post：没有外部副作用；所有操作原始坐标，非冲突操作排列不改变结果；未改切片保留。每个循环由有限 edits/新文本/文件行数限制。正确性依赖 file-hash 对当前版本的匹配，不再比较旧窗口内容。

## edit-result.ts

`formatEditResult(file, ranges, count): string`：先输出新六字符文件哈希头和修改计数；每个修改后区间附两行上下文，合并相邻窗口，依次调用 formatWindow。最多 16 个窗口、总 2000 行/48 KiB；超限/超长新行只增加有界遗漏计数，不阻止本来合法的编辑。
post：完整结果预算覆盖头、body、nextOffset、遗漏说明；无快照或 ID。窗口循环受操作数约束，格式窗口循环受行数约束。结果预先准备，避免提交后发生普通格式错误。

## file-edit.ts

`editFile(path, expectedHash, edits, signal?): Promise<string>`：
- 进入宿主真实路径队列 → loadFile → fileHash(bytes) 与 expectedHash 比较。不一致立即拒绝，并给出当前摘要及重读要求，任何位置变化都如此。
- 匹配后 planEdits → parse 新 bytes → formatEditResult → commitFile → 返回已准备结果。
pre：schema 验证输入格式。post：要么提交前失败不主动改目标，要么提交一次并返回新版本。无会话 API 或持久条目。队列中的第二个旧版本修改在重新读取阶段拒绝，不能复用第一个的旧摘要。

`commitFile(file, newText, signal?): Promise<void>`：同目录随机 exclusive 临时文件 → 写完整内容/chmod/close → loadFile 重新核对 bytes、身份和时间/权限 → 最后 signal 检查 → rename → finally 清理未提交 temp。
post：rename 前失败不主动改原文件，成功整体替换；提交后不因迟到取消改报失败。循环仅由被调用有界读取产生，资源全部 finally 释放。依赖 OS 同目录 rename，不承诺任意外部写入 CAS、元数据完整复制或断电持久性。

## extension.ts

`registerHashReadEdit(pi): void`：只注册 hash-read 和 hash-edits；不挂接会话事件、不调用 appendEntry、不改其他工具激活列表。
read：解析路径/realpath → loadFile(signal) → formatRead → 返回 content/details.path。
edits：解析 file-path/realpath → editFile(path,file-hash,edits,signal) → 返回 content/details.path。
异常由 Pi 标为工具失败；不重试、不模糊恢复。ctx 只提供本次 cwd，跨调用状态为零；取消语义只依赖宿主 AbortSignal。

## 直接测试清单

六/两字符算法向量与确定性；全文件而非窗口摘要；空文件/越界仍给文件头；多个已读窗口共同编辑；无前置读取且已知摘要可编辑；跨新扩展实例/会话无需注册历史；任意位置及区间内部变更拒绝；两字符行哈希错/越界拒绝；路径区分同内容文件；四操作和闭区间末行；边界混合操作重排；所有既有换行/BOM/EOF/CR 回归；原生队列旧版本第二次调用拒绝；取消、提交前外部变化及 temp 清理；输出/文件上限。

删除旧 SnapshotStore 生命周期测试是用户删除该机制的直接结果，不将其作为降低真实写入正确性要求的理由。旧原文/快照断言改为整文件版本拒绝断言，而不是删掉过期保护测试。

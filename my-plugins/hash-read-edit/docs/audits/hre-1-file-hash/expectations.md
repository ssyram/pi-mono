# 契约清单 — hre-1-file-hash

状态：本次文档收尾从用户最终确认的契约整理，不是编码前的独立抽取，也不是审查报告。实现已存在的事实不能规定这些期望；未执行项不记为通过。

## 1. 契约源

用户确认的 `{file-path,file-hash,edits}`、六字符文件哈希/两字符行哈希及删除 ID 的要求；[需求](../../design/hash-read-edit/principles.md)、[架构](../../design/hash-read-edit/architecture.md)及[函数级设计](../../design/hash-read-edit/detailed-design.md)为当前契约。旧 readId 文档与实验不作为当前行为标准。

## 2. Schema 字段

- hash-read：path 必填，offset/limit 可选；首行 `file hash:` 后六字符 Base62；真实行 `n:HH|text`。
- hash-edits：file-path、file-hash、edits 必填，不能用 readId 或 camelCase 字段替代；文件哈希六字符、行哈希两字符。
- edits 1–128 项；replace/delete 使用 start、可选 end，插入使用 anchor；新内容 text。
- 输入使用现有 JSON Schema/TypeBox；schema 的实际拒绝用例已测试。输出是文本，不另造 JSON 输出 schema。

## 3. 枚举值

op 恰为 replace、delete、insert_before、insert_after。单一实现，没有跨实现共享枚举义务；不为该项增加重复常量或独立框架。

## 4. 流程步骤

解析路径 → 进入原生文件队列 → 读当前文件 → 校验完整 file-hash → 校验锚点及所有操作 → 构造新内容/结果 → 临时写 → 精确复查原 bytes/身份 → 取消检查 → rename → 返回新摘要/锚点。
流程级 `Step Pn` 注释/grep 审计未实施，不将已有测试等同于该机械审计项。

## 5. 行为契约

end 包含末行；一批使用编辑前坐标。边界插入允许，真正重叠/内部插入/同点重复插入拒绝。不模糊定位、不自动重试。任何内容区域变化都拒绝旧文件摘要；新文件哈希用于后续调用。

## 6. 时序与状态

无 ID、会话计数、读取历史或窗口缓存；同内容版本的不同读取窗口可以共同支撑一批操作，新扩展实例也可直接处理已知哈希。整个批次检查先于唯一提交点；提交后不因迟到取消误报失败。

## 7. 不变量

- 支持的 UTF-8 文本解析后可重建原 bytes。
- 不冲突操作的数组重排不改变结果。
- 哈希/锚点/冲突失败不主动改目标；同一旧版本的后续并发修改拒绝。
- 未改区域、BOM、EOF 换行按契约保留；不能表达的空末行/CR 边界提交前拒绝。

现有证据包括固定种子的 100 批重排和 200 组文本重建，以及直接回归。尚未使用 property-based 框架，不能声称完成 workflow §6 的框架化性质测试。

## 8. 性能契约

16 MiB 文件、2000 行/48 KiB 输出、最多 16 个结果窗口；实际读取最多上限加一字节，输出按完整行计费。没有承诺具体耗时或 token 节省比例，也未执行延迟预算/长期压力审计。

## 9. 安全与副作用

不替换原 read/edit，不写会话自定义条目；临时文件失败清理。六字符文件哈希非无碰撞证明，内容 ABA 不可区分，外部 CAS 窗口仍存在；不承诺 ACL/xattr/所有者/inode/断电持久性。修改范围仅本插件与用户明确授权的全局配置。

## 10. 跨实现一致性与当前证据

单一 Node 实现，无跨语言实现对齐义务。哈希编码向量、精确字段 schema、34 个直接测试及插件检查已在实现阶段通过，见 test-reports/hash-read-edit-test-report.md 当前节。

路径 A 完整机械审计、路径 B 当前协议独立审查均未完成。本目录没有 audit-report.md/decisions.md，因为没有相应当前报告或审查裁决；不补造历史、PASS 或审查者身份。

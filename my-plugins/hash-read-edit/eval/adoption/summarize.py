#!/usr/bin/env python3
import collections
import json
import sys
from pathlib import Path


def ratio(numerator, denominator):
    return f"{numerator}/{denominator} ({numerator / denominator:.0%})" if denominator else "未采用 / N/A"


def summarize(manifest_path):
    manifest = json.loads(Path(manifest_path).read_text())
    output = Path(manifest["artifactRoot"])
    rows = []
    lines = ["# 无提示 hash 工具采用率", "", "各模型独立新会话，同样四回合。用户任务没有提示工具名称或偏好。",
             "原 read/edit/write/bash 全部可用，同时加载 hash-read/hash-edits 与 impression。", "",
             "| 模型 | hash-edits / 编辑调用 | hash-read API 成功 | hash-edits API 成功 | 正确使用 hash 的回合 / 4 | 文件任务通过 / 4 | 秒 |",
             "| --- | --- | --- | --- | --- | --- | --- |"]
    for item in manifest["models"]:
        path = Path(item["output"]) / "result.json"
        if not path.exists():
            rows.append({"model": item["model"], "infrastructureError": "No result file"})
            lines.append(f"| {item['model']} | 不可评估 | — | — | — | — | — |")
            continue
        result = json.loads(path.read_text())
        calls, rounds = result["calls"], result["rounds"]
        counts = collections.Counter(call["name"] for call in calls)
        bash_writes = [call for call in calls if call["name"] == "bash" and call.get("changedFiles")]
        certain = sum(not call.get("overlap", False) for call in bash_writes)
        ambiguous = len(bash_writes) - certain
        denominator = counts["hash-edits"] + counts["edit"] + counts["write"] + certain
        successful = lambda name: sum(call["name"] == name and not call.get("isError") for call in calls)
        passed = sum(turn["passed"] for turn in rounds)
        correct_hash = sum(turn["passed"] and turn["usedHashEdit"] for turn in rounds)
        row = {"key": item["key"], "provider": item["provider"], "model": item["model"],
               "toolCounts": dict(counts), "editingCalls": denominator,
               "hashEditCalls": counts["hash-edits"], "hashReadSuccess": successful("hash-read"),
               "hashEditSuccess": successful("hash-edits"), "correctHashRounds": correct_hash,
               "passedRounds": passed, "plannedRounds": 4, "completedRounds": len(rounds),
               "ambiguousBashWrites": ambiguous, "seconds": result["seconds"],
               "infrastructureError": result.get("infrastructureError")}
        rows.append(row)
        adoption = ratio(counts["hash-edits"], denominator)
        if ambiguous:
            adoption += f"；{ambiguous} bash 写归属不确定"
        name = item["model"] + (" [基础设施失败]" if result.get("infrastructureError") else "")
        lines.append(f"| {name} | {adoption} | {ratio(successful('hash-read'), counts['hash-read'])} | "
                     f"{ratio(successful('hash-edits'), counts['hash-edits'])} | {correct_hash}/4 | {passed}/4 | {result['seconds']:.1f} |")
    lines.extend(["", "## 解释与证据", "",
                  "- 编辑调用分母包含 hash-edits、edit、write 和确认改变 fixture 的 bash；并发时无法确定归属的 bash 单独报告。",
                  "- API 成功不代表任务正确；正确 hash 回合另要求三个文件的最终 bytes 全部精确匹配。",
                  "- 未采用 hash 的模型没有 hash 成功率，不以 0 次错误推导 100% 正确。",
                  "- 每模型只有一个会话、四回合，不是统计显著性比较；基础设施失败不当作 hash 协议错误。",
                  "- 各模型目录保留 events.jsonl、host.json、system-prompt-*.txt、result.json 和每回合实际文件。",
                  "- manifest.json、workload.py 和 protocol.md 给出预设模型、任务、期望生成和计分口径。", "",
                  "## 各模型工具计数", ""])
    for row in rows:
        lines.append(f"- {row['model']}: {json.dumps(row.get('toolCounts', {}), ensure_ascii=False)}")
        if row.get("infrastructureError"):
            lines.append("  基础设施失败：" + row["infrastructureError"])
    (output / "summary.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2))
    (output / "report.md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines), flush=True)
    return rows


if __name__ == "__main__":
    summarize(sys.argv[1])

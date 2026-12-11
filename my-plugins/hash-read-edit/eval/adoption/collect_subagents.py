#!/usr/bin/env python3
import base64
import collections
import json
import shutil
import sys
from pathlib import Path


def main():
    manifest_path = Path(sys.argv[1]).resolve()
    manifest = json.loads(manifest_path.read_text())
    root = Path(manifest["artifactRoot"])
    expected = {name: base64.b64decode(data) for name, data in manifest["expected"].items()}
    expected_phases = [{name: base64.b64decode(data) for name, data in files.items()}
                       for files in manifest.get("expectedPhases", [])]
    native_path = root / "native-sessions.json"
    native = json.loads(native_path.read_text()) if native_path.exists() else {}
    rows = []
    for item in manifest["models"]:
        cwd, output = Path(item["cwd"]), Path(item["artifacts"])
        log = output / "tools.jsonl"
        events = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
        calls = [event for event in events if event.get("type") == "call"]
        results = [event for event in events if event.get("type") == "result"]
        if item["key"] in native:
            records = [json.loads(line) for line in Path(native[item["key"]]).read_text().splitlines()]
            messages = [record["message"] for record in records if record.get("type") == "message"]
            calls = [{"id": part["id"], "name": part["name"]} for message in messages
                     if message.get("role") == "assistant" for part in message.get("content", [])
                     if part.get("type") == "toolCall"]
            results = [{"id": message["toolCallId"], "name": message["toolName"],
                        "isError": message.get("isError", False), "content": message.get("content", [])}
                       for message in messages if message.get("role") == "toolResult"]
        gate_ids, errors = set(), []
        for result in results:
            text = "\n".join(part.get("text", "") for part in result.get("content", []) if part.get("type") == "text")
            if "No unblocked task is in progress" in text:
                gate_ids.add(result["id"])
            if result.get("isError"):
                errors.append({"name": result["name"], "text": text})
        api = {}
        for name in ["hash-read", "hash-edits"]:
            observed = [event for event in results if event.get("name") == name and event["id"] not in gate_ids]
            api[name] = {"calls": len(observed), "success": sum(not event.get("isError") for event in observed)}
        saved = output / "actual"
        saved.mkdir(exist_ok=True)
        mismatches, changed = [], []
        for name, wanted in expected.items():
            source = cwd / name if (cwd / name).exists() else saved / name
            data = source.read_bytes() if source.exists() else None
            if data is not None:
                (saved / name).write_bytes(data)
            if data != wanted:
                mismatches.append(name)
            if data != (output / "initial" / name).read_bytes():
                changed.append(name)
        observed_phases = set()
        captures = output / "phase-captures.jsonl"
        if captures.exists():
            with captures.open() as stream:
                for line in stream:
                    state = {name: base64.b64decode(data) if data is not None else None
                             for name, data in json.loads(line)["files"].items()}
                    for index, wanted in enumerate(expected_phases, 1):
                        if index not in observed_phases and state == wanted:
                            observed_phases.add(index)
        host_file = output / "host.json"
        host = json.loads(host_file.read_text()) if host_file.exists() else {}
        rows.append({"key": item["key"], "requestedModel": item["model"], "actualModel": host.get("model"),
                     "resultSource": native.get(item["key"], str(log)), "activeTools": host.get("activeTools", []),
                     "toolCalls": dict(collections.Counter(event["name"] for event in calls)), "hashApi": api,
                     "taskGateBlockedResults": len(gate_ids), "hashResultsBeyondTaskGate": sum(value["calls"] for value in api.values()),
                     "passed": not mismatches, "changedFiles": changed, "mismatches": mismatches, "toolErrors": errors,
                     "observedPhases": sorted(observed_phases), "expectedPhaseCount": len(expected_phases),
                     "infrastructureError": "Startup record missing" if not host else
                     "Required task tool absent" if gate_ids and "task" not in host.get("activeTools", []) else None})
    (root / "results.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2))
    lines = ["# 独立 subagent 合成文件测试结果", "",
             f"{len(rows)} 个 fresh subagent 收到同一组合成文件修改任务，原生文件工具与 hash 工具均开放。",
             f"按预先生成的完整 bytes 检查 {len(expected)} 个文件，不以子代理自述或 workflow ok=true 认定任务成功。", "",
             "| 模型 | hash-read 成功/调用 | hash-edits 成功/调用 | 文件结果 | task 门禁拒绝 |",
             "| --- | --- | --- | --- | --- |"]
    for row in rows:
        read, edit = row["hashApi"]["hash-read"], row["hashApi"]["hash-edits"]
        result = f"{len(expected)}/{len(expected)} 精确匹配" if row["passed"] else "基础设施阻塞" if row["infrastructureError"] else "文件未匹配"
        lines.append(f"| {row['requestedModel']} | {read['success']}/{read['calls']} | "
                     f"{edit['success']}/{edit['calls']} | {result} | {row['taskGateBlockedResults']} |")
    lines += ["", "0/0 表示未实际调用，不等于成功率 100%；门禁拒绝不计入目标 API 错误率。",
              "当扩展 hook 未捕获更早的门禁拒绝时，以 native-sessions.json 引用的原生 toolResult 为准。",
              "原始 tools.jsonl、host.json、system-prompt-*.txt、actual/ 和完整错误保留，详见 results.json。", ""]
    for row in rows:
        lines.append(f"- {row['key']} 工具计数：{json.dumps(row['toolCalls'], ensure_ascii=False)}")
        if expected_phases:
            lines.append(f"  已观测到完整中间状态：{row['observedPhases']} / {len(expected_phases)} 个阶段；未观测不等同于阶段失败。")
        for error in row["toolErrors"]:
            lines.append(f"  {error['name']}: {error['text']}")
    temporary = Path(manifest["temporaryRoot"])
    if temporary.exists() and temporary.name.startswith("pi-hash-subagents-"):
        for path in temporary.rglob("*"):
            if path.is_file() and not path.is_symlink():
                path.read_bytes()
        shutil.rmtree(temporary)
    lines += ["", f"临时目录已清理：{not temporary.exists()}。真实项目文件未作为模拟任务目标。",
              "每模型一个会话、同一组顺序任务；不是旧四回合实验的严格对照，也不是统计显著性结论。"]
    (root / "report.md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()

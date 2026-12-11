#!/usr/bin/env python3
import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from rpc_transport import Rpc
from workload import NAMES, PROMPTS, expected_rounds


def fingerprints(cwd):
    result = {}
    for name in NAMES:
        path = cwd / name
        result[name] = hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None
    return result


def main():
    matrix = json.loads(Path(sys.argv[1]).read_text())
    item = next(row for row in matrix["models"] if row["key"] == sys.argv[2])
    output, cwd = Path(item["output"]), Path(item["cwd"])
    started = time.monotonic()
    report = {"key": item["key"], "provider": item["provider"], "model": item["model"], "rounds": [], "calls": []}
    active = {}
    round_number = 0

    def on_event(event):
        kind = event.get("type")
        call_id = event.get("toolCallId")
        if kind == "tool_execution_start":
            call = {"id": call_id, "name": event["toolName"], "round": round_number,
                    "before": fingerprints(cwd), "overlap": bool(active)}
            for previous in active.values():
                previous["overlap"] = True
            active[call_id] = call
            if len(report["calls"]) + len(active) > 80:
                rpc.send({"type": "abort"})
        if kind == "tool_execution_end":
            call = active.pop(call_id, {"id": call_id, "name": event["toolName"], "round": round_number})
            call["isError"] = event.get("isError", False)
            after = fingerprints(cwd)
            call["changedFiles"] = [name for name in NAMES if call.get("before", {}).get(name) != after[name]]
            report["calls"].append(call)

    env = dict(os.environ, HASH_ADOPTION_ARTIFACTS=str(output), HASH_ADOPTION_SANDBOX=item["sandbox"])
    command = [matrix["pi"], "--mode", "rpc", "--no-extensions", "--no-mcp", "--no-context-files",
               "--no-skills", "--no-prompt-templates", "--offline", "--thinking", "medium",
               "--provider", item["provider"], "--model", item["model"], "--session-dir", str(output / "sessions"),
               "--tools", "read,bash,edit,write,hash-read,hash-edits"]
    for extension in matrix["extensions"]:
        command.extend(["-e", extension])
    report["command"] = command
    rpc = None
    try:
        rpc = Rpc(command, str(cwd), env, output, on_event)
        state = rpc.request({"type": "get_state"}, "initial-state")
        identity = state.get("model", {})
        report["actualModel"] = {"provider": identity.get("provider"), "id": identity.get("id")}
        if report["actualModel"] != {"provider": item["provider"], "id": item["model"]}:
            raise RuntimeError("Requested model did not match actual Pi model")
        rpc.request({"type": "set_auto_retry", "enabled": False}, "no-retry")
        for round_number, (prompt, expected) in enumerate(zip(PROMPTS, expected_rounds()), 1):
            turn_start = time.monotonic()
            rpc.settled = False
            rpc.error = None
            rpc.record({"type": "host_round_start", "round": round_number, "prompt": prompt})
            rpc.request({"type": "prompt", "message": prompt}, f"prompt-{round_number}")
            rpc.wait(lambda: rpc.settled, 240)
            actual = {name: (cwd / name).read_bytes() if (cwd / name).exists() else None for name in NAMES}
            mismatches = [name for name in NAMES if actual[name] != expected[name]]
            used_hash = any(call["name"] == "hash-edits" and call["round"] == round_number for call in report["calls"])
            turn = {"round": round_number, "passed": not mismatches, "mismatches": mismatches,
                    "usedHashEdit": used_hash, "seconds": round(time.monotonic() - turn_start, 2)}
            if rpc.error:
                turn["infrastructureError"] = rpc.error
            report["rounds"].append(turn)
            saved = output / f"round-{round_number}"
            saved.mkdir()
            for name, data in actual.items():
                if data is not None:
                    (saved / name).write_bytes(data)
            if rpc.error:
                raise RuntimeError("Provider error; see authoritative events")
        report["stats"] = rpc.request({"type": "get_session_stats"}, "stats")
    except Exception as error:
        report["infrastructureError"] = f"{type(error).__name__}: {error}"
    finally:
        if rpc is not None:
            rpc.close()
        report["seconds"] = round(time.monotonic() - started, 2)
        (output / "result.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
        print(json.dumps({"model": item["key"], "rounds": len(report["rounds"]),
                          "passed": sum(row["passed"] for row in report["rounds"]),
                          "error": report.get("infrastructureError")}, ensure_ascii=False), flush=True)
        subprocess.run(["tmux", "wait-for", "-S", item["channel"]], check=False)


if __name__ == "__main__":
    main()

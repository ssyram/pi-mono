#!/usr/bin/env python3
import concurrent.futures
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path
from summarize import summarize


def main():
    manifest_path = Path(sys.argv[1]).resolve()
    manifest = json.loads(manifest_path.read_text())
    script = Path(__file__).with_name("run_model.py").resolve()
    session = manifest["tmuxSession"]
    launched = False
    started = time.monotonic()
    try:
        for index, item in enumerate(manifest["models"]):
            worker = [sys.executable, str(script), str(manifest_path), item["key"]]
            if index == 0:
                command = ["tmux", "new-session", "-d", "-s", session, "-n", item["key"],
                           "-x", "160", "-y", "48", "-c", item["cwd"], *worker,
                           ";", "set-option", "-t", session, "remain-on-exit", "on"]
            else:
                command = ["tmux", "new-window", "-d", "-t", session, "-n", item["key"],
                           "-c", item["cwd"], *worker]
            subprocess.run(command, check=True)
            launched = True
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(manifest["models"])) as pool:
            waits = [pool.submit(subprocess.run, ["tmux", "wait-for", item["channel"]],
                                 check=True, timeout=1200) for item in manifest["models"]]
            for wait in concurrent.futures.as_completed(waits):
                wait.result()
        rows = summarize(manifest_path)
        (Path(manifest["artifactRoot"]) / "completed.json").write_text(json.dumps({
            "seconds": round(time.monotonic() - started, 2), "models": len(rows),
            "infrastructureFailures": sum(bool(row.get("infrastructureError")) for row in rows),
        }, indent=2))
    finally:
        if launched:
            subprocess.run(["tmux", "kill-session", "-t", session], check=False)
        temporary = Path(manifest["temporaryRoot"])
        if temporary.exists() and temporary.name.startswith("pi-hash-adoption-"):
            # Read generated temporary content before deleting this experiment's own tree.
            for path in temporary.rglob("*"):
                if path.is_file() and not path.is_symlink():
                    path.read_bytes()
            shutil.rmtree(temporary)


if __name__ == "__main__":
    main()

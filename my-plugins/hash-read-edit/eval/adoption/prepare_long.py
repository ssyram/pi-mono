#!/usr/bin/env python3
import base64
import datetime
import json
import sys
import tempfile
import uuid
from pathlib import Path
from long_workload import NAMES, expected_phases, initial_files, task_text
from prepare_subagents import agent_profile

MODELS = [("luna", "codex-002/gpt-6-luna:medium"), ("glm53flash", "zai-001-g-l/glm-5.3-flash:medium")]


def encoded(files):
    return {name: base64.b64encode(data).decode() for name, data in files.items()}


def main():
    selected = set(sys.argv[1:])
    if selected - {key for key, _ in MODELS}:
        raise ValueError("Unknown test model selection")
    scripts = Path(__file__).resolve().parent
    plugin = scripts.parent.parent
    tag = datetime.datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:4]
    output = plugin / ".pi" / ("subagent-long-" + tag)
    output.mkdir(mode=0o700)
    temporary = Path(tempfile.mkdtemp(prefix="pi-hash-subagents-long-")).resolve()
    extensions = [Path.home() / ".pi/agent/extensions/provider-profiles/index.ts", plugin / "extension.ts",
                  plugin.parent / "impression/extension.ts", scripts / "observer.ts"]
    phases = expected_phases()
    manifest = {"tag": tag, "temporaryRoot": str(temporary), "artifactRoot": str(output), "task": task_text(),
                "expected": encoded(phases[-1]), "expectedPhases": [encoded(files) for files in phases],
                "phaseCount": 6, "requestedChangesPerModel": 54, "models": []}
    models = [model for model in MODELS if not selected or model[0] in selected]
    for key, model in models:
        cwd, artifacts = temporary / key, output / key
        cwd.mkdir()
        artifacts.mkdir()
        initial = artifacts / "initial"
        initial.mkdir()
        for name, data in initial_files().items():
            (cwd / name).write_bytes(data)
            (initial / name).write_bytes(data)
        agent_dir = cwd / ".pi/agents"
        agent_dir.mkdir(parents=True)
        (agent_dir / "fixture-editor.md").write_text(agent_profile(extensions))
        profile = artifacts / "bash.sb"
        profile.write_text('(version 1)\n(allow default)\n(deny file-write* (require-not (subpath '
                           + json.dumps(str(cwd)) + ')))\n(allow file-write* (literal "/dev/null"))\n')
        manifest["models"].append({"key": key, "model": model, "cwd": str(cwd), "artifacts": str(artifacts),
            "bindings": {"hashread.test/1": {"artifacts": str(artifacts), "sandbox": str(profile), "captureFiles": NAMES}}})
    args = {"task": manifest["task"], "models": manifest["models"]}
    assert len(json.dumps(args, ensure_ascii=False).encode()) <= 16384
    path = output / "manifest.json"
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    print(path)


if __name__ == "__main__":
    main()

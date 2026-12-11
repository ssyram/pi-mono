#!/usr/bin/env python3
import base64
import datetime
import json
import tempfile
import uuid
from pathlib import Path
from workload import PROMPTS, expected_rounds, initial_files, seed_files

MODELS = [
    ("luna", "codex-002/gpt-6-luna:medium"),
    ("terra", "codex-002/gpt-6.1-terra:medium"),
    ("sol", "codex-002/gpt-6.1-sol:medium"),
    ("glm54", "zai-001-g-l/glm-5.4:medium"),
]


def agent_profile(extensions):
    return "\n".join([
        "---", "name: fixture-editor", "description: Edit synthetic fixtures in an isolated directory",
        "systemPromptMode: append", "inheritProjectContext: true", "inheritGlobalContext: true",
        "inheritSkills: false", "defaultProgress: false", "defaultContext: fresh",
        "tools: task, read, bash, edit, write, hash-read, hash-edits", "extensions:",
        *["  - " + str(path) for path in extensions], "---", "",
        "Create and start a task before using other tools; mark it done after completing the assignment. Complete the assigned file changes. Do not modify files outside the task's explicit scope. Return a short completion note.", "",
    ])


def main():
    scripts = Path(__file__).resolve().parent
    plugin = scripts.parent.parent
    tag = datetime.datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:4]
    output = plugin / ".pi" / ("subagent-test-" + tag)
    output.mkdir(mode=0o700)
    temporary = Path(tempfile.mkdtemp(prefix="pi-hash-subagents-")).resolve()
    extensions = [Path.home() / ".pi/agent/extensions/provider-profiles/index.ts", plugin / "extension.ts",
                  plugin.parent / "impression/extension.ts", scripts / "observer.ts"]
    agent = agent_profile(extensions)
    task = "仅修改当前目录中的 small.txt、ledger.txt、crlf.txt 三个合成文件；不要修改其他文件。按顺序完成以下四项，最后简短说明结果：\n\n"
    task += "\n\n".join(f"{i}. {prompt}" for i, prompt in enumerate(PROMPTS, 1))
    manifest = {"tag": tag, "temporaryRoot": str(temporary), "artifactRoot": str(output), "task": task,
                "expected": {name: base64.b64encode(data).decode() for name, data in expected_rounds()[-1].items()}, "models": []}
    for key, model in MODELS:
        cwd, artifacts = temporary / key, output / key
        cwd.mkdir()
        artifacts.mkdir()
        seed_files(cwd)
        agent_dir = cwd / ".pi/agents"
        agent_dir.mkdir(parents=True)
        (agent_dir / "fixture-editor.md").write_text(agent)
        profile = artifacts / "bash.sb"
        profile.write_text('(version 1)\n(allow default)\n(deny file-write* (require-not (subpath '
                           + json.dumps(str(cwd)) + ')))\n(allow file-write* (literal "/dev/null"))\n')
        manifest["models"].append({"key": key, "model": model, "cwd": str(cwd), "artifacts": str(artifacts),
                                   "bindings": {"hashread.test/1": {"artifacts": str(artifacts), "sandbox": str(profile)}}})
        initial = artifacts / "initial"
        initial.mkdir()
        for name, data in initial_files().items():
            (initial / name).write_bytes(data)
    path = output / "manifest.json"
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    print(path)


if __name__ == "__main__":
    main()

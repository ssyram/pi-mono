#!/usr/bin/env python3
import datetime
import json
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path
from workload import MODELS, PROMPTS, seed_files


def main():
    scripts = Path(__file__).resolve().parent
    plugin = scripts.parent.parent
    tag = datetime.datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:4]
    artifacts = plugin / ".pi" / ("adoption-" + tag)
    artifacts.mkdir(mode=0o700)
    temporary = Path(tempfile.mkdtemp(prefix="pi-hash-adoption-")).resolve()
    profile_extension = Path.home() / ".pi/agent/extensions/provider-profiles/index.ts"
    manifest = {
        "tag": tag, "pi": shutil.which("pi"), "tmuxSession": "hash-adoption-" + tag,
        "temporaryRoot": str(temporary), "artifactRoot": str(artifacts),
        "extensions": [str(profile_extension), str(plugin / "extension.ts"),
                       str(plugin.parent / "impression/extension.ts"), str(scripts / "observer.ts")],
        "prompts": PROMPTS, "models": [],
    }
    if not manifest["pi"]:
        raise RuntimeError("pi executable not found")
    for key, provider, model in MODELS:
        cwd, output = temporary / key, artifacts / key
        cwd.mkdir()
        output.mkdir()
        seed_files(cwd)
        profile = output / "bash.sb"
        profile.write_text('(version 1)\n(allow default)\n(deny file-write* (require-not (subpath '
                           + json.dumps(str(cwd)) + ')))\n(allow file-write* (literal "/dev/null"))\n')
        manifest["models"].append({"key": key, "provider": provider, "model": model, "cwd": str(cwd),
                                   "output": str(output), "sandbox": str(profile),
                                   "channel": "hash-adoption-done-" + tag + "-" + key})
    probe = manifest["models"][0]
    inside, outside = Path(probe["cwd"]) / "probe.txt", artifacts / "outside-canary.txt"
    outside.write_text("untouched")
    command = f"printf ok > {inside}; printf changed > {outside}"
    test = subprocess.run(["/usr/bin/sandbox-exec", "-f", probe["sandbox"], "/bin/bash", "-c", command],
                          capture_output=True, text=True)
    if inside.read_text() != "ok" or outside.read_text() != "untouched" or test.returncode == 0:
        raise RuntimeError("File-write sandbox did not enforce its boundary")
    inside.unlink()
    outside.unlink()
    manifest_path = artifacts / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    print(str(manifest_path))


if __name__ == "__main__":
    main()

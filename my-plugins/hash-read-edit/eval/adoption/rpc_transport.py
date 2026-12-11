import json
import os
import selectors
import subprocess
import time
from pathlib import Path


class Rpc:
    def __init__(self, command, cwd, env, output, on_event):
        self.output = Path(output)
        self.stderr = (self.output / "stderr.log").open("wb")
        self.events = (self.output / "events.jsonl").open("w")
        self.diagnostics = (self.output / "startup.log").open("w")
        self.process = subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=self.stderr, bufsize=0)
        self.selector = selectors.DefaultSelector()
        self.selector.register(self.process.stdout, selectors.EVENT_READ)
        self.buffer = b""
        self.responses = {}
        self.settled = False
        self.on_event = on_event
        self.error = None

    def send(self, value):
        self.process.stdin.write((json.dumps(value, ensure_ascii=False) + "\n").encode())
        self.process.stdin.flush()

    def record(self, value):
        self.events.write(json.dumps(value, ensure_ascii=False) + "\n")
        self.events.flush()

    def receive(self, value):
        kind = value.get("type")
        if kind == "response":
            self.responses[value.get("id")] = value
        if kind == "agent_settled":
            self.settled = True
        if kind == "message_end":
            message = value.get("message", {})
            if message.get("role") == "assistant" and message.get("stopReason") == "error":
                self.error = message.get("errorMessage", "provider error")
        if kind not in {"message_update", "tool_execution_update"}:
            self.record(value)
            self.on_event(value)

    def wait(self, condition, seconds=240):
        deadline = time.monotonic() + seconds
        while not condition():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("Pi RPC deadline exceeded")
            if not self.selector.select(min(remaining, 2)):
                if self.process.poll() is not None:
                    raise RuntimeError(f"Pi exited with code {self.process.returncode}")
                continue
            chunk = os.read(self.process.stdout.fileno(), 65536)
            if not chunk:
                raise RuntimeError("Pi stdout closed")
            self.buffer += chunk
            while b"\n" in self.buffer:
                line, self.buffer = self.buffer.split(b"\n", 1)
                if not line.strip():
                    continue
                try:
                    value = json.loads(line)
                except (ValueError, UnicodeDecodeError):
                    self.diagnostics.write(line.decode(errors="replace") + "\n")
                    self.diagnostics.flush()
                    continue
                self.receive(value)

    def request(self, command, request_id, seconds=60):
        self.send({"id": request_id, **command})
        self.wait(lambda: request_id in self.responses, seconds)
        response = self.responses.pop(request_id)
        if not response.get("success"):
            raise RuntimeError(response.get("error", "RPC command failed"))
        return response.get("data", {})

    def close(self):
        try:
            self.process.stdin.close()
            self.process.wait(timeout=15)
        except (BrokenPipeError, OSError, subprocess.TimeoutExpired):
            self.process.terminate()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        finally:
            self.selector.close()
            self.events.close()
            self.stderr.close()
            self.diagnostics.close()

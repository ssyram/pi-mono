import { spawn } from "node:child_process";

export function runUsagePanel(command: string, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(command, ["-p", "/usage"], {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    let stdout = "";
    let failure: Error | undefined;
    let escalation: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const kill = (kind: NodeJS.Signals) => {
      if (process.platform !== "win32" && child.pid) {
        try {
          process.kill(-child.pid, kind);
          return;
        } catch {}
      }
      if (child.exitCode === null && child.signalCode === null) child.kill(kind);
    };
    const cancel = (error: Error) => {
      if (settled || failure) return;
      failure = error;
      kill("SIGTERM");
      escalation = setTimeout(() => kill("SIGKILL"), 300);
      escalation.unref();
    };
    const abort = () => cancel(new Error("Claude usage query cancelled"));
    const timeout = setTimeout(() => cancel(new Error("Claude usage query timed out")), timeoutMs);
    timeout.unref();
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", chunk => {
      stdout = (stdout + chunk.toString()).slice(-65_536);
    });
    child.stderr.resume();
    child.on("error", error => {
      if (!failure) failure = error;
    });
    child.on("close", code => {
      settled = true;
      clearTimeout(timeout);
      if (escalation) clearTimeout(escalation);
      signal?.removeEventListener("abort", abort);
      if (failure) kill("SIGKILL");
      if (failure) reject(failure);
      else if (code === 0) resolve(stdout);
      else reject(new Error(`Claude usage query exited with code ${code}`));
    });
    if (signal?.aborted) abort();
  });
}

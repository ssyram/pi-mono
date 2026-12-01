import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { runUsagePanel } from "../src/run-usage-panel.ts";

async function fixture(body: string) {
  const root = await mkdtemp(join(tmpdir(), "usage-process-test-"));
  const path = join(root, "claude.mjs");
  await writeFile(path, `#!${process.execPath}\n${body}`, { mode: 0o700 });
  return { path, close: () => rm(root, { recursive: true, force: true }) };
}

async function recordedPid(path: string) {
  for (let n = 0; n < 200; n += 1) {
    try { return Number(await readFile(path + ".pid", "utf8")); }
    catch { await delay(10); }
  }
  throw new Error("fake usage process did not start");
}

function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch { return false; }
}

const stubborn = `import fs from 'node:fs';
process.on('SIGTERM',()=>{});
fs.writeFileSync(process.argv[1]+'.pid',String(process.pid));
setInterval(()=>{},1000);`;

test("usage panel completes and preserves stdout", async () => {
  const f = await fixture(`if(process.argv.slice(2).join(' ')!=='-p /usage')process.exit(2);
console.log('Current session: 2% used');`);
  try {
    assert.equal(await runUsagePanel(f.path, 1000), "Current session: 2% used\n");
  } finally { await f.close(); }
});

test("cancelled usage query reaps a child that ignores SIGTERM", async () => {
  const f = await fixture(stubborn);
  let pid: number | undefined;
  try {
    const abort = new AbortController();
    const query = runUsagePanel(f.path, 5000, abort.signal);
    pid = await recordedPid(f.path);
    const rejected = assert.rejects(query, /cancelled/);
    abort.abort();
    await rejected;
    assert.equal(alive(pid), false);
  } finally {
    if (pid && alive(pid)) process.kill(pid, "SIGKILL");
    await f.close();
  }
});

test("deadline reaps a child that ignores SIGTERM", async () => {
  const f = await fixture(stubborn);
  let pid: number | undefined;
  try {
    const query = runUsagePanel(f.path, 600);
    const rejected = assert.rejects(query, /timed out/);
    pid = await recordedPid(f.path);
    await rejected;
    assert.equal(alive(pid), false);
  } finally {
    if (pid && alive(pid)) process.kill(pid, "SIGKILL");
    await f.close();
  }
});

test("already-aborted query does not spawn a process", async () => {
  const abort = new AbortController();
  abort.abort();
  assert.throws(() => runUsagePanel("/nonexistent/claude", 1000, abort.signal), { name: "AbortError" });
});

test("missing executable rejects without waiting for the deadline", async () => {
  await assert.rejects(runUsagePanel("/nonexistent/claude", 5000));
});

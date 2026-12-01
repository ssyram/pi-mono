import { appendFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { HcSessionRecord } from "./hc-session-record.ts";

/** Steered input only enters the transcript when the next request is built;
 * observers waiting on the delivery need it on disk immediately. `meta` rides
 * the delivery's durable part metadata (the agent_notification facts). */
export function recordInboxSidecar(record: HcSessionRecord, text: string, meta?: Record<string, unknown>): void {
	if (!record.sessionFile) return;
	void appendFile(join(dirname(record.sessionFile), "inbox.jsonl"), JSON.stringify({ text, ts: Date.now(), ...(meta ? { meta } : {}) }) + "\n").catch(() => {});
}

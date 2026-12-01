import assert from "node:assert/strict";
import test from "node:test";
import { beginHcRun, endHcRun, endedHcRun, outcomeOfHcRun } from "../src/subagents/hc-run-record.ts";
import { describeHcRunLine, describeHcTarget, formatHcClock, formatHcInstant } from "../src/subagents/hc-run-text.ts";

test("beginHcRun numbers from the previous record and closes an open leftover as lost", () => {
	const first = beginHcRun(undefined, 1000, { kind: "user" });
	assert.deepEqual({ ...first }, { number: 1, started_at: 1000, woken_by: { kind: "user" } });
	const cutOff = beginHcRun(first, 2000, { kind: "system" });
	assert.equal(cutOff.number, 2);
	assert.deepEqual(cutOff.previous, { number: 1, ended_at: 2000, outcome: "lost" });
	assert.equal(endedHcRun(first), undefined, "the source record was open, so it has no end of its own");
});

test("endHcRun closes only an open record; a closed end carries number, instant and outcome", () => {
	const run = beginHcRun(undefined, 1000, { kind: "user" });
	const closed = endHcRun(run, 5000, "completed");
	assert.deepEqual(endedHcRun(closed!), { number: 1, ended_at: 5000, outcome: "completed" });
	assert.equal(endHcRun(closed!, 9000, "failed"), undefined, "already closed: nothing to close");
	assert.equal(outcomeOfHcRun("cancelled"), "stopped");
	assert.equal(outcomeOfHcRun("failed"), "failed");
});

test("formatHcInstant is ISO 8601 with the local offset; formatHcClock is its time part", () => {
	const instant = formatHcInstant(Date.UTC(2026, 10, 19, 12, 34, 56));
	assert.match(instant, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
	assert.equal(instant.slice(11, 19), formatHcClock(Date.UTC(2026, 10, 19, 12, 34, 56)));
});

test("describeHcRunLine renders the five run shapes", () => {
	const open = beginHcRun(undefined, 1000, { kind: "agent", session: "ses_parent" });
	assert.match(describeHcRunLine("running", open, "ses_parent"), /^1, started .+, woken by your message$/);
	assert.equal(describeHcRunLine("running", undefined, "ses_x"), "record not updated yet");
	assert.equal(describeHcRunLine("idle", undefined, "ses_x"), "none yet");
	const closed = endHcRun(open, 4000, "completed")!;
	assert.match(describeHcRunLine("idle", closed, "ses_x"), /^1, ended .+ \(completed\)$/);
	const cutOff = open;
	assert.match(describeHcRunLine("idle", cutOff, "ses_x"), /^1, started .+, cut off \(will be recorded as lost\)$/);
});

test("describeHcTarget renders the six message shapes", () => {
	assert.equal(describeHcTarget("ses_root", { name: undefined, run: undefined, child: false, status: "running", now: 0 }), "ses_root is running.");
	const named = describeHcTarget("w", { name: "worker", run: undefined, child: true, status: "idle", now: 0 });
	assert.equal(named, "w (worker) was idle; this message starts run 1 (sent 1970-01-01T00:00:00+00:00).");
	const openRun = beginHcRun(undefined, 0, { kind: "user" });
	assert.match(
		describeHcTarget("w", { name: undefined, run: openRun, child: true, status: "running", now: 0 }),
		/^w is in run 1 \(started .+\); it reads this at its next step\.$/,
	);
	const ended = endHcRun(openRun, 1500, "stopped")!;
	assert.match(
		describeHcTarget("w", { name: undefined, run: ended, child: true, status: "idle", now: 2000 }),
		/^w was idle; this message starts run 2 \(sent .+\)\.\nIts run 1 ended at .+ \(stopped\); no completion report exists for a stopped run\.$/,
	);
});

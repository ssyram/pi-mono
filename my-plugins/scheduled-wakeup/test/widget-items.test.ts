import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActiveTask } from "../src/v2/model.js";
import { formatLocalClock } from "../src/v2/format-timestamp.ts";
import {
	collectLoopWidgetItems,
	formatHeld,
	type LoopWidgetItem,
	loopWidgetLines,
	nextRunSegment,
} from "../src/loop-widget-items.ts";

function activeTask(
	id: string,
	nextRunAt: number,
	name?: string,
): ActiveTask {
	return {
		kind: "session",
		task: {
			definition: {
				id,
				scope: "session",
				prompt: "x",
				schedule: { kind: "interval", intervalMs: 60_000 },
				createdAt: 1,
				...(name !== undefined ? { name } : {}),
			},
			progress: { status: "active", nextRunAt, runCount: 0 },
		},
	};
}

test("queued counts annotate their own task and appear without an active schedule", () => {
	const items = collectLoopWidgetItems(
		[activeTask("recurring", 1000)],
		[],
		new Map([
			["recurring", { wakeUps: 1, noWakes: 2 }],
			["finished-once", { wakeUps: 0, noWakes: 1 }],
			["empty", { wakeUps: 0, noWakes: 0 }],
		]),
	);
	assert.deepEqual(
		items.map((item) => item.id),
		["finished-once", "recurring"],
	);
	assert.deepEqual(items[0]?.queued, { wakeUps: 0, noWakes: 1 });
	assert.deepEqual(items[0]?.pendingDelivery, { shouldWake: false });
	assert.deepEqual(items[1]?.queued, { wakeUps: 1, noWakes: 2 });
	assert.equal(items[1]?.pendingDelivery, undefined);
});

test("task lines carry the held token with zero parts omitted", () => {
	const items = collectLoopWidgetItems(
		[activeTask("recurring", 10_000, "poller"), activeTask("quiet", 20_000)],
		[],
		new Map([
			["recurring", { wakeUps: 2, noWakes: 1 }],
			["quiet", { wakeUps: 0, noWakes: 0 }],
			["wakes-only", { wakeUps: 3, noWakes: 0 }],
			["no-wakes-only", { wakeUps: 0, noWakes: 4 }],
		]),
	);
	const lines = loopWidgetLines(items, 200, 0);
	assert.match(lines[0] ?? "", /^wakes-only · SEND wake · held 3↑$/);
	assert.match(lines[1] ?? "", /^no-wakes-only · SEND no wake · held 4↓$/);
	assert.match(lines[2] ?? "", /^poller · recurring · WAIT 10s · every 1m · held 2↑1↓$/);
	assert.doesNotMatch(lines[3] ?? "", /held/);
});

test("formatHeld omits zero components and returns empty when both zero", () => {
	assert.equal(formatHeld(0, 0), "");
	assert.equal(formatHeld(1, 0), "held 1↑");
	assert.equal(formatHeld(0, 2), "held 2↓");
	assert.equal(formatHeld(3, 4), "held 3↑4↓");
});

test("width tiers shed full id, schedule, held, progress and name in order", () => {
	const now = 100_000;
	const rich: LoopWidgetItem = {
		id: "session:8b15d7f4-c97f-4299-82e9-aaf2700a6814",
		name: "rich",
		urgency: "steering",
		schedule: { kind: "interval", intervalMs: 120_000 },
		queued: { wakeUps: 2, noWakes: 1 },
		running: {
			id: "session:8b15d7f4-c97f-4299-82e9-aaf2700a6814",
			wakeUpId: "r1",
			startedAt: now - 12_000,
			budgetMs: 60_000,
			success: 0,
			completed: 0,
			total: 1,
			current: {
				cwd: "/w",
				path: "/Users/ssyram/workspace/ai-tools/pi-mono/scripts/rebuild-index.sh",
				params: ["--scope", "full tree"],
				timeoutSeconds: 60,
			},
		},
	};
	const line = (width: number): string => loopWidgetLines([rich], width, now)[0] ?? "";

	assert.equal(
		line(200),
		'rich · session:8b15d7f4-c97f-4299-82e9-aaf2700a6814 · RUN 12s/1m 0/0/1 · every 2m · ⚡ · held 2↑1↓ · /Users/ssyram/workspace/ai-tools/pi-mono/scripts/rebuild-index.sh "--scope" "full tree"',
	);

	const wide = line(160);
	assert.match(wide, /rich · 8b15d7f4 ·/);
	assert.match(wide, /rebuild-index\.sh "--scope" "full tree"/);
	assert.ok(!wide.includes("aaf2700a6814"), `full id should be shed at 160, got: ${wide}`);
	assert.ok(wide.endsWith("…"), `expected loss marker, got: ${wide}`);

	const medium = line(100);
	assert.match(medium, /rebuild-index\.sh \(2 args\)/);
	assert.ok(!medium.includes("/Users/"), `command full should be shed at 100, got: ${medium}`);
	assert.ok(medium.includes("every 2m") && medium.includes("held"), `schedule and held survive at 100, got: ${medium}`);

	const shed = line(48);
	assert.match(shed, /RUN 12s\/1m 0\/0\/1/);
	assert.ok(!shed.includes("held") && !shed.includes("every"), `held and schedule should be shed at 48, got: ${shed}`);

	const minimal = line(32);
	assert.match(minimal, /^rich · 8b15d7f4 · RUN 12s · ⚡ …$/);

	const narrow = line(24);
	assert.match(narrow, /^rich · RUN 12s · ⚡ …$/);
	assert.ok(!narrow.includes("8b15d7f4"), `id should be shed at 24, got: ${narrow}`);

	const tiny = line(16);
	assert.match(tiny, /^RUN 12s · ⚡ …$/);
});


test("next-run segment shows the earliest countdown even while running", () => {
	const now = Date.now();
	assert.equal(nextRunSegment([], now), "");
	assert.equal(
		nextRunSegment([{ id: "a", nextRunAt: now + 90_000 }], now),
		" · next 1m30s",
	);
	assert.equal(
		nextRunSegment(
			[
				{ id: "a", nextRunAt: now + 90_000 },
				{ id: "b", nextRunAt: now + 30_000 },
			],
			now,
		),
		" · next 30s",
	);
	assert.equal(
		nextRunSegment([{ id: "a", nextRunAt: now - 5_000 }], now),
		"",
	);
	assert.equal(
		nextRunSegment(
			[
				{ id: "a", nextRunAt: now + 60_000 },
				{ id: "run", running: { id: "run", wakeUpId: "r1", startedAt: 0, success: 0, completed: 0, total: 1 } },
			],
			now,
		),
		" · next 1m",
	);
	assert.equal(
		nextRunSegment(
			[
				{ id: "a", nextRunAt: now + 60_000, pausedRemaining: 30_000 },
				{ id: "b" },
			],
			now,
		),
		"",
	);
});

test("unnamed tasks keep the prefixed short id as identity through every tier", () => {
	const now = 100_000;
	const item: LoopWidgetItem = {
		id: "session:80d1e46f-1724-42ef-a8fb-8abab60c6740",
		schedule: { kind: "interval", intervalMs: 120_000 },
		queued: { wakeUps: 1, noWakes: 0 },
		running: {
			id: "x",
			wakeUpId: "r1",
			startedAt: now - 12_000,
			budgetMs: 60_000,
			success: 0,
			completed: 0,
			total: 1,
			current: {
				cwd: "/w",
				path: "/Users/ssyram/workspace/ai-tools/pi-mono/scripts/rebuild-index.sh",
				params: [],
				timeoutSeconds: 60,
			},
		},
	};
	const line = (width: number): string => loopWidgetLines([item], width, now)[0] ?? "";
	assert.equal(
		line(200),
		"session:80d1e46f-1724-42ef-a8fb-8abab60c6740 · RUN 12s/1m 0/0/1 · every 2m · held 1↑ · /Users/ssyram/workspace/ai-tools/pi-mono/scripts/rebuild-index.sh",
	);
	assert.ok(!line(200).includes("…"), "nothing shed on wide terminals");
	assert.match(line(80), /^session:80d1e46f · RUN 12s\/1m 0\/0\/1 · every 2m · held 1↑ · rebuild-index\.sh …$/);
	assert.match(line(40), /^session:80d1e46f · RUN 12s\/1m 0\/0\/1 …$/);
	assert.equal(line(28), "session:80d1e46f · RUN 12s …");
	assert.equal(line(0), "");
});

test("ids with short bodies are never abbreviated", () => {
	const now = 100_000;
	const item: LoopWidgetItem = {
		id: "session:recurring",
		name: "poller",
		schedule: { kind: "interval", intervalMs: 60_000 },
		nextRunAt: now + 10_000,
	};
	assert.equal(
		loopWidgetLines([item], 200, now)[0],
		"poller · session:recurring · WAIT 10s · every 1m",
	);
	assert.equal(
		loopWidgetLines([item], 40, now)[0],
		"poller · session:recurring · WAIT 10s …",
	);
});

test("RUN timing sheds progress before budget and ends minimal", () => {
	const now = 100_000;
	const rich: LoopWidgetItem = {
		id: "session:8b15d7f4-c97f-4299-82e9-aaf2700a6814",
		name: "rich",
		urgency: "steering",
		schedule: { kind: "interval", intervalMs: 120_000 },
		queued: { wakeUps: 2, noWakes: 1 },
		running: {
			id: "x",
			wakeUpId: "r1",
			startedAt: now - 12_000,
			budgetMs: 60_000,
			success: 0,
			completed: 0,
			total: 1,
			current: {
				cwd: "/w",
				path: "/Users/ssyram/workspace/ai-tools/pi-mono/scripts/rebuild-index.sh",
				params: ["--scope", "full tree"],
				timeoutSeconds: 60,
			},
		},
	};
	const line = (width: number): string => loopWidgetLines([rich], width, now)[0] ?? "";
	assert.match(line(48), /RUN 12s\/1m 0\/0\/1/);
	assert.match(line(40), /RUN 12s\/1m(?! 0)/);
	assert.ok(!line(40).includes("0/0/1"), `progress shed at 40, got: ${line(40)}`);
	assert.match(line(32), /RUN 12s(?!\/)/);
	assert.ok(!line(32).includes("/1m"), `budget shed at 32, got: ${line(32)}`);
});

test("once schedules render a local clock hint and the onceReady mark", () => {
	const now = 100_000;
	const runAt = now + 60_000;
	const item: LoopWidgetItem = {
		id: "session:45b652fe-2673-4438-92c9-27ddf3e912d0",
		name: "once",
		urgency: "onceReady",
		schedule: { kind: "once", runAt },
		nextRunAt: runAt,
	};
	const expected = `once · session:45b652fe-2673-4438-92c9-27ddf3e912d0 · WAIT 1m · at ${formatLocalClock(runAt)} · ‼`;
	assert.equal(loopWidgetLines([item], 120, now)[0], expected);
});

test("waiting without a next run renders WAIT - and Finishing sheds like any command", () => {
	const now = 100_000;
	const stalled: LoopWidgetItem = { id: "x1", name: "stalled" };
	assert.equal(loopWidgetLines([stalled], 60, now)[0], "stalled · x1 · WAIT -");

	const finishing: LoopWidgetItem = {
		id: "session:9f1c2d3e-44af-4bb0-9c1d-2a3b4c5d6e7f",
		name: "between",
		running: {
			id: "x",
			wakeUpId: "r2",
			startedAt: now - 5_000,
			success: 2,
			completed: 2,
			total: 2,
		},
	};
	assert.equal(
		loopWidgetLines([finishing], 120, now)[0],
		"between · session:9f1c2d3e-44af-4bb0-9c1d-2a3b4c5d6e7f · RUN 5s 2/2/2 · Finishing",
	);
	assert.equal(
		loopWidgetLines([finishing], 40, now)[0],
		"between · 9f1c2d3e · RUN 5s 2/2/2 …",
	);
});

test("HOLD lines keep the urgency mark to the narrowest tier", () => {
	const now = 100_000;
	const item: LoopWidgetItem = {
		id: "session:11112222-3333-4444-5555-666677778888",
		name: "halted",
		urgency: "steering",
		schedule: { kind: "interval", intervalMs: 300_000 },
		pausedRemaining: 120_000,
		queued: { wakeUps: 0, noWakes: 2 },
	};
	assert.equal(
		loopWidgetLines([item], 120, now)[0],
		"halted · session:11112222-3333-4444-5555-666677778888 · HOLD 2m left · every 5m · ⚡ · held 2↓",
	);
	assert.equal(loopWidgetLines([item], 40, now)[0], "halted · 11112222 · HOLD 2m left · ⚡ …");
});

test("items sort running first, then pending delivery, then by earliest next run", () => {
	const now = 100_000;
	const items = collectLoopWidgetItems(
		[activeTask("later", now + 120_000), activeTask("sooner", now + 30_000)],
		[
			{
				id: "later",
				wakeUpId: "r1",
				startedAt: now,
				success: 0,
				completed: 0,
				total: 1,
			},
		],
		new Map([["gone", { wakeUps: 0, noWakes: 1 }]]),
	);
	assert.deepEqual(
		items.map((item) => item.id),
		["later", "gone", "sooner"],
	);
});

test("overdue targets render no countdown instead of a frozen zero", () => {
	const now = 100_000;
	const overdue: LoopWidgetItem = {
		id: "session:80d1e46f-1724-42ef-a8fb-8abab60c6740",
		name: "held-up",
		urgency: "steering",
		schedule: { kind: "interval", intervalMs: 120_000 },
		nextRunAt: now - 5_000,
		queued: { wakeUps: 2, noWakes: 0 },
	};
	assert.equal(nextRunSegment([overdue], now), "");
	assert.equal(
		loopWidgetLines([overdue], 120, now)[0],
		"held-up · session:80d1e46f-1724-42ef-a8fb-8abab60c6740 · WAIT · every 2m · ⚡ · held 2↑",
	);

	const mixed: LoopWidgetItem = {
		id: "later",
		nextRunAt: now + 60_000,
	};
	assert.equal(nextRunSegment([overdue, mixed], now), "");
	assert.equal(nextRunSegment([mixed], now), " · next 1m");

	const zeroRemaining: LoopWidgetItem = {
		id: "session:11112222-3333-4444-5555-666677778888",
		name: "halted",
		pausedRemaining: 0,
	};
	assert.equal(loopWidgetLines([zeroRemaining], 80, now)[0], "halted · session:11112222-3333-4444-5555-666677778888 · HOLD");
});

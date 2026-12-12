import { basename } from "node:path";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { formatDuration } from "./format-duration.js";
import type { DeliveryStatus, RunningTask } from "./task-dispatcher.js";
import type { ActiveTask, TaskSchedule } from "./v2/model.js";
import type { DeliveryUrgency, TaskContent } from "./v2/task-content.js";
import { formatLocalClock } from "./v2/format-timestamp.ts";

export type LoopWidgetItem = {
	id: string;
	name?: string | undefined;
	nextRunAt?: number | undefined;
	running?: RunningTask | undefined;
	queued?: { wakeUps: number; noWakes: number } | undefined;
	pendingDelivery?: { shouldWake: boolean } | undefined;
	pausedRemaining?: number | undefined;
	scope?: string | undefined;
	schedule?: TaskSchedule | undefined;
	runs?: number | undefined;
	content?: TaskContent | undefined;
	urgency?: DeliveryUrgency | undefined;
};

export function formatHeld(wakeUps: number, noWakes: number): string {
	if (wakeUps > 0 && noWakes > 0) return `held ${wakeUps}↑${noWakes}↓`;
	if (wakeUps > 0) return `held ${wakeUps}↑`;
	if (noWakes > 0) return `held ${noWakes}↓`;
	return "";
}

export function urgencyMark(urgency: DeliveryUrgency | undefined): string {
	if (urgency === "steering") return "⚡";
	if (urgency === "onceReady") return "‼";
	return "";
}

export function collectLoopWidgetItems(
	active: readonly ActiveTask[],
	running: readonly RunningTask[],
	deliveryStatus: ReadonlyMap<string, DeliveryStatus> = new Map(),
): LoopWidgetItem[] {
	const items = new Map<string, LoopWidgetItem>();
	for (const entry of active) {
		const progress =
			entry.kind === "session" ? entry.task.progress : entry.registration.progress;
		const id = entry.kind === "session" ? entry.task.definition.id : entry.registration.id;
		const name = entry.kind === "session" ? entry.task.definition.name : entry.definition?.name;
		const definition =
			entry.kind === "session" ? entry.task.definition : entry.definition;
		if (progress.status !== "active") continue;
		items.set(id, {
			id,
			name,
			content: definition,
			urgency: definition?.urgency,
			nextRunAt: progress.nextRunAt,
			...(progress.suspendedAt !== undefined
				? { pausedRemaining: Math.max(0, progress.nextRunAt - progress.suspendedAt) }
				: {}),
			scope: entry.kind === "session"
				? entry.task.definition.scope
				: entry.registration.reference.scope,
			schedule: definition?.schedule,
			runs: progress.runCount,
		});
	}
	for (const entry of running)
		items.set(entry.id, { ...items.get(entry.id), id: entry.id, running: entry });
	for (const [id, counts] of deliveryStatus) {
		if (counts.wakeUps <= 0 && counts.noWakes <= 0) continue;
		const existing = items.get(id);
		const queued = { wakeUps: counts.wakeUps, noWakes: counts.noWakes };
		items.set(id, {
			...existing,
			id,
			queued,
			...(existing?.running === undefined && existing?.nextRunAt === undefined
				? { pendingDelivery: { shouldWake: counts.wakeUps > 0 } }
				: {}),
		});
	}
	return [...items.values()].sort(
		(a, b) =>
			Number(Boolean(b.running)) - Number(Boolean(a.running)) ||
			Number(Boolean(b.pendingDelivery)) - Number(Boolean(a.pendingDelivery)) ||
			(a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity),
	);
}

/** Earliest upcoming run countdown; running items no longer suppress it,
 * and an overdue target renders nothing (there is no countdown to show). */
export function nextRunSegment(
	items: readonly LoopWidgetItem[],
	now = Date.now(),
): string {
	let earliest: number | undefined;
	for (const item of items) {
		if (item.nextRunAt === undefined || item.pausedRemaining !== undefined)
			continue;
		if (earliest === undefined || item.nextRunAt < earliest)
			earliest = item.nextRunAt;
	}
	if (earliest === undefined || earliest <= now) return "";
	return ` · next ${formatDuration(earliest - now)}`;
}

export function loopWidgetLines(
	items: readonly LoopWidgetItem[],
	width: number,
	now = Date.now(),
): string[] {
	return items.map((item) =>
		truncateToWidth(composeItemLine(item, now, width).replace(/\p{Cc}/gu, " "), width),
	);
}

/** One display unit in a widget line; empty units are never pushed. */
type SegmentKey =
	| "name"
	| "id"
	| "state"
	| "schedule"
	| "mark"
	| "held"
	| "command";
type Segment = { key: SegmentKey; text: string };
type Step = { key: SegmentKey; text?: string };

/**
 * Width-adaptive composition: start fully expanded, then apply downgrade
 * steps (full→short replacement, then drops) from least valuable upwards
 * until the line fits. Short forms (hex id, basename) occupy a higher tier
 * than their full forms, so they survive much narrower widths. A trailing
 * "…" marks that information was shed.
 */
function composeItemLine(item: LoopWidgetItem, now: number, width: number): string {
	const forms = itemForms(item, now);
	const segments: Segment[] = [];
	for (const [key, text] of forms.initial)
		if (text !== "") segments.push({ key, text });
	let degraded = false;
	for (const step of forms.steps) {
		if (lineWidth(segments) + (degraded ? 2 : 0) <= width) break;
		if (applyStep(segments, step)) degraded = true;
	}
	const body = segments.map((segment) => segment.text).join(" · ");
	return degraded ? `${body} …` : body;
}

function applyStep(segments: Segment[], step: Step): boolean {
	const index = segments.findIndex((segment) => segment.key === step.key);
	if (index === -1) return false;
	if (step.text === undefined) {
		segments.splice(index, 1);
		return true;
	}
	const segment = segments[index]!;
	if (segment.text === step.text) return false;
	segment.text = step.text;
	return true;
}

function lineWidth(segments: readonly Segment[]): number {
	let total = 0;
	for (const segment of segments) {
		total += visibleWidth(segment.text) + (total === 0 ? 0 : 3);
	}
	return total;
}

function itemForms(item: LoopWidgetItem, now: number): {
	initial: ReadonlyArray<readonly [SegmentKey, string]>;
	steps: readonly Step[];
} {
	const named = item.name !== undefined;
	const initial: Array<readonly [SegmentKey, string]> = [];
	if (item.name !== undefined) initial.push(["name", item.name]);
	initial.push(["id", item.id]);

	let stateNoProgress: string | undefined;
	let stateMinimal: string | undefined;
	let command: { full: string; short: string } | undefined;
	if (item.running) {
		const { success, completed, total, current, startedAt, budgetMs } = item.running;
		const elapsed = formatDuration(Math.max(0, now - startedAt));
		const budget = budgetMs === undefined ? "" : `/${formatDuration(budgetMs)}`;
		stateNoProgress = `RUN ${elapsed}${budget}`;
		stateMinimal = `RUN ${elapsed}`;
		initial.push(["state", `RUN ${elapsed}${budget} ${success}/${completed}/${total}`]);
		if (current !== undefined) {
			const params = current.params.map((param) => JSON.stringify(param)).join(" ");
			command = {
				full: `${current.path}${params === "" ? "" : ` ${params}`}`,
				short: basenameCommand(current),
			};
		} else {
			command = { full: "Finishing", short: "Finishing" };
		}
	} else if (item.pendingDelivery !== undefined && item.nextRunAt === undefined) {
		initial.push(["state", `SEND ${item.pendingDelivery.shouldWake ? "wake" : "no wake"}`]);
	} else if (item.pausedRemaining !== undefined) {
		const left =
			item.pausedRemaining > 0
				? ` ${formatDuration(item.pausedRemaining)} left`
				: "";
		initial.push(["state", `HOLD${left}`]);
	} else {
		const remaining =
			item.nextRunAt === undefined
				? " -"
				: item.nextRunAt > now
					? ` ${formatDuration(Math.ceil((item.nextRunAt - now) / 1000) * 1000)}`
					: "";
		initial.push(["state", `WAIT${remaining}`]);
	}

	const schedule = scheduleHint(item.schedule);
	if (schedule !== "") initial.push(["schedule", schedule]);
	const mark = urgencyMark(item.urgency);
	if (mark !== "") initial.push(["mark", mark]);
	const held =
		item.queued === undefined ? "" : formatHeld(item.queued.wakeUps, item.queued.noWakes);
	if (held !== "") initial.push(["held", held]);
	if (command !== undefined) initial.push(["command", command.full]);

	const steps: Step[] = [];
	steps.push({ key: "id", text: shortId(item.id, named) });
	if (command !== undefined) steps.push({ key: "command", text: command.short });
	steps.push({ key: "schedule" });
	if (command !== undefined) steps.push({ key: "command" });
	steps.push({ key: "held" });
	if (stateNoProgress !== undefined) steps.push({ key: "state", text: stateNoProgress });
	if (stateMinimal !== undefined) steps.push({ key: "state", text: stateMinimal });
	if (named) steps.push({ key: "id" });
	steps.push({ key: "name" });
	return { initial, steps };
}

/** `session:8b15d7f4-…` → `8b15d7f4` (named) or `session:8b15d7f4` (identity). */
function shortId(id: string, named: boolean): string {
	const sep = id.indexOf(":");
	const prefix = sep === -1 ? "" : id.slice(0, sep + 1);
	const body = sep === -1 ? id : id.slice(sep + 1);
	if (body.length <= 12) return id;
	return named ? body.slice(0, 8) : `${prefix}${body.slice(0, 8)}`;
}

function basenameCommand(current: { path: string; params: readonly string[] }): string {
	return `${basename(current.path)}${current.params.length > 0 ? ` (${current.params.length} args)` : ""}`;
}

function scheduleHint(schedule: TaskSchedule | undefined): string {
	if (schedule === undefined) return "";
	if (schedule.kind === "interval")
		return `every ${formatDuration(schedule.intervalMs)}`;
	return `at ${formatLocalClock(schedule.runAt)}`;
}

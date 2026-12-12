import { formatDuration } from "../format-duration.js";
import {
	collectLoopWidgetItems,
	type LoopWidgetItem,
} from "../loop-widget-items.js";
import type { RunningTask } from "../task-dispatcher.js";
import { formatLocalClock } from "./format-timestamp.js";
import type { ActiveTask, SharedDefinition, TaskSchedule } from "./model.js";
import type { TaskContent } from "./task-content.js";

export function describeSchedule(schedule: TaskSchedule): string {
	if (schedule.kind === "interval")
		return `every ${formatDuration(schedule.intervalMs)}`;
	return `once at ${formatLocalClock(schedule.runAt)}`;
}

export function formatActiveTasks(
	active: readonly ActiveTask[],
	running: readonly RunningTask[] = [],
	deliveryStatus: ReadonlyMap<string, { wakeUps: number; noWakes: number }> = new Map(),
	now: number = Date.now(),
): string {
	const items = collectLoopWidgetItems(active, running, deliveryStatus);
	if (items.length === 0) return "No active scheduled wakeups.";
	return items.map((item) => formatItemBlock(item, now)).join("\n\n");
}

export function formatAvailableDefinitions(
	definitions: readonly SharedDefinition[],
): string {
	if (definitions.length === 0) return "No available shared definitions.";
	return definitions
		.map((definition) =>
			[
				`${label(definition.id, definition.name)} | ${definition.scope} | ${describeSchedule(definition.schedule)} | urgency ${definition.urgency ?? "-"}`,
				...formatContentLines(definition),
			].join("\n"),
		)
		.join("\n\n");
}

function formatItemBlock(item: LoopWidgetItem, now: number): string {
	const identity = item.name === undefined ? item.id : `${item.name} [${item.id}]`;
	const schedule = item.schedule === undefined ? "-" : describeSchedule(item.schedule);
	const held = item.queued === undefined ? "held -" : `held ${heldVerbose(item.queued)}`;
	const header =
		`${identity} | ${item.scope ?? "-"} | ${schedule} | ${describeState(item, now)} | ` +
		`runs ${item.runs ?? 0} | urgency ${item.urgency ?? "-"} | ${held}`;
	return [header, ...(item.content === undefined ? [] : formatContentLines(item.content))].join(
		"\n",
	);
}

function describeState(item: LoopWidgetItem, now: number): string {
	if (item.running !== undefined) {
		const { success, completed, total, startedAt, budgetMs } = item.running;
		const elapsed = formatDuration(Math.max(0, now - startedAt));
		const budget = budgetMs === undefined ? "" : `/${formatDuration(budgetMs)}`;
		return `RUN ${elapsed}${budget} ${success}/${completed}/${total}`;
	}
	if (item.pendingDelivery !== undefined && item.nextRunAt === undefined)
		return `SEND ${item.pendingDelivery.shouldWake ? "wake" : "no wake"}`;
	if (item.pausedRemaining !== undefined)
		return item.pausedRemaining > 0
			? `HOLD ${formatDuration(item.pausedRemaining)} left`
			: "HOLD";
	if (item.nextRunAt === undefined) return "-";
	if (item.nextRunAt <= now) return `next ${formatLocalClock(item.nextRunAt)}`;
	return `next ${formatLocalClock(item.nextRunAt)} (in ${formatDuration(item.nextRunAt - now)})`;
}

function heldVerbose(queued: { wakeUps: number; noWakes: number }): string {
	const parts: string[] = [];
	if (queued.wakeUps > 0) parts.push(`${queued.wakeUps} wake`);
	if (queued.noWakes > 0) parts.push(`${queued.noWakes} no-wake`);
	return parts.join(", ");
}

function formatContentLines(content: TaskContent): string[] {
	const lines = [`  include-timestamp: ${content.includeTimestamp === true}`];
	if (content.scriptTask === undefined) {
		lines.push("  prompt:");
		lines.push(...indentLines(content.prompt));
		return lines;
	}
	const { wakeUp, scripts } = content.scriptTask;
	if (wakeUp.kind === "never") {
		lines.push("  wake-up: never");
	} else {
		const mode =
			wakeUp.kind === "always" ? "always" : `on-error (${wakeUp.aggregation})`;
		lines.push(`  wake-up: ${mode}`);
		lines.push("  wake-up prompt:");
		lines.push(...indentLines(wakeUp.prompt));
	}
	lines.push("  scripts:");
	scripts.forEach((script, index) => {
		const params = script.params
			.map((param) => JSON.stringify(param))
			.join(" ");
		const timeout =
			script.timeoutSeconds === null ? "none" : `${script.timeoutSeconds}s`;
		lines.push(
			`    ${index + 1}/${scripts.length}: cwd=${script.cwd} path=${script.path} params=[${params}] timeout=${timeout}`,
		);
	});
	return lines;
}

function indentLines(text: string): string[] {
	return text.split("\n").map((line) => `    ${line}`);
}

function label(id: string, name: string | undefined): string {
	return name === undefined ? id : `${name} [${id}]`;
}

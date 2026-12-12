import { formatDuration } from "../format-duration.ts";
import type { TaskRun } from "./task-spec.js";

export function renderTaskRun(run: TaskRun, expanded: boolean): string {
	const stats =
		run.results.length === 0
			? "prompt"
			: `${run.successCount}/${run.results.length} OK`;
	const wake = run.shouldWake ? "wake" : "no wake";
	const duration =
		run.durationMs === undefined ? "" : ` · ${formatDuration(run.durationMs)}`;
	const label = `Loop · ${run.wakeUpId} · ${stats} · ${wake}${duration}`;
	return expanded ? `${label}\n${run.content}` : label;
}

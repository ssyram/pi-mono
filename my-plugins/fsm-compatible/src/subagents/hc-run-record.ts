/** HC AgentRun parity (agent-management/run.ts): the run record of a
 * subagent, opened at each fresh start and closed with an outcome. */
export type HcRunOutcome = "completed" | "failed" | "stopped" | "lost";

export interface HcRunEnd {
	readonly number: number;
	readonly ended_at: number;
	readonly outcome: HcRunOutcome;
}

export type HcWakeSource =
	| { readonly kind: "user" }
	| { readonly kind: "system" }
	| { readonly kind: "agent"; readonly session: string; readonly name?: string; readonly agent?: string };

export interface HcRunRecord {
	readonly number: number;
	readonly started_at: number;
	readonly woken_by: HcWakeSource;
	readonly ended_at?: number;
	readonly outcome?: HcRunOutcome;
	readonly previous?: HcRunEnd;
}

/** The end of a closed record, or undefined while it is open. */
export function endedHcRun(run: HcRunRecord): HcRunEnd | undefined {
	if (run.ended_at === undefined || run.outcome === undefined) return undefined;
	return { number: run.number, ended_at: run.ended_at, outcome: run.outcome };
}

/** A fresh start over an open record is a leftover — the process died or the
 * end write failed — and it is closed as lost here, so two runs never share a
 * number. The prior closed end rides along as `previous`. */
export function beginHcRun(previous: HcRunRecord | undefined, now: number, wokenBy: HcWakeSource): HcRunRecord {
	const last = previous === undefined
		? undefined
		: endedHcRun(previous) ?? { number: previous.number, ended_at: now, outcome: "lost" as const };
	return {
		number: (previous?.number ?? 0) + 1,
		started_at: now,
		woken_by: wokenBy,
		...(last ? { previous: last } : {}),
	};
}

/** The record closed with this outcome, or undefined when nothing is open. */
export function endHcRun(current: HcRunRecord | undefined, now: number, outcome: HcRunOutcome): HcRunRecord | undefined {
	if (!current || current.ended_at !== undefined) return undefined;
	return { ...current, ended_at: now, outcome };
}

/** classifyExit's kinds as the record's outcomes; `lost` only comes from begin. */
export function outcomeOfHcRun(kind: "completed" | "failed" | "cancelled"): HcRunOutcome {
	return kind === "cancelled" ? "stopped" : kind;
}

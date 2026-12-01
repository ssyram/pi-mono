import { escapeAgentField } from "./hc-agent-message.ts";
import { endedHcRun, type HcRunRecord, type HcWakeSource } from "./hc-run-record.ts";

function pad(value: number): string {
	return String(value).padStart(2, "0");
}

/** ISO 8601 with the local offset, AgentRun.formatInstant parity. */
export function formatHcInstant(ms: number): string {
	const date = new Date(ms);
	const offset = -date.getTimezoneOffset();
	const sign = offset < 0 ? "-" : "+";
	const abs = Math.abs(offset);
	const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	return `${day}T${formatHcClock(ms)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** `HH:MM:SS`, local time — the short form the summary suffix uses. */
export function formatHcClock(ms: number): string {
	const date = new Date(ms);
	return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** The run's start or end, whichever is later — the activity a row sorts by. */
export function activityOfHcRun(run: HcRunRecord): number {
	return Math.max(run.started_at, run.ended_at ?? 0);
}

/** The wake source as the session `viewer` reads it (run.ts describeSource). */
export function describeHcSource(source: HcWakeSource, viewer: string): string {
	if (source.kind === "user") return "user";
	if (source.kind === "system") return "system";
	if (source.session === viewer) return "your message";
	if (source.name !== undefined) return escapeAgentField(source.name);
	return source.session === undefined ? "agent" : escapeAgentField(source.session);
}

/** The five shapes of the run line, by state and record (agent.ts runLine). */
export function describeHcRunLine(state: "running" | "idle", run: HcRunRecord | undefined, viewer: string): string {
	if (state === "running") {
		if (run && run.ended_at === undefined) {
			return `${run.number}, started ${formatHcInstant(run.started_at)}, woken by ${describeHcSource(run.woken_by, viewer)}`;
		}
		return "record not updated yet";
	}
	if (!run) return "none yet";
	const ended = endedHcRun(run);
	if (ended) return `${run.number}, ended ${formatHcInstant(ended.ended_at)} (${ended.outcome})`;
	return `${run.number}, started ${formatHcInstant(run.started_at)}, cut off (will be recorded as lost)`;
}

/** What an agent_send message walks into, in six shapes (agent.ts describeTarget). */
export function describeHcTarget(target: string, state: {
	name: string | undefined;
	run: HcRunRecord | undefined;
	child: boolean;
	status: "running" | "idle";
	now: number;
}): string {
	const who = state.name !== undefined ? `${target} (${escapeAgentField(state.name)})` : target;
	if (!state.child) return state.status === "running" ? `${who} is running.` : `${who} is idle.`;
	const run = state.run;
	if (state.status === "running") {
		if (run && run.ended_at === undefined) {
			return `${who} is in run ${run.number} (started ${formatHcInstant(run.started_at)}); it reads this at its next step.`;
		}
		return `${who} is running (its run record is not updated yet); it reads this at its next step.`;
	}
	const sent = formatHcInstant(state.now);
	if (!run) return `${who} was idle; this message starts run 1 (sent ${sent}).`;
	const ended = endedHcRun(run);
	if (!ended) {
		return `${who} was idle; its run ${run.number} was cut off (started ${formatHcInstant(run.started_at)}) and will be recorded as lost; this message starts run ${run.number + 1} (sent ${sent}).`;
	}
	const last = `Its run ${ended.number} ended at ${formatHcInstant(ended.ended_at)} (${ended.outcome})`;
	const report = ended.outcome === "stopped"
		? "no completion report exists for a stopped run."
		: ended.outcome === "lost"
			? "it was cut off and has no report."
			: "that report reaches you as a separate message.";
	return `${who} was idle; this message starts run ${run.number + 1} (sent ${sent}).\n${last}; ${report}`;
}

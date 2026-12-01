import { escapeAgentField } from "./hc-agent-message.ts";
import { activityOfHcRun, describeHcRunLine, describeHcTarget, formatHcInstant } from "./hc-run-text.ts";
import type { HcAgentMember, HcAgentRelation, HcAgentStarted, HcAgentTargetState, HcStopOutcome, HcToolOutput } from "./hc-agent-types.ts";

export function formatAgentStarted(info: HcAgentStarted): HcToolOutput {
	const lines: string[] = [
		`Started ${info.agentType} agent${info.name ? ` "${info.name}"` : ""}.`,
		`session_id: ${info.sessionId}`,
	];
	if (info.name) {
		lines.push(`name: ${info.name}`);
	}
	lines.push(`working directory: ${info.workdir.path}`);
	if (info.workdir.note) {
		lines.push(`note: ${info.workdir.note}`);
	}
	lines.push(
		"",
		"It is running in the background. Its result will arrive as a message when it finishes.",
	);
	return {
		title: info.description,
		metadata: { parentSessionId: info.parentSessionId, sessionId: info.sessionId, model: info.model },
		output: lines.join("\n"),
	};
}

export interface HcListFilters {
	readonly status?: "running" | "idle";
	readonly relation?: HcAgentRelation;
	readonly query?: string;
	readonly limit?: number;
}

const DEFAULT_LIST_LIMIT = 50;

function compareIds(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

/** Step S23: filter, count, sort, cut — the count is of the whole match, so a
 * cut list says how much it left out. The query matches the name and the
 * title, never the type. */
export function formatAgentList(members: readonly HcAgentMember[], filters: HcListFilters = {}): HcToolOutput {
	const query = filters.query?.toLowerCase();
	const matched = members.filter((member) =>
		(filters.status === undefined || member.status === filters.status)
		&& (filters.relation === undefined || member.relation === filters.relation)
		&& (query === undefined
			|| (member.name ?? "").toLowerCase().includes(query)
			|| member.title.toLowerCase().includes(query)));
	const running = matched.filter((member) => member.status === "running").length;
	const shown = matched
		.toSorted((a, b) => {
			if ((a.relation === "self") !== (b.relation === "self")) return a.relation === "self" ? -1 : 1;
			if ((a.status === "running") !== (b.status === "running")) return a.status === "running" ? -1 : 1;
			return (b.run ? activityOfHcRun(b.run) : b.time_created) - (a.run ? activityOfHcRun(a.run) : a.time_created)
				|| compareIds(a.session_id, b.session_id);
		})
		.slice(0, filters.limit ?? DEFAULT_LIST_LIMIT);
	const rows = shown.map((member) => [
		member.session_id,
		escapeAgentField(member.name ?? ""),
		escapeAgentField(member.agent_type ?? ""),
		member.relation,
		member.status,
		member.run ? String(member.run.number) : "",
		member.run ? formatHcInstant(activityOfHcRun(member.run)) : "",
		escapeAgentField(member.title),
		escapeAgentField(member.workdir?.path ?? ""),
	].join("\t"));
	return {
		title: "agents",
		metadata: { count: rows.length },
		output: [
			"session_id\tname\tagent_type\trelation\tstatus\trun\tlast\ttitle\tworkdir",
			...rows,
			"",
			`showing ${rows.length} of ${matched.length} (${running} running, ${matched.length - running} idle)`,
			"session_id always works as a target. A name is shorter but is not guaranteed unique; when two rows share one, use the session_id.",
		].join("\n"),
	};
}

export function formatAgentStatus(target: string, member: HcAgentMember, viewer: string): HcToolOutput {
	const state = member.relation === "self" ? "running" : member.status;
	const last = state === "running" && member.lastStepAt !== undefined ? [`last step: ${formatHcInstant(member.lastStepAt)}`] : [];
	const runLines = member.parent_id === undefined ? last : [
		`run: ${describeHcRunLine(state, member.run, viewer)}`,
		...(member.run?.previous
			? [`previous run: ${member.run.previous.number}, ended ${formatHcInstant(member.run.previous.ended_at)} (${member.run.previous.outcome})`]
			: []),
		...last,
	];
	return {
		title: target,
		metadata: { target: member.session_id },
		output: [
			`session_id: ${member.session_id}`,
			`name: ${escapeAgentField(member.name ?? "")}`,
			`agent_type: ${escapeAgentField(member.agent_type ?? "")}`,
			`relation: ${member.relation}`,
			`status: ${state}`,
			...runLines,
			`workdir: ${escapeAgentField(member.workdir?.path ?? "")}`,
		].join("\n"),
	};
}

export function formatAgentSent(titleTarget: string, resolved: string, state: HcAgentTargetState | undefined): HcToolOutput {
	return {
		title: titleTarget,
		metadata: { target: resolved },
		output: [
			...(state ? [describeHcTarget(resolved, { ...state, now: Date.now() })] : []),
			`Accepted for ${resolved}.`,
			"This is a one-way message: this call did not wait for it, and delivery is not guaranteed to have been processed.",
			"If the target is your own subagent, you will be told how it stopped; otherwise, if you need a response, wait for the target to send one back.",
		].join("\n"),
	};
}

export function formatAgentStopped(titleTarget: string, outcome: HcStopOutcome): HcToolOutput {
	const lines: string[] = [
		`Stopped ${outcome.stopped.length} Agent(s): ${outcome.stopped.join(", ")}`,
		"A stop was performed on each; that does not mean each was running at the time.",
	];
	if (outcome.failed.length > 0) {
		lines.push("", "Failed:");
		for (const item of outcome.failed) {
			lines.push(`- ${item.session_id}: ${item.reason}`);
		}
	}
	lines.push("", "Their sessions and history are intact and can be resumed with agent_send.");
	return {
		title: titleTarget,
		metadata: { stopped: outcome.stopped.length, failed: outcome.failed.length },
		output: lines.join("\n"),
	};
}

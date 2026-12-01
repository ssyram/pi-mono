import { HcAgentDomainError } from "./hc-agent-errors.ts";
import { renderAgentMessage } from "./hc-agent-message.ts";
import { resolveAgentTarget } from "./hc-agent-tree.ts";
import { deliverCrossTree, type CrossTreeRegistry } from "./hc-session-registry.ts";
import type { HcAgentRuntimeServices } from "./hc-agent-services.ts";
import type { HcAgentTargetState } from "./hc-agent-types.ts";
import type { HcWakeSource } from "./hc-run-record.ts";

export interface HcAgentSendInput {
	readonly caller: string;
	readonly target: string;
	readonly message: string;
}

export interface HcAgentSendResult {
	readonly resolved: string;
	readonly state: HcAgentTargetState | undefined;
	readonly wake: HcWakeSource | undefined;
}

/** HC reads the whole instance store, so a cross-tree send still describes
 * its target: the owning tree's bridge carries the roster row (name, parent)
 * and the live status. Best-effort — a bridge that cannot answer leaves the
 * receipt without the describe line, never without the message. */
async function crossTreeState(crossTree: CrossTreeRegistry, resolved: string): Promise<HcAgentTargetState | undefined> {
	const entry = await crossTree.lookup(resolved).catch(() => undefined);
	if (!entry) return undefined;
	const authorization = `Basic ${Buffer.from(`opencode:${entry.bridgePassword}`).toString("base64")}`;
	const base = entry.bridgeUrl.replace(/\/$/, "");
	try {
		const [rosterReply, statusReply] = await Promise.all([
			fetch(`${base}/session`, { headers: { authorization } }),
			fetch(`${base}/session/status`, { headers: { authorization } }),
		]);
		if (!rosterReply.ok || !statusReply.ok) return undefined;
		const rows = await rosterReply.json() as { id: string; parentID?: string | null; name?: string }[];
		const row = rows.find((item) => item.id === resolved);
		if (!row) return undefined;
		const statuses = await statusReply.json() as Record<string, { type?: string }>;
		const status = statuses[resolved]?.type;
		return {
			name: row.name,
			run: undefined,
			child: row.parentID != null,
			status: status === "busy" || status === "retry" ? "running" : "idle",
		};
	} catch {
		return undefined;
	}
}

function targetState(services: HcAgentRuntimeServices, resolved: string): HcAgentTargetState | undefined {
	const record = services.directory.find(resolved);
	if (!record) return undefined;
	const running = record.session_id === services.root.rootSessionId
		? (services.rootBusy?.() ?? false)
		: record.status === "busy" || record.status === "retry";
	return {
		name: record.name,
		run: record.run,
		child: record.parent_id !== undefined,
		status: running ? "running" : "idle",
	};
}

/**
 * HC AgentInbox.deliver: resolve in the caller's neighbourhood, refuse self,
 * take the target's own identity, and hand the rendered message to async
 * delivery. Accepted means scheduled, nothing more. The receipt describes what
 * the message walks into, read before delivery (agent.ts describeTarget).
 */
export async function sendHcAgent(services: HcAgentRuntimeServices, input: HcAgentSendInput): Promise<HcAgentSendResult> {
	const resolved = resolveAgentTarget({
		caller: input.caller,
		value: input.target,
		scope: "neighbor",
		sessions: services.directory.toAgentSessions(),
	});
	if (resolved === input.caller) throw HcAgentDomainError.selfDelivery();
	const caller = services.directory.get(input.caller);
	// Cross-tree targets are absent here by design; find (not get) so the
	// cross-tree branch below can take over instead of throwing.
	const target = services.directory.find(resolved);
	const state = targetState(services, resolved);
	const wake: HcWakeSource | undefined = caller
		? { kind: "agent", session: caller.session_id, ...(caller.name !== undefined ? { name: caller.name } : {}), ...(caller.agent_type !== undefined ? { agent: caller.agent_type } : {}) }
		: undefined;
	const rendered = renderAgentMessage({
		target: resolved,
		sender: caller.session_id,
		sender_name: caller.name,
		sender_agent: caller.agent_type,
		body: input.message,
	});
	if (!target) {
		if (!services.crossTree) throw HcAgentDomainError.agentNotFound(resolved);
		const crossState = await crossTreeState(services.crossTree, resolved);
		const outcome = await deliverCrossTree(services.crossTree, resolved, rendered);
		if (outcome === "unknown") throw HcAgentDomainError.agentNotFound(resolved);
		return { resolved, state: crossState ?? state, wake };
	}
	// Root-bound messages go to the root conversation (sendUserMessage), never
	// through the child-session host: the root record intentionally has no
	// child handle or session file.
	if (target.session_id === services.root.rootSessionId) {
		await services.deliverMessage({ target: resolved, sender: caller.session_id,
			sender_name: caller.name, sender_agent: caller.agent_type, body: input.message });
		return { resolved, state, wake };
	}
	// One inbox path for every target: the runtime's deliverRendered owns
	// handle-open and the run-record open on idle wakes.
	const delivered = await services.deliverRendered(resolved, rendered, wake ? { wake } : undefined);
	if (!delivered) throw HcAgentDomainError.agentNotFound(resolved);
	return { resolved, state, wake };
}

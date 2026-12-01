import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { HcAgentDomainError } from "./hc-agent-errors.ts";
import { hcAgentDescriptionLines } from "./hc-agent-definitions.ts";
import { AGENT_DESCRIPTION, LIST_DESCRIPTION, SEND_DESCRIPTION, STATUS_DESCRIPTION, STOP_DESCRIPTION } from "./hc-agent-descriptions.ts";
import { agentNeighborhood, resolveAgentTarget } from "./hc-agent-tree.ts";
import { formatAgentList, formatAgentSent, formatAgentStarted, formatAgentStatus, formatAgentStopped, type HcListFilters } from "./hc-agent-output.ts";
import { availableAgentTools } from "./hc-agent-toolset.ts";
import type { HcAgentToolName, HcToolOutput } from "./hc-agent-types.ts";
import type { HcAgentModel } from "./hc-agent-types.ts";
import { createHcAgent } from "./hc-agent-create.ts";
import { sendHcAgent } from "./hc-agent-send.ts";
import { stopHcAgent } from "./hc-agent-stop.ts";
import type { HcAgentRuntimeServices } from "./hc-agent-services.ts";

export interface HcAgentToolsOptions {
	readonly services: HcAgentRuntimeServices;
	readonly depth: number;
	readonly permitted: readonly string[] | undefined;
	readonly callerVariant: () => string;
}

function toolResult(output: HcToolOutput) {
	return {
		content: [{ type: "text" as const, text: output.output }],
		details: { title: output.title, metadata: output.metadata },
	};
}

/** HC domain failures are normal results with metadata={} and the error text, never isError. */
async function executeHcTool(title: string, run: () => Promise<HcToolOutput>) {
	try {
		return toolResult(await run());
	} catch (error) {
		if (error instanceof HcAgentDomainError) {
			return toolResult({ title, metadata: {}, output: error.message });
		}
		throw error;
	}
}

function callerModel(ctx: ExtensionToolContext): HcAgentModel {
	const model = ctx.model;
	if (!model) throw new Error("agent must be called from an assistant message");
	return { providerID: model.provider, modelID: model.id };
}

function callerId(ctx: ExtensionToolContext, services: HcAgentRuntimeServices): string {
	const hostId = ctx.sessionManager.getSessionId();
	if (hostId === services.root.sessionId) return services.root.rootSessionId;
	return services.directory.protocolIdOf(hostId) ?? hostId;
}

/** The HC model tools with their native schemas, descriptions, receipts, and domain errors. */
export function registerHcAgentTools(pi: ExtensionAPI, options: HcAgentToolsOptions): () => void {
	const services = options.services;
	let live = true;
	const guard = () => {
		if (!live) throw new Error("hc agent tools closed");
	};
	const active = new Set<HcAgentToolName>(availableAgentTools(options.depth, services.subagentDepth));
	const availableLines = hcAgentDescriptionLines(services.catalog, options.permitted);
	const agentToolDescription = `${AGENT_DESCRIPTION}\nAvailable agent types and the tools they have access to:\n${availableLines.join("\n")}`;
	if (active.has("agent")) {
		pi.registerTool({
			name: "agent",
			label: "agent",
			description: agentToolDescription,
			parameters: Type.Object({
				description: Type.String({ description: "A short (3-5 word) description of the task" }),
				prompt: Type.String({ description: "The task for the agent to perform" }),
				subagent_type: Type.String({ description: "The type of specialized agent to use for this task" }),
				name: Type.Optional(Type.String({ description: "Optional short name for this Agent, used to address it later with agent_send or agent_stop. Must not start with 'ses'. Names are a convenience: they are not guaranteed unique, and an ambiguous name is refused rather than guessed." })),
				cwd: Type.Optional(Type.String({ description: "Working directory for this Agent. To have it continue work in an existing directory or worktree, pass that path here. When omitted a NEW working directory is created and the Agent is told to use it -- so a directory named only in the prompt will be contradicted by that instruction." })),
			}),
			async execute(_id, input, signal, _update, ctx) {
				guard();
				signal?.throwIfAborted();
				return executeHcTool(input.description, async () => {
					const started = await createHcAgent(services, {
						caller: callerId(ctx, services),
						description: input.description,
						prompt: input.prompt,
						subagent_type: input.subagent_type,
						name: input.name || undefined,
						cwd: input.cwd || undefined,
						callerModel: callerModel(ctx),
						callerVariant: options.callerVariant(),
					});
					return formatAgentStarted(started);
				});
			},
		});
	}
	if (active.has("agent_list")) {
		pi.registerTool({
			name: "agent_list",
			label: "agent_list",
			description: LIST_DESCRIPTION,
			parameters: Type.Object({
				status: Type.Optional(Type.Union([Type.Literal("running"), Type.Literal("idle")], { description: "Only agents in this state" })),
				relation: Type.Optional(Type.Union([Type.Literal("self"), Type.Literal("parent"), Type.Literal("child"), Type.Literal("sibling")], { description: "Only agents in this relation to you" })),
				query: Type.Optional(Type.String({ description: "Only agents whose name or title contains this text, case-insensitively; the agent type is not searched" })),
				limit: Type.Optional(Type.Integer({ minimum: 1, description: "At most this many rows; 50 when omitted" })),
			}),
			async execute(_id, input, _signal, _update, ctx) {
				guard();
				return executeHcTool("agents", async () => {
					const caller = callerId(ctx, services);
					const members = agentNeighborhood(caller, services.directory.toAgentSessions())
					.map((member) => member.relation === "self" ? { ...member, status: "running" as const } : member);
					const filters: HcListFilters = {
						...(input.status ? { status: input.status } : {}),
						...(input.relation ? { relation: input.relation } : {}),
						...(input.query !== undefined && input.query !== "" ? { query: input.query } : {}),
						...(typeof input.limit === "number" ? { limit: input.limit } : {}),
					};
					return formatAgentList(members, filters);
				});
			},
		});
	}
	if (active.has("agent_status")) {
		pi.registerTool({
			name: "agent_status",
			label: "agent_status",
			description: STATUS_DESCRIPTION,
			parameters: Type.Object({
				target: Type.String({ description: "The session_id of the Agent, or the name of one of your neighbours" }),
			}),
			async execute(_id, input, _signal, _update, ctx) {
				guard();
				return executeHcTool(input.target, async () => {
					const caller = callerId(ctx, services);
					const resolved = resolveAgentTarget({ caller, value: input.target, scope: "neighbor", sessions: services.directory.toAgentSessions() });
					const member = agentNeighborhood(caller, services.directory.toAgentSessions())
					.find((item) => item.session_id === resolved);
					if (!member) {
						throw new HcAgentDomainError("NotANeighbour", `${resolved} is not one of your neighbours; only yourself, your parent, your direct children and your siblings can be looked up.`);
					}
					return formatAgentStatus(input.target, member, caller);
				});
			},
		});
	}
	if (active.has("agent_send")) {
		pi.registerTool({
			name: "agent_send",
			label: "agent_send",
			description: SEND_DESCRIPTION,
			parameters: Type.Object({
				target: Type.String({ description: "The session_id of the Agent to message, or the name of one of your neighbours" }),
				message: Type.String({ description: "The message to deliver" }),
			}),
			async execute(_id, input, signal, _update, ctx) {
				guard();
				signal?.throwIfAborted();
				return executeHcTool(input.target, async () => {
					const accepted = await sendHcAgent(services, { caller: callerId(ctx, services), target: input.target, message: input.message }).catch((error) => {
						if (process.env.FSM_DUAL_DEBUG) console.error("[hc-send-failed]", input.target, error instanceof Error ? error.stack : error);
						throw error;
					});
					return formatAgentSent(input.target, accepted.resolved, accepted.state);
				});
			},
		});
	}
	if (active.has("agent_stop")) {
		pi.registerTool({
			name: "agent_stop",
			label: "agent_stop",
			description: STOP_DESCRIPTION,
			parameters: Type.Object({
				target: Type.String({ description: "The session_id of the Agent to stop, or the name of one of your direct children" }),
			}),
			async execute(_id, input, signal, _update, ctx) {
				guard();
				signal?.throwIfAborted();
				return executeHcTool(input.target, async () => {
					const outcome = await stopHcAgent(services, { caller: callerId(ctx, services), target: input.target });
					return formatAgentStopped(input.target, outcome);
				});
			},
		});
	}
	return () => {
		live = false;
	};
}

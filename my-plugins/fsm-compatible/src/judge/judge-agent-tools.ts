import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import type { CaptureTurn } from "./capture-turn.ts";
import { createJudgeFileTools, type JudgeToolResult } from "./judge-file-tools.ts";
import { loadHcToolSchemas } from "../tools/hc-native-surface.ts";
import type { JudgeToolPolicy } from "./judge-tool-policy.ts";

function toToolResult(resolved: JudgeToolResult): { content: { type: "text"; text: string }[]; isError?: boolean; details?: unknown } {
	return { content: [{ type: "text", text: resolved.content }], ...(resolved.isError ? { isError: true } : {}),
		...(resolved.details !== undefined ? { details: resolved.details } : {}) };
}

function simpleTool(
	name: string,
	schema: object,
	description: string | undefined,
	run: (input: unknown, signal?: AbortSignal) => JudgeToolResult | Promise<JudgeToolResult>,
): AgentTool {
	return {
		name,
		label: name,
		...(description !== undefined ? { description } : {}),
		parameters: schema as never,
		// Step P3: wrappers carry the per-turn policy; execution stays within the judge cwd rules.
		async execute(_id: string, params: unknown, signal?: AbortSignal) {
			return toToolResult(await run(params, signal));
		},
	} as unknown as AgentTool;
}

const READ = Type.Object({ filePath: Type.String(), offset: Type.Optional(Type.Number()), limit: Type.Optional(Type.Number()) });
const GREP = Type.Object({ pattern: Type.String(), path: Type.Optional(Type.String()), include: Type.Optional(Type.String()) });
const GLOB = Type.Object({ pattern: Type.String(), path: Type.Optional(Type.String()) });
const BASH = Type.Object({ command: Type.String(), timeout: Type.Optional(Type.Number()), workdir: Type.Optional(Type.String()) });
const EDIT = Type.Object({ filePath: Type.String(), oldString: Type.String(), newString: Type.String(), replaceAll: Type.Optional(Type.Boolean()) });

export function structuredOutputSystemSuffix(schema: Record<string, unknown>): string {
	return `Your StructuredOutput tool input must exactly match this JSON schema:\n${JSON.stringify(schema)}`;
}

const STRUCTURED_OUTPUT_DESCRIPTION = "Use this tool to return your final response in the requested structured format.\n\nIMPORTANT:\n- You MUST call this tool exactly once at the end of your response\n- The input must be valid JSON matching the required schema\n- Complete all necessary research and tool calls BEFORE calling this tool\n- This tool provides your final answer - no further actions are taken after calling it";

// HC's sub-agent surface: the wire definitions are the host's snapshot
// (description + parameters verbatim); the factories above stay executors.
// Loaded once per process so the builder stays synchronous under the
// queue-slot reservation in JudgeSessions.run.
const hcSchemas = await loadHcToolSchemas().catch(() => ({} as Record<string, { description: string; parameters: object }>));

export function buildJudgeAgentTools(cwd: string, policy: JudgeToolPolicy, turn: CaptureTurn, schema: Record<string, unknown>): AgentTool[] {
	const files = createJudgeFileTools(cwd, policy.externalDirectory);
	const hc = (name: string) => hcSchemas[name];
	const tools: AgentTool[] = [];
	if (policy.allowed.has("read")) tools.push(simpleTool("read", hc("read")?.parameters ?? READ, hc("read")?.description, (input, signal) => files.read(input, signal)));
	if (policy.allowed.has("grep")) tools.push(simpleTool("grep", hc("grep")?.parameters ?? GREP, hc("grep")?.description, (input, signal) => files.grep(input, signal)));
	if (policy.allowed.has("glob")) tools.push(simpleTool("glob", hc("glob")?.parameters ?? GLOB, hc("glob")?.description, (input, signal) => files.glob(input, signal)));
	if (policy.allowed.has("bash")) tools.push(simpleTool("bash", hc("bash")?.parameters ?? BASH, hc("bash")?.description, (input, signal) => files.bash(input, signal)));
	if (policy.allowed.has("edit")) tools.push(simpleTool("edit", hc("edit")?.parameters ?? EDIT, hc("edit")?.description, (input, signal) => files.edit(input, signal)));
	tools.push({
		name: "StructuredOutput",
		label: "StructuredOutput",
		description: STRUCTURED_OUTPUT_DESCRIPTION,
		parameters: structuredClone(schema) as never,
		async execute(toolCallId: string, params: unknown) {
			const outcome = turn.capture(toolCallId, (params ?? {}) as Record<string, unknown>);
			return { content: [{ type: "text", text: outcome.content }], ...(outcome.kind === "invalid" ? { isError: true } : { terminate: true }) };
		},
	} as unknown as AgentTool);
	return tools;
}

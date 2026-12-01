import type { HcAgentToolName } from "./hc-agent-types.ts";

/** agent_status is visible exactly when agent_list is (fmv3 agent.ts S24). */
export const HC_AGENT_TOOL_NAMES: readonly HcAgentToolName[] = ["agent", "agent_list", "agent_status", "agent_send", "agent_stop"];

export function availableAgentTools(depth: number, limit: number = 3): HcAgentToolName[] {
	return depth >= limit
		? ["agent_list", "agent_status", "agent_send"]
		: ["agent", "agent_list", "agent_status", "agent_send", "agent_stop"];
}

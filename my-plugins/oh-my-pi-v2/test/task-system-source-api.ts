// Existing built SDK contracts; execution metadata is separately checked against native AgentTool.
export type {
	ExtensionAPI,
	ExtensionContext,
	ToolCallEventResult,
	ToolDefinition,
	ToolRenderResultOptions,
} from "../../../packages/coding-agent/dist/core/extensions/types.js";
export type { SessionEntry } from "../../../packages/coding-agent/dist/core/session-manager.js";
export type { Theme } from "../../../packages/coding-agent/dist/modes/interactive/theme/theme.js";
export { getAgentDir } from "../../../packages/coding-agent/src/config.ts";

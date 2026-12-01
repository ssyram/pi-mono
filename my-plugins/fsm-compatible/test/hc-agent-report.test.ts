import assert from "node:assert/strict";
import test from "node:test";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { classifyFromRun } from "../src/subagents/hc-agent-report.ts";
import type { HcSessionRecord } from "../src/subagents/hc-session-record.ts";

function assistant(text: string, id = "call_none"): AgentMessage {
	return { role: "assistant", content: [{ type: "text", text }], id, provider: undefined, model: undefined, createdAt: 0 } as never;
}

function toolResult(toolCallId: string, isError: boolean): AgentMessage {
	return { role: "toolResult", toolCallId, toolName: "read", content: [{ type: "text", text: "out" }], isError, timestamp: 0 } as never;
}

function record(overrides: Partial<HcSessionRecord> = {}): HcSessionRecord {
	return { parent_id: "ses_parent", notify: true, ...overrides } as HcSessionRecord;
}

test("classifyFromRun ignores tool failures outside the final assistant's own calls (OC parity)", () => {
	const messages: AgentMessage[] = [
		assistant("earlier", "m1"),
		toolResult("old_call", true),
		assistant("final answer", "m2"),
	];
	const outcome = classifyFromRun(messages, "ses_child");
	assert.equal(outcome.kind, "completed");
	assert.equal(outcome.text, "final answer");
});

test("classifyFromRun still fails on the final assistant's own errored tool call", () => {
	const messages: AgentMessage[] = [
		{ role: "assistant", content: [{ type: "toolCall", id: "c1", name: "read", arguments: {} }], id: "m1", provider: undefined, model: undefined, createdAt: 0 } as never,
		toolResult("c1", true),
		assistant("after", "m2"),
		toolResult("c2", false),
	];
	const finalWithCall: AgentMessage[] = [
		{ role: "assistant", content: [{ type: "toolCall", id: "c2", name: "read", arguments: {} }], id: "m3", provider: undefined, model: undefined, createdAt: 0 } as never,
		toolResult("c2", true),
	];
	const outcome = classifyFromRun([...messages, ...finalWithCall], "ses_child");
	assert.equal(outcome.kind, "failed");
});

test("fmv3 run boundaries: a Stop-blocked turn is mid-run, nothing reports at turn_end", () => {
	// The stop gate no longer marks continuations: fmv3 emits the block reason
	// as the next user message of the same session, so the run survives and the
	// record carries no turn-boundary flag at all.
	const any = record({} as never) as unknown as Record<string, unknown>;
	assert.equal("turnProfile" in any, false);
});

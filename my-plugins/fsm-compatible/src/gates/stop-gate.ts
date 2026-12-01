import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { appendFileSync } from "node:fs";
import { isAdmissionObject } from "../admission/parse-policy-input.ts";
import { HookAbortedError, type HookRunner, stopContinuationText } from "./hook-runner.ts";
import type { GateBinding } from "./permission-gate.ts";

const REVIEWER_WIDGET_KEY = "fsm-compatible-stop-reviewer";
const REVIEWER_FRAME_MS = 800;

/** Reviewer line frame: 1–3 dots cycling every 800ms (`.`, `..`, `...`). */
export function stopReviewerLine(startedAt: number, now: number): string {
	const frame = Math.floor(Math.max(0, now - startedAt) / REVIEWER_FRAME_MS) % 3;
	return `Stop Reviewer Is Running (Esc to stop)${".".repeat(frame + 1)}`;
}

/** Shows the animated reviewer line and routes Esc to `onEscape`; no-op without a UI. */
function mountReviewerUI(ctx: ExtensionContext, onEscape: () => void): () => void {
	const ui = (ctx as { ui?: Partial<ExtensionContext["ui"]> }).ui;
	if (!ui || typeof ui.setWidget !== "function" || typeof ui.onTerminalInput !== "function") return () => {};
	const started = Date.now();
	let tuiRef: { requestRender(): void } | undefined;
	const component = {
		render(_width: number): string[] {
			return [stopReviewerLine(started, Date.now())];
		},
		invalidate(): void {},
	};
	try {
		ui.setWidget(REVIEWER_WIDGET_KEY, (tui: unknown) => {
			tuiRef = tui as { requestRender(): void };
			return component;
		}, { placement: "belowEditor" });
	} catch { return () => {}; }
	const timer = setInterval(() => { tuiRef?.requestRender(); }, REVIEWER_FRAME_MS);
	timer.unref?.();
	const offInput = ui.onTerminalInput((data: string) => {
		if (data === "\x1b") { onEscape(); return { consume: true }; }
		return undefined;
	});
	return () => {
		clearInterval(timer);
		offInput();
		try { ui.setWidget!(REVIEWER_WIDGET_KEY, undefined); } catch { /* host gone */ }
	};
}

/** OC assistantTurnText: the text parts of the settled assistant turn, undefined when empty. */
export function lastAssistantText(messages: readonly AgentMessage[]): string | undefined {
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index] as { role?: string; content?: unknown };
		if (message?.role !== "assistant") continue;
		if (!Array.isArray(message.content)) return undefined;
		const text = message.content.filter((block): block is { type: "text"; text: string } =>
			isAdmissionObject(block) && block.type === "text" && typeof block.text === "string")
			.map((block) => block.text).join("\n").trim();
		return text.length > 0 ? text : undefined;
	}
	return undefined;
}

export interface StopGateDeps {
	/** Workdir handed to the hook as `cwd` (OC agentCwd). */
	cwd(): string;
	/** Hook child budget per Stop, ms. */
	hookTimeoutMs?: number;
}

// Dual-harness evidence: the exact hook verdict, so observation layers can verify it verbatim.
function dualStopLog(entry: Record<string, unknown>): void {
	const target = process.env.FSM_DUAL_STOP_LOG;
	if (!target) return;
	try {
		appendFileSync(target, JSON.stringify(entry) + "\n");
	} catch {
		/* best-effort evidence */
	}
}

/**
 * Native Stop adapter (OC `experimental.session.stop` dual): the settle callback
 * runs the real `mcp-server-fsm-hook stop|subagent-stop`; a block continues the
 * same turn with the hook's reason verbatim, anything else lets the host stop.
 */
export function installStopGate(pi: ExtensionAPI, hook: HookRunner, binding: () => GateBinding | undefined, deps: StopGateDeps): () => void {
	return pi.on("agent_before_settle", async (event, ctx) => {
		const current = binding();
		if (!current) return undefined;
		if (event.outcome !== "completed" || event.continue) return undefined;
		// Pending steering/follow-up means this boundary is not a stop: the queued
		// input starts the next turn regardless (OC N1 admits only a final answer).
		if ((event.context.pendingMessages?.length ?? 0) > 0) return undefined;
		const sub = current.agentId === "main" ? "stop" : "subagent-stop";
		const text = lastAssistantText(event.context.contextMessages);
		const payload = { session_id: current.sessionId, agent_id: current.agentId, last_assistant_message: text, cwd: deps.cwd() };
		const abort = new AbortController();
		const dismount = mountReviewerUI(ctx, () => abort.abort());
		let verdict;
		try {
			verdict = await hook.run(sub, payload, { ...(deps.hookTimeoutMs !== undefined ? { timeoutMs: deps.hookTimeoutMs } : {}), signal: abort.signal });
		} catch (error) {
			// OC: a voided judgment (user interrupt) and an unavailable hook both leave the host default (stop).
			if (!(error instanceof HookAbortedError)) ctx.ui.notify("FSM Stop hook did not complete; host default applies", "warning");
			return undefined;
		} finally { dismount(); }
		dualStopLog({ ...payload, decision: verdict.decision, reason: verdict.reason, reason_body: verdict.reasonBody,
			no_progress_count: verdict.noProgressCount, agent: sub });
		if (verdict.decision !== "block") return undefined;
		return { entries: [{ type: "custom_message" as const, customType: "fsm-compatible:stop",
			content: stopContinuationText(verdict), display: true }], continue: true };
	});
}

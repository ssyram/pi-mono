import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { DaemonReply, DaemonRequest, DaemonRequester } from "../src/broker/daemon-request.ts";
import { installPermissionGate } from "../src/gates/permission-gate.ts";
import { installStopGate, stopReviewerLine } from "../src/gates/stop-gate.ts";
import { decodeHookResult, HookAbortedError, type HookRunner } from "../src/gates/hook-runner.ts";

type Handler = (event: unknown, ctx: ExtensionContext) => unknown;

function fakePi() {
	const handlers = new Map<string, Handler>();
	const pi = { on(event: string, handler: Handler) { handlers.set(event, handler); return () => handlers.delete(event); } } as unknown as ExtensionAPI;
	return { pi, handlers };
}

function fakeCtx(): ExtensionContext {
	return { signal: undefined, ui: { notify: () => {} } } as unknown as ExtensionContext;
}

function requester(script: Record<string, unknown | Error>): { request: DaemonRequester; seen: string[]; bodies: unknown[] } {
	const seen: string[] = [];
	const bodies: unknown[] = [];
	const request: DaemonRequester = async (input): Promise<DaemonReply> => {
		seen.push(`${input.method} ${input.path}`);
		if (input.path === "/check-permission") bodies.push(input.body);
		const reply = script[`${input.method} ${input.path}`];
		if (reply instanceof Error) throw reply;
		return reply as DaemonReply;
	};
	return { request, seen, bodies };
}

const ok = (body: unknown): DaemonReply => ({ status: 200, body: { ok: true, ...(body as object) } });

test("permission gate maps allow/deny verbatim, fails closed, checks exactly once per call", async () => {
	const { pi, handlers } = fakePi();
	const { request, seen, bodies } = requester({ "POST /check-permission": ok({ allowed: true }) });
	let binding = { sessionId: "r", agentId: "main" };
	const off = installPermissionGate(pi, request, () => binding, 5000);
	const gate = handlers.get("tool_call")!;
	assert.deepEqual(await gate({ toolName: "read", input: { filePath: "/a" } }, fakeCtx()), undefined);
	assert.deepEqual(bodies, [{ session_id: "r", agent_id: "main", tool_name: "Read", tool_input: { file_path: "/a" } }]);
	const deniedRequest = requester({ "POST /check-permission": ok({ allowed: false, reason: "state blocks read" }) }).request;
	const { handlers: h2 } = fakePi();
	installPermissionGate(piAs(h2), deniedRequest, () => binding, 5000);
	const deniedGate = h2.get("tool_call")!;
	assert.deepEqual(await deniedGate({ toolName: "read", input: { path: "/a" } }, fakeCtx()),
		{ block: true, reason: "FSM 门禁：工具 Read 不允许使用。原因：state blocks read" });
	const broken = requester({ "POST /check-permission": new Error("down") }).request;
	const { handlers: h3 } = fakePi();
	installPermissionGate(piAs(h3), broken, () => binding, 5000);
	const brokenGate = h3.get("tool_call")!;
	const result = await brokenGate({ toolName: "bash", input: { command: "ls" } }, fakeCtx());
	assert.deepEqual(result, { block: true, reason: "FSM 门禁：check-permission 不可达，按 fail-close 拒绝。" });
	const fsmRequest = requester({}).request;
	const { handlers: h4 } = fakePi();
	installPermissionGate(piAs(h4), fsmRequest, () => binding, 5000);
	assert.equal(await h4.get("tool_call")!({ toolName: "mcp__fsm__fsm_get_state", input: {} }, fakeCtx()), undefined);
	const checks = seen.filter((entry) => entry === "POST /check-permission");
	assert.equal(checks.length, 1);
	assert.equal(seen.length - checks.length, 1, "exactly one best-effort gate move from the allowed verdict");
	binding = undefined as never;
	const notReady = await handlers.get("tool_call")!({ toolName: "read", input: {} }, fakeCtx());
	assert.deepEqual(notReady, { block: true, reason: "fsm-compatible runtime not ready" });
	off();
});

function piAs(handlers: Map<string, Handler>): ExtensionAPI {
	return { on(event: string, handler: Handler) { handlers.set(event, handler); return () => handlers.delete(event); } } as unknown as ExtensionAPI;
}

test("stop reviewer line cycles three dot frames every 800ms", () => {
	const t0 = 1_000_000;
	assert.equal(stopReviewerLine(t0, t0), "Stop Reviewer Is Running (Esc to stop).");
	assert.equal(stopReviewerLine(t0, t0 + 800), "Stop Reviewer Is Running (Esc to stop)..");
	assert.equal(stopReviewerLine(t0, t0 + 1_600), "Stop Reviewer Is Running (Esc to stop)...");
	assert.equal(stopReviewerLine(t0, t0 + 2_400), "Stop Reviewer Is Running (Esc to stop).", "cycle restarts");
});

test("repeated same-name permission checks use explicit root/child IDs without writing identity slots", async () => {
	for (const agentId of ["main", "child-1"]) {
		for (const allowed of [true, false]) {
			const seen: DaemonRequest[] = [];
			const request: DaemonRequester = async (input) => {
				seen.push(input);
				return input.path === "/check-permission"
					? { status: 200, body: { allowed, reason: "state denies write" } }
					: { status: 200, body: { ok: true } };
			};
			const { pi, handlers } = fakePi();
			installPermissionGate(pi, request, () => ({ sessionId: "r", agentId }), 5000);
			for (let index = 0; index < 3; index++) {
				assert.deepEqual(await handlers.get("tool_call")!({ toolName: "write", input: { filePath: "/a", content: "x" } }, fakeCtx()),
					allowed ? undefined : { block: true, reason: "FSM 门禁：工具 Write 不允许使用。原因：state denies write" });
			}
			const checks = seen.filter((input) => input.path === "/check-permission");
			assert.equal(checks.length, 3);
			for (const input of checks) {
				assert.equal(input.identity, undefined);
				assert.deepEqual(input.body, { session_id: "r", agent_id: agentId, tool_name: "Write", tool_input: { file_path: "/a", content: "x" } });
			}
			assert.equal(seen.some((input) => input.path === "/identity/acquire"), false);
		}
	}
});

test("hook result decoding follows the OC plugin: exit code is authoritative, JSON adds validated fields", () => {
	assert.deepEqual(decodeHookResult('{"decision":"block","reason":"R","reason_body":"B","no_progress_count":2}', 2),
		{ decision: "block", reason: "R", reasonBody: "B", noProgressCount: 2 });
	assert.deepEqual(decodeHookResult('{"decision":"block","reason":"R"}', 0), { decision: "allow" }, "mismatch keeps exit decision only");
	assert.deepEqual(decodeHookResult("garbage", 2), { decision: "block" });
	assert.throws(() => decodeHookResult("", 1));
});

function scriptedHook(verdict: Awaited<ReturnType<HookRunner["run"]>> | Error, calls: unknown[]): HookRunner {
	return { async run(sub, payload) { calls.push({ sub, payload }); if (verdict instanceof Error) throw verdict; return verdict; } };
}

const settle = (text: string) => ({ outcome: "completed", continue: false,
	context: { contextMessages: [{ role: "assistant", content: [{ type: "text", text }] }] } });

test("native Stop: block continues the turn with the hook reason verbatim; child uses subagent-stop", async () => {
	for (const agentId of ["main", "ses_child"]) {
		const { pi, handlers } = fakePi();
		const calls: unknown[] = [];
		installStopGate(pi, scriptedHook({ decision: "block", reason: "ENVELOPE" }, calls), () => ({ sessionId: "r", agentId }),
			{ cwd: () => "/w" });
		const out = await handlers.get("agent_before_settle")!(settle("done?"), fakeCtx()) as { continue: boolean; entries: { content: string }[] };
		assert.equal(out.continue, true);
		assert.equal(out.entries[0]!.content, "ENVELOPE");
		assert.deepEqual(calls, [{ sub: agentId === "main" ? "stop" : "subagent-stop",
			payload: { session_id: "r", agent_id: agentId, last_assistant_message: "done?", cwd: "/w" } }]);
	}
});

test("native Stop: allow, hook failure and user abort leave the host default", async () => {
	for (const verdict of [{ decision: "allow" as const }, new Error("spawn"), new HookAbortedError("x")]) {
		const { pi, handlers } = fakePi();
		installStopGate(pi, scriptedHook(verdict, []), () => ({ sessionId: "r", agentId: "main" }), { cwd: () => "/w" });
		assert.equal(await handlers.get("agent_before_settle")!(settle("x"), fakeCtx()), undefined);
	}
	const { pi, handlers } = fakePi();
	const calls: unknown[] = [];
	installStopGate(pi, scriptedHook({ decision: "block" }, calls), () => ({ sessionId: "r", agentId: "main" }), { cwd: () => "/w" });
	const gate = handlers.get("agent_before_settle")!;
	assert.equal(await gate({ ...settle("x"), outcome: "aborted" }, fakeCtx()), undefined);
	assert.equal(await gate({ ...settle("x"), context: { ...settle("x").context, pendingMessages: [{}] } }, fakeCtx()), undefined);
	assert.equal(calls.length, 0, "non-final boundaries never run the hook");
	const fallback = await gate(settle("x"), fakeCtx()) as { entries: { content: string }[] };
	assert.match(fallback.entries[0]!.content, /^⛔ FSM Stop：现在不能停。\n当前状态：未知/);
});

import { spawn } from "node:child_process";
import { isAdmissionObject } from "../admission/parse-policy-input.ts";

/** Mirrors of the OC plugin literals (use-fsm opencode-plugin/fsm-plugin.js); the hook owns the text. */
export const STOP_BLOCK_HEADER = "⛔ FSM Stop：现在不能停。";
export const DEFAULT_CONTINUE = "⛔ FSM Stop：现在不能停。\n当前状态：未知（本次未取得 FSM 状态）\n状态详情与可用迁移：调用 fsm_get_state。\n理由：Stop hook 未返回可用的理由，无法确认工作流可以停下。";
export const DEFAULT_HOOK_TIMEOUT_MS = 900_000;
const CLEANUP_GRACE_MS = 10_000;

export interface HookVerdict {
	readonly decision: "allow" | "block";
	readonly reason?: string;
	readonly reasonBody?: string;
	readonly noProgressCount?: number;
}

export class HookTransportError extends Error {}
export class HookAbortedError extends Error {}

export interface HookRunner {
	run(sub: string, payload: Record<string, unknown>, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<HookVerdict>;
}

/** Same argv/env/stdin contract as the OC plugin's runHook: `<hook> <sub> --emit json --agent-cli opencode`. */
export function createHookRunner(hookCommand: string, env: () => NodeJS.ProcessEnv): HookRunner {
	return {
		async run(sub, payload, options) {
			const { stdout, exitCode } = await spawnHook(hookCommand, [sub, "--emit", "json", "--agent-cli", "opencode"],
				JSON.stringify(payload), env(), options?.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS, options?.signal);
			return decodeHookResult(stdout, exitCode);
		},
	};
}

/** Port of the OC plugin's decodeHookResult: exit 0/2 is authoritative; JSON adds validated fields only. */
export function decodeHookResult(stdout: string, exitCode: number | null): HookVerdict {
	if (exitCode !== 0 && exitCode !== 2) throw new HookTransportError(`hook exit ${exitCode}`);
	const decision = exitCode === 0 ? "allow" : "block";
	let value: unknown;
	try { value = JSON.parse(stdout.trim()); } catch { return { decision }; }
	if (!isAdmissionObject(value) || value.decision !== decision) return { decision };
	const reason = typeof value.reason === "string" && value.reason.trim() !== "" ? value.reason : undefined;
	const reasonBody = typeof value.reason_body === "string" && value.reason_body.trim() !== "" ? value.reason_body : undefined;
	const count = Number.isSafeInteger(value.no_progress_count) && (value.no_progress_count as number) >= 0
		? value.no_progress_count as number : undefined;
	return { decision, ...(reason ? { reason } : {}), ...(reasonBody ? { reasonBody } : {}),
		...(count !== undefined ? { noProgressCount: count } : {}) };
}

/** OC stopContinuationText: the evaluator reason verbatim, the fixed envelope only when absent. */
export function stopContinuationText(verdict: HookVerdict): string {
	return verdict.reason ?? DEFAULT_CONTINUE;
}

function spawnHook(command: string, args: readonly string[], stdin: string, env: NodeJS.ProcessEnv,
	timeoutMs: number, signal?: AbortSignal): Promise<{ stdout: string; exitCode: number | null }> {
	if (signal?.aborted) return Promise.reject(new HookAbortedError("aborted"));
	return new Promise((resolve, reject) => {
		const child = spawn(command, [...args], { env, stdio: ["pipe", "pipe", "pipe"], shell: false });
		const chunks: Buffer[] = [];
		let settled = false;
		let killed: "timeout" | "abort" | undefined;
		const finish = (fn: () => void) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener("abort", onAbort); fn(); };
		const kill = (why: "timeout" | "abort") => {
			killed = why;
			child.kill("SIGTERM");
			setTimeout(() => child.kill("SIGKILL"), CLEANUP_GRACE_MS).unref();
		};
		const onAbort = () => kill("abort");
		const timer = setTimeout(() => kill("timeout"), timeoutMs);
		timer.unref();
		signal?.addEventListener("abort", onAbort, { once: true });
		child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
		child.stderr.resume();
		child.on("error", (error) => finish(() => reject(new HookTransportError(error.message))));
		child.on("close", (code) => finish(() => {
			if (killed === "abort") reject(new HookAbortedError("aborted"));
			else if (killed === "timeout") reject(new HookTransportError("hook timeout"));
			else resolve({ stdout: Buffer.concat(chunks).toString("utf8"), exitCode: code });
		}));
		child.stdin.on("error", () => { /* hook may exit before reading stdin */ });
		child.stdin.end(stdin);
	});
}

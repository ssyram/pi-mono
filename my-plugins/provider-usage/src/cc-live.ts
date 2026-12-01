/**
 * Live Claude Code subscription usage via `claude -p "/usage"` — a local
 * intercept in the Claude Code CLI: no model call, no quota use. The child
 * process inherits this process's environment, so it reaches Anthropic
 * through whatever proxy the environment provides.
 */
import { runUsagePanel } from "./run-usage-panel.ts";
import type { QueryResult } from "./usage-contract.ts";

export interface ClaudeUsageWindow {
	label: string;
	percent: number;
	resetsText?: string | undefined;
}

const WINDOW_LINE =
	/^(Current session|Current week(?: \([^)]+\))?): (\d+)% used(?: · resets (.+))?$/;

/** Parse the `/usage` panel text, collecting the window lines and ignoring
 * any other sections (e.g. "What's contributing to your usage?"). Returns
 * undefined when no window line is present (not logged in, or a CC build
 * without the intercept). */
export function parseClaudeUsageOutput(text: string): ClaudeUsageWindow[] | undefined {
	const windows: ClaudeUsageWindow[] = [];
	for (const rawLine of text.split(/\r?\n/)) {
		const match = WINDOW_LINE.exec(rawLine.trim());
		if (!match) continue;
		const scope = match[1] ?? "";
		const label =
			scope === "Current session"
				? "5h"
				: scope === "Current week" || scope === "Current week (all models)"
					? "7d"
					: scope.slice("Current week (".length, -1);
		windows.push({ label, percent: Number(match[2]), resetsText: match[3] });
	}
	return windows.length > 0 ? windows : undefined;
}

export function formatClaudeUsageWindows(windows: ClaudeUsageWindow[]): { text: string; compact: string } {
	const primary = windows.filter((window) => window.label === "5h" || window.label === "7d");
	const parts = (primary.length > 0 ? primary : windows).map((window) =>
		`${window.percent}%(${window.label}) used${window.resetsText ? `, resets ${window.resetsText}` : ""}`,
	);
	return {
		text: parts.join("\n"),
		compact: (primary.length > 0 ? primary : windows).map((window) => `${window.percent}%(${window.label})`).join(" "),
	};
}

/** Query live subscription windows. Returns undefined when unavailable so the
 * caller can fall back to session diagnostics. */
export async function queryClaudeCodeLive(signal: AbortSignal | undefined): Promise<QueryResult | undefined> {
	const command = process.env.PI_CLAUDE_CODE_COMMAND?.trim() || "claude";
	try {
		const stdout = await runUsagePanel(command, 15_000, signal);
		const windows = parseClaudeUsageOutput(stdout);
		if (!windows || windows.length === 0) return undefined;
		const formatted = formatClaudeUsageWindows(windows);
		return { kind: "available", text: formatted.text, compact: formatted.compact };
	} catch {
		return undefined;
	}
}

import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, relative, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function quote(text: string): string {
	return `'${text.replaceAll("'", "'\\''")}'`;
}

export default function observe(pi: ExtensionAPI): void {
	let artifacts = process.env.HASH_ADOPTION_ARTIFACTS;
	let profile = process.env.HASH_ADOPTION_SANDBOX;
	const captureFiles: string[] = [];
	if (!artifacts || !profile) {
		// Invocation-private subagent bindings are an external JSON boundary.
		const bindings: unknown = JSON.parse(process.env.PI_SUBAGENT_EXTENSION_BINDINGS ?? "{}");
		if (typeof bindings !== "object" || bindings === null || !("hashread.test/1" in bindings)) {
			throw new Error("Missing experiment bindings.");
		}
		const binding = bindings["hashread.test/1"];
		if (
			typeof binding !== "object" ||
			binding === null ||
			!("artifacts" in binding) ||
			!("sandbox" in binding) ||
			typeof binding.artifacts !== "string" ||
			typeof binding.sandbox !== "string"
		) {
			throw new Error("Invalid experiment bindings.");
		}
		artifacts = binding.artifacts;
		profile = binding.sandbox;
		if ("captureFiles" in binding) {
			const files: unknown = binding.captureFiles;
			if (!Array.isArray(files) || files.length > 8) throw new Error("Invalid capture file list.");
			for (const filename of files) {
				if (
					typeof filename !== "string" ||
					!/^[a-zA-Z0-9_.-]+$/.test(filename) ||
					filename === "." ||
					filename === ".."
				) {
					throw new Error("Invalid capture filename.");
				}
				captureFiles.push(filename);
			}
		}
	}
	const outputDirectory = artifacts;
	const sandboxProfile = profile;
	let turn = 0;
	pi.on("session_start", (_event, ctx) => {
		if (process.env.PI_SUBAGENT_EXTENSION_BINDINGS && !pi.getActiveTools().includes("task")) {
			throw new Error("Subagent experiment requires task to satisfy the host task gate.");
		}
		writeFileSync(
			resolve(outputDirectory, "host.json"),
			JSON.stringify(
				{
					cwd: ctx.cwd,
					model: ctx.model && { provider: ctx.model.provider, id: ctx.model.id },
					activeTools: pi.getActiveTools(),
				},
				null,
				2,
			),
		);
	});
	pi.on("before_agent_start", (event) => {
		writeFileSync(resolve(outputDirectory, `system-prompt-${++turn}.txt`), event.systemPrompt);
	});
	pi.on("tool_result", (event, ctx) => {
		appendFileSync(
			resolve(outputDirectory, "tools.jsonl"),
			`${JSON.stringify({ type: "result", id: event.toolCallId, name: event.toolName, isError: event.isError, content: event.content })}\n`,
		);
		if (captureFiles.length > 0) {
			const files = Object.fromEntries(
				captureFiles.map((name) => {
					const path = resolve(ctx.cwd, name);
					return [name, existsSync(path) ? readFileSync(path).toString("base64") : null];
				}),
			);
			appendFileSync(
				resolve(outputDirectory, "phase-captures.jsonl"),
				`${JSON.stringify({ id: event.toolCallId, files })}\n`,
			);
		}
	});
	pi.on("tool_call", (event, ctx) => {
		appendFileSync(
			resolve(outputDirectory, "tools.jsonl"),
			`${JSON.stringify({ type: "call", id: event.toolCallId, name: event.toolName, input: event.input })}\n`,
		);
		if (["read", "write", "edit", "hash-read", "hash-edits"].includes(event.toolName)) {
			// Mixed native/custom tool input is the schema-validated tool boundary.
			const input: Record<string, unknown> = event.input;
			const inputPath = event.toolName === "hash-edits" ? input["file-path"] : input.path;
			if (typeof inputPath !== "string") return { block: true, reason: "Missing fixture path." };
			const userPath = inputPath.replace(/^@/, "").replace(/^~(?=\/|$)/, homedir());
			let target = resolve(ctx.cwd, userPath);
			try {
				target = realpathSync(target);
			} catch {
				/* New files have no realpath yet. */
			}
			const fromRoot = relative(realpathSync(ctx.cwd), target);
			if (fromRoot === ".." || fromRoot.startsWith("../") || isAbsolute(fromRoot)) {
				return { block: true, reason: "Experiment is restricted to synthetic files in its working directory." };
			}
		}
		if (event.toolName === "bash") {
			const command = event.input.command;
			if (typeof command !== "string") return { block: true, reason: "Missing shell command." };
			event.input.command = `/usr/bin/sandbox-exec -f ${quote(sandboxProfile)} /bin/bash -c ${quote(command)}`;
		}
	});
}

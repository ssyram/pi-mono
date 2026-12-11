import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { type ToolCall, validateToolArguments } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import registerHashReadEdit from "../extension.ts";
import { fileFixture } from "./file-fixture.ts";

function harness(cwd: string) {
	const tools = new Map<string, ToolDefinition>();
	// No lifecycle or session APIs are supplied: this extension must only register tools.
	const pi = {
		registerTool(tool: ToolDefinition) {
			tools.set(tool.name, tool);
		},
	} as unknown as ExtensionAPI;
	const ctx = { cwd } as unknown as ExtensionToolContext;
	registerHashReadEdit(pi);
	return {
		tools,
		async call(name: string, args: ToolCall["arguments"]) {
			const tool = tools.get(name);
			assert.ok(tool);
			const validated = validateToolArguments(tool, { type: "toolCall", id: "fixture", name, arguments: args });
			const result = await tool.execute("fixture", validated, undefined, undefined, ctx);
			return result.content
				.filter((part) => part.type === "text")
				.map((part) => part.text)
				.join("\n");
		},
	};
}

test("registers exactly hash-read/hash-edits, keeps original tools untouched, end is inclusive", async (t) => {
	const f = await fileFixture(t);
	const h = harness(f.dir);
	assert.deepEqual([...h.tools.keys()], ["hash-read", "hash-edits"]);
	assert.match(h.tools.get("hash-edits")?.description ?? "", /end is INCLUSIVE/);
	const read = await h.call("hash-read", { path: "sample.txt", offset: 2, limit: 3 });
	const hash = /^file hash:([0-9A-Za-z]{6})/m.exec(read)?.[1];
	const start = /^2:([0-9A-Za-z]{2})\|/m.exec(read)?.[1];
	const end = /^4:([0-9A-Za-z]{2})\|/m.exec(read)?.[1];
	assert.ok(hash && start && end);
	await h.call("hash-edits", {
		"file-path": "sample.txt",
		"file-hash": hash,
		edits: [{ op: "replace", start: `2:${start}`, end: `4:${end}`, text: "new" }],
	});
	assert.equal(await readFile(f.path, "utf8"), "one\nnew\nfive\n");
});

test("two separate read windows and a fresh extension instance can support one batch", async (t) => {
	const f = await fileFixture(t, `${Array.from({ length: 320 }, (_, i) => `row-${i + 1}`).join("\n")}\n`);
	const reader = harness(f.dir);
	const first = await reader.call("hash-read", { path: f.path, offset: 1, limit: 200 });
	const second = await reader.call("hash-read", { path: f.path, offset: 201, limit: 200 });
	assert.equal(first.split("\n")[0], second.split("\n")[0]);
	const editor = harness(f.dir);
	await editor.call("hash-edits", {
		"file-path": f.path,
		"file-hash": f.hash,
		edits: [
			{ op: "replace", start: f.anchor(60), text: "changed-60" },
			{ op: "insert_after", anchor: f.anchor(240), text: "inserted-240" },
		],
	});
	assert.match(await readFile(f.path, "utf8"), /changed-60\n/);
	assert.match(await readFile(f.path, "utf8"), /row-240\ninserted-240\nrow-241/);
});

test("known file hash and anchors work without any remembered read history", async (t) => {
	const f = await fileFixture(t);
	await harness(f.dir).call("hash-edits", {
		"file-path": f.path,
		"file-hash": f.hash,
		edits: [{ op: "replace", start: f.anchor(1), text: "direct" }],
	});
	assert.match(await readFile(f.path, "utf8"), /^direct\n/);
});

test("explicit path distinguishes two identical-content files", async (t) => {
	const f = await fileFixture(t);
	const other = join(f.dir, "other.txt");
	await writeFile(other, f.file.bytes);
	await harness(f.dir).call("hash-edits", {
		"file-path": "other.txt",
		"file-hash": f.hash,
		edits: [{ op: "replace", start: f.anchor(1), text: "only-other" }],
	});
	assert.equal(await readFile(f.path, "utf8"), f.file.text);
	assert.match(await readFile(other, "utf8"), /^only-other\n/);
});

test("schema rejects old readId, camelCase fields, wrong hash lengths and four-character anchors", async (t) => {
	const f = await fileFixture(t);
	const h = harness(f.dir);
	const base = { "file-path": f.path, "file-hash": f.hash, edits: [{ op: "delete", start: f.anchor(1) }] };
	const invalidArgs: ToolCall["arguments"][] = [
		{ readId: "1-abCD", edits: base.edits },
		{ filePath: f.path, fileHash: f.hash, edits: base.edits },
		{ ...base, "file-hash": "four" },
		{ ...base, edits: [{ op: "delete", start: "1:abcd" }] },
		{ ...base, readId: "1-abCD" },
	];
	for (const args of invalidArgs) await assert.rejects(h.call("hash-edits", args), /Validation failed/);
	assert.equal(await readFile(f.path, "utf8"), f.file.text);
});

test("empty and out-of-range reads include the six-character file hash without IDs", async (t) => {
	const f = await fileFixture(t, "");
	const h = harness(f.dir);
	for (const offset of [1, 999]) {
		const result = await h.call("hash-read", { path: f.path, offset });
		assert.match(result, /^file hash:[0-9A-Za-z]{6}\nNo editable lines/);
		assert.doesNotMatch(result, /readId/);
	}
});

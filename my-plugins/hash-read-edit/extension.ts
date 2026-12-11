import { realpath } from "node:fs/promises";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolveUserPath } from "../file-path/resolve-user-path.ts";
import { EditParameters, ReadParameters } from "./edit-schema.ts";
import { editFile } from "./file-edit.ts";
import { loadFile } from "./file-text.ts";
import { formatRead } from "./read-format.ts";

export default function registerHashReadEdit(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "hash-read",
		label: "Hash Read",
		description:
			"Read UTF-8 text. First line: file hash:HHHHHH (six Base62 characters over the entire file bytes). Each complete line: absoluteLine:HH|text (two Base62 characters). Defaults offset=1, limit=200; at most 2000 complete lines/48 KiB output, 16 MiB file. Use the file hash and anchors with hash-edits. No IDs, snapshots, or read-history state. Does not replace read.",
		promptSnippet: "Read a six-character file hash plus absolute line:HH anchors for hash-edits.",
		promptGuidelines: [
			"Prefer hash-read before editing existing text. Copy its six-character file hash and two-character line anchors exactly; unchanged-file windows share one file hash and can be edited together.",
		],
		parameters: ReadParameters,
		async execute(_id, params, signal, _update, ctx) {
			const path = await realpath(resolveUserPath(params.path.replace(/^@/, ""), ctx.cwd));
			const file = await loadFile(path, signal);
			return {
				content: [{ type: "text", text: formatRead(file, params.offset ?? 1, params.limit ?? 200) }],
				details: { path },
			};
		},
	});
	pi.registerTool({
		name: "hash-edits",
		label: "Hash Edits",
		description:
			"Batch edit using file-path, file-hash (six Base62 characters), and edits. The entire file hash must match before any mutation; every supplied absolute line:HH anchor is checked. end is INCLUSIVE: 30–32 includes lines 30, 31 AND 32. All operations use pre-edit coordinates; batch additions/deletions/replacements together. Boundary insertions are allowed; overlapping ranges, interior insertions, and duplicate insertion points are rejected. Returns the new file hash and fresh nearby anchors. Any file content change requires the new file hash. No readId or remembered read history. Does not replace edit.",
		promptSnippet:
			"Batch additions/deletions/replacements with file-path, file-hash and line:HH anchors; end is INCLUSIVE.",
		promptGuidelines: [
			"Prefer one hash-edits call for same-version changes; all coordinates refer to the pre-edit file, end is INCLUSIVE, and boundary insertions are allowed. For the next call use the returned new file hash and fresh anchors or hash-read again; never guess shifted line numbers.",
		],
		parameters: EditParameters,
		async execute(_id, params, signal, _update, ctx) {
			const path = await realpath(resolveUserPath(params["file-path"].replace(/^@/, ""), ctx.cwd));
			const text = await editFile(path, params["file-hash"], params.edits, signal);
			return { content: [{ type: "text", text }], details: { path } };
		},
	});
}

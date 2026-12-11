import { randomUUID } from "node:crypto";
import { open, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { planEdits } from "./edit-plan.ts";
import { formatEditResult } from "./edit-result.ts";
import type { Edit } from "./edit-schema.ts";
import { type FileText, loadFile, parseFile } from "./file-text.ts";
import { fileHash } from "./hash.ts";

export async function commitFile(file: FileText, text: string, signal?: AbortSignal): Promise<void> {
	const temporary = join(dirname(file.path), `.hash-read-edit-${randomUUID()}.tmp`);
	let committed = false;
	try {
		const handle = await open(temporary, "wx", file.stat.mode & 0o7777);
		try {
			await handle.writeFile(text, "utf8");
			await handle.chmod(file.stat.mode & 0o7777);
		} finally {
			await handle.close();
		}
		const current = await loadFile(file.path, signal);
		if (
			current.stat.dev !== file.stat.dev ||
			current.stat.ino !== file.stat.ino ||
			current.stat.mode !== file.stat.mode ||
			current.stat.mtimeMs !== file.stat.mtimeMs ||
			current.stat.ctimeMs !== file.stat.ctimeMs ||
			!current.bytes.equals(file.bytes)
		) {
			throw new Error("File changed before commit; hash-read again. No edits applied.");
		}
		signal?.throwIfAborted();
		await rename(temporary, file.path);
		committed = true;
	} finally {
		if (!committed) await rm(temporary, { force: true });
	}
}

export async function editFile(
	path: string,
	expectedHash: string,
	edits: Edit[],
	signal?: AbortSignal,
): Promise<string> {
	return withFileMutationQueue(path, async () => {
		const file = await loadFile(path, signal);
		const currentHash = fileHash(file.bytes);
		if (currentHash !== expectedHash) {
			throw new Error(`File hash mismatch: current ${currentHash}; hash-read again. No edits applied.`);
		}
		const plan = planEdits(file, edits);
		const updated = parseFile(file.path, Buffer.from(plan.text), file.stat);
		const result = formatEditResult(updated, plan.changedRanges, edits.length);
		await commitFile(file, plan.text, signal);
		return result;
	});
}

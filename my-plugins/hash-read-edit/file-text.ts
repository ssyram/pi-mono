import { isUtf8 } from "node:buffer";
import type { Stats } from "node:fs";
import { open } from "node:fs/promises";

export const MAX_FILE_BYTES = 16 * 1024 * 1024;

export interface Line {
	text: string;
	ending: string;
	start: number;
	end: number;
}

export interface FileText {
	path: string;
	bytes: Buffer;
	text: string;
	lines: Line[];
	bom: number;
	stat: Stats;
}

export function parseFile(path: string, bytes: Buffer, stat: Stats): FileText {
	// File bytes and metadata are the filesystem trust boundary.
	if (!stat.isFile() || stat.nlink !== 1) throw new Error("Only regular, single-hard-link files are supported.");
	if (bytes.length > MAX_FILE_BYTES) throw new Error("File exceeds 16 MiB; use the original tools.");
	if (!isUtf8(bytes) || bytes.includes(0)) throw new Error("Only UTF-8 text without NUL is supported.");
	const text = bytes.toString("utf8");
	const bom = text.startsWith("\uFEFF") ? 1 : 0;
	const lines: Line[] = [];
	let start = bom;
	while (start < text.length) {
		const lf = text.indexOf("\n", start);
		const end = lf === -1 ? text.length : lf + 1;
		const ending = lf === -1 ? "" : lf > start && text[lf - 1] === "\r" ? "\r\n" : "\n";
		lines.push({
			text: text.slice(start, end - ending.length),
			ending,
			start,
			end,
		});
		start = end;
	}
	return { path, bytes, text, lines, bom, stat };
}

export async function loadFile(path: string, signal?: AbortSignal): Promise<FileText> {
	signal?.throwIfAborted();
	const handle = await open(path, "r");
	try {
		const before = await handle.stat();
		if (!before.isFile() || before.nlink !== 1 || before.size > MAX_FILE_BYTES) {
			throw new Error("Expected a regular single-hard-link file of at most 16 MiB.");
		}
		const chunks: Buffer[] = [];
		let size = 0;
		while (size <= MAX_FILE_BYTES) {
			signal?.throwIfAborted();
			const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, MAX_FILE_BYTES + 1 - size));
			const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
			if (bytesRead === 0) break;
			chunks.push(chunk.subarray(0, bytesRead));
			size += bytesRead;
		}
		if (size > MAX_FILE_BYTES) throw new Error("File exceeds 16 MiB; use the original tools.");
		const after = await handle.stat();
		if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
			throw new Error("File changed while reading; read it again.");
		}
		signal?.throwIfAborted();
		return parseFile(path, Buffer.concat(chunks, size), after);
	} finally {
		await handle.close();
	}
}

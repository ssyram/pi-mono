import type { FileText } from "./file-text.ts";
import { fileHash, lineHash } from "./hash.ts";

export const OUTPUT_BYTES = 48 * 1024;
export const MAX_LINES = 2000;
export class OutputBudgetError extends Error {}

interface LineWindow {
	body: string;
	nextOffset: number;
	lineCount: number;
}

export function formatWindow(
	file: FileText,
	offset: number,
	limit: number,
	budget = OUTPUT_BYTES,
): LineWindow | undefined {
	if (!Number.isSafeInteger(offset) || offset < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LINES) {
		throw new Error("offset must be a positive safe integer; limit must be 1–2000.");
	}
	const output: string[] = [];
	let bytes = 256;
	for (let i = offset - 1; i < Math.min(file.lines.length, offset - 1 + limit); i++) {
		const formatted = `${i + 1}:${lineHash(file.lines[i].text)}|${file.lines[i].text}\n`;
		const size = Buffer.byteLength(formatted);
		if (bytes + size > budget) {
			if (output.length === 0)
				throw new OutputBudgetError("Complete line cannot fit output budget; use the original read tool.");
			break;
		}
		bytes += size;
		output.push(formatted);
	}
	if (output.length === 0) return undefined;
	return { body: output.join(""), nextOffset: offset + output.length, lineCount: output.length };
}

export function formatRead(file: FileText, offset: number, limit: number): string {
	const header = `file hash:${fileHash(file.bytes)}\n`;
	const window = formatWindow(file, offset, limit);
	return (
		header +
		(window
			? `${window.body}nextOffset:${window.nextOffset}\n`
			: "No editable lines at this offset. Empty files can be populated with write.\n")
	);
}

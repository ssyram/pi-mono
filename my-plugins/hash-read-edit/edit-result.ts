import type { ChangedRange } from "./edit-plan.ts";
import type { FileText } from "./file-text.ts";
import { fileHash } from "./hash.ts";
import { formatWindow, MAX_LINES, OUTPUT_BYTES, OutputBudgetError } from "./read-format.ts";

export function formatEditResult(file: FileText, ranges: ChangedRange[], count: number): string {
	const windows: ChangedRange[] = [];
	for (const range of ranges) {
		if (file.lines.length === 0) break;
		const window = {
			start: Math.max(1, Math.min(file.lines.length, range.start) - 2),
			end: Math.min(file.lines.length, range.end + 2),
		};
		const previous = windows[windows.length - 1];
		if (previous && window.start <= previous.end + 1) previous.end = Math.max(previous.end, window.end);
		else windows.push(window);
	}
	const output = [`file hash:${fileHash(file.bytes)}\nApplied ${count} edit(s). end is INCLUSIVE.\n`];
	let budget = OUTPUT_BYTES - 512;
	let remainingLines = MAX_LINES;
	let displayed = 0;
	let omitted = 0;
	for (const window of windows) {
		if (displayed >= 16 || remainingLines === 0 || budget < 512) {
			omitted++;
			continue;
		}
		try {
			const formatted = formatWindow(
				file,
				window.start,
				Math.min(window.end - window.start + 1, remainingLines),
				budget,
			);
			if (!formatted) continue;
			const text = `${formatted.body}nextOffset:${formatted.nextOffset}\n`;
			output.push(text);
			budget -= Buffer.byteLength(text);
			remainingLines -= formatted.lineCount;
			displayed++;
			if (formatted.nextOffset <= window.end) omitted++;
		} catch (error) {
			if (!(error instanceof OutputBudgetError)) throw error;
			omitted++;
		}
	}
	if (file.lines.length === 0) output.push("File has no editable lines. Use write to add content.\n");
	if (omitted) output.push(`${omitted} changed window(s) not fully displayed; hash-read for further edits.\n`);
	return output.join("");
}

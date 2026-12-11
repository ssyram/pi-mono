import type { Edit } from "./edit-schema.ts";
import type { FileText } from "./file-text.ts";
import { MAX_FILE_BYTES } from "./file-text.ts";
import { lineHash } from "./hash.ts";

export interface ChangedRange {
	start: number;
	end: number;
}

interface PlannedEdit {
	from: number;
	to: number;
	replacement: string;
	firstLine: number;
	removed: number;
	added: number;
}

export interface EditPlan {
	text: string;
	changedRanges: ChangedRange[];
}

function resolveAnchor(file: FileText, anchor: string): number {
	const [number, hash] = anchor.split(":");
	const lineNumber = Number(number);
	const line = file.lines[lineNumber - 1];
	if (!Number.isSafeInteger(lineNumber) || !line || lineHash(line.text) !== hash) {
		throw new Error(`Invalid line anchor ${anchor}; hash-read again. No edits applied.`);
	}
	return lineNumber;
}

function replacementLines(text: string): string[] {
	// Tool text is an input boundary; UTF-8 conversion must not silently replace surrogates.
	if (text.includes("\0") || Buffer.from(text).toString("utf8") !== text) {
		throw new Error("Replacement text must be UTF-8 without NUL or unpaired surrogates.");
	}
	const normalized = text.replace(/\r\n/g, "\n");
	return (normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized).split("\n");
}

function planOne(file: FileText, edit: Edit): PlannedEdit {
	const insertion = edit.op === "insert_before" || edit.op === "insert_after";
	const start = resolveAnchor(file, insertion ? edit.anchor : edit.start);
	const end = insertion ? start : resolveAnchor(file, edit.end ?? edit.start);
	if (end < start) throw new Error("end is INCLUSIVE and must be >= start.");
	const first = file.lines[start - 1];
	const last = file.lines[end - 1];
	const eol = first.ending || file.lines.find((line) => line.ending)?.ending || "\n";
	if (edit.op === "delete") {
		return {
			from: first.start,
			to: last.end,
			replacement: "",
			firstLine: start,
			removed: end - start + 1,
			added: 0,
		};
	}
	const lines = replacementLines(edit.text);
	const suffix = edit.op === "replace" ? last.ending : edit.op === "insert_before" || last.ending ? eol : "";
	for (let i = 0; i < lines.length; i++) {
		const boundary = i < lines.length - 1 ? eol : suffix;
		if (lines[i].endsWith("\r") && boundary === "\n") {
			throw new Error("Generated LF would reinterpret literal CR content; no edits applied.");
		}
	}
	if (edit.op === "insert_after" && !last.ending && last.text.endsWith("\r") && eol === "\n") {
		throw new Error("Generated LF would reinterpret literal CR in the anchor; no edits applied.");
	}
	const content = lines.join(eol);
	const reachesUnterminatedEnd = !last.ending && end === file.lines.length && edit.op !== "insert_before";
	if (reachesUnterminatedEnd && lines[lines.length - 1] === "") {
		throw new Error("An empty final line cannot preserve missing EOF newline; use delete or nonempty final text.");
	}
	switch (edit.op) {
		case "replace":
			return {
				from: first.start,
				to: last.end,
				replacement: content + last.ending,
				firstLine: start,
				removed: end - start + 1,
				added: lines.length,
			};
		case "insert_before":
			return {
				from: first.start,
				to: first.start,
				replacement: content + eol,
				firstLine: start,
				removed: 0,
				added: lines.length,
			};
		case "insert_after":
			return {
				from: last.end,
				to: last.end,
				replacement: last.ending ? content + eol : eol + content,
				firstLine: start + 1,
				removed: 0,
				added: lines.length,
			};
	}
}

export function planEdits(file: FileText, edits: Edit[]): EditPlan {
	if (edits.length === 0 || edits.length > 128) throw new Error("Expected 1–128 edits.");
	const plans = edits.map((edit) => planOne(file, edit)).sort((a, b) => a.from - b.from || a.to - b.to);
	for (let i = 1; i < plans.length; i++) {
		const previous = plans[i - 1];
		const current = plans[i];
		if (
			previous.to > current.from ||
			(previous.from === previous.to && current.from === current.to && previous.from === current.from)
		) {
			throw new Error(
				"Conflicting edits: overlapping ranges, insertion inside a modified range, or duplicate insertion point.",
			);
		}
	}
	const pieces: string[] = [];
	const changedRanges: ChangedRange[] = [];
	let cursor = 0;
	let delta = 0;
	for (const plan of plans) {
		pieces.push(file.text.slice(cursor, plan.from), plan.replacement);
		cursor = plan.to;
		const start = Math.max(1, plan.firstLine + delta);
		changedRanges.push({ start, end: start + Math.max(1, plan.added) - 1 });
		delta += plan.added - plan.removed;
	}
	pieces.push(file.text.slice(cursor));
	let text = pieces.join("");
	const hadEol = file.text.endsWith("\n");
	if (!hadEol && text.endsWith("\n")) {
		const withoutEnding = text.slice(0, text.endsWith("\r\n") ? -2 : -1);
		if (withoutEnding.length === file.bom || withoutEnding.endsWith("\n")) {
			throw new Error("Batch leaves an empty final line incompatible with missing EOF newline; no edits applied.");
		}
		text = withoutEnding;
	}
	if (hadEol && text.length > file.bom && !text.endsWith("\n")) {
		text += file.lines[file.lines.length - 1].ending;
	}
	if (Buffer.byteLength(text) > MAX_FILE_BYTES) throw new Error("Edited file would exceed 16 MiB.");
	return { text, changedRanges };
}

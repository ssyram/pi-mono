import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { planEdits } from "../edit-plan.ts";
import type { Edit } from "../edit-schema.ts";
import { editFile } from "../file-edit.ts";
import { fileFixture } from "./file-fixture.ts";

test("regression: delete 2–5 plus insert before original line 6 works in one batch", async (t) => {
	const f = await fileFixture(t, "head\r\nblock_start\r\nx\r\ny\r\nblock_end\r\ntail\r\n");
	const edits: Edit[] = [
		{ op: "delete", start: f.anchor(2), end: f.anchor(5) },
		{ op: "insert_before", anchor: f.anchor(6), text: "inserted=one\ninserted=two" },
	];
	const expected = "head\r\ninserted=one\r\ninserted=two\r\ntail\r\n";
	assert.equal(planEdits(f.file, edits).text, expected);
	assert.equal(planEdits(f.file, edits.toReversed()).text, expected);
	await editFile(f.path, f.hash, edits);
	assert.equal(await readFile(f.path, "utf8"), expected);
});

test("batch additions, deletions and replacements at both boundaries use original coordinates", async (t) => {
	const f = await fileFixture(t, "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n");
	const edits: Edit[] = [
		{ op: "replace", start: f.anchor(2), end: f.anchor(3), text: "replacement-A\nreplacement-B" },
		{ op: "insert_after", anchor: f.anchor(3), text: "after-replaced" },
		{ op: "delete", start: f.anchor(5), end: f.anchor(6) },
		{ op: "insert_before", anchor: f.anchor(5), text: "before-deleted" },
		{ op: "insert_before", anchor: f.anchor(7), text: "after-deleted" },
		{ op: "insert_after", anchor: f.anchor(8), text: "last" },
	];
	const expected =
		"one\nreplacement-A\nreplacement-B\nafter-replaced\nfour\nbefore-deleted\nafter-deleted\nseven\neight\nlast\n";
	assert.equal(planEdits(f.file, edits).text, expected);
	assert.equal(planEdits(f.file, edits.toReversed()).text, expected);
	await editFile(f.path, f.hash, edits);
	assert.equal(await readFile(f.path, "utf8"), expected);
});

test("insertions before replaced start and after deleted end are not mistaken for overlaps", async (t) => {
	const f = await fileFixture(t);
	const edits: Edit[] = [
		{ op: "insert_before", anchor: f.anchor(2), text: "prefix" },
		{ op: "replace", start: f.anchor(2), end: f.anchor(3), text: "changed" },
		{ op: "delete", start: f.anchor(4) },
		{ op: "insert_after", anchor: f.anchor(4), text: "suffix" },
	];
	assert.equal(planEdits(f.file, edits).text, "one\nprefix\nchanged\nsuffix\nfive\n");
	assert.equal(planEdits(f.file, edits.toReversed()).text, "one\nprefix\nchanged\nsuffix\nfive\n");
});

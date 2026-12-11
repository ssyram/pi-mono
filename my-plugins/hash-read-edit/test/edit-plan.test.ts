import assert from "node:assert/strict";
import { test } from "node:test";
import { planEdits } from "../edit-plan.ts";
import type { Edit } from "../edit-schema.ts";
import { fileFixture } from "./file-fixture.ts";

test("end is INCLUSIVE: 2 through 4 replaces all THREE lines", async (t) => {
	const f = await fileFixture(t);
	assert.equal(
		planEdits(f.file, [{ op: "replace", start: f.anchor(2), end: f.anchor(4), text: "replacement" }]).text,
		"one\nreplacement\nfive\n",
	);
});

test("inclusive delete, omitted end and reversed ranges", async (t) => {
	const f = await fileFixture(t);
	assert.equal(planEdits(f.file, [{ op: "delete", start: f.anchor(2), end: f.anchor(4) }]).text, "one\nfive\n");
	assert.equal(
		planEdits(f.file, [{ op: "replace", start: f.anchor(3), text: "THREE" }]).text,
		"one\ntwo\nTHREE\nfour\nfive\n",
	);
	assert.throws(() => planEdits(f.file, [{ op: "delete", start: f.anchor(4), end: f.anchor(2) }]), /INCLUSIVE/);
});

test("before/after insertions use original positions independent of array order", async (t) => {
	const f = await fileFixture(t);
	const edits: Edit[] = [
		{ op: "insert_before", anchor: f.anchor(2), text: "before" },
		{ op: "insert_after", anchor: f.anchor(4), text: "after" },
	];
	const result = planEdits(f.file, edits).text;
	assert.equal(result, "one\nbefore\ntwo\nthree\nfour\nafter\nfive\n");
	assert.equal(planEdits(f.file, edits.toReversed()).text, result);
});

test("two-character anchor checksum, absolute bounds and safe integers are checked", async (t) => {
	const f = await fileFixture(t);
	const wrong = f.anchor(2).endsWith(":00") ? "2:01" : "2:00";
	for (const start of [wrong, "0:00", "999:00", "9007199254740992:00"]) {
		assert.throws(() => planEdits(f.file, [{ op: "delete", start }]), /Invalid line anchor/);
	}
});

test("overlapping ranges, duplicate inserts and interior inserts reject", async (t) => {
	const f = await fileFixture(t);
	const first: Edit = { op: "replace", start: f.anchor(2), end: f.anchor(3), text: "new" };
	for (const other of [
		{ op: "delete", start: f.anchor(3) },
		{ op: "insert_before", anchor: f.anchor(3), text: "new" },
		{ op: "insert_after", anchor: f.anchor(2), text: "new" },
	] satisfies Edit[])
		assert.throws(() => planEdits(f.file, [first, other]), /Conflicting/);
	assert.throws(
		() =>
			planEdits(f.file, [
				{ op: "insert_before", anchor: f.anchor(1), text: "x" },
				{ op: "insert_before", anchor: f.anchor(1), text: "y" },
			]),
		/Conflicting/,
	);
});

test("preserves CRLF/BOM and absent EOF newline", async (t) => {
	const f = await fileFixture(t, "\uFEFFone\r\ntwo\r\nthree");
	assert.equal(
		planEdits(f.file, [{ op: "replace", start: f.anchor(2), text: "TWO\nextra" }]).text,
		"\uFEFFone\r\nTWO\r\nextra\r\nthree",
	);
	assert.equal(
		planEdits(f.file, [{ op: "insert_after", anchor: f.anchor(3), text: "last" }]).text,
		"\uFEFFone\r\ntwo\r\nthree\r\nlast",
	);
	assert.equal(planEdits(f.file, [{ op: "delete", start: f.anchor(3) }]).text, "\uFEFFone\r\ntwo");
	assert.equal(planEdits(f.file, [{ op: "delete", start: f.anchor(1), end: f.anchor(3) }]).text, "\uFEFF");
});

test("empty replacement means blank line; impossible empty final line rejects", async (t) => {
	const f = await fileFixture(t, "a\nb");
	assert.equal(planEdits(f.file, [{ op: "replace", start: f.anchor(1), text: "" }]).text, "\nb");
	assert.throws(() => planEdits(f.file, [{ op: "replace", start: f.anchor(2), text: "" }]), /empty final line/);
	assert.throws(() => planEdits(f.file, [{ op: "insert_after", anchor: f.anchor(2), text: "" }]), /empty final line/);
	for (const text of ["\0", "\ud800"])
		assert.throws(() => planEdits(f.file, [{ op: "replace", start: f.anchor(1), text }]), /UTF-8/);
});

test("seeded nonoverlap permutation invariant over 100 batches", async (t) => {
	const f = await fileFixture(t, Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n"));
	let seed = 91;
	for (let i = 0; i < 100; i++) {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		const edits: Edit[] = [
			{ op: "replace", start: f.anchor(1 + (seed % 10)), text: `left ${seed}` },
			{ op: "delete", start: f.anchor(20 + (seed % 10)) },
		];
		assert.equal(planEdits(f.file, edits).text, planEdits(f.file, edits.toReversed()).text);
	}
});

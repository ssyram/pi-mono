import assert from "node:assert/strict";
import { chmod, link, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { formatEditResult } from "../edit-result.ts";
import { commitFile, editFile } from "../file-edit.ts";
import { loadFile, parseFile } from "../file-text.ts";
import { fileHash } from "../hash.ts";
import { OUTPUT_BYTES } from "../read-format.ts";
import { fileFixture } from "./file-fixture.ts";

test("commit returns new file hash and two-character anchors for the next edit", async (t) => {
	const f = await fileFixture(t);
	await chmod(f.path, 0o640);
	const result = await editFile(f.path, f.hash, [{ op: "replace", start: f.anchor(2), text: "TWO" }]);
	assert.equal(await readFile(f.path, "utf8"), "one\nTWO\nthree\nfour\nfive\n");
	assert.equal((await stat(f.path)).mode & 0o777, 0o640);
	const hash = /^file hash:([0-9A-Za-z]{6})$/m.exec(result)?.[1];
	const anchor = /^2:([0-9A-Za-z]{2})\|TWO$/m.exec(result)?.[1];
	assert.ok(hash && anchor);
	await assert.rejects(editFile(f.path, f.hash, [{ op: "delete", start: f.anchor(1) }]), /File hash mismatch/);
	await editFile(f.path, hash, [{ op: "replace", start: `2:${anchor}`, text: "second" }]);
	assert.match(await readFile(f.path, "utf8"), /one\nsecond\n/);
	assert.deepEqual(await readdir(f.dir), ["sample.txt"]);
});

test("invalid anchor batch and changed middle line leave target untouched", async (t) => {
	const f = await fileFixture(t);
	const wrong = f.anchor(2).endsWith(":00") ? "2:01" : "2:00";
	await assert.rejects(
		editFile(f.path, f.hash, [
			{ op: "replace", start: f.anchor(1), text: "valid" },
			{ op: "delete", start: wrong },
		]),
		/Invalid line anchor/,
	);
	assert.equal(await readFile(f.path, "utf8"), f.file.text);
	const changed = "one\ntwo\nOTHER\nfour\nfive\n";
	await writeFile(f.path, changed);
	await assert.rejects(
		editFile(f.path, f.hash, [{ op: "delete", start: f.anchor(2), end: f.anchor(4) }]),
		/File hash mismatch/,
	);
	assert.equal(await readFile(f.path, "utf8"), changed);
});

test("whole-file guard rejects unrelated changes even when target line hash still matches", async (t) => {
	const f = await fileFixture(t);
	await writeFile(f.path, "one\ntwo\nthree\nfour\nUNRELATED\n");
	await assert.rejects(
		editFile(f.path, f.hash, [{ op: "replace", start: f.anchor(2), text: "TWO" }]),
		/File hash mismatch/,
	);
	assert.match(await readFile(f.path, "utf8"), /UNRELATED/);
});

test("shared native queue rechecks each version after preceding builtin-equivalent writes", async (t) => {
	const f = await fileFixture(t);
	const external = withFileMutationQueue(f.path, async () => {
		await writeFile(f.path, "ONE\ntwo\nthree\nfour\nfive\n");
	});
	const edit = editFile(f.path, f.hash, [{ op: "replace", start: f.anchor(2), text: "TWO" }]);
	await external;
	await assert.rejects(edit, /File hash mismatch/);
	const current = await loadFile(f.path);
	const hash = fileHash(current.bytes);
	const attempts = await Promise.allSettled([
		editFile(f.path, hash, [{ op: "replace", start: f.anchor(3), text: "first" }]),
		editFile(f.path, hash, [{ op: "replace", start: f.anchor(4), text: "second" }]),
	]);
	assert.equal(attempts.filter((entry) => entry.status === "fulfilled").length, 1);
	assert.equal(attempts.filter((entry) => entry.status === "rejected").length, 1);
});

test("cancellation and final byte/identity check clean temporary files without overwriting", async (t) => {
	const f = await fileFixture(t);
	const controller = new AbortController();
	controller.abort();
	await assert.rejects(commitFile(f.file, "new\n", controller.signal), /abort/i);
	assert.equal(await readFile(f.path, "utf8"), f.file.text);
	const changed = "external change\n";
	await writeFile(f.path, changed);
	await assert.rejects(commitFile(f.file, "new\n"), /changed before commit/);
	assert.equal(await readFile(f.path, "utf8"), changed);
	assert.deepEqual(await readdir(f.dir), ["sample.txt"]);
});

test("delete all lines returns the empty-file hash without a phantom line", async (t) => {
	const f = await fileFixture(t, "a\nb\n");
	const result = await editFile(f.path, f.hash, [{ op: "delete", start: f.anchor(1), end: f.anchor(2) }]);
	assert.equal(await readFile(f.path, "utf8"), "");
	assert.equal(result.split("\n")[0], `file hash:${fileHash(Buffer.alloc(0))}`);
	assert.match(result, /no editable lines/);
	assert.doesNotMatch(result, /readId/);
});

test("bounded output includes file header and omission notices for distant/oversized regions", async (t) => {
	const f = await fileFixture(t);
	const text = Array.from({ length: 8000 }, (_, i) => `${i} ${"x".repeat(500)}`).join("\n");
	const file = parseFile(f.path, Buffer.from(text), f.file.stat);
	const ranges = Array.from({ length: 128 }, (_, i) => ({ start: i * 50 + 1, end: i * 50 + 1 }));
	const result = formatEditResult(file, ranges, 128);
	assert.ok(Buffer.byteLength(result) <= OUTPUT_BYTES);
	assert.match(result, /^file hash:[0-9A-Za-z]{6}\n/);
	assert.match(result, /not fully displayed/);
	const huge = parseFile(f.path, Buffer.from("x".repeat(OUTPUT_BYTES * 2)), f.file.stat);
	assert.match(formatEditResult(huge, [{ start: 1, end: 1 }], 1), /not fully displayed/);
});

test("rejects hardlinks rather than breaking link semantics", async (t) => {
	const f = await fileFixture(t);
	await link(f.path, join(f.dir, "alias.txt"));
	await assert.rejects(loadFile(f.path), /single-hard-link/);
});

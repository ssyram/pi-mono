import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { editFile } from "../file-edit.ts";
import { fileFixture } from "./file-fixture.ts";

test("whole-batch EOF validation cannot erase requested or surviving empty final lines", async (t) => {
	const f = await fileFixture(t, "a\nb");
	await assert.rejects(
		editFile(f.path, f.hash, [
			{ op: "replace", start: f.anchor(1), text: "" },
			{ op: "delete", start: f.anchor(2) },
		]),
		/empty final line/,
	);
	assert.equal(await readFile(f.path, "utf8"), "a\nb");
	const g = await fileFixture(t, "a\n\nb");
	await assert.rejects(editFile(g.path, g.hash, [{ op: "delete", start: g.anchor(3) }]), /empty final line/);
	assert.equal(await readFile(g.path, "utf8"), "a\n\nb");
});

test("generated LF never consumes literal CR from new content or insertion anchor", async (t) => {
	const f = await fileFixture(t, "a\nb\n");
	for (const text of ["x\r", "x\ry\nlast\r", "x\r\r\nnext"]) {
		await assert.rejects(editFile(f.path, f.hash, [{ op: "replace", start: f.anchor(1), text }]), /literal CR/);
		assert.equal(await readFile(f.path, "utf8"), "a\nb\n");
	}
	const g = await fileFixture(t, "a\r");
	await assert.rejects(
		editFile(g.path, g.hash, [{ op: "insert_after", anchor: g.anchor(1), text: "next" }]),
		/literal CR/,
	);
	assert.equal(await readFile(g.path, "utf8"), "a\r");
	const h = await fileFixture(t, "a\r\nb\r\n");
	await editFile(h.path, h.hash, [{ op: "replace", start: h.anchor(1), text: "x\r" }]);
	assert.equal(await readFile(h.path, "utf8"), "x\r\r\nb\r\n");
});

test("host cancellation while queued rejects without session state or any mutation", async (t) => {
	const f = await fileFixture(t);
	let release = () => {};
	let entered = () => {};
	const ready = new Promise<void>((resolve) => {
		entered = resolve;
	});
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const holding = withFileMutationQueue(f.path, async () => {
		entered();
		await gate;
	});
	await ready;
	const controller = new AbortController();
	const pending = editFile(f.path, f.hash, [{ op: "delete", start: f.anchor(1), end: f.anchor(5) }], controller.signal);
	controller.abort();
	release();
	await assert.rejects(pending, /abort/i);
	await holding;
	assert.equal(await readFile(f.path, "utf8"), f.file.text);
	assert.deepEqual(await readdir(f.dir), ["sample.txt"]);
});

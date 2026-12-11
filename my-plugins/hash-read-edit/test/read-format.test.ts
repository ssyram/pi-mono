import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFile } from "../file-text.ts";
import { fileHash } from "../hash.ts";
import { formatRead, formatWindow, OUTPUT_BYTES } from "../read-format.ts";
import { fileFixture } from "./file-fixture.ts";

test("first line is whole-file hash, independent of displayed window", async (t) => {
	const f = await fileFixture(t);
	const first = formatRead(f.file, 1, 1);
	const later = formatRead(f.file, 3, 1);
	assert.equal(first.split("\n")[0], `file hash:${f.hash}`);
	assert.equal(later.split("\n")[0], `file hash:${f.hash}`);
	assert.match(later, /^file hash:[0-9A-Za-z]{6}\n3:[0-9A-Za-z]{2}\|three\nnextOffset:4\n$/);
	assert.doesNotMatch(first, /readId/);
});

test("absolute offset, complete lines, bounded output, no phantom EOF line", async (t) => {
	const f = await fileFixture(t);
	const window = formatWindow(f.file, 3, 1);
	assert.ok(window);
	assert.match(window.body, /^3:[0-9A-Za-z]{2}\|three\n$/);
	assert.equal(window.nextOffset, 4);
	assert.equal(formatWindow(f.file, 6, 20), undefined);
	assert.equal(parseFile(f.path, Buffer.from("a\n\n"), f.file.stat).lines.length, 2);
	const huge = parseFile(f.path, Buffer.from(`ok\n${"x".repeat(OUTPUT_BYTES)}`), f.file.stat);
	assert.equal(formatWindow(huge, 1, 200)?.lineCount, 1);
	assert.throws(() => formatWindow(huge, 2, 200), /Complete line/);
	assert.throws(() => formatWindow(f.file, 0, 1), /offset/);
	assert.ok(Buffer.byteLength(formatRead(f.file, 1, 200)) <= OUTPUT_BYTES);
});

test("empty files and out-of-range reads still return the file hash", async (t) => {
	const f = await fileFixture(t, "");
	assert.equal(formatRead(f.file, 1, 200).split("\n")[0], `file hash:${fileHash(Buffer.alloc(0))}`);
	assert.match(formatRead(f.file, 999, 200), /No editable lines/);
});

test("seeded parse/reconstruct invariant preserves UTF-8, mixed endings and BOM", async (t) => {
	const f = await fileFixture(t);
	let seed = 62;
	for (let i = 0; i < 200; i++) {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		const text =
			(i % 3 ? "" : "\uFEFF") +
			Array.from({ length: seed % 20 }, (_, n) => `${n} 你好\r${seed}${n % 2 ? "\r\n" : "\n"}`).join("") +
			(i % 2 ? "tail" : "");
		const file = parseFile(f.path, Buffer.from(text), f.file.stat);
		assert.equal(file.text.slice(0, file.bom) + file.lines.map((line) => line.text + line.ending).join(""), text);
	}
	for (const bytes of [Buffer.from([0xff]), Buffer.from("a\0b")])
		assert.throws(() => parseFile(f.path, bytes, f.file.stat), /UTF-8/);
});

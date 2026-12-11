import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { fileHash, lineHash } from "../hash.ts";

test("file hash is six and line hash two Base62 characters with deterministic encoding", () => {
	const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
	for (const text of ["", "abc", "你好", "  indented", "\r"]) {
		for (const [actual, width] of [
			[fileHash(Buffer.from(text)), 6],
			[lineHash(text), 2],
		] as const) {
			assert.equal(actual.length, width);
			assert.match(actual, /^[0-9A-Za-z]+$/);
			const decoded = [...actual].reduce((n, char) => n * 62n + BigInt(alphabet.indexOf(char)), 0n);
			assert.equal(decoded, createHash("sha256").update(text).digest().readBigUInt64BE(0) % 62n ** BigInt(width));
		}
		assert.equal(fileHash(Buffer.from(text)), fileHash(Buffer.from(text)));
	}
	assert.notEqual(lineHash("x"), lineHash(" x"));
});

test("file hash includes every byte, BOM, line endings and EOF state", () => {
	const variants = ["a\nb\n", "a\nb", "a\r\nb\r\n", "\uFEFFa\nb\n", "a\nB\n"];
	assert.equal(new Set(variants.map((text) => fileHash(Buffer.from(text)))).size, variants.length);
});

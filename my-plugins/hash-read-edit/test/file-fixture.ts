import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { loadFile } from "../file-text.ts";
import { fileHash, lineHash } from "../hash.ts";

export async function fileFixture(t: TestContext, text = "one\ntwo\nthree\nfour\nfive\n") {
	const dir = await mkdtemp(join(tmpdir(), "hash-read-edit-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const path = join(dir, "sample.txt");
	await writeFile(path, text);
	const file = await loadFile(path);
	return {
		dir,
		path,
		file,
		hash: fileHash(file.bytes),
		anchor: (n: number) => `${n}:${lineHash(file.lines[n - 1].text)}`,
	};
}

import { createHash } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export function fileHash(bytes: Uint8Array): string {
	return encodeHash(bytes, 6);
}

export function lineHash(text: string): string {
	return encodeHash(text, 2);
}

function encodeHash(content: string | Uint8Array, width: number): string {
	let value = createHash("sha256").update(content).digest().readBigUInt64BE(0) % 62n ** BigInt(width);
	let result = "";
	for (let i = 0; i < width; i++) {
		result = ALPHABET[Number(value % 62n)] + result;
		value /= 62n;
	}
	return result;
}

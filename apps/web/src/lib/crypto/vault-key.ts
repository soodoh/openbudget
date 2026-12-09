import { createHash } from "node:crypto";

const KEY_BYTES = 32;
const HEX_KEY = /^[0-9a-f]{64}$/i;
const BASE64_KEY = /^[A-Za-z0-9+/]{43}=$/;

export interface VaultKey {
	id: string;
	bytes: Buffer;
}

/** Decodes a 32-byte vault key from hex or padded base64; never echoes it. */
export function decodeVaultKey(value: string): VaultKey | undefined {
	let bytes: Buffer | undefined;
	if (HEX_KEY.test(value)) bytes = Buffer.from(value, "hex");
	else if (BASE64_KEY.test(value)) bytes = Buffer.from(value, "base64");
	if (bytes?.length !== KEY_BYTES) return undefined;
	const id = createHash("sha256")
		.update("openbudget-vault-key-id:")
		.update(bytes)
		.digest("hex")
		.slice(0, 16);
	return { id, bytes };
}

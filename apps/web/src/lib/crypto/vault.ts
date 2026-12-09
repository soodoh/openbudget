/**
 * Encrypted credential vault for Bank Connection secrets (ADR-0004).
 *
 * AES-256-GCM keyed only by the Bank Sync encryption key (the file that
 * `OPENBUDGET_ENCRYPTION_KEY_FILE` names), never by the Better Auth secret.
 * Each sealed value is a versioned JSON envelope that names its key by `kid`,
 * so a retired key listed in `OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE` still
 * opens older values while new values are always sealed under the current key.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { getConfig } from "@/server/config";
import { decodeVaultKey, type VaultKey } from "./vault-key";

export const ENCRYPTION_KEY_FILE_ENV = "OPENBUDGET_ENCRYPTION_KEY_FILE";
export const PREVIOUS_ENCRYPTION_KEYS_FILE_ENV =
	"OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE";

export interface VaultKeys {
	/** The current key: new values are sealed under it. */
	key?: string | null;
	/** Retired keys, used only to open older values. */
	previousKeys?: readonly string[];
}

export type VaultDisabledReason = "missing_key" | "invalid_key";

export type VaultStatus =
	| { enabled: true }
	| { enabled: false; reason: VaultDisabledReason; message: string };

export interface Vault {
	readonly status: VaultStatus;
	/** Encrypts under the current key and returns a JSON envelope. */
	seal(plaintext: string): string;
	/** Decrypts an envelope sealed under the current or a previous key. */
	open(sealed: string): string;
	/** Re-encrypts an envelope under the current key. */
	reseal(sealed: string): string;
}

export type VaultErrorCode =
	| "disabled"
	| "malformed_envelope"
	| "unknown_key"
	| "decrypt_failed";

const ERROR_MESSAGES: Record<VaultErrorCode, string> = {
	disabled: `Bank Sync is disabled because ${ENCRYPTION_KEY_FILE_ENV} is not configured`,
	malformed_envelope: "Encrypted value is malformed",
	unknown_key: "Encrypted value was sealed with an unknown encryption key",
	decrypt_failed: "Encrypted value could not be decrypted",
};

/** Messages are fixed per code so they can never carry secret material. */
export class VaultError extends Error {
	constructor(readonly code: VaultErrorCode) {
		super(ERROR_MESSAGES[code]);
		this.name = "VaultError";
	}
}

const ENVELOPE_VERSION = 1;
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

interface Envelope {
	v: typeof ENVELOPE_VERSION;
	kid: string;
	iv: string;
	tag: string;
	ct: string;
}

function invalidKeyMessage(envName: string): string {
	return `${envName} must hold keys in base64 or hex that decode to exactly 32 bytes. Generate one with \`openssl rand -base64 32\`.`;
}

type Keyring =
	| {
			status: { enabled: true };
			current: VaultKey;
			keys: Map<string, VaultKey>;
	  }
	| { status: Extract<VaultStatus, { enabled: false }> };

function loadKeyring({ key, previousKeys = [] }: VaultKeys): Keyring {
	const currentValue = key?.trim();
	if (!currentValue) {
		return {
			status: {
				enabled: false,
				reason: "missing_key",
				message: `Set ${ENCRYPTION_KEY_FILE_ENV} to a file holding a 32-byte key to enable Bank Sync. Generate one with \`openssl rand -base64 32\`.`,
			},
		};
	}
	const current = decodeVaultKey(currentValue);
	if (!current) {
		return {
			status: {
				enabled: false,
				reason: "invalid_key",
				message: invalidKeyMessage(ENCRYPTION_KEY_FILE_ENV),
			},
		};
	}
	const keys = new Map([[current.id, current]]);
	for (const value of previousKeys) {
		const retired = decodeVaultKey(value.trim());
		if (!retired) {
			return {
				status: {
					enabled: false,
					reason: "invalid_key",
					message: invalidKeyMessage(PREVIOUS_ENCRYPTION_KEYS_FILE_ENV),
				},
			};
		}
		if (!keys.has(retired.id)) keys.set(retired.id, retired);
	}
	return { status: { enabled: true }, current, keys };
}

function parseEnvelope(sealed: string): Envelope {
	let value: unknown;
	try {
		value = JSON.parse(sealed);
	} catch {
		throw new VaultError("malformed_envelope");
	}
	if (typeof value !== "object" || value === null) {
		throw new VaultError("malformed_envelope");
	}
	const envelope = value as Record<string, unknown>;
	if (
		envelope.v !== ENVELOPE_VERSION ||
		typeof envelope.kid !== "string" ||
		typeof envelope.iv !== "string" ||
		typeof envelope.tag !== "string" ||
		typeof envelope.ct !== "string"
	) {
		throw new VaultError("malformed_envelope");
	}
	return envelope as unknown as Envelope;
}

export function createVault(keys: VaultKeys): Vault {
	const keyring = loadKeyring(keys);
	const requireKeys = () => {
		if (!("current" in keyring)) throw new VaultError("disabled");
		return keyring;
	};
	const vault: Vault = {
		status: keyring.status,
		seal(plaintext) {
			const { current } = requireKeys();
			const iv = randomBytes(IV_BYTES);
			const cipher = createCipheriv(ALGORITHM, current.bytes, iv);
			const ct = Buffer.concat([
				cipher.update(plaintext, "utf8"),
				cipher.final(),
			]);
			const envelope: Envelope = {
				v: ENVELOPE_VERSION,
				kid: current.id,
				iv: iv.toString("base64"),
				tag: cipher.getAuthTag().toString("base64"),
				ct: ct.toString("base64"),
			};
			return JSON.stringify(envelope);
		},
		open(sealed) {
			const { keys } = requireKeys();
			const envelope = parseEnvelope(sealed);
			const key = keys.get(envelope.kid);
			if (!key) throw new VaultError("unknown_key");
			const iv = Buffer.from(envelope.iv, "base64");
			const tag = Buffer.from(envelope.tag, "base64");
			if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
				throw new VaultError("malformed_envelope");
			}
			try {
				const decipher = createDecipheriv(ALGORITHM, key.bytes, iv, {
					authTagLength: TAG_BYTES,
				});
				decipher.setAuthTag(tag);
				return Buffer.concat([
					decipher.update(Buffer.from(envelope.ct, "base64")),
					decipher.final(),
				]).toString("utf8");
			} catch {
				throw new VaultError("decrypt_failed");
			}
		},
		reseal(sealed) {
			return vault.seal(vault.open(sealed));
		},
	};
	return vault;
}

/** The vault configured by this instance's encryption key files. */
export function getVault(): Vault {
	const { secrets } = getConfig();
	return createVault({
		key: secrets.getEncryptionKey(),
		previousKeys: secrets.getPreviousEncryptionKeys(),
	});
}

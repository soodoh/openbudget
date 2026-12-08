/**
 * Encrypted credential vault for Bank Connection secrets (ADR-0004).
 *
 * AES-256-GCM keyed only by `OPENBUDGET_ENCRYPTION_KEY`, never by
 * `BETTER_AUTH_SECRET`. Each sealed value is a versioned JSON envelope that
 * names its key by `kid`, so a retired key listed in
 * `OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS` still opens older values while new
 * values are always sealed under the current key.
 */
import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
} from "node:crypto";

export const ENCRYPTION_KEY_ENV = "OPENBUDGET_ENCRYPTION_KEY";
export const PREVIOUS_ENCRYPTION_KEYS_ENV =
	"OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS";

export interface VaultEnv {
	OPENBUDGET_ENCRYPTION_KEY?: string;
	/** Comma-separated retired keys, used only to open older values. */
	OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS?: string;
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
	disabled: `Bank Sync is disabled because ${ENCRYPTION_KEY_ENV} is not configured`,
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
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

interface Envelope {
	v: typeof ENVELOPE_VERSION;
	kid: string;
	iv: string;
	tag: string;
	ct: string;
}

interface VaultKey {
	id: string;
	bytes: Buffer;
}

const HEX_KEY = /^[0-9a-f]{64}$/i;
const BASE64_KEY = /^[A-Za-z0-9+/_-]{43}=?$/;

/** Decodes a 32-byte key from hex or (URL-safe) base64; never echoes it. */
function decodeKey(value: string): VaultKey | undefined {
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

function invalidKeyMessage(envName: string): string {
	return `${envName} must be base64 or hex that decodes to exactly 32 bytes. Generate one with \`openssl rand -base64 32\`.`;
}

type Keyring =
	| {
			status: { enabled: true };
			current: VaultKey;
			keys: Map<string, VaultKey>;
	  }
	| { status: Extract<VaultStatus, { enabled: false }> };

function loadKeyring(env: VaultEnv): Keyring {
	const currentValue = env.OPENBUDGET_ENCRYPTION_KEY?.trim();
	if (!currentValue) {
		return {
			status: {
				enabled: false,
				reason: "missing_key",
				message: `Set ${ENCRYPTION_KEY_ENV} to a 32-byte key to enable Bank Sync. Generate one with \`openssl rand -base64 32\`.`,
			},
		};
	}
	const current = decodeKey(currentValue);
	if (!current) {
		return {
			status: {
				enabled: false,
				reason: "invalid_key",
				message: invalidKeyMessage(ENCRYPTION_KEY_ENV),
			},
		};
	}
	const keys = new Map([[current.id, current]]);
	const previousValues = (env.OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS ?? "")
		.split(",")
		.map((value) => value.trim())
		.filter(Boolean);
	for (const value of previousValues) {
		const key = decodeKey(value);
		if (!key) {
			return {
				status: {
					enabled: false,
					reason: "invalid_key",
					message: invalidKeyMessage(PREVIOUS_ENCRYPTION_KEYS_ENV),
				},
			};
		}
		if (!keys.has(key.id)) keys.set(key.id, key);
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

export function createVault(env: VaultEnv): Vault {
	const keyring = loadKeyring(env);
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

/** The vault configured by this process's environment, read on each call. */
export function getVault(): Vault {
	const env = process.env as Record<string, string | undefined>;
	return createVault({
		OPENBUDGET_ENCRYPTION_KEY: env[ENCRYPTION_KEY_ENV],
		OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS: env[PREVIOUS_ENCRYPTION_KEYS_ENV],
	});
}

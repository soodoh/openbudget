import { describe, expect, it, vi } from "vitest";
import { createVault, type Vault, VaultError } from "@/lib/crypto/vault";

// 32 random bytes, base64-encoded (`openssl rand -base64 32`).
const KEY_A = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";
const KEY_B = "7Jx2Vb9QmT4cLr8sNw1yHk5pFd3gZu6eAo0iXvCtRbM=";

function openError(vault: Vault, sealed: string): VaultError {
	try {
		vault.open(sealed);
	} catch (error) {
		expect(error).toBeInstanceOf(VaultError);
		return error as VaultError;
	}
	throw new Error("expected open() to throw");
}

const SECRET = "https://user:s3cret-token@bridge.example.com/simplefin";

describe("credential vault", () => {
	it("opens what it sealed", () => {
		const vault = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_A });

		const sealed = vault.seal(SECRET);

		expect(sealed).not.toContain(SECRET);
		expect(vault.open(sealed)).toBe(SECRET);
	});

	it("rejects tampered ciphertext", () => {
		const vault = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_A });
		const envelope = JSON.parse(vault.seal(SECRET));
		const ct = Buffer.from(envelope.ct, "base64");
		ct[0] ^= 0xff;
		const tampered = JSON.stringify({ ...envelope, ct: ct.toString("base64") });

		expect(openError(vault, tampered)).toMatchObject({
			code: "decrypt_failed",
		});
	});

	it("rejects a value sealed under a different key", () => {
		const sealed = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_A }).seal(
			SECRET,
		);
		const other = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_B });

		expect(openError(other, sealed)).toMatchObject({ code: "unknown_key" });
	});

	describe("key rotation", () => {
		const sealedUnderA = () =>
			createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_A }).seal(SECRET);
		const rotated = () =>
			createVault({
				OPENBUDGET_ENCRYPTION_KEY: KEY_B,
				OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS: ` ${KEY_A} `,
			});

		it("still opens a value sealed under a previous key", () => {
			expect(rotated().open(sealedUnderA())).toBe(SECRET);
		});

		it("re-seals under the new current key", () => {
			const resealed = rotated().reseal(sealedUnderA());

			const newKeyOnly = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_B });
			const oldKeyOnly = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_A });
			expect(newKeyOnly.open(resealed)).toBe(SECRET);
			expect(openError(oldKeyOnly, resealed)).toMatchObject({
				code: "unknown_key",
			});
		});

		it("seals new values under the new current key", () => {
			const sealed = rotated().seal(SECRET);

			const newKeyOnly = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_B });
			expect(newKeyOnly.open(sealed)).toBe(SECRET);
		});
	});

	describe("key configuration", () => {
		it("is enabled with a valid base64 or hex key", () => {
			const hexKey = Buffer.from(KEY_B, "base64").toString("hex");

			expect(createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_A }).status).toEqual({
				enabled: true,
			});
			const hexVault = createVault({ OPENBUDGET_ENCRYPTION_KEY: hexKey });
			expect(hexVault.status).toEqual({ enabled: true });
			const base64Vault = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_B });
			expect(hexVault.open(base64Vault.seal(SECRET))).toBe(SECRET);
		});

		it.each([
			["unset", undefined],
			["blank", "   "],
		])("is disabled when the key is %s", (_label, key) => {
			const vault = createVault({ OPENBUDGET_ENCRYPTION_KEY: key });

			expect(vault.status).toEqual({
				enabled: false,
				reason: "missing_key",
				message: expect.stringContaining("OPENBUDGET_ENCRYPTION_KEY"),
			});
			expect(() => vault.seal(SECRET)).toThrow(VaultError);
			expect(() => vault.open("{}")).toThrow(VaultError);
		});

		it.each([
			["too short", Buffer.alloc(16, 7).toString("base64")],
			["too long", Buffer.alloc(48, 7).toString("base64")],
			["not base64 or hex", "this-is-not-a-valid-encryption-key-at-all!!"],
		])("is disabled with a reason when the key is %s", (_label, key) => {
			const vault = createVault({ OPENBUDGET_ENCRYPTION_KEY: key });

			expect(vault.status).toEqual({
				enabled: false,
				reason: "invalid_key",
				message: expect.stringContaining("32 bytes"),
			});
			expect(vault.status.enabled || vault.status.message).not.toContain(key);
			expect(() => vault.seal(SECRET)).toThrow(VaultError);
		});

		it("is disabled when a previous key is invalid", () => {
			const vault = createVault({
				OPENBUDGET_ENCRYPTION_KEY: KEY_A,
				OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS: `${KEY_B},short`,
			});

			expect(vault.status).toEqual({
				enabled: false,
				reason: "invalid_key",
				message: expect.stringContaining("OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS"),
			});
		});
	});

	it("never puts secrets or keys in errors or logs", () => {
		const logged = (["log", "info", "warn", "error", "debug"] as const).map(
			(method) => vi.spyOn(console, method).mockImplementation(() => {}),
		);
		const sealed = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_A }).seal(
			SECRET,
		);
		const envelope = JSON.parse(sealed);
		const tampered = JSON.stringify({ ...envelope, tag: envelope.iv });
		const failures = [
			openError(createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_A }), tampered),
			openError(createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_B }), sealed),
			openError(createVault({}), sealed),
			openError(createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_A }), SECRET),
		];

		for (const error of failures) {
			const visible = `${error.message} ${String(error.stack)} ${JSON.stringify(error)}`;
			expect(visible).not.toContain(SECRET);
			expect(visible).not.toContain("s3cret-token");
			expect(visible).not.toContain(KEY_A);
			expect(visible).not.toContain(KEY_B);
		}
		for (const spy of logged) expect(spy).not.toHaveBeenCalled();
		vi.restoreAllMocks();
	});

	it.each([
		["not JSON", "garbage"],
		["a JSON scalar", "42"],
		["an unknown version", JSON.stringify({ v: 99 })],
		["missing fields", JSON.stringify({ v: 1 })],
	])("rejects a malformed envelope (%s)", (_label, sealed) => {
		const vault = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY_A });

		expect(openError(vault, sealed)).toMatchObject({
			code: "malformed_envelope",
		});
	});
});

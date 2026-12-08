import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));

import { requireBankSyncEnabled } from "@/lib/bank-sync/availability";
import { requireBankSyncOwner } from "@/lib/bank-sync/permissions";
import { createVault } from "@/lib/crypto/vault";
import { ledgerResponse, requireWriteRole } from "@/lib/services/payee-service";

const KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";

describe("Bank Sync action guards", () => {
	it("returns a usable vault when Bank Sync is enabled", () => {
		const vault = requireBankSyncEnabled(
			createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY }),
		);

		expect(vault.open(vault.seal("token"))).toBe("token");
	});

	it.each([
		["unset", undefined, "missing_key"],
		["invalid", "short", "invalid_key"],
	])(
		"answers a clean disabled status when the key is %s",
		async (_label, key, reason) => {
			const response = await ledgerResponse(() =>
				requireBankSyncEnabled(createVault({ OPENBUDGET_ENCRYPTION_KEY: key })),
			);

			expect(response.status).toBe(503);
			expect(await response.json()).toEqual({
				status: "disabled",
				reason,
				error: expect.stringContaining("OPENBUDGET_ENCRYPTION_KEY"),
			});
		},
	);

	it.each([
		["owner", 200, 200],
		["editor", 403, 200],
		["viewer", 403, 403],
	] as const)(
		"gates %s: configure %i, manual sync %i",
		async (role, configure, sync) => {
			const configureResponse = await ledgerResponse(() => {
				requireBankSyncOwner(role);
				return { ok: true };
			});
			const syncResponse = await ledgerResponse(() => {
				requireWriteRole(role, "Viewers cannot sync Bank Connections");
				return { ok: true };
			});

			expect(configureResponse.status).toBe(configure);
			expect(syncResponse.status).toBe(sync);
		},
	);
});

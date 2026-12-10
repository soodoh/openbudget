import { beforeEach, describe, expect, it, vi } from "vitest";
import { runCronSync } from "@/lib/bank-sync/cron-trigger";
import { ServiceError } from "@/lib/services/payee-service";
import { testConfig } from "../../test-config";
import { providerTransaction } from "./fake-provider";
import { linkedConnection } from "./linked-connection";

// Syncs drain the Attachment deletion queue, which reads the instance config.
vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

const SECRET = "cron-secret-0123456789abcdef-0123456789";
const now = new Date("2025-12-02T06:00:00Z");

async function rejection(action: () => Promise<unknown>) {
	try {
		await action();
	} catch (error) {
		if (error instanceof ServiceError) return error;
		throw error;
	}
	throw new Error("Expected a ServiceError");
}

describe("Bank Sync cron trigger", () => {
	let setup: Awaited<ReturnType<typeof linkedConnection>>;

	beforeEach(async () => {
		setup = await linkedConnection({
			linkedAt: new Date("2025-12-01T12:00:00Z"),
		});
		setup.setConnection({ nextSyncAt: now });
		setup.bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRN-1",
				date: "2025-12-02",
			}),
		);
	});

	it("syncs due connections for an authenticated caller while the in-process scheduler is off", async () => {
		const { runs } = await runCronSync(setup.db, {
			authorization: `Bearer ${SECRET}`,
			cronSecret: SECRET,
			clock: () => now,
			deps: setup.deps,
		});

		expect(runs).toEqual([
			{
				connectionId: "connection",
				status: "synced",
				ok: true,
				error: null,
				importedCount: 1,
			},
		]);
		expect(setup.syncedIds(setup.links[0].accountId)).toEqual(["TRN-1"]);
	});

	it.each([
		["no credentials", null, SECRET],
		["a wrong secret", "Bearer not-the-secret", SECRET],
		["no configured secret", `Bearer ${SECRET}`, null],
	])(
		"rejects a caller with %s and syncs nothing",
		async (_case, authorization, cronSecret) => {
			const error = await rejection(() =>
				runCronSync(setup.db, {
					authorization,
					cronSecret,
					clock: () => now,
					deps: setup.deps,
				}),
			);

			expect(error.status).toBe(401);
			expect(setup.bank.requests).toEqual([]);
		},
	);
});

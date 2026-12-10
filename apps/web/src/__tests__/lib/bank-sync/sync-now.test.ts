import { beforeEach, describe, expect, it, vi } from "vitest";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { syncDueConnections } from "@/lib/bank-sync/sync-scheduler";
import { ServiceError } from "@/lib/services/payee-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { testConfig } from "../../test-config";
import { providerTransaction } from "./fake-provider";
import { linkedConnection } from "./linked-connection";

// Syncs drain the Attachment deletion queue, which reads the instance config.
vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

const LINKED_AT = new Date("2025-12-01T12:00:00Z");
const at = (iso: string) => new Date(iso);

async function serviceError(action: () => Promise<unknown>) {
	try {
		await action();
	} catch (error) {
		if (error instanceof ServiceError) return error;
		throw error;
	}
	throw new Error("Expected a ServiceError");
}

describe("Sync Now", () => {
	let setup: Awaited<ReturnType<typeof linkedConnection>>;
	let clock: Date;
	let service: BankAccountLinkService;

	beforeEach(async () => {
		setup = await linkedConnection({
			linkedAt: LINKED_AT,
			externalAccountIds: ["ACT-1", "ACT-2"],
		});
		clock = at("2025-12-02T09:00:00Z");
		service = new BankAccountLinkService(setup.db, {
			...setup.deps,
			now: () => clock,
		});
	});

	const [checking, savings] = [0, 1].map((index) => () => setup.links[index]);

	it("answers before the bank does and syncs in the background, while the register still loads", async () => {
		setup.bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRN-1",
				date: "2025-12-02",
			}),
		);
		let respond = () => {};
		setup.bank.state.holdUntil = new Promise((resolve) => {
			respond = resolve;
		});

		const { result, completion } = await service.syncNow(
			"budget",
			"connection",
			"editor",
		);
		const register = new TransactionService(setup.db).list("budget", {
			accountId: checking().accountId,
		});

		expect(result).toMatchObject({
			started: true,
			connection: { syncing: true },
		});
		expect(register.transactions).toEqual([]);

		respond();
		await completion;
		expect(setup.syncedIds(checking().accountId)).toEqual(["TRN-1"]);
		expect(setup.connection()).toMatchObject({
			syncing: false,
			lastSyncedAt: clock.toISOString(),
		});
	});

	it("refuses a second Sync Now within 5 minutes with the seconds left, then allows it", async () => {
		await (await service.syncNow("budget", "connection", "owner")).completion;
		const requests = setup.bank.requests.length;

		clock = at("2025-12-02T09:02:00Z");
		const error = await serviceError(() =>
			service.syncNow("budget", "connection", "owner"),
		);
		// The cooldown covers the connection's accounts too.
		const accountError = await serviceError(() =>
			service.syncNow("budget", "connection", "editor", {
				linkId: savings().id,
			}),
		);

		expect(error.status).toBe(429);
		expect(error.details).toEqual({ retryAfterSeconds: 180 });
		expect(error.headers).toEqual({ "Retry-After": "180" });
		expect(error.message).toBe("Sync Now is available again in 3 minutes.");
		expect(accountError.details).toEqual({ retryAfterSeconds: 180 });
		expect(setup.bank.requests).toHaveLength(requests);

		clock = at("2025-12-02T09:05:00Z");
		await expect(
			service.syncNow("budget", "connection", "owner"),
		).resolves.toMatchObject({ result: { started: true } });
	});

	it("syncs one linked account without touching the others or the connection's schedule", async () => {
		setup.bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRN-C",
				externalAccountId: "ACT-1",
				date: "2025-12-02",
			}),
			providerTransaction({
				externalTransactionId: "TRN-S",
				externalAccountId: "ACT-2",
				date: "2025-12-02",
			}),
		);
		const before = setup.connection();

		await (
			await service.syncNow("budget", "connection", "editor", {
				linkId: savings().id,
			})
		).completion;

		expect(setup.syncedIds(savings().accountId)).toEqual(["TRN-S"]);
		expect(setup.syncedIds(checking().accountId)).toEqual([]);
		expect(setup.connection()).toMatchObject({
			lastSyncedAt: before.lastSyncedAt,
			nextSyncAt: before.nextSyncAt,
			syncing: false,
		});
	});

	it("joins a sync that is already running instead of starting another, and keeps Sync Now available", async () => {
		let respond = () => {};
		setup.bank.state.holdUntil = new Promise((resolve) => {
			respond = resolve;
		});
		setup.setConnection({ nextSyncAt: clock });
		const scheduled = syncDueConnections(setup.db, {
			clock: () => clock,
			deps: setup.deps,
		});

		const { result, completion } = await service.syncNow(
			"budget",
			"connection",
			"owner",
		);
		respond();
		await Promise.all([scheduled, completion]);

		expect(result).toMatchObject({
			started: false,
			connection: { syncing: true },
		});
		expect(setup.bank.requests).toHaveLength(1);
		await expect(
			service.syncNow("budget", "connection", "owner"),
		).resolves.toMatchObject({ result: { started: true } });
	});

	it("lets Owner and Editor Sync Now but not a Viewer, and only for the connection's own links", async () => {
		const viewer = await serviceError(() =>
			service.syncNow("budget", "connection", "viewer"),
		);
		const viewerAccount = await serviceError(() =>
			service.syncNow("budget", "connection", "viewer", {
				linkId: checking().id,
			}),
		);
		const unknown = await serviceError(() =>
			service.syncNow("budget", "connection", "owner", {
				linkId: "missing",
			}),
		);

		expect([viewer.status, viewerAccount.status, unknown.status]).toEqual([
			403, 403, 404,
		]);
		expect(setup.bank.requests).toEqual([]);
	});
});

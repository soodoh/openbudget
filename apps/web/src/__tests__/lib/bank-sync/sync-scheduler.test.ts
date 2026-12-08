import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankConnectionService } from "@/lib/bank-sync/bank-connection-service";
import {
	acquireSyncLease,
	SCHEDULER_TICK_MS,
	startBankSyncSchedulerFromEnv,
	syncDueConnections,
} from "@/lib/bank-sync/sync-scheduler";
import { SYNC_LEASE_MINUTES } from "@/lib/bank-sync/sync-timing";
import { BankSyncProviderError } from "@/lib/bank-sync/types";
import type { UpdateBankConnectionScheduleInput } from "@/lib/contracts/bank-sync";
import type { BudgetRole } from "@/lib/contracts/common";
import { createVault } from "@/lib/crypto/vault";
import { ServiceError } from "@/lib/services/payee-service";
import { providerTransaction } from "./fake-provider";
import { linkedConnection } from "./linked-connection";

const LINKED_AT = new Date("2025-12-01T12:00:00Z");
const at = (iso: string) => new Date(iso);
const minutes = (n: number) => n * 60_000;

function serviceError(action: () => unknown) {
	try {
		action();
	} catch (error) {
		if (error instanceof ServiceError) return error;
		throw error;
	}
	throw new Error("Expected a ServiceError");
}

describe("Bank Sync scheduler", () => {
	let setup: Awaited<ReturnType<typeof linkedConnection>>;
	let db: typeof setup.db;
	let bank: typeof setup.bank;

	const deps = () => setup.deps;
	const syncedIds = () => setup.syncedIds(setup.links[0].accountId);
	const connection = () => setup.connection();
	const setConnection: typeof setup.setConnection = (values) =>
		setup.setConnection(values);

	beforeEach(async () => {
		setup = await linkedConnection({ linkedAt: LINKED_AT });
		({ db, bank } = setup);
	});

	it("runs a due connection once when the in-process scheduler and the cron trigger fire at the same moment", async () => {
		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRN-9",
				date: "2025-12-02",
			}),
		);
		const now = at("2025-12-02T06:00:00Z");
		setConnection({ nextSyncAt: at("2025-12-02T05:00:00Z") });

		const [scheduled, cron] = await Promise.all([
			syncDueConnections(db, { now, deps: deps() }),
			syncDueConnections(db, { now, deps: deps() }),
		]);

		expect([...scheduled, ...cron].map((run) => run.status).sort()).toEqual([
			"skipped_locked",
			"synced",
		]);
		expect(bank.requests).toHaveLength(1);
		expect(syncedIds()).toEqual(["TRN-9"]);
		expect(connection().lastSyncedAt).toBe(now.toISOString());
	});

	it("lets a later run proceed once the lease of a run that crashed expires", async () => {
		const crashedAt = at("2025-12-02T06:00:00Z");
		setConnection({ nextSyncAt: crashedAt });
		// A run took the lease and died without releasing it.
		expect(acquireSyncLease(db, "connection", crashedAt)).not.toBeNull();

		const meanwhile = await syncDueConnections(db, {
			now: new Date(crashedAt.getTime() + minutes(SYNC_LEASE_MINUTES - 1)),
			deps: deps(),
		});
		const later = new Date(
			crashedAt.getTime() + minutes(SYNC_LEASE_MINUTES + 1),
		);
		const after = await syncDueConnections(db, { now: later, deps: deps() });

		expect(meanwhile.map((run) => run.status)).toEqual(["skipped_locked"]);
		expect(after.map((run) => run.status)).toEqual(["synced"]);
		expect(connection()).toMatchObject({
			syncing: false,
			lastSyncedAt: later.toISOString(),
		});
	});

	it("counts the first link's backfill as a sync, so the next one waits a full interval", async () => {
		const soon = await syncDueConnections(db, {
			now: new Date(LINKED_AT.getTime() + minutes(60)),
			deps: deps(),
		});

		expect(soon).toEqual([]);
		expect(connection()).toMatchObject({
			lastSyncedAt: LINKED_AT.toISOString(),
			// 6h default interval + 7 min jitter.
			nextSyncAt: new Date(LINKED_AT.getTime() + minutes(367)).toISOString(),
		});
	});

	it("schedules the next sync at the last sync plus the interval and the connection's jitter offset", async () => {
		setConnection({ nextSyncAt: null, syncIntervalMinutes: 720 });
		const now = at("2025-12-02T06:00:00Z");

		await syncDueConnections(db, { now, deps: deps() });
		const early = await syncDueConnections(db, {
			now: at("2025-12-02T18:06:00Z"),
			deps: deps(),
		});

		// 06:00 + 12h + 7 min jitter.
		expect(connection().nextSyncAt).toBe("2025-12-02T18:07:00.000Z");
		expect(early).toEqual([]);
	});

	it("pushes the next sync back exponentially after transient failures, capped, and resumes the interval after a success", async () => {
		bank.state.failWith = new BankSyncProviderError(
			"transient",
			"SimpleFIN is not responding. OpenBudget will try again later.",
		);
		let now = at("2025-12-02T06:00:00Z");
		setConnection({ nextSyncAt: now });
		const delays: number[] = [];
		for (let attempt = 0; attempt < 9; attempt++) {
			const [run] = await syncDueConnections(db, { now, deps: deps() });
			expect(run.status).toBe("failed");
			const next = new Date(connection().nextSyncAt ?? "");
			delays.push((next.getTime() - now.getTime()) / minutes(1));
			now = next;
		}

		expect(delays).toEqual([15, 30, 60, 120, 240, 480, 960, 1440, 1440]);
		expect(connection()).toMatchObject({
			status: "error",
			lastSyncedAt: LINKED_AT.toISOString(),
		});

		bank.state.failWith = null;
		await syncDueConnections(db, { now, deps: deps() });
		expect(connection()).toMatchObject({
			status: "active",
			lastSyncedAt: now.toISOString(),
			nextSyncAt: new Date(now.getTime() + minutes(367)).toISOString(),
		});
		bank.state.failWith = new BankSyncProviderError("transient", "Down again");
		const afterSuccess = new Date(now.getTime() + minutes(367));
		await syncDueConnections(db, { now: afterSuccess, deps: deps() });
		expect(connection().nextSyncAt).toBe(
			new Date(afterSuccess.getTime() + minutes(15)).toISOString(),
		);
	});

	it("stops retrying after an authentication failure until the connection is reconnected", async () => {
		bank.state.failWith = new BankSyncProviderError(
			"auth",
			"SimpleFIN rejected the saved credentials. Reconnect SimpleFIN with a new Setup Token.",
		);
		const now = at("2025-12-02T06:00:00Z");
		setConnection({ nextSyncAt: now });

		const [run] = await syncDueConnections(db, { now, deps: deps() });
		const requests = bank.requests.length;
		const weekLater = await syncDueConnections(db, {
			now: at("2025-12-09T06:00:00Z"),
			deps: deps(),
		});

		expect(run.status).toBe("failed");
		expect(connection().status).toBe("reconnect_required");
		expect(weekLater).toEqual([]);
		expect(bank.requests).toHaveLength(requests);
	});

	it("does nothing while Bank Sync is disabled, without marking connections for Reconnect", async () => {
		setConnection({ nextSyncAt: null });

		const runs = await syncDueConnections(db, {
			now: at("2025-12-02T06:00:00Z"),
			deps: { ...deps(), vault: () => createVault({}) },
		});

		expect(runs).toEqual([]);
		expect(bank.requests).toEqual([]);
		expect(connection().status).toBe("active");
	});

	it("lets only the Owner change the sync frequency, which reschedules the next sync from the last one", async () => {
		const connections = new BankConnectionService(db, {
			vault: () => setup.vault,
		});
		const change = (role: BudgetRole, syncIntervalMinutes: number) =>
			connections.updateSchedule("budget", "connection", role, {
				syncIntervalMinutes,
			} as UpdateBankConnectionScheduleInput);

		const editor = await serviceError(() => change("editor", 1440));
		const viewer = await serviceError(() => change("viewer", 1440));
		const invalid = await serviceError(() => change("owner", 5));
		const updated = change("owner", 1440);

		expect([editor.status, viewer.status, invalid.status]).toEqual([
			403, 403, 400,
		]);
		expect(updated).toMatchObject({
			syncIntervalMinutes: 1440,
			// Linked at Dec 1 12:00 + 24h + 7 min jitter.
			nextSyncAt: "2025-12-02T12:07:00.000Z",
		});
		expect(connection().syncIntervalMinutes).toBe(1440);
	});

	describe("in-process loop", () => {
		afterEach(() => vi.useRealTimers());

		it("syncs due connections on each tick by default and stops on shutdown", async () => {
			vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
			vi.setSystemTime(at("2025-12-02T06:00:00Z"));
			setConnection({ nextSyncAt: at("2025-12-02T06:00:30Z") });

			const stop = startBankSyncSchedulerFromEnv(db, {}, deps());
			try {
				await vi.advanceTimersByTimeAsync(SCHEDULER_TICK_MS);
				expect(bank.requests).toHaveLength(1);
				await vi.advanceTimersByTimeAsync(SCHEDULER_TICK_MS);
				expect(bank.requests).toHaveLength(1);
			} finally {
				stop?.();
			}
			setConnection({ nextSyncAt: null });
			await vi.advanceTimersByTimeAsync(SCHEDULER_TICK_MS);
			expect(bank.requests).toHaveLength(1);
		});

		it("starts no loop when SYNC_SCHEDULER_ENABLED=false", async () => {
			vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
			setConnection({ nextSyncAt: null });

			const stop = startBankSyncSchedulerFromEnv(
				db,
				{ SYNC_SCHEDULER_ENABLED: "false" },
				deps(),
			);
			await vi.advanceTimersByTimeAsync(SCHEDULER_TICK_MS * 10);

			expect(stop).toBeNull();
			expect(vi.getTimerCount()).toBe(0);
			expect(bank.requests).toEqual([]);
		});
	});

	it("does not sync a connection with no linked accounts", async () => {
		db.delete(schema.bankAccountLink).run();
		setConnection({ nextSyncAt: null });

		const runs = await syncDueConnections(db, {
			now: at("2025-12-02T06:00:00Z"),
			deps: deps(),
		});

		expect(runs).toEqual([]);
		expect(bank.requests).toEqual([]);
	});
});

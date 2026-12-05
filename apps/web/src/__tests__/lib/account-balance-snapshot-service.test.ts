import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { AccountBalanceSnapshotService } from "@/lib/services/account-balance-snapshot-service";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { ServiceError } from "@/lib/services/payee-service";
import { createTestDb } from "../test-utils";

function expectServiceError(
	fn: () => unknown,
	status: number,
	message?: string,
) {
	try {
		fn();
		expect.unreachable(`Expected ServiceError(${status})`);
	} catch (error) {
		expect(error).toBeInstanceOf(ServiceError);
		expect((error as ServiceError).status).toBe(status);
		if (message) {
			expect((error as ServiceError).message).toContain(message);
		}
	}
}

describe("AccountBalanceSnapshotService", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;
	let otherBudgetId: string;
	let accountId: string;
	let otherAccountId: string;
	let accountService: AccountService;
	let service: AccountBalanceSnapshotService;

	beforeEach(() => {
		db = createTestDb();
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Snapshot User",
				email: "snapshots@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		const budgetService = new BudgetService(db);
		budgetId = budgetService.create(userId, {
			name: "Household",
			currency: "USD",
		}).id;
		otherBudgetId = budgetService.create(userId, {
			name: "Other Budget",
			currency: "USD",
		}).id;

		accountService = new AccountService(db);
		accountId = accountService.create(budgetId, {
			name: "Primary Home",
			type: "real_estate",
		}).id;
		otherAccountId = accountService.create(budgetId, {
			name: "Family Car",
			type: "vehicle",
		}).id;

		service = new AccountBalanceSnapshotService(db);
	});

	it("lists snapshots newest date first and upserts by (accountId, date)", () => {
		expect(service.list(budgetId, accountId)).toEqual([]);

		const jan = service.upsert(
			budgetId,
			accountId,
			{ date: "2026-01-31", balance: 45000000 },
			"owner",
		);
		expect(jan).toMatchObject({
			accountId,
			date: "2026-01-31",
			balance: 45000000,
			source: "manual",
		});

		const mar = service.upsert(
			budgetId,
			accountId,
			{ date: "2026-03-31", balance: 46500000, source: "valuation" },
			"editor",
		);
		const feb = service.upsert(
			budgetId,
			accountId,
			{ date: "2026-02-28", balance: 0, source: "sync" },
			"owner",
		);

		// Upsert same (accountId, date) preserves id and updates balance/source
		const janUpdated = service.upsert(
			budgetId,
			accountId,
			{ date: "2026-01-31", balance: 45500000, source: "manual" },
			"editor",
		);
		expect(janUpdated.id).toBe(jan.id);
		expect(janUpdated.balance).toBe(45500000);
		expect(janUpdated.source).toBe("manual");

		// Another account can store a snapshot for the same date independently
		const carJan = service.upsert(
			budgetId,
			otherAccountId,
			{ date: "2026-01-31", balance: -1250000 },
			"owner",
		);
		expect(carJan.balance).toBe(-1250000);

		const list = service.list(budgetId, accountId);
		expect(
			list.map((row) => ({
				id: row.id,
				date: row.date,
				balance: row.balance,
				source: row.source,
			})),
		).toEqual([
			{
				id: mar.id,
				date: "2026-03-31",
				balance: 46500000,
				source: "valuation",
			},
			{ id: feb.id, date: "2026-02-28", balance: 0, source: "sync" },
			{ id: jan.id, date: "2026-01-31", balance: 45500000, source: "manual" },
		]);
	});

	it("validates date, balance, source, and budget/account ownership", () => {
		expectServiceError(
			() => service.list(otherBudgetId, accountId),
			404,
			"Account not found",
		);
		expectServiceError(
			() =>
				service.upsert(budgetId, accountId, {
					date: "2026-02-30",
					balance: 1000,
				}),
			400,
		);
		expectServiceError(
			() =>
				service.upsert(budgetId, accountId, {
					date: "2026-01-15",
					balance: 12.34,
				}),
			400,
		);
		expectServiceError(
			() =>
				service.upsert(budgetId, accountId, {
					date: "2026-01-15",
					balance: 1000,
					source: "invalid" as never,
				}),
			400,
		);
		expectServiceError(
			() =>
				service.upsert(otherBudgetId, accountId, {
					date: "2026-01-15",
					balance: 1000,
				}),
			404,
			"Account not found",
		);
	});

	it("deletes snapshots scoped to the budget and account", () => {
		const snap = service.upsert(budgetId, accountId, {
			date: "2026-01-31",
			balance: 500000,
		});

		// Cannot delete using wrong accountId or wrong budgetId
		expectServiceError(
			() => service.delete(budgetId, otherAccountId, snap.id, "owner"),
			404,
			"Account balance snapshot not found",
		);
		expectServiceError(
			() => service.delete(otherBudgetId, accountId, snap.id, "owner"),
			404,
			"Account not found",
		);

		service.delete(budgetId, accountId, snap.id, "editor");
		expect(service.list(budgetId, accountId)).toEqual([]);

		expectServiceError(
			() => service.delete(budgetId, accountId, snap.id, "owner"),
			404,
			"Account balance snapshot not found",
		);
	});

	it("imports Balance History CSV (date,balance) with upsert semantics and currency awareness", () => {
		const existing = service.upsert(budgetId, accountId, {
			date: "2026-01-31",
			balance: 40000000,
			source: "manual",
		});

		const csv = [
			"Date, Balance",
			'2026-01-31,"$410,000.00"',
			"2026-02-28,415000.5",
			"2026-03-31,(12500.25)",
			// Duplicate date within same CSV: later row wins
			"2026-02-28,420000.00",
		].join("\n");

		const result = service.importCsv(
			budgetId,
			accountId,
			{ contents: csv },
			"editor",
		);

		expect(result.importedCount).toBe(3);
		expect(result.createdCount).toBe(2);
		expect(result.updatedCount).toBe(1);
		expect(
			result.snapshots.map((s) => ({
				date: s.date,
				balance: s.balance,
				source: s.source,
			})),
		).toEqual([
			{ date: "2026-03-31", balance: -1250025, source: "csv" },
			{ date: "2026-02-28", balance: 42000000, source: "csv" },
			{ date: "2026-01-31", balance: 41000000, source: "csv" },
		]);

		const listed = service.list(budgetId, accountId);
		const janRow = listed.find((s) => s.date === "2026-01-31");
		expect(janRow?.id).toBe(existing.id);
		expect(janRow?.balance).toBe(41000000);
		expect(janRow?.source).toBe("csv");
	});

	it("uses the budget currency minor-unit exponent when importing CSV balances", () => {
		const budgetService = new BudgetService(db);
		const jpyBudgetId = budgetService.create(userId, {
			name: "Tokyo",
			currency: "JPY",
		}).id;
		const jpyAccountId = accountService.create(jpyBudgetId, {
			name: "Condo",
			type: "real_estate",
		}).id;

		const jpyResult = service.importCsv(jpyBudgetId, jpyAccountId, {
			contents: "date,balance\n2026-01-01,50000000\n",
		});
		expect(jpyResult.snapshots[0]?.balance).toBe(50000000);

		const kwdBudgetId = budgetService.create(userId, {
			name: "Kuwait",
			currency: "KWD",
		}).id;
		const kwdAccountId = accountService.create(kwdBudgetId, {
			name: "Asset",
			type: "other_asset",
		}).id;

		const kwdResult = service.importCsv(kwdBudgetId, kwdAccountId, {
			contents: "date,balance\n2026-01-01,125.500\n",
		});
		expect(kwdResult.snapshots[0]?.balance).toBe(125500);
	});

	it("rejects invalid CSV inputs atomically without partial writes", () => {
		service.upsert(budgetId, accountId, {
			date: "2026-01-01",
			balance: 10000,
		});

		// Missing required balance column
		expectServiceError(
			() =>
				service.importCsv(budgetId, accountId, {
					contents: "date,amount\n2026-02-01,500.00\n",
				}),
			400,
			"date",
		);

		// Empty / header-only CSV
		expectServiceError(
			() =>
				service.importCsv(budgetId, accountId, {
					contents: "date,balance\n",
				}),
			400,
		);

		// One valid row + one invalid row -> atomic rollback
		expectServiceError(
			() =>
				service.importCsv(budgetId, accountId, {
					contents:
						"date,balance\n2026-02-01,500.00\n2026-02-30,600.00\n2026-03-01,not-a-number\n",
				}),
			400,
			"Row 3",
		);

		// Malformed CSV quotes
		expectServiceError(
			() =>
				service.importCsv(budgetId, accountId, {
					contents: 'date,balance\n2026-02-01,"unterminated',
				}),
			400,
		);

		// Existing snapshot remains intact and no partial rows were committed
		expect(service.list(budgetId, accountId)).toHaveLength(1);
		expect(service.list(budgetId, accountId)[0]?.balance).toBe(10000);
	});

	it("enforces Owner/Editor write RBAC and keeps Viewer strictly read-only", () => {
		const created = service.upsert(
			budgetId,
			accountId,
			{ date: "2026-01-01", balance: 100000 },
			"owner",
		);

		// Viewer can read
		expect(service.list(budgetId, accountId)).toHaveLength(1);

		// Viewer cannot upsert, delete, or import CSV
		expectServiceError(
			() =>
				service.upsert(
					budgetId,
					accountId,
					{ date: "2026-02-01", balance: 200000 },
					"viewer",
				),
			403,
			"Forbidden",
		);
		expectServiceError(
			() => service.delete(budgetId, accountId, created.id, "viewer"),
			403,
			"Forbidden",
		);
		expectServiceError(
			() =>
				service.importCsv(
					budgetId,
					accountId,
					{ contents: "date,balance\n2026-02-01,2000.00\n" },
					"viewer",
				),
			403,
			"Forbidden",
		);

		// Editor can upsert, import CSV, and delete
		const edited = service.upsert(
			budgetId,
			accountId,
			{ date: "2026-01-01", balance: 120000 },
			"editor",
		);
		expect(edited.balance).toBe(120000);

		const imported = service.importCsv(
			budgetId,
			accountId,
			{ contents: "date,balance\n2026-02-01,1500.00\n" },
			"editor",
		);
		expect(imported.importedCount).toBe(1);

		service.delete(budgetId, accountId, created.id, "editor");
		expect(service.list(budgetId, accountId)).toHaveLength(1);
	});

	it("cascade deletes snapshots when the parent account is deleted", () => {
		service.upsert(budgetId, accountId, {
			date: "2026-01-01",
			balance: 50000000,
		});
		service.upsert(budgetId, accountId, {
			date: "2026-02-01",
			balance: 51000000,
		});

		accountService.delete(budgetId, accountId, "owner");

		const remaining = db
			.select()
			.from(schema.accountBalanceSnapshot)
			.where(eq(schema.accountBalanceSnapshot.accountId, accountId))
			.all();
		expect(remaining).toEqual([]);
	});
});

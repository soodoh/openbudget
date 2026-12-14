import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { Minor, Month } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { AutoAssignService } from "@/lib/services/auto-assign-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { PayeeService } from "@/lib/services/payee-service";
import {
	loadScheduledCategoryLines,
	readScheduledOutflowProjections,
	scheduledCategoryNetInMonth,
} from "@/lib/services/scheduled-outflow-projections";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const DECEMBER: Month = "2026-12";
const MAY: Month = "2027-05";
const JUNE: Month = "2027-06";

describe("scheduled outflow projections and resolved overrides", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;
	let accountId: string;
	let rentId: string;

	beforeEach(() => {
		db = createTestDb();
		userId = generateId();
		const groupId = generateId();
		budgetId = generateId();
		accountId = generateId();
		rentId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Planner",
				email: `${userId}@example.com`,
				emailVerified: false,
			})
			.run();
		db.insert(schema.budget)
			.values({ id: budgetId, name: "B", timezone: "UTC", createdBy: userId })
			.run();
		db.insert(schema.budgetMember)
			.values({ id: generateId(), budgetId, userId, role: "owner" })
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: accountId,
				budgetId,
				name: "Checking",
				type: "checking",
				onBudget: true,
			})
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: groupId, budgetId, name: "Living", kind: "expense" })
			.run();
		db.insert(schema.category)
			.values({ id: rentId, groupId, name: "Rent" })
			.run();
	});

	function schedule(
		values: Partial<typeof schema.scheduledTransaction.$inferInsert> & {
			nextDate: string;
			amount: Minor;
		},
	): string {
		const id = generateId();
		db.insert(schema.scheduledTransaction)
			.values({
				id,
				accountId,
				categoryId: rentId,
				frequency: "monthly",
				...values,
			})
			.run();
		return id;
	}

	function override(
		scheduleId: string,
		occurrenceDate: string,
		status: "skipped" | "linked",
		linkedTransactionId: string | null = null,
	): void {
		db.insert(schema.scheduledTransactionOccurrence)
			.values({
				scheduledTransactionId: scheduleId,
				occurrenceDate,
				status,
				linkedTransactionId,
			})
			.run();
	}

	function ledgerTransaction(date: string, amount: Minor): string {
		const id = generateId();
		db.insert(schema.transaction)
			.values({ id, accountId, categoryId: rentId, date, amount })
			.run();
		return id;
	}

	function project(month: Month) {
		return readScheduledOutflowProjections(db, budgetId, month, false).get(
			rentId,
		);
	}

	function net(month: Month): number | undefined {
		return scheduledCategoryNetInMonth(
			loadScheduledCategoryLines(db, budgetId, {
				throughMonth: month,
				includeClosedAccounts: false,
			}),
			month,
		).get(rentId);
	}

	it("leaves out a skipped future occurrence and keeps the other months", () => {
		const id = schedule({ nextDate: "2027-05-01", amount: -10000 });
		override(id, "2027-06-01", "skipped");

		expect(project(MAY)).toMatchObject({
			scheduledOutflow: 10000,
			scheduledCount: 1,
		});
		expect(project(JUNE)).toBeUndefined();
		expect(net(MAY)).toBe(-10000);
		expect(net(JUNE)).toBeUndefined();
	});

	it("leaves out an occurrence already posted ahead of nextDate, keeps the current month unchanged, and projects it again once its posted transaction is deleted", () => {
		const id = schedule({ nextDate: "2027-05-01", amount: -10000 });
		const schedules = new ScheduledTransactionService(db);
		const grid = new BudgetGridService(db);
		const { transactionId } = schedules.postOccurrence(
			budgetId,
			id,
			"2027-06-01",
		);

		expect(project(MAY)).toMatchObject({
			scheduledOutflow: 10000,
			scheduledCount: 1,
		});
		expect([...(project(MAY)?.outflowsByDate ?? [])]).toEqual([
			["2027-05-01", 10000],
		]);
		expect(net(MAY)).toBe(-10000);
		expect(project(JUNE)).toBeUndefined();
		expect(net(JUNE)).toBeUndefined();
		expect(
			grid.getGridData(budgetId, JUNE).groups[0].categories[0].plan,
		).toMatchObject({
			scheduledOutflow: 0,
			scheduledCount: 0,
		});

		new TransactionService(db).delete(budgetId, transactionId);

		expect(project(JUNE)).toMatchObject({
			scheduledOutflow: 10000,
			scheduledCount: 1,
		});
		expect(net(JUNE)).toBe(-10000);
		expect(
			grid.getGridData(budgetId, JUNE).groups[0].categories[0].plan
				.scheduledOutflow,
		).toBe(10000);
	});

	it("leaves out a weekly occurrence entered ahead in the same month without double-counting in shortfall or Auto-Assign, and restores it when deleted", () => {
		const schedules = new ScheduledTransactionService(db);
		const transactions = new TransactionService(db);
		const grid = new BudgetGridService(db);
		const autoAssign = new AutoAssignService(db);
		// Seed Ready to Assign so Auto-Assign can fund all December needs.
		transactions.create(budgetId, {
			accountId,
			categoryId: null,
			date: "2026-12-01",
			amount: 50000,
		});
		// Weekly -$55 schedule with nextDate Dec 13 (occurrences Dec 13, 20, 27).
		const id = schedule({
			frequency: "weekly",
			nextDate: "2026-12-13",
			amount: -5500,
		});

		const { transactionId, nextDate } = schedules.postOccurrence(
			budgetId,
			id,
			"2026-12-20",
		);
		expect(nextDate).toBe("2026-12-13");

		const decProjection = project(DECEMBER);
		expect(decProjection?.scheduledOutflow).toBe(11000);
		expect(decProjection?.scheduledCount).toBe(2);
		expect([...(decProjection?.outflowsByDate ?? [])]).toEqual([
			["2026-12-13", 5500],
			["2026-12-27", 5500],
		]);
		expect(net(DECEMBER)).toBe(-11000);

		// Auto-Assign funds the -$55 already spent plus the 2 remaining $55 bills ($165 total, not $220).
		const preview = autoAssign.preview(budgetId, {
			month: DECEMBER,
			strategy: "underfunded",
		});
		expect(preview.items).toEqual([
			expect.objectContaining({
				categoryId: rentId,
				before: 0,
				after: 16500,
			}),
		]);
		autoAssign.apply(budgetId, DECEMBER, preview.items, userId);

		const categoryRow = grid.getGridData(budgetId, DECEMBER).groups[0]
			.categories[0];
		expect(categoryRow).toMatchObject({
			assigned: 16500,
			activity: -5500,
			available: 11000,
			plan: {
				scheduledOutflow: 11000,
				scheduledCount: 2,
				status: "funded",
				needed: 0,
			},
		});

		transactions.delete(budgetId, transactionId);

		const restored = project(DECEMBER);
		expect(restored?.scheduledOutflow).toBe(16500);
		expect(restored?.scheduledCount).toBe(3);
		expect([...(restored?.outflowsByDate ?? [])]).toEqual([
			["2026-12-13", 5500],
			["2026-12-20", 5500],
			["2026-12-27", 5500],
		]);
		expect(net(DECEMBER)).toBe(-16500);
	});

	it("keeps an occurrence entered ahead excluded after its ledger row is re-dated, and keeps earlier re-dated posts paired to their own occurrences", () => {
		const schedules = new ScheduledTransactionService(db);
		const transactions = new TransactionService(db);
		const id = schedule({
			frequency: "weekly",
			nextDate: "2026-12-06",
			amount: -5500,
		});

		// Post Dec 6 normally (moving nextDate to Dec 13) and re-date it to Dec 7.
		const dec6 = schedules.postOccurrence(budgetId, id, "2026-12-06");
		expect(dec6.nextDate).toBe("2026-12-13");
		transactions.update(budgetId, dec6.transactionId, { date: "2026-12-07" });

		// Enter Dec 20 ahead and re-date it within December, then across a month boundary.
		const dec20 = schedules.postOccurrence(budgetId, id, "2026-12-20");
		for (const editedDate of ["2026-12-22", "2026-11-30"] as const) {
			transactions.update(budgetId, dec20.transactionId, { date: editedDate });

			const plan = project(DECEMBER);
			expect(plan?.scheduledOutflow).toBe(11000);
			expect(plan?.scheduledCount).toBe(2);
			expect([...(plan?.outflowsByDate ?? [])]).toEqual([
				["2026-12-13", 5500],
				["2026-12-27", 5500],
			]);
			expect(net(DECEMBER)).toBe(-11000);
		}

		// Deleting Dec 20's transaction restores Dec 20 even though Dec 6's re-dated row remains.
		transactions.delete(budgetId, dec20.transactionId);

		const restored = project(DECEMBER);
		expect(restored?.scheduledOutflow).toBe(16500);
		expect(restored?.scheduledCount).toBe(3);
		expect([...(restored?.outflowsByDate ?? [])]).toEqual([
			["2026-12-13", 5500],
			["2026-12-20", 5500],
			["2026-12-27", 5500],
		]);
		expect(net(DECEMBER)).toBe(-16500);
	});

	it("leaves out only the skipped occurrence of a biweekly schedule", () => {
		// 2027-05-03 and 2027-05-17 and 2027-05-31 are the occurrences of May.
		const id = schedule({
			nextDate: "2027-05-03",
			amount: -2000,
			frequency: "biweekly",
		});
		override(id, "2027-05-17", "skipped");

		const plan = project(MAY);
		expect(plan?.scheduledOutflow).toBe(4000);
		expect(plan?.scheduledCount).toBe(2);
		expect([...(plan?.outflowsByDate ?? [])]).toEqual([
			["2027-05-03", 2000],
			["2027-05-31", 2000],
		]);
		expect(net(MAY)).toBe(-4000);
	});

	it("leaves out a live linked occurrence and projects it again once the transaction is deleted", () => {
		const id = schedule({ nextDate: "2027-05-01", amount: -10000 });
		const linked = ledgerTransaction("2027-06-03", -10000);
		override(id, "2027-06-01", "linked", linked);

		expect(project(JUNE)).toBeUndefined();
		expect(net(JUNE)).toBeUndefined();

		db.delete(schema.transaction)
			.where(eq(schema.transaction.id, linked))
			.run();

		expect(project(JUNE)).toMatchObject({
			scheduledOutflow: 10000,
			scheduledCount: 1,
		});
		expect(net(JUNE)).toBe(-10000);
	});

	it("projects a linked future occurrence while its linked transaction is hidden, and leaves it out again once unhidden", () => {
		const schedules = new ScheduledTransactionService(db);
		const transactions = new TransactionService(db);
		const grid = new BudgetGridService(db);
		const landlord = new PayeeService(db).create(
			budgetId,
			{ name: "Landlord" },
			"editor",
		);
		const created = schedules.create(budgetId, {
			accountId,
			categoryId: rentId,
			payeeId: landlord.id,
			frequency: "monthly",
			nextDate: "2027-05-01",
			amount: -10000,
		});
		const linked = transactions.create(budgetId, {
			accountId,
			categoryId: rentId,
			payeeId: landlord.id,
			date: "2027-06-03",
			amount: -10000,
		});
		schedules.linkOccurrence(
			budgetId,
			created.id,
			"2027-06-01",
			linked.id,
			"editor",
		);

		expect(project(JUNE)).toBeUndefined();
		expect(net(JUNE)).toBeUndefined();
		expect(
			grid.getGridData(budgetId, JUNE).groups[0].categories[0].plan
				.scheduledOutflow,
		).toBe(0);

		transactions.update(budgetId, linked.id, { isHidden: true });

		expect(project(JUNE)).toMatchObject({
			scheduledOutflow: 10000,
			scheduledCount: 1,
		});
		expect(net(JUNE)).toBe(-10000);
		expect(
			grid.getGridData(budgetId, JUNE).groups[0].categories[0].plan
				.scheduledOutflow,
		).toBe(10000);

		transactions.update(budgetId, linked.id, { isHidden: false });

		expect(project(JUNE)).toBeUndefined();
		expect(net(JUNE)).toBeUndefined();
		expect(
			grid.getGridData(budgetId, JUNE).groups[0].categories[0].plan
				.scheduledOutflow,
		).toBe(0);
	});

	it("ignores override and posted rows on dates that are not occurrences of the schedule", () => {
		const schedules = new ScheduledTransactionService(db);
		const id = schedule({ nextDate: "2027-05-15", amount: -10000 });
		schedules.postOccurrence(budgetId, id, "2027-06-15");
		schedules.update(budgetId, id, {
			nextDate: "2027-05-01",
			expectedNextDate: "2027-05-15",
		});
		override(id, "2027-06-20", "skipped");
		override(id, "2027-05-20", "skipped");

		expect(project(MAY)?.scheduledOutflow).toBe(10000);
		expect(project(JUNE)?.scheduledOutflow).toBe(10000);
		expect(net(JUNE)).toBe(-10000);
	});

	it("does not let one schedule's override hide another schedule's occurrence", () => {
		const skipped = schedule({ nextDate: "2027-05-01", amount: -10000 });
		schedule({ nextDate: "2027-05-01", amount: -3000 });
		override(skipped, "2027-06-01", "skipped");

		expect(project(JUNE)).toMatchObject({
			scheduledOutflow: 3000,
			scheduledCount: 1,
		});
		expect(net(JUNE)).toBe(-3000);
	});
});

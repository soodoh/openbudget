import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { Minor, Month } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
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

const MAY: Month = "2027-05";
const JUNE: Month = "2027-06";

describe("scheduled outflow projections and resolved overrides", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let budgetId: string;
	let accountId: string;
	let rentId: string;

	beforeEach(() => {
		db = createTestDb();
		const userId = generateId();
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

	it("leaves out an occurrence already posted ahead of nextDate, and projects it again once its posted transaction is deleted", () => {
		const id = schedule({ nextDate: "2027-05-01", amount: -10000 });
		const schedules = new ScheduledTransactionService(db);
		const grid = new BudgetGridService(db);
		const { transactionId } = schedules.postOccurrence(
			budgetId,
			id,
			"2027-06-01",
		);

		expect(project(MAY)).toMatchObject({ scheduledCount: 1 });
		expect(project(JUNE)).toBeUndefined();
		expect(net(JUNE)).toBeUndefined();
		expect(
			grid.getGridData(budgetId, JUNE).groups[0].categories[0].plan
				.scheduledOutflow,
		).toBe(0);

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

	it("ignores override rows on dates that are not occurrences of the schedule", () => {
		const id = schedule({ nextDate: "2027-05-01", amount: -10000 });
		override(id, "2027-06-15", "skipped");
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

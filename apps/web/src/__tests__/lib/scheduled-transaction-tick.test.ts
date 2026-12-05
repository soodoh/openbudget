import { afterEach, describe, expect, it, vi } from "vitest";
import { budget, financialAccount, user } from "@/db/schema";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { startScheduledTransactionTick } from "@/lib/services/scheduled-transaction-tick";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const intervalMs = 1_000;

describe("startScheduledTransactionTick", () => {
	afterEach(() => vi.useRealTimers());

	it("catches up each Budget on a tick and stops posting after shutdown", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2024-04-01T06:59:59.000Z"));
		const db = createTestDb();
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		const budgets = ["America/Los_Angeles", "Pacific/Honolulu"];
		db.insert(budget)
			.values(
				budgets.map((timezone) => ({
					id: timezone,
					timezone,
					name: timezone,
					createdBy: "owner",
				})),
			)
			.run();
		db.insert(financialAccount)
			.values(
				budgets.map((budgetId) => ({
					id: budgetId,
					budgetId,
					name: "Checking",
					type: "checking" as const,
				})),
			)
			.run();
		const schedules = new ScheduledTransactionService(db);
		for (const budgetId of budgets) {
			schedules.create(budgetId, {
				accountId: budgetId,
				frequency: "daily",
				nextDate: "2024-03-31",
				amount: -100,
			});
		}
		const ledger = new TransactionService(db);
		const dates = (budgetId: string) =>
			ledger
				.list(budgetId, { reviewStatus: "needs_review" })
				.transactions.map(({ date }) => date);

		const stop = startScheduledTransactionTick(db, intervalMs);
		try {
			expect(dates(budgets[0])).toEqual([]);
			vi.advanceTimersByTime(intervalMs);
			expect(dates(budgets[0])).toEqual(["2024-04-01", "2024-03-31"]);
			expect(dates(budgets[1])).toEqual(["2024-03-31"]);
			vi.advanceTimersByTime(intervalMs);
			expect(dates(budgets[0])).toEqual(["2024-04-01", "2024-03-31"]);
		} finally {
			stop();
		}
		stop();
		vi.setSystemTime(new Date("2024-04-03T12:00:00Z"));
		vi.advanceTimersByTime(intervalMs);
		expect(dates(budgets[1])).toEqual(["2024-03-31"]);
		expect(vi.getTimerCount()).toBe(0);
	});
});

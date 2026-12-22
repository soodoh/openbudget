import { afterEach, describe, expect, it, vi } from "vitest";
import { budget, financialAccount, user } from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { startScheduledTransactionTick } from "@/lib/services/scheduled-transaction-tick";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const intervalMs = 1_000;

describe("startScheduledTransactionTick", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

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

	it("posts loan interest for the other Budgets when one Budget fails", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-15T12:00:00Z"));
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const db = createTestDb();
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		const accounts = new AccountService(db);
		const loans = ["a", "b", "c"].map((id) => {
			db.insert(budget).values({ id, name: id, createdBy: "owner" }).run();
			return accounts.create(id, {
				name: "Loan",
				type: "loan_auto",
				openingBalance: -1_200_000,
				loanTerms: { aprBasisPoints: 600, paymentDueDay: 15 },
			}).id;
		});
		// A write the database refuses, for one Budget's postings only.
		db.$client.run(`
			CREATE TRIGGER refuse_b BEFORE INSERT ON "transaction"
			WHEN NEW.account_id = '${loans[1]}'
			BEGIN SELECT RAISE(ABORT, 'refused'); END;
		`);
		vi.setSystemTime(new Date("2026-02-15T12:00:00Z"));

		const stop = startScheduledTransactionTick(db, intervalMs);
		vi.advanceTimersByTime(intervalMs);
		stop();

		const balances = ["a", "b", "c"].map(
			(id) => accounts.list(id)[0].workingBalance,
		);
		expect(balances).toEqual([-1_206_000, -1_200_000, -1_206_000]);
		expect(error).toHaveBeenCalledOnce();
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining("Budget b"),
			expect.anything(),
		);
	});
});

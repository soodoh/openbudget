import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { Day } from "@/lib/contracts/common";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { catchUpDuePostings } from "@/lib/services/due-postings";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const noon = (day: Day) => new Date(`${day}T12:00:00Z`);

describe("catchUpDuePostings", () => {
	let db: ReturnType<typeof createTestDb>;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
	});
	afterEach(() => vi.restoreAllMocks());

	const createBudget = (timezone = "UTC") =>
		new BudgetService(db).create("owner", {
			name: "Household",
			mode: "forecast",
			timezone,
		}).id;

	/** $12,000.00 owed at 6.00% APR with $50.00 escrow, due on the 15th. */
	const openLoan = (budgetId: string, addedOn: Day) =>
		new AccountService(db, undefined, undefined, () => noon(addedOn)).create(
			budgetId,
			{
				name: "Car",
				type: "loan_auto",
				openingBalance: -1_200_000,
				openingDate: "2025-11-01",
				loanTerms: {
					aprBasisPoints: 600,
					minimumPayment: 40_000,
					monthlyEscrowFees: 5_000,
					paymentDueDay: 15,
				},
			},
		).id;

	const schedule = (budgetId: string, accountId: string, nextDate: Day) =>
		new ScheduledTransactionService(db).create(budgetId, {
			accountId,
			frequency: "monthly",
			nextDate,
			amount: 200_000,
		});

	/** Everything in the ledger but the loan's Starting Balance, oldest first. */
	const posted = (budgetId: string) =>
		new TransactionService(db)
			.list(budgetId, { entryKind: "normal" })
			.transactions.map(({ date, amount }) => [date, amount])
			.sort();

	it("posts a scheduled payment before the interest due the same day", () => {
		const budgetId = createBudget();
		schedule(budgetId, openLoan(budgetId, "2026-01-20"), "2026-02-15");

		catchUpDuePostings(db, budgetId, noon("2026-02-15"));

		expect(posted(budgetId)).toEqual([
			// 0.5% of $10,000.00, not $12,000.00, and escrow.
			["2026-02-15", -10_000],
			["2026-02-15", 200_000],
		]);
	});

	it("posts nothing on a second call", () => {
		const budgetId = createBudget();
		schedule(budgetId, openLoan(budgetId, "2026-01-20"), "2026-02-15");
		catchUpDuePostings(db, budgetId, noon("2026-03-20"));
		const first = posted(budgetId);
		expect(first).toHaveLength(4);

		catchUpDuePostings(db, budgetId, noon("2026-03-20"));

		expect(posted(budgetId)).toEqual(first);
	});

	it("follows the Budget's timezone", () => {
		const budgetId = createBudget("Pacific/Honolulu");
		schedule(budgetId, openLoan(budgetId, "2026-01-20"), "2026-02-15");

		// Still February 14 there.
		expect(
			catchUpDuePostings(db, budgetId, new Date("2026-02-15T05:00:00Z")),
		).toMatchObject({ budgetId, today: "2026-02-14" });
		expect(posted(budgetId)).toEqual([]);

		expect(catchUpDuePostings(db, budgetId, noon("2026-02-15"))).toMatchObject({
			budgetId,
			today: "2026-02-15",
		});
		expect(posted(budgetId)).toHaveLength(2);
	});

	it("opens a transaction only when something is due", () => {
		const budgetId = createBudget();
		const loan = openLoan(budgetId, "2026-01-20");
		const transactions = vi.spyOn(db, "transaction");
		const opened = (day: Day) => {
			transactions.mockClear();
			catchUpDuePostings(db, budgetId, noon(day));
			return transactions.mock.calls.length;
		};

		expect(opened("2026-02-14")).toBe(0);
		expect(opened("2026-02-15")).toBe(1);
		expect(opened("2026-02-15")).toBe(0);
		// The loan's next due day is still ahead this month.
		expect(opened("2026-03-14")).toBe(0);

		schedule(budgetId, loan, "2026-03-10");
		expect(opened("2026-03-09")).toBe(0);
		expect(opened("2026-03-10")).toBe(1);
	});

	it("posts inside a caller's transaction and rolls back with it", () => {
		const budgetId = createBudget();
		schedule(budgetId, openLoan(budgetId, "2026-01-20"), "2026-02-15");

		expect(() =>
			db.transaction((tx) => {
				catchUpDuePostings(tx, budgetId, noon("2026-02-15"));
				expect(
					new TransactionService(tx).list(budgetId, { entryKind: "normal" })
						.transactions,
				).toHaveLength(2);
				throw new Error("roll back");
			}),
		).toThrow("roll back");
		expect(posted(budgetId)).toEqual([]);

		catchUpDuePostings(db, budgetId, noon("2026-02-15"));
		expect(posted(budgetId)).toHaveLength(2);
	});
});

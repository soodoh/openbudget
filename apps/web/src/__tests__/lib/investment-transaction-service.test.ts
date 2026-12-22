import { beforeEach, describe, expect, it } from "vitest";
import { budget, user } from "@/db/schema";
import type { CreateInvestmentTransactionInput } from "@/lib/contracts/investments";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { ForecastActualService } from "@/lib/services/forecast-actual-service";
import { InvestmentService } from "@/lib/services/investment-service";
import { InvestmentTransactionService } from "@/lib/services/investment-transaction-service";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

const MONTH = "2026-03";

/** These tests value from cached FX rates only; fx-rate-service.test.ts covers fetching. */
const noFx = { refreshBudgetRates: async () => {} };

describe("InvestmentTransactionService", () => {
	let db: ReturnType<typeof createTestDb>;
	let accounts: AccountService;
	let investments: InvestmentService;
	let transactions: InvestmentTransactionService;

	beforeEach(() => {
		db = createTestDb();
		accounts = new AccountService(db);
		investments = new InvestmentService(db, { fxRates: noFx });
		transactions = new InvestmentTransactionService(db, { fxRates: noFx });
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(budget)
			.values([
				{
					id: "budget-zb",
					name: "Zero-Based Budget",
					currency: "USD",
					mode: "zero_based",
					createdBy: "owner",
				},
				{
					id: "budget-fc",
					name: "Forecast Budget",
					currency: "USD",
					mode: "forecast",
					createdBy: "owner",
				},
			])
			.run();
	});

	async function setUpBrokerage(
		budgetId: string,
		cashSettlementBalance = 1_000_000,
	) {
		const brokerage = accounts.create(
			budgetId,
			{
				name: "Taxable Brokerage",
				type: "inv_brokerage",
				cashSettlementBalance,
			},
			"owner",
		);
		const acme = await investments.createHolding(
			budgetId,
			brokerage.id,
			{
				symbol: "ACME",
				name: "Acme Corp",
				assetClass: "us_equity",
				quantity: "0",
				pricingSource: "manual",
				manualPrice: 7_000,
			},
			"owner",
		);
		return { accountId: brokerage.id, holdingId: acme.id };
	}

	function record(
		budgetId: string,
		accountId: string,
		input: CreateInvestmentTransactionInput,
		role: "owner" | "editor" | "viewer" = "editor",
	) {
		return transactions.create(budgetId, accountId, input, role);
	}

	async function holdingOf(
		budgetId: string,
		accountId: string,
		holdingId: string,
	) {
		const detail = await investments.getAccountDetail(budgetId, accountId);
		const holding = detail.holdings.find((h) => h.id === holdingId);
		if (!holding) throw new Error("holding missing");
		return { holding, cash: detail.cashSettlementBalance, detail };
	}

	function budgetActivity(budgetId: string) {
		const reports = new ReportService(db);
		const spending = reports.getSpendingBreakdown(
			budgetId,
			monthsReportPeriod(MONTH, MONTH),
		);
		const incomeExpense = reports.getIncomeExpense(
			budgetId,
			monthsReportPeriod(MONTH, MONTH),
		);
		return {
			spendingTotal: spending.total,
			spendingItems: spending.items.length,
			income: incomeExpense.rows[0]?.income ?? 0,
			expenses: incomeExpense.rows[0]?.expenses ?? 0,
		};
	}

	it.each(["budget-zb", "budget-fc"] as const)(
		"satisfies the worked acceptance example (average cost basis + split + partial sell + budget isolation) in %s",
		async (budgetId) => {
			const { accountId, holdingId } = await setUpBrokerage(budgetId);
			const zbGridBefore =
				budgetId === "budget-zb"
					? new BudgetGridService(db).getGridData(budgetId, MONTH)
					: null;

			// (1) buy 10 ACME @ $100.00 with $5.00 fee
			await record(budgetId, accountId, {
				date: "2026-03-02",
				kind: "buy",
				holdingId,
				quantity: "10",
				unitPrice: 10_000,
				fees: 500,
			});
			let state = await holdingOf(budgetId, accountId, holdingId);
			expect(state.holding.quantity).toBe("10");
			expect(state.holding.averageCostBasis).toBe(10_050);
			expect(state.cash).toBe(899_500);

			// (2) buy 5 ACME @ $130.00, no fee
			await record(budgetId, accountId, {
				date: "2026-03-03",
				kind: "buy",
				holdingId,
				quantity: "5",
				unitPrice: 13_000,
				fees: 0,
			});
			state = await holdingOf(budgetId, accountId, holdingId);
			expect(state.holding.quantity).toBe("15");
			expect(state.holding.averageCostBasis).toBe(11_033);
			expect(state.cash).toBe(834_500);

			// (3) 2-for-1 split
			await record(budgetId, accountId, {
				date: "2026-03-04",
				kind: "split",
				holdingId,
				quantity: "2",
			});
			state = await holdingOf(budgetId, accountId, holdingId);
			expect(state.holding.quantity).toBe("30");
			expect(state.holding.averageCostBasis).toBe(5_517);
			expect(state.cash).toBe(834_500);

			// (4) sell 10 @ $70.00 with $2.00 fee
			await record(budgetId, accountId, {
				date: "2026-03-05",
				kind: "sell",
				holdingId,
				quantity: "10",
				unitPrice: 7_000,
				fees: 200,
			});
			state = await holdingOf(budgetId, accountId, holdingId);
			expect(state.holding.quantity).toBe("20");
			expect(state.holding.averageCostBasis).toBe(5_517);
			expect(state.cash).toBe(904_300);

			// (5) $40.00 dividend
			await record(budgetId, accountId, {
				date: "2026-03-06",
				kind: "dividend",
				holdingId,
				totalAmount: 4_000,
			});
			state = await holdingOf(budgetId, accountId, holdingId);
			expect(state.holding.quantity).toBe("20");
			expect(state.cash).toBe(908_300);

			// Never touches the budget ledger
			expect(state.detail.ledgerBalance).toBe(0);
			expect(budgetActivity(budgetId)).toEqual({
				spendingTotal: 0,
				spendingItems: 0,
				income: 0,
				expenses: 0,
			});
			if (budgetId === "budget-zb") {
				const grid = new BudgetGridService(db).getGridData(budgetId, MONTH);
				expect(grid.summary.totalActivity).toBe(0);
				expect(grid.readyToAssign).toBe(zbGridBefore?.readyToAssign);
			} else {
				const actuals = new ForecastActualService(db).getMonthlyActuals(
					budgetId,
					MONTH,
					MONTH,
				);
				expect(actuals.months[0]).toMatchObject({
					totalIncomeActual: 0,
					totalExpenseActual: 0,
					uncategorizedIncome: 0,
					uncategorizedExpenses: 0,
				});
			}

			const listed = transactions.list(budgetId, accountId);
			expect(listed.map((t) => t.kind)).toEqual([
				"dividend",
				"sell",
				"split",
				"buy",
				"buy",
			]);
			expect(listed[3]).toMatchObject({
				holdingId,
				holdingSymbol: "ACME",
				quantity: "5",
				unitPrice: 13_000,
				totalAmount: 65_000,
				fees: 0,
				currency: "USD",
			});
		},
	);
	it("moves cash for interest, contributions and withdrawals net of fees without touching holdings", async () => {
		const { accountId, holdingId } = await setUpBrokerage("budget-zb", 0);
		await record("budget-zb", accountId, {
			date: "2026-03-01",
			kind: "contribution",
			totalAmount: 50_000,
			fees: 100,
		});
		await record("budget-zb", accountId, {
			date: "2026-03-02",
			kind: "interest",
			totalAmount: 1_234,
		});
		await record("budget-zb", accountId, {
			date: "2026-03-03",
			kind: "withdrawal",
			totalAmount: 20_000,
			fees: 250,
		});
		const state = await holdingOf("budget-zb", accountId, holdingId);
		// 50,000 - 100 + 1,234 - 20,000 - 250
		expect(state.cash).toBe(30_884);
		expect(state.holding.quantity).toBe("0");
		expect(state.detail.ledgerBalance).toBe(0);
		expect(
			transactions
				.list("budget-zb", accountId)
				.map((t) => [t.kind, t.quantity]),
		).toEqual([
			["withdrawal", "0"],
			["interest", "0"],
			["contribution", "0"],
		]);
	});

	it("keeps exact decimal quantities through fractional buys, a reverse split and a full sell", async () => {
		const { accountId, holdingId } = await setUpBrokerage("budget-zb");
		await record("budget-zb", accountId, {
			date: "2026-03-01",
			kind: "buy",
			holdingId,
			quantity: "0.1",
			unitPrice: 30_000,
		});
		await record("budget-zb", accountId, {
			date: "2026-03-02",
			kind: "buy",
			holdingId,
			quantity: "0.2",
			unitPrice: 30_000,
		});
		let state = await holdingOf("budget-zb", accountId, holdingId);
		// 0.1 + 0.2 stays exactly 0.3 with no float drift
		expect(state.holding.quantity).toBe("0.3");
		expect(state.holding.averageCostBasis).toBe(30_000);
		expect(state.cash).toBe(1_000_000 - 9_000);

		await record("budget-zb", accountId, {
			date: "2026-03-03",
			kind: "split",
			holdingId,
			quantity: "0.5",
		});
		state = await holdingOf("budget-zb", accountId, holdingId);
		expect(state.holding.quantity).toBe("0.15");
		expect(state.holding.averageCostBasis).toBe(60_000);

		await expect(
			record("budget-zb", accountId, {
				date: "2026-03-04",
				kind: "sell",
				holdingId,
				quantity: "0.150000001",
				unitPrice: 70_000,
			}),
		).rejects.toThrow(expect.objectContaining({ status: 422 }));
		state = await holdingOf("budget-zb", accountId, holdingId);
		expect(state.holding.quantity).toBe("0.15");
		expect(state.cash).toBe(991_000);
		expect(transactions.list("budget-zb", accountId)).toHaveLength(3);

		await record("budget-zb", accountId, {
			date: "2026-03-04",
			kind: "sell",
			holdingId,
			quantity: "0.15",
			unitPrice: 70_000,
			adjustCashSettlement: false,
		});
		state = await holdingOf("budget-zb", accountId, holdingId);
		expect(state.holding.quantity).toBe("0");
		expect(state.holding.averageCostBasis).toBe(0);
		expect(state.cash).toBe(991_000);
		expect(transactions.list("budget-zb", accountId)[0]).toMatchObject({
			kind: "sell",
			totalAmount: 10_500,
		});
	});

	it("refuses invalid shapes (400), foreign-currency cash moves (422), unknown holdings (404) and closed accounts (409)", async () => {
		const { accountId, holdingId } = await setUpBrokerage("budget-zb");
		const invalid: CreateInvestmentTransactionInput[] = [
			{ date: "2026-03-01", kind: "buy", quantity: "1", unitPrice: 100 },
			{
				date: "2026-03-01",
				kind: "buy",
				holdingId,
				quantity: "0",
				unitPrice: 100,
			},
			{ date: "2026-03-01", kind: "sell", holdingId, quantity: "1" },
			{ date: "2026-03-01", kind: "split", holdingId },
			{ date: "2026-03-01", kind: "split", holdingId, quantity: "2", fees: 5 },
			{ date: "2026-03-01", kind: "dividend", holdingId },
			{ date: "2026-03-01", kind: "contribution", holdingId, totalAmount: 5 },
			{ date: "2026-03-01", kind: "interest", quantity: "3", totalAmount: 5 },
			{ date: "2026-13-01", kind: "interest", totalAmount: 5 },
			{ date: "2026-03-01", kind: "withdrawal", totalAmount: -5 },
			// A buy or sell total is always quantity × unit price
			{
				date: "2026-03-01",
				kind: "buy",
				holdingId,
				quantity: "1",
				unitPrice: 100,
				totalAmount: 1,
			},
			{
				date: "2026-03-01",
				kind: "contribution",
				totalAmount: 5,
				adjustCashSettlement: false,
			},
		];
		for (const input of invalid) {
			await expect(
				record("budget-zb", accountId, input),
				JSON.stringify(input),
			).rejects.toThrow(expect.objectContaining({ status: 400 }));
		}

		await expect(
			record("budget-zb", accountId, {
				date: "2026-03-01",
				kind: "buy",
				holdingId: "missing",
				quantity: "1",
				unitPrice: 100,
			}),
		).rejects.toThrow(expect.objectContaining({ status: 404 }));

		const euro = await investments.createHolding(
			"budget-zb",
			accountId,
			{
				symbol: "SAP",
				name: "SAP SE",
				assetClass: "intl_equity",
				quantity: "0",
				quoteCurrency: "EUR",
				pricingSource: "manual",
				manualPrice: 15_000,
			},
			"owner",
		);
		await expect(
			record("budget-zb", accountId, {
				date: "2026-03-01",
				kind: "buy",
				holdingId: euro.id,
				quantity: "2",
				unitPrice: 15_000,
			}),
		).rejects.toThrow(expect.objectContaining({ status: 422 }));
		const euroBuy = await record("budget-zb", accountId, {
			date: "2026-03-01",
			kind: "buy",
			holdingId: euro.id,
			quantity: "2",
			unitPrice: 15_000,
			adjustCashSettlement: false,
		});
		expect(euroBuy).toMatchObject({ currency: "EUR", totalAmount: 30_000 });
		expect(await holdingOf("budget-zb", accountId, euro.id)).toMatchObject({
			holding: { quantity: "2", averageCostBasis: 15_000 },
			cash: 1_000_000,
		});

		accounts.update("budget-zb", accountId, { closed: true }, "owner");
		await expect(
			record("budget-zb", accountId, {
				date: "2026-03-01",
				kind: "interest",
				totalAmount: 5,
			}),
		).rejects.toThrow(expect.objectContaining({ status: 409 }));
	});

	it("lets Viewers list but refuses their writes with 403", async () => {
		const { accountId } = await setUpBrokerage("budget-fc");
		const entry = await record("budget-fc", accountId, {
			date: "2026-03-01",
			kind: "contribution",
			totalAmount: 1_000,
		});
		await expect(
			record(
				"budget-fc",
				accountId,
				{ date: "2026-03-01", kind: "contribution", totalAmount: 1_000 },
				"viewer",
			),
		).rejects.toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			transactions.delete("budget-fc", accountId, entry.id, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(transactions.list("budget-fc", accountId)).toHaveLength(1);
		expect(() => transactions.list("budget-fc", "missing")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
	});

	it("deletes audit-only, keeps entries when their Holding is deleted, and blocks deleting the account (409)", async () => {
		const { accountId, holdingId } = await setUpBrokerage("budget-zb");
		const buy = await record("budget-zb", accountId, {
			date: "2026-03-01",
			kind: "buy",
			holdingId,
			quantity: "4",
			unitPrice: 2_500,
		});
		transactions.delete("budget-zb", accountId, buy.id, "owner");
		const state = await holdingOf("budget-zb", accountId, holdingId);
		expect(state.holding.quantity).toBe("4");
		expect(state.cash).toBe(990_000);
		expect(transactions.list("budget-zb", accountId)).toEqual([]);
		expect(() =>
			transactions.delete("budget-zb", accountId, buy.id, "owner"),
		).toThrow(expect.objectContaining({ status: 404 }));

		await record("budget-zb", accountId, {
			date: "2026-03-02",
			kind: "dividend",
			holdingId,
			totalAmount: 300,
		});
		investments.deleteHolding("budget-zb", accountId, holdingId, "owner");
		expect(transactions.list("budget-zb", accountId)[0]).toMatchObject({
			kind: "dividend",
			holdingId: null,
			holdingSymbol: null,
		});

		expect(() => accounts.delete("budget-zb", accountId, "owner")).toThrow(
			expect.objectContaining({ status: 409 }),
		);
		expect(() =>
			accounts.update("budget-zb", accountId, { type: "inv_ira" }, "owner"),
		).not.toThrow();
		await investments.updateAccountSettings(
			"budget-zb",
			accountId,
			{ cashSettlementBalance: 0 },
			"owner",
		);
		expect(() =>
			accounts.update("budget-zb", accountId, { type: "savings" }, "owner"),
		).toThrow(expect.objectContaining({ status: 409 }));
	});
	it("records a dividend on a foreign-currency Holding as audit-only, and refuses to move USD cash with EUR amounts (422)", async () => {
		const { accountId } = await setUpBrokerage("budget-zb");
		const sap = await investments.createHolding(
			"budget-zb",
			accountId,
			{
				symbol: "SAP",
				name: "SAP SE",
				assetClass: "intl_equity",
				quantity: "3",
				averageCostBasis: 15_000,
				quoteCurrency: "EUR",
				pricingSource: "manual",
				manualPrice: 15_000,
			},
			"owner",
		);
		for (const kind of ["dividend", "interest"] as const) {
			await expect(
				record("budget-zb", accountId, {
					date: "2026-03-01",
					kind,
					holdingId: sap.id,
					totalAmount: 1_200,
				}),
			).rejects.toThrow(expect.objectContaining({ status: 422 }));
		}

		const dividend = await record("budget-zb", accountId, {
			date: "2026-03-01",
			kind: "dividend",
			holdingId: sap.id,
			totalAmount: 1_200,
			fees: 100,
			adjustCashSettlement: false,
		});
		expect(dividend).toMatchObject({
			currency: "EUR",
			totalAmount: 1_200,
			fees: 100,
			holdingSymbol: "SAP",
		});
		expect(await holdingOf("budget-zb", accountId, sap.id)).toMatchObject({
			holding: { quantity: "3", averageCostBasis: 15_000 },
			cash: 1_000_000,
		});

		// A budget-currency dividend can also skip cash settlement
		await record("budget-zb", accountId, {
			date: "2026-03-02",
			kind: "interest",
			totalAmount: 500,
			adjustCashSettlement: false,
		});
		expect((await holdingOf("budget-zb", accountId, sap.id)).cash).toBe(
			1_000_000,
		);
	});

	it("returns 422 instead of crashing when a buy total overflows, and writes nothing", async () => {
		const { accountId, holdingId } = await setUpBrokerage("budget-zb");
		await expect(
			record("budget-zb", accountId, {
				date: "2026-03-01",
				kind: "buy",
				holdingId,
				quantity: "1000000000",
				unitPrice: Number.MAX_SAFE_INTEGER,
				adjustCashSettlement: false,
			}),
		).rejects.toThrow(expect.objectContaining({ status: 422 }));
		await expect(
			record("budget-zb", accountId, {
				date: "2026-03-01",
				kind: "withdrawal",
				totalAmount: Number.MAX_SAFE_INTEGER,
				fees: 10,
			}),
		).rejects.toThrow(expect.objectContaining({ status: 422 }));
		expect(await holdingOf("budget-zb", accountId, holdingId)).toMatchObject({
			holding: { quantity: "0" },
			cash: 1_000_000,
		});
		expect(transactions.list("budget-zb", accountId)).toEqual([]);
	});

	it("scopes holdings to the account and accounts to the budget (404)", async () => {
		const zb = await setUpBrokerage("budget-zb");
		const fc = await setUpBrokerage("budget-fc");
		const other = accounts.create(
			"budget-zb",
			{ name: "Roth IRA", type: "inv_ira" },
			"owner",
		);

		// A Holding from another account
		await expect(
			record("budget-zb", other.id, {
				date: "2026-03-01",
				kind: "buy",
				holdingId: zb.holdingId,
				quantity: "1",
				unitPrice: 100,
				adjustCashSettlement: false,
			}),
		).rejects.toThrow(expect.objectContaining({ status: 404 }));

		// An account from another budget
		await expect(
			record("budget-zb", fc.accountId, {
				date: "2026-03-01",
				kind: "interest",
				totalAmount: 100,
			}),
		).rejects.toThrow(expect.objectContaining({ status: 404 }));

		const entry = await record("budget-fc", fc.accountId, {
			date: "2026-03-01",
			kind: "interest",
			totalAmount: 100,
		});
		expect(() =>
			transactions.delete("budget-zb", fc.accountId, entry.id, "owner"),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() =>
			transactions.delete("budget-zb", zb.accountId, entry.id, "owner"),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(transactions.list("budget-fc", fc.accountId)).toHaveLength(1);
		expect(
			(await holdingOf("budget-zb", zb.accountId, zb.holdingId)).holding
				.quantity,
		).toBe("0");
	});
});

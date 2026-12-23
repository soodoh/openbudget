import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { catchUpDuePostings } from "@/lib/services/due-postings";
import { ExportService } from "@/lib/services/export-service";
import { readFreshStartInvestmentAccounts } from "@/lib/services/fresh-start-accounts";
import { InvestmentService } from "@/lib/services/investment-service";
import { InvestmentTransactionService } from "@/lib/services/investment-transaction-service";
import { createTestDb } from "../test-utils";

/** These tests value from manual prices only. */
const noFx = { refreshBudgetRates: async () => {} };

const MODES = ["zero_based", "forecast"] as const;
const MODE_PAIRS = MODES.flatMap((from) => MODES.map((to) => ({ from, to })));

describe("Fresh Start and Investment Accounts", () => {
	let db: ReturnType<typeof createTestDb>;
	let budgets: BudgetService;
	let accounts: AccountService;
	let investments: InvestmentService;
	let trades: InvestmentTransactionService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		budgets = new BudgetService(db);
		accounts = new AccountService(db);
		investments = new InvestmentService(db, { fxRates: noFx });
		trades = new InvestmentTransactionService(db, { fxRates: noFx });
	});

	function post(accountId: string, amount: number, date: string) {
		db.insert(schema.transaction)
			.values({ id: crypto.randomUUID(), accountId, amount, date })
			.run();
	}

	/**
	 * The ticket's worked example: an open Holdings-mode Roth IRA with trade
	 * logs, snapshots and a leftover ledger balance, an open Balance Only 401k
	 * with an inactive Holding, and a closed crypto wallet.
	 */
	async function seedSource(mode: BudgetMode) {
		const { id: budgetId } = budgets.create("owner", { name: "Wealth", mode });
		const create = (
			name: string,
			type: "inv_ira" | "inv_401k_403b" | "inv_crypto",
			cashSettlementBalance = 0,
		) =>
			accounts.create(
				budgetId,
				{ name, type, cashSettlementBalance, notes: `${name} notes` },
				"owner",
			).id;
		const hold = (
			accountId: string,
			holding: { symbol: string; name: string; externalHoldingId?: string },
		) =>
			investments.createHolding(
				budgetId,
				accountId,
				{
					...holding,
					assetClass: "us_equity",
					quantity: "0",
					pricingSource: "manual",
					manualPrice: 11_000,
				},
				"owner",
			);

		const rothId = create("Roth IRA", "inv_ira", 525_000);
		const vti = await hold(rothId, {
			symbol: "VTI",
			name: "Total Market",
			externalHoldingId: "plaid-vti",
		});
		const bnd = await hold(rothId, { symbol: "BND", name: "Total Bond" });
		for (const [holdingId, quantity, unitPrice, date] of [
			[vti.id, "10", 10_000, "2026-01-05"],
			[vti.id, "20.5", 10_000, "2026-02-05"],
			[bnd.id, "15", 10_000, "2026-02-06"],
			[bnd.id, "4.5", 10_000, "2026-03-06"],
		] as const)
			await trades.create(
				budgetId,
				rothId,
				{ date, kind: "buy", holdingId, quantity, unitPrice },
				"owner",
			);
		post(rothId, 100_000, "2025-06-01");
		db.insert(schema.accountBalanceSnapshot)
			.values(
				["2026-01-31", "2026-02-28", "2026-03-31"].map((date) => ({
					id: `snapshot-${date}`,
					accountId: rothId,
					date,
					balance: 500_000,
					source: "valuation" as const,
				})),
			)
			.run();

		const old401kId = create("Old 401k", "inv_401k_403b", 7_700);
		await hold(old401kId, { symbol: "TDF", name: "Target Date" });
		await investments.updateAccountSettings(
			budgetId,
			old401kId,
			{ valuationMode: "balance_only" },
			"owner",
		);
		post(old401kId, 1_400_000, "2025-06-01");
		post(old401kId, 100_000, "2025-07-01");

		const walletId = create("Crypto Wallet", "inv_crypto");
		await hold(walletId, { symbol: "BTC", name: "Bitcoin" });
		post(walletId, 5_000, "2025-06-01");
		accounts.update(budgetId, walletId, { closed: true });
		return { budgetId, rothId, old401kId };
	}

	/** Everything a Budget's Investment Accounts hold, straight from the tables. */
	function stored(budgetId: string) {
		return Object.fromEntries(
			db
				.select()
				.from(schema.financialAccount)
				.where(eq(schema.financialAccount.budgetId, budgetId))
				.orderBy(asc(schema.financialAccount.sortOrder))
				.all()
				.map((account) => {
					const rowsOf = <
						T extends
							| typeof schema.investmentHolding
							| typeof schema.investmentTransaction
							| typeof schema.accountBalanceSnapshot
							| typeof schema.transaction,
					>(
						table: T,
					) =>
						db
							.select()
							.from(table)
							.where(eq(table.accountId, account.id))
							.all();
					return [
						account.name,
						{
							account,
							holdings: rowsOf(
								schema.investmentHolding,
							) as (typeof schema.investmentHolding.$inferSelect)[],
							trades: rowsOf(schema.investmentTransaction),
							snapshots: rowsOf(schema.accountBalanceSnapshot),
							ledger: rowsOf(
								schema.transaction,
							) as (typeof schema.transaction.$inferSelect)[],
						},
					];
				}),
		);
	}

	const backupOf = (budgetId: string) => {
		const { exportedAt: _exportedAt, ...backup } = new ExportService(
			db,
		).exportBackup(budgetId, "owner");
		return backup;
	};

	it.each(MODE_PAIRS)(
		"carries open Investment Accounts over in their valuation mode, $from → $to",
		async ({ from, to }) => {
			const { budgetId, rothId, old401kId } = await seedSource(from);
			const before = backupOf(budgetId);

			expect(
				readFreshStartInvestmentAccounts(
					db,
					catchUpDuePostings(db, budgetId),
					"owner",
				),
			).toEqual([
				{
					accountId: rothId,
					name: "Roth IRA",
					valuationMode: "holdings",
					holdingsCount: 2,
					cashSettlementBalance: 25_000,
					openingBalance: 0,
				},
				{
					accountId: old401kId,
					name: "Old 401k",
					valuationMode: "balance_only",
					holdingsCount: 0,
					cashSettlementBalance: 7_700,
					openingBalance: 1_500_000,
				},
			]);

			const fresh = budgets.freshStart("owner", budgetId, {
				name: "Fresh",
				month: "2026-04",
				mode: to,
			});

			const carried = stored(fresh.id);
			expect(Object.keys(carried)).toEqual(["Roth IRA", "Old 401k"]);

			const roth = carried["Roth IRA"];
			expect(roth.account).toMatchObject({
				type: "inv_ira",
				onBudget: false,
				closed: false,
				notes: "Roth IRA notes",
				valuationMode: "holdings",
				cashSettlementBalance: 25_000,
			});
			expect(
				roth.holdings.sort((a, b) => a.name.localeCompare(b.name)),
			).toEqual([
				expect.objectContaining({
					symbol: "BND",
					name: "Total Bond",
					assetClass: "us_equity",
					quantity: "19.5",
					averageCostBasis: 10_000,
					quoteCurrency: "USD",
					pricingSource: "manual",
					manualPrice: 11_000,
					externalHoldingId: null,
				}),
				expect.objectContaining({
					symbol: "VTI",
					name: "Total Market",
					quantity: "30.5",
					averageCostBasis: 10_000,
					externalHoldingId: null,
				}),
			]);
			expect(roth.trades).toEqual([]);
			expect(roth.snapshots).toEqual([]);
			expect(roth.ledger).toEqual([]);

			const old401k = carried["Old 401k"];
			expect(old401k.account).toMatchObject({
				type: "inv_401k_403b",
				valuationMode: "balance_only",
				// Not part of its value, but there if it goes back to Holdings.
				cashSettlementBalance: 7_700,
			});
			expect(old401k.ledger).toEqual([
				expect.objectContaining({
					amount: 1_500_000,
					date: "2026-04-01",
					entryKind: "opening",
				}),
			]);
			expect(old401k.holdings).toEqual([]);
			expect(old401k.trades).toEqual([]);
			expect(old401k.snapshots).toEqual([]);

			// 50 shares at $110.00 plus $250.00 cash, and the 401k's balance.
			expect(
				accounts
					.list(fresh.id)
					.map(({ name, workingBalance }) => [name, workingBalance]),
			).toEqual([
				["Roth IRA", 575_000],
				["Old 401k", 1_500_000],
			]);
			expect(backupOf(budgetId)).toEqual(before);
		},
	);

	it("keeps each Holding's external id only when the Owner moves the Bank Connections", async () => {
		const { budgetId } = await seedSource("zero_based");
		const externalIds = (moveBankConnections: boolean) =>
			stored(
				budgets.freshStart("owner", budgetId, {
					name: "Fresh",
					month: "2026-04",
					moveBankConnections,
				}).id,
			)
				["Roth IRA"].holdings.map((h) => [h.symbol, h.externalHoldingId])
				.sort();

		expect(externalIds(false)).toEqual([
			["BND", null],
			["VTI", null],
		]);
		expect(externalIds(true)).toEqual([
			["BND", null],
			["VTI", "plaid-vti"],
		]);
	});

	it("previews only Investment Accounts, and only for the Owner", async () => {
		const { id } = budgets.create("owner", { name: "Cash only" });
		accounts.create(id, { name: "Checking", type: "checking" }, "owner");

		const ledger = catchUpDuePostings(db, id);
		expect(readFreshStartInvestmentAccounts(db, ledger, "owner")).toEqual([]);
		for (const role of ["editor", "viewer"] as const)
			expect(() =>
				readFreshStartInvestmentAccounts(db, ledger, role),
			).toThrowError(expect.objectContaining({ status: 403 }));
	});
});

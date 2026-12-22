import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import {
	accountBalanceSnapshot,
	financialAccount,
	transaction,
} from "@/db/schema";
import {
	type BudgetMode,
	type Day,
	exceedsReportRangeCap,
	lastDayOfMonth,
	MAX_REPORT_MONTHS,
	type Month,
	monthFromDay,
	monthRange,
} from "@/lib/contracts/common";
import { isHoldingsValuedAccount } from "@/lib/contracts/investments";
import type {
	IncomeExpenseMonthRow,
	IncomeExpenseReport,
	NetWorthPoint,
	NetWorthReport,
	SpendingBreakdownItem,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";
import type { InvestmentValuationResolvers } from "@/lib/investments/resolvers";
import { createInvestmentValuationResolvers } from "@/lib/market-data/fx-cache";
import type { FxRateRefresher } from "@/lib/market-data/fx-rate-service";
import { createFxRateService } from "@/lib/market-data/fx-runtime";
import { AccountService } from "./account-service";
import {
	type EffectiveLedgerLineItem,
	type LedgerCategoryMeta,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
	validateMonthRange,
} from "./ledger-line-items";
import { ServiceError } from "./payee-service";

type Db = BunSQLiteDatabase<typeof schema>;

export class ReportServiceError extends ServiceError {
	constructor(status: ServiceError["status"], message: string) {
		super(status, message);
		this.name = "ReportServiceError";
	}
}

function validateReportRange(startMonth: Month, endMonth: Month): void {
	validateMonthRange(
		startMonth,
		endMonth,
		(status, message) => new ReportServiceError(status, message),
	);
	if (exceedsReportRangeCap(startMonth, endMonth)) {
		throw new ReportServiceError(
			400,
			`Range must be ${MAX_REPORT_MONTHS} months or fewer`,
		);
	}
}

type LineRole = "income" | "expense" | "excluded";

function classifyReportLine(
	line: EffectiveLedgerLineItem,
	mode: BudgetMode,
	categoryById: Map<string, LedgerCategoryMeta>,
): LineRole {
	// Uncategorized cross-boundary transfers (Budget <-> Tracking) are excluded by default
	if (line.isCrossBoundaryTransfer && line.categoryId === null) {
		return "excluded";
	}
	if (line.categoryId === null) {
		if (line.amount > 0) return "income";
		if (line.amount < 0) return "expense";
		return "excluded";
	}
	const groupKind = categoryById.get(line.categoryId)?.groupKind ?? "expense";
	if (groupKind === "cc_payment") {
		return "excluded";
	}
	if (groupKind === "income") {
		return mode === "forecast" ? "income" : "excluded";
	}
	return "expense";
}

export class ReportService {
	private db: Db;
	private readonly resolvers: InvestmentValuationResolvers;
	private readonly fxRates: FxRateRefresher;

	constructor(
		db: Db,
		resolvers: InvestmentValuationResolvers = createInvestmentValuationResolvers(
			db,
		),
		fxRates: FxRateRefresher = createFxRateService(db),
	) {
		this.db = db;
		this.resolvers = resolvers;
		this.fxRates = fxRates;
	}

	getSpendingBreakdown(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): SpendingBreakdownReport {
		validateReportRange(startMonth, endMonth);

		const { mode, categoryById } = loadBudgetLedgerContext(this.db, budgetId);
		const lines = loadOnBudgetVisibleNormalLineItems(
			this.db,
			budgetId,
			startMonth,
			endMonth,
		);

		// Map categoryId (or null for uncategorized) -> net signed sum (negative = net spending)
		const netByCategory = new Map<string | null, number>();
		for (const line of lines) {
			if (classifyReportLine(line, mode, categoryById) !== "expense") {
				continue;
			}
			netByCategory.set(
				line.categoryId,
				(netByCategory.get(line.categoryId) ?? 0) + line.amount,
			);
		}

		const items: SpendingBreakdownItem[] = [];
		for (const [categoryId, netSigned] of netByCategory.entries()) {
			const netSpending = -netSigned;
			if (netSpending > 0) {
				items.push({
					categoryId,
					categoryName:
						categoryId !== null
							? (categoryById.get(categoryId)?.name ?? null)
							: null,
					amount: netSpending,
				});
			}
		}

		items.sort((a, b) => {
			if (b.amount !== a.amount) return b.amount - a.amount;
			return (a.categoryName ?? "").localeCompare(b.categoryName ?? "");
		});

		const total = items.reduce((sum, item) => sum + item.amount, 0);

		return {
			startMonth,
			endMonth,
			total,
			items,
		};
	}

	getIncomeExpense(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): IncomeExpenseReport {
		validateReportRange(startMonth, endMonth);

		const { mode, categoryById } = loadBudgetLedgerContext(this.db, budgetId);
		const months = monthRange(startMonth, endMonth);
		const totalsByMonth = new Map<
			Month,
			{ income: number; expenseNet: number }
		>();
		for (const m of months) {
			totalsByMonth.set(m, { income: 0, expenseNet: 0 });
		}

		const lines = loadOnBudgetVisibleNormalLineItems(
			this.db,
			budgetId,
			startMonth,
			endMonth,
		);

		for (const line of lines) {
			const month = monthFromDay(line.date);
			const bucket = totalsByMonth.get(month);
			if (!bucket) continue;
			const role = classifyReportLine(line, mode, categoryById);
			if (role === "income") {
				bucket.income += line.amount;
			} else if (role === "expense") {
				bucket.expenseNet += line.amount;
			}
		}

		const rows: IncomeExpenseMonthRow[] = months.map((month) => {
			const bucket = totalsByMonth.get(month) ?? { income: 0, expenseNet: 0 };
			const income = bucket.income;
			const expenses = bucket.expenseNet === 0 ? 0 : -bucket.expenseNet;
			return {
				month,
				income,
				expenses,
				net: income - expenses,
			};
		});

		return {
			startMonth,
			endMonth,
			rows,
		};
	}

	/**
	 * Net worth at the end of each month of the range, after caching today's FX
	 * rates for the budget's foreign-currency Holdings. A Holdings-mode
	 * Investment Account counts with its latest Account Balance Snapshot on or
	 * before the month's end, or its live valuation before it has one; every
	 * other account counts with its ledger balance.
	 */
	async getNetWorth(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): Promise<NetWorthReport> {
		validateReportRange(startMonth, endMonth);
		await this.fxRates.refreshBudgetRates(budgetId);
		return this.valueNetWorth(budgetId, startMonth, endMonth);
	}

	private valueNetWorth(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): NetWorthReport {
		const months = monthRange(startMonth, endMonth);
		const endDay = lastDayOfMonth(endMonth);

		const txRows = this.db
			.select({
				accountId: transaction.accountId,
				date: transaction.date,
				amount: transaction.amount,
			})
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(transaction.accountId, financialAccount.id),
			)
			.where(
				and(
					eq(financialAccount.budgetId, budgetId),
					lte(transaction.date, endDay),
				),
			)
			.all();

		// A Holdings-mode Investment Account's balance is never a ledger sum, so
		// its ledger entries are left out. This is its live valuation, the same
		// `workingBalance` the sidebar shows, for months without a snapshot.
		const holdingsValued = new Map<string, number>();
		for (const account of new AccountService(this.db, this.resolvers).list(
			budgetId,
		)) {
			if (isHoldingsValuedAccount(account)) {
				holdingsValued.set(account.id, account.workingBalance);
			}
		}

		const snapshots = this.loadSnapshots([...holdingsValued.keys()], endDay);

		const runningBalance = new Map<string, number>(holdingsValued);
		const monthlyDeltas = new Map<Month, Map<string, number>>();
		for (const m of months) {
			monthlyDeltas.set(m, new Map());
		}

		for (const tx of txRows) {
			if (holdingsValued.has(tx.accountId)) continue;
			const txMonth = monthFromDay(tx.date);
			if (txMonth < startMonth) {
				runningBalance.set(
					tx.accountId,
					(runningBalance.get(tx.accountId) ?? 0) + tx.amount,
				);
			} else {
				const deltaMap = monthlyDeltas.get(txMonth);
				if (deltaMap) {
					deltaMap.set(
						tx.accountId,
						(deltaMap.get(tx.accountId) ?? 0) + tx.amount,
					);
				}
			}
		}

		let nextSnapshot = 0;
		const points: NetWorthPoint[] = months.map((month) => {
			const deltaMap = monthlyDeltas.get(month);
			if (deltaMap) {
				for (const [accountId, delta] of deltaMap.entries()) {
					runningBalance.set(
						accountId,
						(runningBalance.get(accountId) ?? 0) + delta,
					);
				}
			}

			const monthEnd = lastDayOfMonth(month);
			while (snapshots[nextSnapshot]?.date <= monthEnd) {
				const { accountId, balance } = snapshots[nextSnapshot];
				runningBalance.set(accountId, balance);
				nextSnapshot += 1;
			}

			let assets = 0;
			let liabilities = 0;
			for (const balance of runningBalance.values()) {
				if (balance > 0) {
					assets += balance;
				} else if (balance < 0) {
					liabilities += -balance;
				}
			}

			return {
				month,
				assets,
				liabilities,
				netWorth: assets - liabilities,
			};
		});

		return {
			startMonth,
			endMonth,
			points,
		};
	}

	/** The accounts' snapshots through `endDay`, oldest first. */
	private loadSnapshots(accountIds: string[], endDay: Day) {
		if (accountIds.length === 0) return [];
		return this.db
			.select({
				accountId: accountBalanceSnapshot.accountId,
				date: accountBalanceSnapshot.date,
				balance: accountBalanceSnapshot.balance,
			})
			.from(accountBalanceSnapshot)
			.where(
				and(
					inArray(accountBalanceSnapshot.accountId, accountIds),
					lte(accountBalanceSnapshot.date, endDay),
				),
			)
			.orderBy(asc(accountBalanceSnapshot.date))
			.all();
	}
}

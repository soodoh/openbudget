import { and, eq, lte } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import { financialAccount, transaction } from "@/db/schema";
import {
	type BudgetMode,
	isValidMonth,
	lastDayOfMonth,
	type Month,
	monthFromDay,
	monthRange,
} from "@/lib/contracts/common";
import type {
	IncomeExpenseMonthRow,
	IncomeExpenseReport,
	NetWorthPoint,
	NetWorthReport,
	SpendingBreakdownItem,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";
import {
	type EffectiveLedgerLineItem,
	type LedgerCategoryMeta,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "./ledger-line-items";

type Db = BunSQLiteDatabase<typeof schema>;

export class ReportServiceError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "ReportServiceError";
		this.status = status;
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

	constructor(db: Db) {
		this.db = db;
	}

	private validateMonthRange(startMonth: string, endMonth: string): void {
		if (!isValidMonth(startMonth)) {
			throw new ReportServiceError(
				400,
				"Invalid startMonth (expected YYYY-MM)",
			);
		}
		if (!isValidMonth(endMonth)) {
			throw new ReportServiceError(400, "Invalid endMonth (expected YYYY-MM)");
		}
		if (startMonth > endMonth) {
			throw new ReportServiceError(
				400,
				"startMonth must be less than or equal to endMonth",
			);
		}
	}

	getSpendingBreakdown(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): SpendingBreakdownReport {
		this.validateMonthRange(startMonth, endMonth);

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
		this.validateMonthRange(startMonth, endMonth);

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

	getNetWorth(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): NetWorthReport {
		this.validateMonthRange(startMonth, endMonth);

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

		const runningBalance = new Map<string, number>();
		const monthlyDeltas = new Map<Month, Map<string, number>>();
		for (const m of months) {
			monthlyDeltas.set(m, new Map());
		}

		for (const tx of txRows) {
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
}
